-- Only for an empty, schema-only fixture in the local test container. Run in a rollback transaction.
do $checks$
declare
  s uuid:='77439c86-679a-409a-8000-2e5297e5c0e8';
  m uuid:='43296d78-13f3-4061-8d75-d38dfe907a5d';
  sid uuid;
  mid uuid;
  pack jsonb:='[{"receipt":"SK-20261226-00000001","date":"2026-12-26","store":"sekimae","name":"見本 春","source":"maps"},{"receipt":"MS-20261226-00000002","date":"2026-12-26","store":"musashisakai","name":"見本 夏","source":"ads"}]';
  d date:='2026-12-26';
  viewdata jsonb;
begin
  if current_database()<>'reserve7_acquisition_1227' or exists(select 1 from public.users) then raise exception 'local fixture only'; end if;
  insert into public.stores(id,name,calendar_id) values(s,'関前','S'),(m,'武蔵境','M');
  assert public.marketing_trial_import(pack,d)=2;
  assert public.marketing_trial_import(pack,d)=0;
  assert jsonb_array_length(public.marketing_trial_options(m)->'receipts')=1;
  assert public.marketing_trial_options(s)#>>'{receipts,0,name}'='見本 春';
  begin
    perform public.marketing_trial_attach('MS-20261226-00000002',s,null,'見本 夏');
    raise exception 'invalid store accepted';
  exception when no_data_found then null; end;
  sid:=public.marketing_trial_attach('SK-20261226-00000001',s,null,'見本 春');
  assert jsonb_array_length(public.marketing_trial_options(s)->'receipts')=0;
  begin
    perform public.marketing_trial_attach('SK-20261226-00000001',s,null,'見本 春');
    raise exception 'double accepted';
  exception when raise_exception then if sqlerrm<>'already linked' then raise; end if; end;
  insert into public.users(full_name,email,password_hash,role,status,plan,monthly_fee,store_id)
    values('見本　夏','sample@example.invalid','','CLIENT','active',null,0,m) returning id into mid;
  assert jsonb_array_length(public.marketing_trial_options(m,mid)->'receipts')=1;
  assert public.marketing_trial_attach('MS-20261226-00000002',m,mid,null)=mid;
  assert public.marketing_trial_attach('MS-20261226-00000002',m,mid,null)=mid;
  assert (select count(*) from public.users)=2;
  assert (select count(*) from public.reservations)=0;
  insert into public.lifestyle_settings values
    (sid,'{"counseling_profile":{"route":"紹介","gymReason":"通いやすさ","memo":"private-note"}}'),
    (mid,'{"counseling_profile":{"route":"Google検索","gymReason":"料金"}}');
  viewdata:=public.marketing_trial_results(d);
  assert jsonb_array_length(viewdata->'intakes')=2 and viewdata::text not like '%見本%' and viewdata::text not like '%private-note%';
  assert (select count(*) from jsonb_array_elements(viewdata->'intakes') el where el->>'status'='pending')=2;
  perform public.save_member_contract(mid,'2027-01-01',null,'active','月4回',26400,m);
  assert public.marketing_trial_results(d)#>>'{intakes,0,planScheduled}'='true';
  perform public.save_member_contract(sid,d,null,'active','月4回',26400,s);
  perform public.save_member_contract(mid,d,null,'active','月4回',26400,m);
  viewdata:=public.marketing_trial_summary();
  assert (select count(*) from jsonb_array_elements(viewdata->'rows') el where el->>'status'='enrolled')=2;
  assert viewdata::text not like '%receipt%' and viewdata::text not like '%見本%' and viewdata::text not like '%private-note%';
  assert (select count(*) from public.reservations)=0;
  assert not has_function_privilege('anon','public.marketing_trial_summary()','execute');
  assert not has_function_privilege('authenticated','public.marketing_trial_attach(text,uuid,uuid,text)','execute');
  assert not has_table_privilege('authenticated','public.marketing_trial_receipts','select');
  raise notice 'PASS %',viewdata;
end $checks$;
select public.marketing_trial_results('2026-12-26');
