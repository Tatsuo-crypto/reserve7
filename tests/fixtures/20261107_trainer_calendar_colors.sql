BEGIN;

ALTER TABLE public.trainers ADD COLUMN IF NOT EXISTS google_calendar_color_id text;
ALTER TABLE public.trainers DROP CONSTRAINT IF EXISTS trainers_google_calendar_color_id_check;
ALTER TABLE public.trainers ADD CONSTRAINT trainers_google_calendar_color_id_check
  CHECK (google_calendar_color_id IS NULL OR google_calendar_color_id IN ('1','2','3','4','5','6','7','8','9','10','11'));

CREATE OR REPLACE FUNCTION public.assign_trainer_calendar_color()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.google_calendar_color_id IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('trainer_calendar_colors'));
    SELECT palette.color INTO NEW.google_calendar_color_id
    FROM unnest(ARRAY['9','10','6','3','11','7','4','5','2','1','8']) WITH ORDINALITY AS palette(color, priority)
    LEFT JOIN public.trainers t ON t.google_calendar_color_id = palette.color
    GROUP BY palette.color, palette.priority
    ORDER BY count(t.id), palette.priority LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trainers_assign_calendar_color ON public.trainers;
CREATE TRIGGER trainers_assign_calendar_color
  BEFORE INSERT ON public.trainers FOR EACH ROW EXECUTE FUNCTION public.assign_trainer_calendar_color();

-- Assign existing trainers once; later registrations do not shift their colors.
DO $$
DECLARE trainer_record record; selected_color text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('trainer_calendar_colors'));
  FOR trainer_record IN
    SELECT id FROM public.trainers WHERE google_calendar_color_id IS NULL ORDER BY created_at, id
  LOOP
    SELECT palette.color INTO selected_color
    FROM unnest(ARRAY['9','10','6','3','11','7','4','5','2','1','8']) WITH ORDINALITY AS palette(color, priority)
    LEFT JOIN public.trainers t ON t.google_calendar_color_id = palette.color
    GROUP BY palette.color, palette.priority
    ORDER BY count(t.id), palette.priority LIMIT 1;
    UPDATE public.trainers SET google_calendar_color_id = selected_color WHERE id = trainer_record.id;
  END LOOP;
END;
$$;

COMMENT ON COLUMN public.trainers.google_calendar_color_id IS 'Google Calendar event color for reservations in store 2';

CREATE OR REPLACE FUNCTION public.requeue_trainer_calendar_colors()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.google_calendar_color_id IS DISTINCT FROM NEW.google_calendar_color_id THEN
    UPDATE public.reservations SET calendar_sync_status = 'pending',
      calendar_sync_action = CASE WHEN external_event_id IS NULL THEN 'create' ELSE 'update' END,
      calendar_sync_error = NULL
    WHERE trainer_id = NEW.id AND calendar_id = 'tandjgym2goutenn@gmail.com'
      AND start_time >= now()
      AND calendar_sync_status IN ('synced','pending','failed','skipped','processing');
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trainers_requeue_calendar_colors ON public.trainers;
CREATE TRIGGER trainers_requeue_calendar_colors
  AFTER UPDATE OF google_calendar_color_id ON public.trainers
  FOR EACH ROW EXECUTE FUNCTION public.requeue_trainer_calendar_colors();

-- Existing future reservations are updated in place by the normal sync worker.
UPDATE public.reservations SET calendar_sync_status = 'pending',
  calendar_sync_action = CASE WHEN external_event_id IS NULL THEN 'create' ELSE 'update' END,
  calendar_sync_error = NULL
WHERE calendar_id = 'tandjgym2goutenn@gmail.com' AND trainer_id IS NOT NULL
  AND start_time >= now()
  AND calendar_sync_status IN ('synced','pending','failed','skipped','processing');

NOTIFY pgrst, 'reload schema';
COMMIT;
