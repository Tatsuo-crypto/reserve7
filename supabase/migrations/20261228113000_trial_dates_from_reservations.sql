-- Local change. No historical name matching, and no change to attendance or contracts.
begin;
alter table public.reservations
  add column if not exists trial_user_id uuid references public.users(id) on delete set null,
  add column if not exists public_trial_receipt text;
alter table public.users
  add column if not exists trial_manual_on date,
  add column if not exists trial_manual_outcome text check (trial_manual_outcome in ('enrolled','considering','declined')),
  add column if not exists trial_manual_decided_on date
    check ((trial_manual_outcome is null) = (trial_manual_decided_on is null));
create index if not exists reservations_trial_user_time on public.reservations (trial_user_id, calendar_id, start_time)
  where trial_user_id is not null;
create index if not exists reservations_trial_receipt_time on public.reservations (public_trial_receipt, calendar_id, start_time)
  where public_trial_receipt is not null;

-- The existing table policies allow direct authenticated writes. Protect the
-- trial links and manual fields without changing access to ordinary bookings.
create or replace function public.guard_trial_writes()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_table_name='reservations' then
    if (tg_op<>'INSERT' and (old.trial_user_id is not null or old.public_trial_receipt is not null))
       or (tg_op<>'DELETE' and (new.trial_user_id is not null or new.public_trial_receipt is not null))
    then raise insufficient_privilege using message='trial reservation requires admin'; end if;
    if tg_op='DELETE' then return old; end if;
  elsif row(new.trial_manual_on,new.trial_manual_outcome,new.trial_manual_decided_on)
      is distinct from row(old.trial_manual_on,old.trial_manual_outcome,old.trial_manual_decided_on)
    then raise insufficient_privilege using message='trial changes require admin';
  end if;
  return new;
end $$;
revoke all on function public.guard_trial_writes() from public,anon,authenticated;
drop trigger if exists trial_booking_guard on public.reservations;
create trigger trial_booking_guard before insert or update or delete on public.reservations
  for each row when (current_user in ('anon','authenticated')) execute function public.guard_trial_writes();
drop trigger if exists trial_manual_guard on public.users;
create trigger trial_manual_guard before insert or update of trial_manual_on,trial_manual_outcome,trial_manual_decided_on
  on public.users for each row when (current_user in ('anon','authenticated')) execute function public.guard_trial_writes();

-- An ordinary session, a provisional time suggestion and a cancelled row are not a booking.
-- The same booking row carries the link through rescheduling. Restores keep the columns in
-- reservation_cancellations.snapshot. A receipt can be linked to a user after booking.
create or replace function public.trial_dates_for_store(p_store uuid,p_member uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with ref as (select (now() at time zone 'Asia/Tokyo')::date as today),
  candidates as (
    select u.id, u.full_name, u.trial_manual_on, u.plan, u.trial_state,
           coalesce(m.applied_on,u.trial_applied_on) as applied_on, m.receipt, m.source,
           case when m.receipt is null then u.trial_manual_outcome else m.outcome end as outcome, s.calendar_id
      from public.users u
      join public.stores s on s.id=u.store_id
      left join public.marketing_trial_receipts m on m.user_id=u.id and m.store_id=u.store_id
     where u.store_id=p_store and u.role in ('CLIENT','MEMBER','member')
       and (u.customer_stage='trial' or m.user_id is not null)
       and (p_member is null or u.id=p_member)
    union all
    -- Keep the receipt identity until staff explicitly link it or a booking creates its profile.
    select null, m.applicant, null, null, null, m.applied_on, m.receipt, m.source, m.outcome, s.calendar_id
      from public.marketing_trial_receipts m
      join public.stores s on s.id=m.store_id
     where p_member is null and m.store_id=p_store and m.user_id is null and m.linked_at is null
       and m.outcome is null
  ), resolved as (
    select c.*, b.starts is not null as booked, b.reservation_id,
      to_char(b.starts at time zone 'Asia/Tokyo','HH24:MI') as trial_time,
      coalesce((b.starts at time zone 'Asia/Tokyo')::date,c.trial_manual_on) as trial_date
      from candidates c cross join ref
      left join lateral (
        select r.start_time as starts, r.id as reservation_id from public.reservations r
         where r.calendar_id=c.calendar_id and r.client_id is null
           and (r.trial_user_id=c.id or (r.trial_user_id is null and r.public_trial_receipt=c.receipt))
           and (r.public_trial_receipt is null or r.public_trial_receipt=c.receipt)
           and coalesce(r.title,'') not like '体験申込（日時調整中）%'
         -- Same-day split bookings give one date. Prefer today's or next session, else the latest past one.
         order by case when (r.start_time at time zone 'Asia/Tokyo')::date>=ref.today then r.start_time end asc nulls last,
                  r.start_time desc, r.id limit 1
      ) b on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'memberId',id,'receipt',receipt,'name',full_name,'date',applied_on,'outcome',outcome,
    'trialDate',trial_date,'trialTime',trial_time,'reservationId',reservation_id,'booked',booked
  ) || case when p_member is null then '{}'::jsonb else jsonb_build_object('source',source) end
    order by trial_date nulls last,trial_time nulls last,applied_on desc nulls last,id,receipt),'[]'::jsonb)
    from resolved
   -- A past date alone doesn't mean that counseling was completed.
   where p_member is not null or (
     coalesce(plan,'未契約')='未契約' and outcome is null
     and coalesce(trial_state,'') not in ('declined','not_joined')
   )
$$;

-- Read the queue and decisions together. Only IDs are needed to mark enrolled
-- members; do not expose closed applications in the booking picker.
create or replace function public.trial_member_roster(p_store uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'trials',public.trial_dates_for_store(p_store),
    'enrolled',coalesce(jsonb_agg(u.id order by u.id),'[]'::jsonb)
  )
  from public.users u
  left join public.marketing_trial_receipts m on m.user_id=u.id
  where u.store_id=p_store and u.role in ('CLIENT','MEMBER','member')
    and ((m.store_id=p_store and m.outcome='enrolled') or
         (m.user_id is null and u.customer_stage='trial' and u.trial_manual_outcome='enrolled'))
$$;

-- Only store a manually entered date if the reservation is still absent at save time.
create or replace function public.set_manual_trial_date(p_store uuid,p_member uuid,p_date date)
returns boolean language plpgsql security definer set search_path='' as $$
declare item jsonb;
begin
  if p_member is null or (p_date is not null and not isfinite(p_date)) then return false; end if;
  perform 1 from public.users where id=p_member and store_id=p_store for update;
  if not found then return false; end if;
  item := public.trial_dates_for_store(p_store,p_member)->0;
  if item is null or (item->>'booked')::boolean is distinct from false then return false; end if;
  update public.users set trial_manual_on=p_date where id=p_member and store_id=p_store;
  return found;
end $$;

-- Discard stale manual dates on linking/booking, so cancelling doesn't revive an obsolete date.
-- Lock the same user row as manual saves even if no manual date was present.
create or replace function public.clear_manual_when_trial_booked()
returns trigger language plpgsql security definer set search_path='' as $$
declare uid uuid; sid uuid;
begin
  if tg_table_name='reservations' then
    if new.client_id is not null or (new.trial_user_id is null and new.public_trial_receipt is null)
       or coalesce(new.title,'') like '体験申込（日時調整中）%' then return new; end if;
    select s.id,coalesce(new.trial_user_id,m.user_id) into sid,uid
      from public.stores s left join public.marketing_trial_receipts m
        on m.receipt=new.public_trial_receipt and m.store_id=s.id
     where s.calendar_id=new.calendar_id;
  else
    uid:=new.user_id; sid:=new.store_id;
  end if;
  if uid is null then return new; end if;
  perform 1 from public.users where id=uid and store_id=sid for update;
  if not found then return new; end if;
  -- Attaching a receipt later must not reopen a completed manual intake.
  -- This update never writes user_id, so it does not fire the link trigger again.
  if tg_table_name='marketing_trial_receipts' then
    update public.marketing_trial_receipts m
       set outcome=u.trial_manual_outcome, decided_on=u.trial_manual_decided_on
      from public.users u
     where m.receipt=new.receipt and m.user_id=uid and m.store_id=sid and m.outcome is null
       and u.id=uid and u.store_id=sid and u.trial_manual_outcome is not null;
  end if;
  if public.trial_dates_for_store(sid,uid)->0->>'booked'='true' then
    update public.users set trial_manual_on=null where id=uid and trial_manual_on is not null;
  end if;
  return new;
end $$;
drop trigger if exists trial_booking_clear_manual on public.reservations;
create trigger trial_booking_clear_manual after insert or update of trial_user_id,public_trial_receipt,calendar_id,title
  on public.reservations for each row execute function public.clear_manual_when_trial_booked();
drop trigger if exists trial_receipt_clear_manual on public.marketing_trial_receipts;
create trigger trial_receipt_clear_manual after insert or update of user_id
  on public.marketing_trial_receipts for each row execute function public.clear_manual_when_trial_booked();

revoke all on function public.trial_dates_for_store(uuid,uuid), public.trial_member_roster(uuid), public.set_manual_trial_date(uuid,uuid,date),
  public.clear_manual_when_trial_booked() from public,anon,authenticated;
grant execute on function public.trial_dates_for_store(uuid,uuid), public.trial_member_roster(uuid), public.set_manual_trial_date(uuid,uuid,date) to service_role;
commit;
