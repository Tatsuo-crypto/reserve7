-- Reuse existing event IDs when adding store labels and colors to future bookings.
UPDATE reservations
SET calendar_sync_status = 'pending',
    calendar_sync_action = 'update',
    calendar_sync_error = NULL
WHERE calendar_id IN ('tandjgym@gmail.com', 'tandjgym2goutenn@gmail.com')
  AND start_time >= NOW()
  AND client_id IS NOT NULL
  AND external_event_id IS NOT NULL
  AND calendar_sync_status IS DISTINCT FROM 'processing'
  AND EXISTS (
    SELECT 1 FROM trainers
    WHERE trainers.id = reservations.trainer_id
      AND NULLIF(TRIM(trainers.google_calendar_id), '') IS NOT NULL
  );
