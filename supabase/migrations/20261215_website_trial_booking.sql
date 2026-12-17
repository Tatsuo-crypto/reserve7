-- Local implementation only: apply to production only after a separate deployment decision.
-- The same functions power public availability and the atomic application claim.

-- Compatibility with main 583456ce2c82b458467f0341ed1451c6674eed5b.
-- Restore used table locks, while cancellation acquired a reservation row lock
-- before the row guard's advisory lock. Both can create circular waits. All
-- reservation/blocked-time statements now acquire the advisory lock before row
-- locks, and both known RPCs acquire it before their explicit row locks.
-- Validate BOTH RPCs before rewriting either. Only exact upstream bodies from
-- 20261205 recoverable/preserve-training and the strictly reviewed production
-- formatting captured 2026-12-17 are accepted; custom bodies abort. The captured
-- production bodies have identical SQL tokens to the preserve-training source.
-- Matching remains exact; no whitespace/comment normalization runs on live SQL.
DO $trial_restore_compat$
DECLARE
  config record;
  function_oid oid;
  source_body text;
  source_definition text;
  patched_body text;
  source_hash text;
  function_language text;
  is_security_definer boolean;
  return_type oid;
  pending_definitions text[] := ARRAY[]::text[];
BEGIN
  FOR config IN SELECT * FROM (VALUES
    ('restore_cancelled_reservation','public.restore_cancelled_reservation(uuid,text,text)',
      '2d91a87f64d0cf81d288045c50422546','2e5c30ca654aabd34c97bb5b8426d0ee','bead6aa0a85c6e0b198450b6fe5487b9',
      '36c36399063ac224b71eb574682b44af','0ef75192c8140fef77f080af527e0f42','03d8a92dd5f7f1e3d303c8cebeeb7209'),
    ('cancel_reservation_recoverably','public.cancel_reservation_recoverably(uuid,text)',
      'ac9db77acc43a61391c85ed7c61ecc59','1cadfd9e01e10b8a783975d1d2937bc2','0e2123eee4f102719455c5b3385f247b',
      '58f410c387933bd29f278140dab24893','c4c75b9fabbb9d5aeebf29fe52b5f118','4b67882fa554d094167d9b68e4fafadd')
  ) AS known(name,signature,old_hash_one,old_hash_two,old_hash_three,new_hash_one,new_hash_two,new_hash_three)
  LOOP
    function_oid := to_regprocedure(config.signature);
    IF function_oid IS NULL THEN CONTINUE; END IF;
    SELECT p.prosrc,l.lanname,p.prosecdef,p.prorettype INTO source_body,function_language,is_security_definer,return_type
      FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang WHERE p.oid=function_oid;
    IF function_language IS DISTINCT FROM 'plpgsql' OR NOT is_security_definer OR return_type<>'uuid'::regtype THEN
      RAISE EXCEPTION 'Unsupported % attributes: review before applying website trials',config.name;
    END IF;
    source_hash := md5(source_body);
    IF source_hash IN (config.new_hash_one,config.new_hash_two,config.new_hash_three) THEN CONTINUE; END IF;
    IF source_hash NOT IN (config.old_hash_one,config.old_hash_two,config.old_hash_three) THEN
      RAISE EXCEPTION 'Unsupported % definition: review its lock order before applying website trials',config.name;
    END IF;
    patched_body := replace(source_body,E'\nBEGIN\n',E'\nBEGIN\n  PERFORM pg_advisory_xact_lock(79021215,1);\n');
    patched_body := replace(patched_body,E'  LOCK TABLE public.reservations IN SHARE ROW EXCLUSIVE MODE;\n',E'  -- Reservation writers share the advisory lock above.\n');
    patched_body := replace(patched_body,E'    LOCK TABLE public.blocked_times IN SHARE MODE;\n',E'    -- Blocked-time writers share the advisory lock above.\n');
    IF md5(patched_body) NOT IN (config.new_hash_one,config.new_hash_two,config.new_hash_three) THEN
      RAISE EXCEPTION 'Could not safely align reservation RPC locks';
    END IF;
    source_definition := pg_get_functiondef(function_oid);
    -- Preserve function properties, identity, ownership, grants and behaviour.
    pending_definitions := array_append(pending_definitions,replace(source_definition,source_body,patched_body));
  END LOOP;
  FOREACH source_definition IN ARRAY pending_definitions LOOP EXECUTE source_definition; END LOOP;
END;
$trial_restore_compat$;

ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS public_trial_request_key uuid,
  ADD COLUMN IF NOT EXISTS public_trial_payload_hash text,
  ADD COLUMN IF NOT EXISTS public_trial_receipt text;
CREATE UNIQUE INDEX IF NOT EXISTS reservations_public_trial_request_key
  ON public.reservations(public_trial_request_key) WHERE public_trial_request_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.website_trial_trainers (
  store_key text NOT NULL CHECK (store_key IN ('sekimae','musashisakai')),
  trainer_id uuid NOT NULL REFERENCES public.trainers(id) ON DELETE CASCADE,
  priority integer NOT NULL DEFAULT 10,
  PRIMARY KEY(store_key, trainer_id)
);
ALTER TABLE public.website_trial_trainers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.website_trial_trainers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.website_trial_trainers TO service_role;

-- Resolve each approved name once, only when it identifies one active employee
-- of that store. Ambiguous/missing identities remain disabled rather than guessing.
WITH approved(store_key,store_id,surname,priority) AS (VALUES
  ('sekimae','77439c86-679a-409a-8000-2e5297e5c0e8'::uuid,'三井',10),
  ('musashisakai','43296d78-13f3-4061-8d75-d38dfe907a5d'::uuid,'榎本',10),
  ('musashisakai','43296d78-13f3-4061-8d75-d38dfe907a5d'::uuid,'森下',20)
), matched AS (
  SELECT a.store_key,t.id,a.priority,count(*) OVER (PARTITION BY a.store_key,a.surname) AS matches
  FROM approved a JOIN public.trainers t ON t.store_id::text=a.store_id::text AND t.status='active'
  AND regexp_replace(t.full_name,'[[:space:]　]','','g') LIKE a.surname || '%'
)
INSERT INTO public.website_trial_trainers(store_key,trainer_id,priority)
SELECT store_key,id,priority FROM matched WHERE matches=1
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.website_trial_block_overlaps(
  p_block_start timestamptz,p_block_end timestamptz,p_recurrence text,p_recurrence_end date,
  p_start timestamptz,p_end timestamptz
) RETURNS boolean LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
  SELECT (p_block_start < p_end AND p_block_end > p_start) OR (
    p_recurrence IN ('daily','weekly') AND EXISTS (
      SELECT 1 FROM generate_series(
        ((p_start AT TIME ZONE 'Asia/Tokyo')::date
          - greatest(1,ceil(extract(epoch FROM (p_block_end-p_block_start))/86400)::integer))::timestamp,
        ((p_end AT TIME ZONE 'Asia/Tokyo')::date)::timestamp, interval '1 day'
      ) d(work_date)
      WHERE d.work_date::date >= (p_block_start AT TIME ZONE 'Asia/Tokyo')::date
        AND (p_recurrence_end IS NULL OR d.work_date::date <= p_recurrence_end)
        AND (p_recurrence='daily' OR extract(dow FROM d.work_date)=extract(dow FROM p_block_start AT TIME ZONE 'Asia/Tokyo'))
        AND ((d.work_date::date + (p_block_start AT TIME ZONE 'Asia/Tokyo')::time) AT TIME ZONE 'Asia/Tokyo') < p_end
        AND ((d.work_date::date + (p_block_start AT TIME ZONE 'Asia/Tokyo')::time) AT TIME ZONE 'Asia/Tokyo')
              + (p_block_end-p_block_start) > p_start
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.website_trial_candidates(
  p_store text,p_now timestamptz DEFAULT clock_timestamp()
) RETURNS TABLE(work_date date,local_time time,slot_start timestamptz,slot_end timestamptz,
  trainer_id uuid,calendar_id text,priority integer)
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
  WITH config(store_key,store_id) AS (VALUES
    ('sekimae','77439c86-679a-409a-8000-2e5297e5c0e8'::uuid),
    ('musashisakai','43296d78-13f3-4061-8d75-d38dfe907a5d'::uuid)
  ), days AS (
    SELECT (p_now AT TIME ZONE 'Asia/Tokyo')::date + n AS work_date,n AS days_ahead
    FROM generate_series(1,14) n
  ), windows AS (
    SELECT c.store_key,s.id AS store_id,s.calendar_id,d.work_date,tm.local_time,
      ((d.work_date+tm.local_time) AT TIME ZONE 'Asia/Tokyo') AS slot_start,
      ((d.work_date+tm.local_time) AT TIME ZONE 'Asia/Tokyo')+interval '60 minutes' AS slot_end
    FROM config c JOIN public.stores s ON s.id=c.store_id AND s.status='active' AND s.calendar_id IS NOT NULL
    CROSS JOIN days d CROSS JOIN LATERAL unnest(CASE
      WHEN c.store_key='sekimae' AND extract(dow FROM d.work_date)=0 THEN ARRAY[]::time[]
      WHEN c.store_key='sekimae' AND extract(dow FROM d.work_date)=6 THEN ARRAY['10:00','13:00']::time[]
      WHEN c.store_key='sekimae' THEN ARRAY['10:00','13:00','18:00']::time[]
      WHEN extract(dow FROM d.work_date) IN (0,6) THEN ARRAY['10:00','13:00','18:00']::time[]
      ELSE ARRAY['10:00','13:00','16:00']::time[] END) tm(local_time)
    WHERE c.store_key=p_store
      -- Lead time is a candidate rule, never a synthetic reservation/block.
      -- Tomorrow is closed; the following calendar day offers only 13:00.
      -- Store weekdays, shifts, exceptions and busy intervals still apply.
      AND d.days_ahead>=2
      AND (d.days_ahead>2 OR tm.local_time=time '13:00')
  )
  SELECT w.work_date,w.local_time,w.slot_start,w.slot_end,t.id,w.calendar_id,a.priority
  FROM windows w JOIN public.website_trial_trainers a ON a.store_key=w.store_key
    JOIN public.trainers t ON t.id=a.trainer_id AND t.store_id::text=w.store_id::text AND t.status='active'
  WHERE w.slot_start>=p_now
    AND (
      EXISTS (SELECT 1 FROM public.trainer_shifts sh WHERE sh.trainer_id=t.id
        AND sh.start_time<=w.slot_start AND sh.end_time>=w.slot_end)
      OR EXISTS (
        SELECT 1 FROM public.trainer_shift_templates st
        WHERE st.trainer_id=t.id AND st.day_of_week=extract(dow FROM w.work_date)
          AND st.end_time>st.start_time AND st.start_time<=w.local_time
          AND st.end_time >= (w.local_time+interval '60 minutes')::time
          AND NOT EXISTS (
            SELECT 1 FROM public.trainer_shift_template_exceptions ex
            WHERE ex.trainer_id=t.id AND ex.work_date=w.work_date
              AND (ex.template_id IS NULL OR ex.template_id=st.id)
              AND ex.start_time=st.start_time AND ex.end_time=st.end_time
          )
          -- A manual shift overrides the complete overlapping template, matching
          -- Reserve7 attendance/payroll rather than silently adding its old hours.
          AND NOT EXISTS (
            SELECT 1 FROM public.trainer_shifts sh WHERE sh.trainer_id=t.id
              AND sh.start_time<((w.work_date+st.end_time) AT TIME ZONE 'Asia/Tokyo')
              AND sh.end_time>((w.work_date+st.start_time) AT TIME ZONE 'Asia/Tokyo')
          )
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.reservations r WHERE r.start_time<w.slot_end AND r.end_time>w.slot_start
        AND (r.calendar_id=w.calendar_id OR r.trainer_id=t.id)
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.blocked_times b WHERE b.calendar_id=w.calendar_id
        AND public.website_trial_block_overlaps(b.start_time,b.end_time,b.recurrence_type,b.recurrence_end,w.slot_start,w.slot_end)
    );
$$;

CREATE OR REPLACE FUNCTION public.website_trial_availability(
  p_store text,p_now timestamptz DEFAULT clock_timestamp()
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  WITH candidates AS (SELECT * FROM public.website_trial_candidates(p_store,p_now)),
  days AS (
    SELECT work_date,
      ((work_date+time '09:00') AT TIME ZONE 'Asia/Tokyo') AS day_start,
      ((work_date+time '21:00') AT TIME ZONE 'Asia/Tokyo') AS day_end,
      (SELECT s.calendar_id FROM public.stores s WHERE s.status='active' AND s.id=CASE p_store
        WHEN 'sekimae' THEN '77439c86-679a-409a-8000-2e5297e5c0e8'::uuid
        WHEN 'musashisakai' THEN '43296d78-13f3-4061-8d75-d38dfe907a5d'::uuid END) AS calendar_id
    FROM (SELECT (p_now AT TIME ZONE 'Asia/Tokyo')::date+n AS work_date FROM generate_series(1,14) n) dates
  )
  SELECT jsonb_build_object('store',p_store,'timeZone','Asia/Tokyo','durationMinutes',60,
    'startDate',((p_now AT TIME ZONE 'Asia/Tokyo')::date+1)::text,
    'endDate',((p_now AT TIME ZONE 'Asia/Tokyo')::date+14)::text,
    'days',(SELECT jsonb_agg(jsonb_build_object('date',d.work_date::text,
      -- Consultation stays open when only fixed slots or their lead time are unavailable.
      -- Only a store closure covering its complete 09:00–21:00 day disables it.
      'otherTimeAvailable',d.calendar_id IS NOT NULL
        AND NOT (p_store='sekimae' AND extract(dow FROM d.work_date)=0)
        AND NOT EXISTS (
          SELECT 1 FROM public.reservations r WHERE r.calendar_id=d.calendar_id
            AND r.start_time<=d.day_start AND r.end_time>=d.day_end
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.blocked_times b WHERE b.calendar_id=d.calendar_id
            AND b.end_time-b.start_time>=d.day_end-d.day_start
            AND ((b.start_time<=d.day_start AND b.end_time>=d.day_end) OR (
              b.recurrence_type IN ('daily','weekly') AND EXISTS (
                SELECT 1 FROM generate_series(
                  (d.work_date-greatest(1,ceil(extract(epoch FROM (b.end_time-b.start_time))/86400)::integer))::timestamp,
                  d.work_date::timestamp,interval '1 day'
                ) recurrence(work_date)
                WHERE recurrence.work_date::date>=(b.start_time AT TIME ZONE 'Asia/Tokyo')::date
                  AND (b.recurrence_end IS NULL OR recurrence.work_date::date<=b.recurrence_end)
                  AND (b.recurrence_type='daily' OR extract(dow FROM recurrence.work_date)=extract(dow FROM b.start_time AT TIME ZONE 'Asia/Tokyo'))
                  AND ((recurrence.work_date::date+(b.start_time AT TIME ZONE 'Asia/Tokyo')::time) AT TIME ZONE 'Asia/Tokyo')<=d.day_start
                  AND ((recurrence.work_date::date+(b.start_time AT TIME ZONE 'Asia/Tokyo')::time) AT TIME ZONE 'Asia/Tokyo')+(b.end_time-b.start_time)>=d.day_end
              )
            ))
        ),
      'slots',COALESCE((
      SELECT jsonb_agg(jsonb_build_object('time',substr(x.local_time::text,1,5),
        'startTime',to_char(x.slot_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'endTime',to_char(x.slot_end AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY x.local_time)
      FROM (SELECT DISTINCT c.local_time,c.slot_start,c.slot_end FROM candidates c WHERE c.work_date=d.work_date) x
    ),'[]'::jsonb)) ORDER BY d.work_date) FROM days d));
$$;

-- BEFORE ROW is too late to establish a lock order for UPDATE/DELETE: their
-- target row is already locked when that trigger runs. Acquire the shared
-- transaction lock in BEFORE STATEMENT, before any target row is locked.
CREATE OR REPLACE FUNCTION public.website_trial_lock_writer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(79021215,1);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS website_trial_reservation_writer_lock ON public.reservations;
CREATE TRIGGER website_trial_reservation_writer_lock BEFORE INSERT OR UPDATE OR DELETE ON public.reservations
FOR EACH STATEMENT EXECUTE FUNCTION public.website_trial_lock_writer();
DROP TRIGGER IF EXISTS website_trial_blocked_writer_lock ON public.blocked_times;
CREATE TRIGGER website_trial_blocked_writer_lock BEFORE INSERT OR UPDATE OR DELETE ON public.blocked_times
FOR EACH STATEMENT EXECUTE FUNCTION public.website_trial_lock_writer();

CREATE OR REPLACE FUNCTION public.website_trial_guard_reservation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  -- Also acquired by the claim RPC. Lock before the final overlap query, not
  -- merely around an INSERT after an earlier, unlocked application-side check.
  PERFORM pg_advisory_xact_lock(79021215,1);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='UPDATE' AND ROW(NEW.start_time,NEW.end_time,NEW.calendar_id,NEW.trainer_id,NEW.public_trial_request_key)
    IS NOT DISTINCT FROM ROW(OLD.start_time,OLD.end_time,OLD.calendar_id,OLD.trainer_id,OLD.public_trial_request_key)
  THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM public.reservations r WHERE r.id IS DISTINCT FROM NEW.id
      AND r.start_time<NEW.end_time AND r.end_time>NEW.start_time
      AND (r.calendar_id=NEW.calendar_id OR (NEW.trainer_id IS NOT NULL AND r.trainer_id=NEW.trainer_id))
      AND (NEW.public_trial_request_key IS NOT NULL OR r.public_trial_request_key IS NOT NULL)
  ) THEN
    RAISE EXCEPTION USING ERRCODE='23P01', MESSAGE='Website trial booking overlaps an existing appointment';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS website_trial_reservation_guard ON public.reservations;
CREATE TRIGGER website_trial_reservation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.reservations
FOR EACH ROW EXECUTE FUNCTION public.website_trial_guard_reservation();

CREATE OR REPLACE FUNCTION public.website_trial_guard_blocked_time()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(79021215,1);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM public.reservations r
    WHERE r.public_trial_request_key IS NOT NULL AND r.calendar_id=NEW.calendar_id
      AND public.website_trial_block_overlaps(NEW.start_time,NEW.end_time,NEW.recurrence_type,NEW.recurrence_end,r.start_time,r.end_time)
  ) THEN
    RAISE EXCEPTION USING ERRCODE='23P01', MESSAGE='Blocked time overlaps a website trial application';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS website_trial_blocked_guard ON public.blocked_times;
CREATE TRIGGER website_trial_blocked_guard BEFORE INSERT OR UPDATE OR DELETE ON public.blocked_times
FOR EACH ROW EXECUTE FUNCTION public.website_trial_guard_blocked_time();

CREATE OR REPLACE FUNCTION public.website_trial_claim(
  p_store text,p_request_key uuid,p_date text,p_time text,p_applicant jsonb,p_payload_hash text,
  p_now timestamptz DEFAULT clock_timestamp()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  existing public.reservations%ROWTYPE;
  chosen record;
  created_id uuid;
  receipt text;
BEGIN
  PERFORM pg_advisory_xact_lock(79021215,1);
  IF p_store NOT IN ('sekimae','musashisakai') OR p_request_key IS NULL
    OR p_payload_hash !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_applicant) IS DISTINCT FROM 'object'
    OR length(trim(COALESCE(p_applicant->>'name','')))=0
    OR length(COALESCE(p_applicant->>'name',''))>100
    OR length(COALESCE(p_applicant->>'email',''))>254
    OR COALESCE(p_applicant->>'email','') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    OR length(COALESCE(p_applicant->>'phone',''))>40
    OR length(COALESCE(p_applicant->>'course',''))>100
    OR length(COALESCE(p_applicant->>'concern',''))>3000
  THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid trial application'; END IF;

  -- Retry lookup intentionally precedes expiry/availability checks: an accepted
  -- application is retained if sending the existing website email later fails.
  SELECT * INTO existing FROM public.reservations r WHERE r.public_trial_request_key=p_request_key;
  IF FOUND THEN
    IF existing.public_trial_payload_hash IS DISTINCT FROM p_payload_hash THEN
      RETURN jsonb_build_object('success',false,'code','REQUEST_KEY_REUSED','error','受付内容が変わっています。画面を再読み込みしてください。');
    END IF;
    RETURN jsonb_build_object('success',true,'reservationId',existing.id,'requestId',existing.public_trial_receipt,'replayed',true);
  END IF;

  IF p_date !~ '^\d{4}-\d{2}-\d{2}$' OR p_time !~ '^\d{2}:\d{2}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid trial date';
  END IF;
  SELECT * INTO chosen FROM public.website_trial_candidates(p_store,p_now) c
    WHERE c.work_date=p_date::date AND c.local_time=p_time::time
    ORDER BY c.priority,c.trainer_id LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','SLOT_UNAVAILABLE',
      'error','選択した時間は受付できなくなりました。別の時間をお選びください。',
      'availability',public.website_trial_availability(p_store,p_now));
  END IF;

  receipt := 'TJ-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
  INSERT INTO public.reservations(client_id,title,start_time,end_time,calendar_id,trainer_id,notes,
    public_trial_request_key,public_trial_payload_hash,public_trial_receipt,
    calendar_sync_status,calendar_sync_action)
  VALUES(NULL,'体験申込（日時調整中）',chosen.slot_start,chosen.slot_end,chosen.calendar_id,chosen.trainer_id,
    concat('【ホームページ体験申込／メールで日時確定】',E'\n受付番号：',receipt,
      E'\nお名前：',p_applicant->>'name',E'\nメール：',p_applicant->>'email',
      E'\n電話：',COALESCE(p_applicant->>'phone',''),E'\n希望コース：',COALESCE(p_applicant->>'course',''),
      E'\nご相談：',COALESCE(p_applicant->>'concern','')),
    p_request_key,p_payload_hash,receipt,'pending','create') RETURNING id INTO created_id;
  RETURN jsonb_build_object('success',true,'reservationId',created_id,'requestId',receipt,'replayed',false);
END;
$$;

REVOKE ALL ON FUNCTION public.website_trial_block_overlaps(timestamptz,timestamptz,text,date,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.website_trial_candidates(text,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.website_trial_availability(text,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.website_trial_claim(text,uuid,text,text,jsonb,text,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.website_trial_guard_reservation() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.website_trial_guard_blocked_time() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.website_trial_lock_writer() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.website_trial_availability(text,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.website_trial_claim(text,uuid,text,text,jsonb,text,timestamptz) TO service_role;
