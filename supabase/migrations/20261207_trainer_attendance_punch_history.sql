-- Actual punches are separate from the scheduled times used by payroll.
alter table public.trainer_attendance_records
  add column if not exists checked_in_at timestamptz,
  add column if not exists checked_out_at timestamptz;

create or replace function public.record_trainer_attendance_punch(
  p_trainer_id uuid,
  p_shift_id uuid,
  p_template_id uuid,
  p_work_date date,
  p_scheduled_start timestamptz,
  p_scheduled_end timestamptz,
  p_break_minutes integer,
  p_action text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  saved public.trainer_attendance_records%rowtype;
  punch_time timestamptz := clock_timestamp();
begin
  if p_action not in ('check_in', 'check_out') or p_action is null
    or p_work_date is distinct from (punch_time at time zone 'Asia/Tokyo')::date
    or not exists (select 1 from public.trainers where id = p_trainer_id and status = 'active') then
    raise exception 'Attendance is only available to the active trainer on the work date';
  end if;
  if p_scheduled_start is null or p_scheduled_end is null or p_scheduled_end <= p_scheduled_start
    or (p_scheduled_start at time zone 'Asia/Tokyo')::date <> p_work_date then
    raise exception 'Invalid shift time';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_trainer_id::text || ':' || coalesce(p_shift_id::text, p_work_date::text || ':' || p_scheduled_start::text), 0));
  select * into saved from public.trainer_attendance_records
    where trainer_id = p_trainer_id
      and ((p_shift_id is not null and shift_id = p_shift_id)
        or (p_shift_id is null and work_date = p_work_date and scheduled_start = p_scheduled_start))
    order by created_at, id limit 1 for update;

  if p_action = 'check_out' then
    if saved.id is null or saved.checked_in_at is null then raise exception 'Check in first'; end if;
    if saved.checked_out_at is null then
      update public.trainer_attendance_records set checked_out_at = punch_time where id = saved.id returning * into saved;
    end if;
  else
    if p_shift_id is not null then
      if not exists (select 1 from public.trainer_shifts where id = p_shift_id and trainer_id = p_trainer_id
        and start_time = p_scheduled_start and end_time = p_scheduled_end) then raise exception 'Shift not found'; end if;
    else
      if not exists (select 1 from public.trainer_shift_templates where id = p_template_id and trainer_id = p_trainer_id
        and day_of_week = extract(dow from p_work_date)::integer
        and start_time = (p_scheduled_start at time zone 'Asia/Tokyo')::time
        and end_time = (p_scheduled_end at time zone 'Asia/Tokyo')::time)
        or exists (select 1 from public.trainer_shift_template_exceptions where trainer_id = p_trainer_id and work_date = p_work_date
          and (template_id = p_template_id or template_id is null)
          and start_time = (p_scheduled_start at time zone 'Asia/Tokyo')::time
          and end_time = (p_scheduled_end at time zone 'Asia/Tokyo')::time) then raise exception 'Template shift not found'; end if;
    end if;
    if saved.id is null then
      insert into public.trainer_attendance_records (trainer_id, shift_id, work_date, scheduled_start, scheduled_end,
        clock_in, clock_out, break_minutes, transportation_enabled, attended, checked_in_at)
      values (p_trainer_id, p_shift_id, p_work_date, p_scheduled_start, p_scheduled_end,
        p_scheduled_start, p_scheduled_end, greatest(0, p_break_minutes), true, true, punch_time) returning * into saved;
    elsif saved.checked_in_at is null then
      update public.trainer_attendance_records set attended = true, checked_in_at = punch_time where id = saved.id returning * into saved;
    end if;
  end if;
  return jsonb_build_object('id', saved.id, 'attended', saved.attended,
    'checkedInAt', saved.checked_in_at, 'checkedOutAt', saved.checked_out_at);
end;
$$;

revoke all on function public.record_trainer_attendance_punch(uuid, uuid, uuid, date, timestamptz, timestamptz, integer, text) from public, anon, authenticated;
grant execute on function public.record_trainer_attendance_punch(uuid, uuid, uuid, date, timestamptz, timestamptz, integer, text) to service_role;
