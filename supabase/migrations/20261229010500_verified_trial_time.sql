-- A staff-verified time is a note on the intake, never a reserved slot.
begin;
set local lock_timeout = '3s';
alter table public.users add column if not exists trial_manual_time time(0)
  check (trial_manual_time is null or (trial_manual_on is not null and trial_manual_time < time '24:00'));

-- Date-only edits, clearing the date, and linking a booking discard a stale time.
create or replace function public.protect_manual_trial_time()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if current_user in ('anon','authenticated') and (
    (tg_op='INSERT' and new.trial_manual_time is not null) or
    (tg_op='UPDATE' and new.trial_manual_time is distinct from old.trial_manual_time)
  ) then raise insufficient_privilege using message='trial changes require admin'; end if;
  if tg_op='UPDATE' and new.trial_manual_on is distinct from old.trial_manual_on
     and new.trial_manual_time is not distinct from old.trial_manual_time then
    new.trial_manual_time := null;
  end if;
  return new;
end $$;
revoke all on function public.protect_manual_trial_time() from public,anon,authenticated;
drop trigger if exists trial_manual_time_guard on public.users;
create trigger trial_manual_time_guard before insert or update of trial_manual_on,trial_manual_time
  on public.users for each row execute function public.protect_manual_trial_time();

create or replace function public.trial_dates_for_store(p_store uuid,p_member uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with ref as (select (now() at time zone 'Asia/Tokyo')::date as today),
  candidates as (
    select u.id, u.full_name, u.trial_manual_on, u.trial_manual_time, u.plan, u.trial_state,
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
    select null, m.applicant, null, null, null, null, m.applied_on, m.receipt, m.source, m.outcome, s.calendar_id
      from public.marketing_trial_receipts m
      join public.stores s on s.id=m.store_id
     where p_member is null and m.store_id=p_store and m.user_id is null and m.linked_at is null
       and m.outcome is null
  ), resolved as (
    select c.*, b.starts is not null as booked, b.reservation_id,
      to_char(coalesce(b.starts at time zone 'Asia/Tokyo', c.trial_manual_on+c.trial_manual_time),'HH24:MI') as trial_time,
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

revoke all on function public.trial_dates_for_store(uuid,uuid) from public,anon,authenticated;
grant execute on function public.trial_dates_for_store(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
