-- A counseling result is independent of the contract. Keep a receipt as the
-- authoritative record when present, otherwise allow only a manual trial.
begin;
create or replace function public.marketing_trial_decide(p_member uuid,p_store uuid,p_outcome text,p_previous text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  profile public.users%rowtype;
  receipt public.marketing_trial_receipts%rowtype;
  prior text;
  applied date;
  today date:=(now() at time zone 'Asia/Tokyo')::date;
begin
  if p_outcome is null or p_outcome not in ('enrolled','considering','declined') then raise exception 'invalid outcome'; end if;

  -- Attachment locks this same profile before assigning a receipt. Recheck
  -- linkage after acquiring the lock, including receipts from another store.
  select * into strict profile from public.users where id=p_member and store_id=p_store
    and role in ('MEMBER','CLIENT','member') for update;
  select * into receipt from public.marketing_trial_receipts where user_id=p_member for update;
  if found then
    if receipt.store_id is distinct from p_store then raise exception 'profile unavailable'; end if;
    prior:=receipt.outcome;
    applied:=receipt.applied_on;
  else
    if profile.customer_stage is distinct from 'trial' or coalesce(profile.plan,'未契約')<>'未契約'
      then raise exception 'profile unavailable'; end if;
    prior:=profile.trial_manual_outcome;
    applied:=coalesce(profile.trial_applied_on,profile.trial_manual_on,today);
  end if;
  if prior=p_outcome then return true; end if;
  if prior is distinct from p_previous then raise exception 'decision changed'; end if;
  if p_outcome<>'enrolled' and exists (
    select 1 from public.membership_history where user_id=p_member and store_id=p_store
      and isfinite(start_date) and start_date<=today
      and normalize(plan,NFKC) ~ '(月[0-9]+|ダイエット|コース|オンライン)'
      and normalize(plan,NFKC) !~ '^(体験|未契約|休会|退会)'
      and (start_date>=applied or
       (start_date=date_trunc('month',applied)::date and (created_at at time zone 'Asia/Tokyo')::date>=applied))
  ) then raise exception 'already enrolled'; end if;

  if receipt.user_id is null then
    update public.users set trial_manual_outcome=p_outcome,trial_manual_decided_on=today
      where id=p_member and store_id=p_store;
  else
    update public.marketing_trial_receipts set outcome=p_outcome,decided_on=today
      where user_id=p_member and store_id=p_store;
    update public.users set trial_state=case when p_outcome='enrolled' then 'attended' else p_outcome end,
      trial_attended_on=coalesce(trial_attended_on,today)
      where id=p_member and store_id=p_store and customer_stage='trial' and registration_source='trial_web';
  end if;
  return true;
end $$;
revoke all on function public.marketing_trial_decide(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.marketing_trial_decide(uuid,uuid,text,text) to service_role;
commit;
