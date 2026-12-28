-- A confirmed booking can be the first staff action on a mail-only receipt.
-- Register in the booking transaction, never on import or a proposed time.
begin;
create or replace function public.attach_booked_trial_applicant()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  m public.marketing_trial_receipts%rowtype;
  normalized text;
  uid uuid;
begin
  -- A receipt identifies the application. A name collision only stops creation.
  select r.* into m from public.marketing_trial_receipts r
    join public.stores s on s.id=r.store_id and s.calendar_id=new.calendar_id
    where r.receipt=new.public_trial_receipt and r.user_id is null and r.linked_at is null
      and r.outcome is null and s.status='active'
      and not exists (select from public.stores other where other.calendar_id=s.calendar_id and other.id<>s.id)
    for update of r;
  if not found then return new; end if;

  normalized:=regexp_replace(normalize(m.applicant,NFKC),'[[:space:]　]+','','g');
  perform pg_advisory_xact_lock(hashtextextended(m.store_id::text||normalized,0));
  if normalized='' or exists (
    select from public.users where store_id=m.store_id and role not in ('ADMIN','TRAINER')
      and regexp_replace(normalize(full_name,NFKC),'[[:space:]　]+','','g')=normalized
  ) or exists (
    select from public.trial_registration_receipts where source_key='website:'||m.receipt
  ) then return new; end if;

  -- Match marketing_trial_receive's unpaid trial defaults. Older S-/M- mail
  -- receipts are valid in the ledger but not accepted by the public form.
  insert into public.users(full_name,email,password_hash,role,status,plan,monthly_fee,store_id,
    customer_stage,trial_applied_on,registration_source,online_reminder_enabled,push_notification_enabled)
    values(m.applicant,'no-email-'||gen_random_uuid()::text||'@example.com','','CLIENT','active','未契約',0,
      m.store_id,'trial',m.applied_on,'trial_web',false,false) returning id into uid;
  insert into public.trial_registration_receipts(source_key,user_id,applied_on)
    values('website:'||m.receipt,uid,m.applied_on);
  perform public.marketing_trial_attach(m.receipt,m.store_id,uid,m.applicant);
  return new;
end $$;
revoke all on function public.attach_booked_trial_applicant() from public,anon,authenticated,service_role;
-- Check the caller before entering the definer function. Only the admin
-- server writes receipt-linked reservations via service_role.
drop trigger if exists trial_booking_attach_applicant on public.reservations;
create trigger trial_booking_attach_applicant after insert or update of public_trial_receipt,calendar_id,title
  on public.reservations for each row
  when (current_user in ('service_role','postgres') and new.client_id is null and new.trial_user_id is null
    and new.public_trial_receipt is not null and new.title not like '体験申込（日時調整中）%'
    and new.end_time>new.start_time)
  execute function public.attach_booked_trial_applicant();
commit;
