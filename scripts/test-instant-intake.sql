-- Isolated schema fixture only. Always ROLLBACK in the calling session.
do $test$
declare
  day date:=(now() at time zone 'Asia/Tokyo')::date;
  s uuid:='77439c86-679a-409a-8000-2e5297e5c0e8';
  m uuid:='43296d78-13f3-4061-8d75-d38dfe907a5d';
  a jsonb:=jsonb_build_object('name','見本 春','store','sekimae','date',day-1,'receipt','SK-'||to_char(day-1,'YYYYMMDD')||'-000000B1','source','maps');
  b jsonb:=jsonb_build_object('name','見本 夏','store','musashisakai','date',day,'receipt','MS-'||to_char(day,'YYYYMMDD')||'-000000B2','source','ads');
  t jsonb:=jsonb_build_object('name','見本 秋','store','sekimae','date',day,'receipt','TJ-0123456789ABCDEF','source','unknown');
  uid uuid;
  mid uuid;
  r jsonb;
begin
  if current_database()<>'reserve7_acquisition_1227' or exists(select 1 from public.users) then raise exception 'local only'; end if;
  insert into public.stores(id,name,calendar_id) values(s,'関前','S'),(m,'武蔵境','M');
  assert public.marketing_trial_receive('{"probe":true,"store":"sekimae"}');
  assert public.marketing_trial_receive('{"probe":true,"store":"musashisakai"}');
  assert not exists (select 1 from public.users);
  assert public.marketing_trial_receive(a);
  assert public.marketing_trial_receive(a);
  assert public.marketing_trial_import(jsonb_build_array(a),day-1)=0;
  assert public.marketing_trial_receive(b);
  assert public.marketing_trial_receive(t);
  assert public.marketing_trial_receive(b);
  assert (select count(*)=3 from public.users where plan='未契約' and customer_stage='trial' and monthly_fee=0);
  assert (select count(*)=3 from public.marketing_trial_receipts);
  assert (select count(*)=3 from public.trial_registration_receipts);
  assert jsonb_array_length(public.marketing_trial_people(s))=2;
  assert jsonb_array_length(public.marketing_trial_people(m))=1;
  select user_id into strict uid from public.marketing_trial_receipts where receipt=a->>'receipt';
  select user_id into strict mid from public.marketing_trial_receipts where receipt=b->>'receipt';
  assert jsonb_array_length(public.marketing_trial_people(m,uid))=0;
  assert (public.marketing_trial_summary()->>'through')::date=day;
  begin
    perform public.marketing_trial_receive(a||'{"name":"別の人"}'::jsonb);
    raise exception 'conflict accepted';
  exception when raise_exception then if sqlerrm<>'receipt conflict' then raise; end if; end;
  begin
    perform public.marketing_trial_decide(mid,s,'enrolled',null);
    raise exception 'wrong store accepted';
  exception when no_data_found then null; end;
  insert into public.lifestyle_settings(user_id,habit_targets) values
    (uid,'{"counseling_profile":{"route":"Googleマップ","gymReason":"通いやすさ","memo":"private-note"}}'),
    (mid,'{"counseling_profile":{"route":"紹介","gymReason":"料金"}}');
  assert public.marketing_trial_decide(uid,s,'enrolled',null);
  assert public.marketing_trial_decide(mid,m,'considering',null);
  assert public.marketing_trial_decide(mid,m,'declined','considering');
  r:=public.marketing_trial_summary();
  assert exists(select 1 from jsonb_array_elements(r->'rows') elem where elem @> '{"status":"enrolled","source":"maps","discovery":"Googleマップ","reason":"通いやすさ","store":"sekimae","count":1}');
  assert exists(select 1 from jsonb_array_elements(r->'rows') elem where elem @> '{"status":"declined","source":"ads","discovery":"知人の紹介","reason":"料金","store":"musashisakai","count":1}');
  begin
    perform public.marketing_trial_decide(mid,m,'enrolled',null);
    raise exception 'stale decision accepted';
  exception when raise_exception then if sqlerrm<>'decision changed' then raise; end if; end;
  assert public.marketing_trial_decide(mid,m,'enrolled','declined');
  assert public.marketing_trial_receive(b);
  r:=public.marketing_trial_summary();
  assert (select count(*)=2 from jsonb_array_elements(r->'rows') elem where elem->>'status'='enrolled');
  assert r::text not like '%見本%' and r::text not like '%private-note%' and r::text not like '%receipt%';
  assert (select count(*)=0 from public.reservations);
  assert (select count(*)=0 from public.membership_history where monthly_fee>0);
  assert not has_function_privilege('anon','public.marketing_trial_receive(jsonb)','execute');
  assert not has_function_privilege('authenticated','public.marketing_trial_people(uuid,uuid)','execute');
  assert not has_function_privilege('authenticated','public.marketing_trial_decide(uuid,uuid,text,text)','execute');
  raise notice 'PASS: both stores, retry, replay, stale updates, counseling, outcomes, no bills or reservations';
end $test$;
