const assert = require('node:assert/strict')
const fs = require('node:fs')
const { PGlite } = require('@electric-sql/pglite')

async function main() {
  const db = new PGlite()
  try {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE trainers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text);
      CREATE TABLE trainer_shifts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), trainer_id uuid, start_time timestamptz, end_time timestamptz);
      CREATE TABLE trainer_shift_templates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), trainer_id uuid, day_of_week integer, start_time time, end_time time);
      CREATE TABLE trainer_shift_template_exceptions(trainer_id uuid, template_id uuid, work_date date, start_time time, end_time time);
      CREATE TABLE trainer_attendance_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), trainer_id uuid, shift_id uuid, work_date date,
        scheduled_start timestamptz, scheduled_end timestamptz, clock_in timestamptz NOT NULL, clock_out timestamptz NOT NULL,
        break_minutes integer, transportation_enabled boolean, attended boolean DEFAULT false, created_at timestamptz DEFAULT now());`)
    await db.exec(fs.readFileSync('supabase/migrations/20261207_trainer_attendance_punch_history.sql', 'utf8'))
    const trainer = (await db.query("INSERT INTO trainers(status) VALUES('active') RETURNING id")).rows[0].id
    const other = (await db.query("INSERT INTO trainers(status) VALUES('active') RETURNING id")).rows[0].id
    const day = (await db.query("SELECT (now() AT TIME ZONE 'Asia/Tokyo')::date::text AS work_date")).rows[0].work_date
    const start = `${day}T09:00:00+09:00`
    const end = `${day}T18:00:00+09:00`
    const shift = (await db.query('INSERT INTO trainer_shifts(trainer_id,start_time,end_time) VALUES($1,$2,$3) RETURNING id', [trainer, start, end])).rows[0].id
    const punch = async (action, trainerId = trainer, shiftId = shift, templateId = null, date = day, begin = start, finish = end) => (await db.query('SELECT record_trainer_attendance_punch($1,$2,$3,$4,$5,$6,$7,$8) result', [trainerId, shiftId, templateId, date, begin, finish, 120, action])).rows[0].result
    await assert.rejects(punch('check_out'), /Check in first/)
    await assert.rejects(punch('check_in', other), /Shift not found/)
    const first = await punch('check_in')
    assert(first.checkedInAt)
    assert.equal(first.checkedOutAt, null)
    assert.equal((await punch('check_in')).checkedInAt, first.checkedInAt)
    assert.equal((await db.query('SELECT count(*)::int n FROM trainer_attendance_records')).rows[0].n, 1)
    const before = (await db.query('SELECT clock_in,clock_out,break_minutes FROM trainer_attendance_records WHERE id=$1', [first.id])).rows[0]
    const checkedOut = await punch('check_out')
    assert(checkedOut.checkedOutAt)
    assert.equal((await punch('check_out')).checkedOutAt, checkedOut.checkedOutAt)
    assert.deepEqual((await db.query('SELECT clock_in,clock_out,break_minutes FROM trainer_attendance_records WHERE id=$1', [first.id])).rows[0], before)
    await assert.rejects(punch('check_in', trainer, shift, null, '2000-01-01'), /work date/)
    const template = (await db.query("INSERT INTO trainer_shift_templates(trainer_id,day_of_week,start_time,end_time) VALUES($1,extract(dow from $2::date)::integer,'19:00','20:00') RETURNING id", [trainer, day])).rows[0].id
    const templatePunch = () => punch('check_in', trainer, null, template, day, `${day}T19:00:00+09:00`, `${day}T20:00:00+09:00`)
    const fixed = await templatePunch()
    assert.equal((await templatePunch()).id, fixed.id)
    await assert.rejects(punch('check_in', other, null, template, day, `${day}T19:00:00+09:00`, `${day}T20:00:00+09:00`), /Template shift not found/)
    await db.query("INSERT INTO trainer_shift_template_exceptions VALUES($1,$2,$3,'19:00','20:00')", [trainer, template, day])
    await assert.rejects(templatePunch(), /Template shift not found/)
    await db.exec('SET ROLE anon')
    await assert.rejects(punch('check_in'), /permission denied/)
    console.log('PASS: punches persist, duplicate requests are idempotent, payroll times are preserved, ownership/date/template checks and anonymous access protection')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
