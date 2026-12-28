-- Isolated, temporary fixtures. Run as a single DO statement with the new migrations.
-- The inner block always rolls back. No API calls, external calendars, mail or payments.
do $verify$
declare
  shop text;
  today date := (now() at time zone 'Asia/Tokyo')::date;
  receipt_no text;
  item jsonb;
  sid uuid;
  uid uuid;
  rid uuid;
  cal text;
  slot timestamptz;
  src text;
  trial jsonb;
  base integer;
  post integer;
  criteria jsonb;
  label text := 'パーソナル 月4回（10%引き）';
  first_day date;
begin
  perform set_config('lock_timeout','2s',true);
  foreach shop in array array['sekimae','musashisakai'] loop
    receipt_no := (case shop when 'sekimae' then 'SK-' else 'MS-' end)
      || to_char(today,'YYYYMMDD') || '-' || upper(left(gen_random_uuid()::text,8));
    src := case shop when 'sekimae' then 'maps' else 'ads' end;
    item := jsonb_build_object('name','検証用 見本','store',shop,'date',today,'receipt',receipt_no,'source',src);
    criteria := jsonb_build_object('date',today,'store',shop,'source',src,'status','enrolled',
                                  'discovery','Googleマップ','reason','通いやすさ');
    begin
      if exists (select from public.marketing_trial_receipts where receipt=receipt_no)
      then raise exception 'Fixture ID in use'; end if;
      select coalesce(sum((v->>'count')::int),0) into base
        from jsonb_array_elements(public.marketing_trial_summary()->'rows') v where v @> criteria;
      perform public.marketing_trial_receive(item);
      perform public.marketing_trial_receive(item);
      select m.store_id,m.user_id,s.calendar_id into strict sid,uid,cal
        from public.marketing_trial_receipts m join public.stores s on s.id=m.store_id
        where m.receipt=receipt_no and m.store=shop;
      if uid is null or not exists(select from public.users where id=uid and plan='未契約'
          and customer_stage='trial' and not push_notification_enabled and not online_reminder_enabled)
        then raise exception 'Intake failed for %',shop; end if;
      slot := ((today+2)+time '11:15') at time zone 'Asia/Tokyo';
      insert into public.reservations(title,calendar_id,start_time,end_time,trial_user_id,public_trial_receipt,calendar_sync_status)
        values ('体験 検証用 見本',cal,slot,slot+interval '1 hour',uid,receipt_no,'skipped') returning id into rid;
      trial := public.trial_dates_for_store(sid,uid)->0;
      if (trial->>'reservationId')::uuid is distinct from rid or trial->>'trialTime' is distinct from '11:15'
        then raise exception 'Booking failed for %',shop; end if;
      update public.reservations set start_time=slot+interval '25 hours',end_time=slot+interval '26 hours' where id=rid;
      trial := public.trial_dates_for_store(sid,uid)->0;
      if (trial->>'trialDate')::date is distinct from today+3 or trial->>'trialTime' is distinct from '12:15'
        then raise exception 'Reschedule failed for %',shop; end if;
      insert into public.lifestyle_settings(user_id,habit_targets) values
        (uid,'{"counseling_profile":{"route":"Googleマップ","gymReason":"通いやすさ"}}'::jsonb)
        on conflict (user_id) do update set habit_targets=excluded.habit_targets;
      perform public.marketing_trial_decide(uid,sid,'enrolled',null);
      if not (public.trial_member_roster(sid)->'enrolled' @> jsonb_build_array(uid))
        or exists (select from jsonb_array_elements(public.trial_dates_for_store(sid)) t where t->>'memberId'=uid::text)
        then raise exception 'Member list failed for %',shop; end if;
      select coalesce(sum((v->>'count')::int),0) into post
        from jsonb_array_elements(public.marketing_trial_summary()->'rows') v where v @> criteria;
      if post<>base+1 then raise exception 'Conversion failed for %',shop; end if;
      select min(start_date) into first_day from public.membership_history where user_id=uid;
      perform public.save_member_contract(uid,coalesce(first_day,today),null,'active',label,19801,null,'rollback-check',null,'{}'::jsonb);
      if not exists(select from public.users where id=uid and plan=label and monthly_fee=19801)
        or exists(select from public.sales where user_id=uid)
        then raise exception 'Manual plan failed for %',shop; end if;
      select coalesce(sum((v->>'count')::int),0) into post
        from jsonb_array_elements(public.marketing_trial_summary()->'rows') v where v @> criteria;
      if post<>base+1 then raise exception 'Duplicated conversion for %',shop; end if;
      raise exception using errcode='P9971',message='Rollback verified fixture';
    exception when sqlstate 'P9971' then null;
    end;
    if exists (select from public.users where id=uid)
      or exists (select from public.reservations where id=rid)
      or exists (select from public.marketing_trial_receipts where receipt=receipt_no)
      or exists (select from public.membership_history where user_id=uid)
      or exists (select from public.lifestyle_settings where user_id=uid)
      then raise exception 'Rollback check failed for %',shop; end if;
  end loop;
end $verify$;
