BEGIN;
-- Cancelled reservations are kept separately so existing calendars, usage counts,
-- reminders and availability queries continue to include active bookings only.
CREATE TABLE IF NOT EXISTS public.reservation_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid NOT NULL UNIQUE,
  calendar_id text NOT NULL,
  snapshot jsonb NOT NULL,
  reminder_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  cancelled_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by text NOT NULL,
  restored_at timestamptz,
  restored_by text,
  restored_reservation_id uuid
);
ALTER TABLE public.reservation_cancellations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reservation_cancellations FROM anon, authenticated;
GRANT ALL ON public.reservation_cancellations TO service_role;
CREATE INDEX IF NOT EXISTS reservation_cancellations_calendar_date
  ON public.reservation_cancellations(calendar_id, cancelled_at DESC);

CREATE OR REPLACE FUNCTION public.cancel_reservation_recoverably(p_id uuid, p_actor text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.reservations%ROWTYPE; archive_id uuid;
BEGIN
  SELECT * INTO r FROM public.reservations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    SELECT id INTO archive_id FROM public.reservation_cancellations WHERE reservation_id = p_id;
    IF archive_id IS NULL THEN RAISE EXCEPTION '予約が見つかりません'; END IF;
    RETURN archive_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.training_sessions WHERE reservation_id = r.id) THEN
    RAISE EXCEPTION 'トレーニング記録のある予約はキャンセルできません';
  END IF;
  IF to_jsonb(r)->>'calendar_sync_status' = 'processing' THEN
    RAISE EXCEPTION 'カレンダー同期中です。完了後にキャンセルしてください';
  END IF;
  INSERT INTO public.reservation_cancellations(reservation_id, calendar_id, snapshot, reminder_snapshot, cancelled_by)
    VALUES(r.id, r.calendar_id, to_jsonb(r),
      COALESCE((SELECT jsonb_agg(to_jsonb(m)) FROM public.reservation_reminders m WHERE reservation_id = r.id), '[]'::jsonb), p_actor) RETURNING id INTO archive_id;
  DELETE FROM public.reservations WHERE id = r.id;
  RETURN archive_id;
END $$;

CREATE OR REPLACE FUNCTION public.restore_cancelled_reservation(p_id uuid, p_calendar text, p_actor text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.reservation_cancellations%ROWTYPE; r public.reservations%ROWTYPE; new_id uuid; blocked boolean;
BEGIN
  -- Serialize with ordinary inserts/updates as well as other restores.
  LOCK TABLE public.reservations IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO a FROM public.reservation_cancellations WHERE id = p_id AND calendar_id = p_calendar FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'キャンセル履歴が見つかりません'; END IF;
  IF a.restored_at IS NOT NULL THEN RETURN a.restored_reservation_id; END IF;
  SELECT * INTO r FROM jsonb_populate_record(NULL::public.reservations, a.snapshot);
  IF r.start_time <= now() THEN RAISE EXCEPTION '開始時刻を過ぎた予約は復元できません'; END IF;
  IF EXISTS (SELECT 1 FROM public.reservations existing
    WHERE existing.start_time < r.end_time AND existing.end_time > r.start_time
    AND (existing.calendar_id = r.calendar_id
      OR (r.trainer_id IS NOT NULL AND existing.trainer_id = r.trainer_id)
      OR (r.client_id IS NOT NULL AND existing.client_id = r.client_id))) THEN
    RAISE EXCEPTION '同時間帯に予約または予約不可枠があるため復元できません';
  END IF;
  IF to_regclass('public.blocked_times') IS NOT NULL THEN
    LOCK TABLE public.blocked_times IN SHARE MODE;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.blocked_times WHERE calendar_id = $1 AND start_time < $2 AND end_time > $3)'
      INTO blocked USING r.calendar_id, r.end_time, r.start_time;
    IF blocked THEN RAISE EXCEPTION 'この時間帯は予約不可のため復元できません'; END IF;
  END IF;
  IF NULLIF(a.snapshot->>'external_event_id', '') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.reservation_calendar_sync_jobs
      WHERE action = 'delete' AND status = 'synced'
        AND payload->>'eventId' = a.snapshot->>'external_event_id'
        AND payload->>'calendarId' = a.calendar_id) THEN
      RAISE EXCEPTION 'キャンセルのカレンダー同期が完了していません。同期後に復元してください';
    END IF;
  END IF;
  -- New identity prevents delayed Google deletion jobs from deleting a restored event.
  new_id := gen_random_uuid();
  SELECT * INTO r FROM jsonb_populate_record(NULL::public.reservations,
    a.snapshot || jsonb_build_object('id', new_id, 'external_event_id', NULL,
      'google_calendar_event_id', NULL, 'trainer_external_event_id', NULL,
      'calendar_sync_status', 'pending', 'calendar_sync_action', 'create',
      'calendar_sync_error', NULL, 'calendar_sync_attempted_at', NULL, 'calendar_synced_at', NULL,
      'updated_at', now()));
  INSERT INTO public.reservations SELECT r.*;
  INSERT INTO public.reservation_reminders
    SELECT m.* FROM jsonb_populate_recordset(NULL::public.reservation_reminders,
      COALESCE((SELECT jsonb_agg(item || jsonb_build_object('reservation_id', new_id))
        FROM jsonb_array_elements(a.reminder_snapshot) item), '[]'::jsonb)) m;
  UPDATE public.reservation_cancellations SET restored_at = now(), restored_by = p_actor,
    restored_reservation_id = new_id WHERE id = a.id;
  RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.cancel_reservation_recoverably(uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_cancelled_reservation(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_reservation_recoverably(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_cancelled_reservation(uuid,text,text) TO service_role;

COMMIT;
