-- Form delivery and its staff decision. No mail, reservations or payment instructions.
alter table public.marketing_trial_receipts
  add column outcome text check (outcome in ('enrolled','considering','declined')),
  add column decided_on date,
  add constraint trial_decision_consistent check ((outcome is null) = (decided_on is null));

-- This RPC accepts only a server-authenticated form delivery. The receipt, not a person's
-- name, identifies retries. The existing verified mail ledger has the same unique key.
create function public.marketing_trial_receive(p_item jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  m public.marketing_trial_receipts%rowtype;
  sid uuid;
  uid uuid;
  d date;
  nm text;
  jst date:=(now() at time zone 'Asia/Tokyo')::date;
begin
  sid:=case p_item->>'store'
    when 'sekimae' then '77439c86-679a-409a-8000-2e5297e5c0e8'::uuid
    when 'musashisakai' then '43296d78-13f3-4061-8d75-d38dfe907a5d'::uuid end;
  if sid is null or not exists(select 1 from public.stores where id=sid) then raise exception 'invalid store'; end if;
  if p_item=jsonb_build_object('store',p_item->>'store','probe',true) then return true; end if;
  if jsonb_typeof(p_item) is distinct from 'object'
    or not (p_item ?& array['receipt','date','store','source','name'])
    or exists(select 1 from jsonb_each(p_item) e where jsonb_typeof(e.value)<>'string'
      or e.key not in ('receipt','date','store','source','name'))
    or p_item->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or p_item->>'receipt' !~ '^(TJ-[a-zA-Z0-9]{16}|(SK|MS)-[0-9]{8}-[a-zA-Z0-9]{8})$'
  then raise exception 'invalid receipt'; end if;
  d:=(p_item->>'date')::date;
  nm:=trim(p_item->>'name');
  if d>jst or d<date '2026-12-26' or nm ~* '(テスト|test|架空|動作確認|@|[<>])'
    or regexp_replace(normalize(nm,NFKC),'[[:space:]　]+','','g')=''
    or (left(p_item->>'receipt',3)<>'TJ-' and substring(p_item->>'receipt',4,8)<>to_char(d,'YYYYMMDD'))
  then raise exception 'invalid application'; end if;

  perform pg_advisory_xact_lock(7122701);
  insert into public.marketing_trial_receipts(receipt,store,store_id,applied_on,applicant,source)
  values (p_item->>'receipt',p_item->>'store',sid,d,nm,p_item->>'source')
  on conflict(receipt) do nothing;
  select * into strict m from public.marketing_trial_receipts where receipt=p_item->>'receipt' for update;
  if (m.store_id,m.applied_on,m.applicant,m.source) is distinct from (sid,d,nm,p_item->>'source')
    then raise exception 'receipt conflict'; end if;
  if m.linked_at is not null then return true; end if;
  -- Never merge strangers with the same name or re-create a deleted profile.
  insert into public.users(full_name,email,password_hash,role,status,plan,monthly_fee,store_id,
    customer_stage,trial_applied_on,registration_source,online_reminder_enabled,push_notification_enabled)
    values(nm,'no-email-'||gen_random_uuid()::text||'@example.com','','CLIENT','active','未契約',0,
      sid,'trial',d,'trial_web',false,false) returning id into uid;
  insert into public.trial_registration_receipts(source_key,user_id,applied_on)
    values('website:'||m.receipt,uid,d);
  update public.marketing_trial_receipts set user_id=uid,linked_at=now() where id=m.id;
  return true;
end $$;

-- Keep the counseling result independent of the paid membership contract.
create function public.marketing_trial_decide(p_member uuid,p_store uuid,p_outcome text,p_previous text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  m public.marketing_trial_receipts%rowtype;
  today date:=(now() at time zone 'Asia/Tokyo')::date;
begin
  if p_outcome is null or p_outcome not in ('enrolled','considering','declined') then raise exception 'invalid outcome'; end if;
  select * into strict m from public.marketing_trial_receipts where user_id=p_member and store_id=p_store for update;
  perform 1 from public.users where id=p_member and store_id=p_store and role in ('MEMBER','CLIENT') for update;
  if not found then raise exception 'profile unavailable'; end if;
  if m.outcome=p_outcome then return true; end if;
  if m.outcome is distinct from p_previous then raise exception 'decision changed'; end if;
  if p_outcome<>'enrolled' and exists (
    select 1 from public.membership_history where user_id=p_member and store_id=p_store
      and isfinite(start_date) and start_date<=today
      and normalize(plan,NFKC) ~ '(月[0-9]+|ダイエット|コース|オンライン)'
      and normalize(plan,NFKC) !~ '^(体験|未契約|休会|退会)'
      and (start_date>=m.applied_on or
       (start_date=date_trunc('month',m.applied_on)::date and (created_at at time zone 'Asia/Tokyo')::date>=m.applied_on))
  ) then raise exception 'already enrolled'; end if;
  update public.marketing_trial_receipts set outcome=p_outcome,decided_on=today where id=m.id;
  update public.users set trial_state=case when p_outcome='enrolled' then 'attended' else p_outcome end,
    trial_attended_on=coalesce(trial_attended_on,today)
    where id=p_member and customer_stage='trial' and registration_source='trial_web';
  return true;
end $$;

create function public.marketing_trial_people(p_store uuid,p_member uuid default null) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('memberId',m.user_id,'date',m.applied_on,
    'receipt',m.receipt,'name',u.full_name,'outcome',m.outcome) order by m.applied_on desc,m.linked_at desc),'[]'::jsonb)
  from public.marketing_trial_receipts m join public.users u on u.id=m.user_id and u.store_id=m.store_id
  where m.store_id=p_store and u.role in ('MEMBER','CLIENT') and (m.user_id=p_member or
    (p_member is null and coalesce(u.plan,'未契約')='未契約' and m.outcome is distinct from 'declined'))
$$;

revoke all on function public.marketing_trial_receive(jsonb), public.marketing_trial_decide(uuid,uuid,text,text),
  public.marketing_trial_people(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_trial_receive(jsonb), public.marketing_trial_decide(uuid,uuid,text,text),
  public.marketing_trial_people(uuid,uuid) to service_role;

create or replace function public.marketing_trial_results(p_through date)
returns jsonb language sql stable security definer set search_path='' as $$
  with reports as (
    select m.id,m.receipt,m.applied_on,m.store,m.source,
      case when m.decided_on<=p_through then m.outcome end as decision, m.decided_on,
      l.habit_targets#>>'{counseling_profile,route}' as route,
      l.habit_targets#>>'{counseling_profile,gymReason}' as reason,
      h.started
    from public.marketing_trial_receipts m
    left join public.lifestyle_settings l on l.user_id=m.user_id
    left join lateral (
      select min(start_date) as started from public.membership_history
      where user_id=m.user_id and store_id=m.store_id and isfinite(start_date)
        and normalize(plan,NFKC) ~ '(月[0-9]+|ダイエット|コース|オンライン)'
        and normalize(plan,NFKC) !~ '^(体験|未契約|休会|退会)'
        and (start_date >= m.applied_on or
          (start_date=date_trunc('month',m.applied_on)::date and (created_at at time zone 'Asia/Tokyo')::date>=m.applied_on))
    ) h on true
    where m.applied_on <= p_through and p_through <= (now() at time zone 'Asia/Tokyo')::date
  )
  select jsonb_build_object('schemaVersion',2,'environment','production','checkedAt',now(),
    'intakes',coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'receiptId',id,'receiptNumber',receipt,'date',applied_on,'store',store,'source',source,
      'discovery',case when route in ('Google検索','Googleマップ','Instagram','知人の紹介','通りがかり','チラシ','その他') then route
                       when route='紹介' then '知人の紹介' when route='ホームページ' then 'その他' end,
      'reason',case when reason in ('通いやすさ','料金','口コミ・評判','紹介','予約の取りやすさ','初心者でも安心','その他') then reason end,
      'statusSource','reserve7_enrollment','status',case when started<=p_through or decision='enrolled' then 'enrolled' else 'pending' end,
      'planScheduled',coalesce(started>p_through,false) and decision is distinct from 'enrolled',
      'enrolledOn',case when started<=p_through then started when decision='enrolled' then decided_on end
    )) order by applied_on,receipt),'[]'::jsonb))
  from reports
$$;
create or replace function public.marketing_trial_summary() returns jsonb
language sql stable security definer set search_path='' as $$
  with totals as (
    select r->>'date' as day, r->>'store' as store,r->>'source' as source,
      r->>'discovery' as discovery,r->>'reason' as reason,
      case when r->>'status'='enrolled' then 'enrolled'
        when m.outcome in ('considering','declined') then m.outcome
        when r->>'planScheduled'='true' then 'scheduled' else 'pending' end as status,count(*) as n
    from jsonb_array_elements(public.marketing_trial_results((now() at time zone 'Asia/Tokyo')::date)->'intakes') r
    join public.marketing_trial_receipts m on m.id=(r->>'receiptId')::uuid
    group by 1,2,3,4,5,6
  )
  select jsonb_build_object('through',(now() at time zone 'Asia/Tokyo')::date,
     'rows',coalesce(jsonb_agg(jsonb_build_object('date',day,'store',store,'source',source,'discovery',discovery,'reason',reason,'status',status,'count',n)
     order by day,store),'[]'::jsonb)) from totals
$$;
