-- Verified form receipts. Isolated from booking, mail, billing and the previous snapshot.
create table public.marketing_trial_receipts (
  id uuid primary key default gen_random_uuid(),
  receipt text not null unique,
  store text not null check (store in ('sekimae','musashisakai')),
  store_id uuid not null references public.stores(id),
  applied_on date not null check(applied_on >= date '2026-12-26'),
  applicant text not null check(length(trim(applicant)) between 1 and 100 and applicant !~ '[[:cntrl:]]'),
  source text not null check(source in ('unknown','googleOrganic','search','maps','direct','ads','referral','other')),
  user_id uuid unique references public.users(id) on delete set null,
  linked_at timestamptz,
  check ((store='sekimae' and receipt ~ '^(TJ-[a-zA-Z0-9]{16}|SK-[0-9]{8}-[a-zA-Z0-9]{8}|S-[0-9]{3,})$') or
         (store='musashisakai' and receipt ~ '^(MS-[0-9]{8}-[a-zA-Z0-9]{8}|M-[0-9]{3,})$'))
);
create index marketing_trial_store_date on public.marketing_trial_receipts(store_id,applied_on);
create table public.marketing_trial_coverage (
  singleton boolean primary key default true check(singleton),
  through_date date not null
);
alter table public.marketing_trial_receipts enable row level security;
alter table public.marketing_trial_coverage enable row level security;
revoke all on public.marketing_trial_receipts,public.marketing_trial_coverage from public,anon,authenticated,service_role;

-- Import only from the trusted daily mail reconciliation. No user is created on import.
create function public.marketing_trial_import(p_items jsonb, p_through date) returns integer
language plpgsql security definer set search_path='' as $$
declare
  r jsonb;
  oldrow public.marketing_trial_receipts%rowtype;
  sid uuid;
  n integer := 0;
begin
  if p_through is null or p_through < date '2026-12-26' or p_through >= (now() at time zone 'Asia/Tokyo')::date
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>500 then raise exception 'invalid import'; end if;
  perform pg_advisory_xact_lock(7122701);
  if exists(select 1 from public.marketing_trial_coverage where through_date>p_through) then raise exception 'stale coverage'; end if;
  for r in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(r) is distinct from 'object' or not (r ?& array['receipt','date','store','source','name'])
      or exists(select 1 from jsonb_each(r) e where jsonb_typeof(e.value)<>'string' or e.key not in ('receipt','date','store','source','name'))
      or (r->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (r->>'date')::date>p_through
      or (r->>'name') ~* '(テスト|test|架空|動作確認|@)' then raise exception 'invalid receipt'; end if;
    sid := case r->>'store' when 'sekimae' then '77439c86-679a-409a-8000-2e5297e5c0e8'::uuid
      when 'musashisakai' then '43296d78-13f3-4061-8d75-d38dfe907a5d'::uuid end;
    insert into public.marketing_trial_receipts(receipt,store,store_id,applied_on,applicant,source)
    values (r->>'receipt',r->>'store',sid,(r->>'date')::date,trim(r->>'name'),r->>'source')
    on conflict (receipt) do nothing;
    if found then n:=n+1;
    else
      select * into strict oldrow from public.marketing_trial_receipts where receipt=r->>'receipt';
      if (oldrow.store_id,oldrow.applied_on,oldrow.applicant,oldrow.source) is distinct from
         (sid,(r->>'date')::date,trim(r->>'name'),r->>'source') then raise exception 'receipt conflict'; end if;
    end if;
  end loop;
  insert into public.marketing_trial_coverage(singleton,through_date) values(true,p_through)
  on conflict (singleton) do update set through_date=excluded.through_date;
  return n;
end $$;

-- Only an administrator in the selected store can see or choose an application.
create function public.marketing_trial_options(p_store uuid, p_member uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'linked',exists(select 1 from public.marketing_trial_receipts where store_id=p_store and user_id=p_member),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('receipt',m.receipt,'name',m.applicant,'date',m.applied_on)
      order by m.applied_on desc,m.receipt) from public.marketing_trial_receipts m
      where m.store_id=p_store and m.user_id is null and m.linked_at is null and
      (p_member is null or exists(select 1 from public.users u where u.id=p_member and u.store_id=p_store
        and u.role in ('MEMBER','CLIENT') and
        regexp_replace(normalize(u.full_name,NFKC),'[[:space:]　]+','','g')=regexp_replace(normalize(m.applicant,NFKC),'[[:space:]　]+','','g')))), '[]'::jsonb)
  )
$$;

-- An explicit receipt selection is required. No auto-match by name.
create function public.marketing_trial_attach(p_receipt text, p_store uuid, p_member uuid, p_name text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  m public.marketing_trial_receipts%rowtype;
  v_name text;
  uid uuid := p_member;
begin
  select * into strict m from public.marketing_trial_receipts where receipt=p_receipt and store_id=p_store for update;
  if m.linked_at is not null then
    if m.user_id=p_member then return p_member; end if;
    raise exception 'already linked';
  end if;
  v_name:=regexp_replace(normalize(m.applicant,NFKC),'[[:space:]　]+','','g');
  if v_name='' then raise exception 'missing applicant'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text||v_name,0));
  if uid is null then
    if trim(p_name) is distinct from m.applicant or exists (
      select 1 from public.users where store_id=p_store and role not in ('ADMIN','TRAINER')
        and regexp_replace(normalize(full_name,NFKC),'[[:space:]　]+','','g')=v_name
    ) then raise exception 'check existing profile'; end if;
    -- Same empty contract as the regular admin new-member form. Never create a paid plan.
    insert into public.users(full_name,email,password_hash,store_id,role,status,plan,monthly_fee,
      online_reminder_enabled,push_notification_enabled,trial_applied_on,registration_source)
    values (m.applicant,'no-email-'||gen_random_uuid()::text||'@example.com','',p_store,'CLIENT','active',null,0,
      true,false,m.applied_on,'trial_mail') returning id into uid;
  else
    perform 1 from public.users where id=uid and store_id=p_store and role in ('CLIENT','MEMBER') and
      regexp_replace(normalize(full_name,NFKC),'[[:space:]　]+','','g')=v_name for update;
    if not found then raise exception 'check receipt and profile'; end if;
  end if;
  update public.marketing_trial_receipts set user_id=uid,linked_at=now() where id=m.id;
  return uid;
end $$;

-- Read only fixed answers. A prior contract or a future plan is not a new enrollment.
create function public.marketing_trial_results(p_through date)
returns jsonb language sql stable security definer set search_path='' as $$
  with reports as (
    select m.id,m.receipt,m.applied_on,m.store,m.source,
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
      'statusSource','reserve7_enrollment','status',case when started<=p_through then 'enrolled' else 'pending' end,
      'planScheduled',coalesce(started>p_through,false),
      'enrolledOn',case when started<=p_through then started end
    )) order by applied_on,receipt),'[]'::jsonb))
  from reports
$$;
create function public.marketing_trial_summary() returns jsonb
language sql stable security definer set search_path='' as $$
  with totals as (
    select r->>'date' as day, r->>'store' as store,r->>'source' as source,
      r->>'discovery' as discovery,r->>'reason' as reason,
      case when r->>'planScheduled'='true' then 'scheduled' else r->>'status' end as status,count(*) as n
    from jsonb_array_elements(public.marketing_trial_results((now() at time zone 'Asia/Tokyo')::date)->'intakes') r
    group by 1,2,3,4,5,6
  )
  select jsonb_build_object('through',coalesce((select through_date from public.marketing_trial_coverage), date '2026-12-25'),
     'rows',coalesce(jsonb_agg(jsonb_build_object('date',day,'store',store,'source',source,'discovery',discovery,'reason',reason,'status',status,'count',n)
     order by day,store),'[]'::jsonb)) from totals
$$;

revoke all on function public.marketing_trial_import(jsonb,date), public.marketing_trial_results(date),
  public.marketing_trial_options(uuid,uuid),public.marketing_trial_attach(text,uuid,uuid,text),public.marketing_trial_summary()
  from public,anon,authenticated,service_role;
grant execute on function public.marketing_trial_options(uuid,uuid),public.marketing_trial_attach(text,uuid,uuid,text),
  public.marketing_trial_summary() to service_role;
