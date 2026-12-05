const assert = require('node:assert/strict')
const fs = require('node:fs')
const { PGlite } = require('@electric-sql/pglite')
async function main() {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE reservations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid REFERENCES users(id), trainer_id uuid,
      calendar_id text NOT NULL, title text NOT NULL, start_time timestamptz NOT NULL, end_time timestamptz NOT NULL,
      notes text, external_event_id text, trainer_external_event_id text, calendar_sync_status text,
      calendar_sync_action text, calendar_sync_error text, calendar_sync_attempted_at timestamptz, updated_at timestamptz);
    CREATE TABLE blocked_times(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),calendar_id text,start_time timestamptz,end_time timestamptz);`)
  await db.exec("CREATE TABLE training_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reservation_id uuid REFERENCES reservations(id) ON DELETE SET NULL); CREATE TABLE reservation_reminders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reservation_id uuid REFERENCES reservations(id) ON DELETE CASCADE, sent_date date, sent_at timestamptz DEFAULT now());")
  await db.exec("CREATE TABLE reservation_calendar_sync_jobs(action text,status text,payload jsonb);")
  await db.exec(fs.readFileSync('supabase/migrations/20261205_recoverable_reservation_cancellations.sql','utf8'))
  const row = (await db.query(`INSERT INTO reservations(calendar_id,title,start_time,end_time,notes,external_event_id)
    VALUES('store-a','テスト予約',now()+interval '2 days',now()+interval '2 days 1 hour','元のメモ','old-event') RETURNING *`)).rows[0]
  const cancel = () => db.query('SELECT cancel_reservation_recoverably($1,$2) AS id',[row.id,'admin'])
  await db.query('INSERT INTO training_sessions(reservation_id) VALUES($1)',[row.id])
  await assert.rejects(cancel(), /トレーニング記録/)
  await db.exec('DELETE FROM training_sessions')
  await db.query('INSERT INTO reservation_reminders(reservation_id,sent_date) VALUES($1,CURRENT_DATE)',[row.id])
  const archive = (await cancel()).rows[0].id
  assert.equal((await cancel()).rows[0].id, archive, 'duplicate cancellation is idempotent')
  assert.equal((await db.query('SELECT count(*)::int n FROM reservations')).rows[0].n,0)
  assert.equal((await db.query('SELECT snapshot FROM reservation_cancellations')).rows[0].snapshot.notes,'元のメモ')
  await assert.rejects(db.query('SELECT restore_cancelled_reservation($1,$2,$3)',[archive,'wrong-store','admin']))
  const conflict = (await db.query('INSERT INTO reservations(calendar_id,title,start_time,end_time) VALUES($1,$2,$3,$4) RETURNING id',['store-a','競合',row.start_time,row.end_time])).rows[0].id
  const restore = () => db.query('SELECT restore_cancelled_reservation($1,$2,$3) AS id',[archive,'store-a','admin'])
  await assert.rejects(restore(), /同時間帯/)
  await db.query('DELETE FROM reservations WHERE id=$1',[conflict])
  await db.query('INSERT INTO blocked_times(calendar_id,start_time,end_time) VALUES($1,$2,$3)',['store-a',row.start_time,row.end_time])
  await assert.rejects(restore(), /予約不可/)
  await db.exec('DELETE FROM blocked_times')
  await assert.rejects(restore(), /カレンダー同期/)
  await db.query('INSERT INTO reservation_calendar_sync_jobs VALUES($1,$2,$3)', ['delete','synced',JSON.stringify({eventId:'old-event',calendarId:'store-a'})])
  const restored = (await restore()).rows[0].id
  assert.notEqual(restored,row.id,'restored Google events need a new identity')
  assert.equal((await restore()).rows[0].id,restored,'repeat restore is idempotent')
  const active = (await db.query('SELECT * FROM reservations')).rows
  assert.equal(active.length,1)
  assert.equal(active[0].external_event_id,null)
  assert.equal(active[0].calendar_sync_status,'pending')
  assert.equal(active[0].notes,row.notes)
  assert.equal((await db.query('SELECT reservation_id FROM reservation_reminders')).rows[0].reservation_id,restored)
  assert.equal((await db.query('SELECT count(*)::int n FROM reservation_cancellations WHERE restored_at IS NULL')).rows[0].n,0)
  // Archive failure must not erase a live reservation.
  await db.exec("CREATE FUNCTION reject_archive() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'archive unavailable'; END $$; CREATE TRIGGER reject_archive BEFORE INSERT ON reservation_cancellations FOR EACH ROW EXECUTE FUNCTION reject_archive();")
  await assert.rejects(db.query('SELECT cancel_reservation_recoverably($1,$2)',[restored,'admin']))
  assert.equal((await db.query('SELECT count(*)::int n FROM reservations')).rows[0].n,1)
  await db.exec('SET ROLE anon')
  await assert.rejects(db.query('SELECT * FROM reservation_cancellations'))
  await assert.rejects(db.query('SELECT cancel_reservation_recoverably($1,$2)',[restored,'anon']))
  await db.close()
  console.log('PASS: archive preservation, cancellation/restore idempotency, store isolation, overlap/blocked-time checks, sync reset, rollback and permissions')
}
main().catch(e=>{ console.error(e); process.exitCode=1 })
