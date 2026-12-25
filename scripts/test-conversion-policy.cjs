const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const { summarizeConversions, mergeEmailApplicants, reconcileEmailApplicants } = require('../src/lib/marketing-conversion.cjs')

async function main() {
  const member = (id, name, history) => ({ id, full_name: name, membership_history: history })
  const history = (plan, start_date, status = 'active') => ({ plan, start_date, status })
  const application = (key, name, date, fields = {}) => ({ applicant_key: key, names: [name], applied_on: date, store: 'sekimae', message_ids: [key], emails: [], ...fields })
  const inputs = [
    application('mail-a', '会員 A', '2026-01-02'),
    application('mail-a-retry', '会員　A', '2026-02-02', { store: 'musashisakai' }),
    application('mail-b', '会員 B', '2026-01-03', { store: 'musashisakai' }),
    application('mail-c', '会員 C', '2026-02-02'),
    application('mail-d', '会員 D', '2026-02-03', { store: 'unknown' }),
    application('mail-e', '該当なし', '2026-03-03'),
  ]
  const members = [
    member('a', '会員 A', [history('パーソナル【月４プラン】', '2024-01-01', 'withdrawn')]),
    member('b', '会員 B', [history('月4回', '2099-01-01')]),
    member('c', '会員 C', [history('体験（カウンセリング&トレーニング）', '2026-02-01')]),
    member('d', '会員 D', [history('【1号店】月4回＋食事カウンセリング', '2026-03-01')]),
  ]
  const data = reconcileEmailApplicants(inputs, members, '2026-12-25', '2026-12-25T00:00:00Z')
  const all = summarizeConversions(data)
  assert.deepEqual([all.applicants, all.enrolled, all.scheduled, all.rate], [5, 2, 1, 40])
  assert.equal(summarizeConversions(data, '2026', 'sekimae').applicants, 3)
  assert.equal(summarizeConversions(data, '2026', 'musashisakai').enrolled, 0)
  assert.equal(summarizeConversions(data, '2026', 'unknown').enrolled, 1)
  assert.equal(summarizeConversions(data, '2026').periods[0].enrolled, 1)
  assert.equal(summarizeConversions(data, '2026').periods[1].enrolled, 1)
  assert.equal(summarizeConversions(data, '2026').periods[4].rate, null)
  for (const privateValue of ['会員', 'example.test', '"mail-a"']) assert.equal(JSON.stringify(data).includes(privateValue), false)
  assert.throws(() => mergeEmailApplicants([application('test-mail', 'テスト利用者', '2026-03-04')]))
  assert.equal(mergeEmailApplicants([...inputs, ...inputs]).length, 5)
  const sales = application('sales-mail', '営業担当', '2026-01-01', { exclusion: { kind: 'sales' } })
  assert.equal(mergeEmailApplicants([sales]).length, 0)
  assert.equal(mergeEmailApplicants([sales, { ...sales, exclusion: undefined }]).length, 0)
  assert.equal(mergeEmailApplicants([sales, application('real-mail', '営業担当', '2026-02-01')]).length, 1)
  assert.throws(() => mergeEmailApplicants([sales, { ...sales, message_ids: ['sales-mail', 'real-mail'], exclusion: undefined }]))
  assert.deepEqual(summarizeConversions(reconcileEmailApplicants([...inputs, sales], members, '2026-12-25')), all)

  const db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE users(id uuid PRIMARY KEY,full_name text,email text,google_calendar_email text,role text);
    CREATE TABLE membership_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,start_date date,plan text,status text);`)
  for (const file of ['20261225160000_marketing_conversion_snapshot.sql']) {
    await db.exec(readFileSync(join(__dirname, '../supabase/migrations', file), 'utf8'))
  }
  await db.query('SELECT publish_marketing_email_conversion($1::jsonb)', [JSON.stringify(data)])
  const result = await db.query('SELECT marketing_email_conversion() AS data')
  assert.deepEqual(result.rows[0].data, data)
  await assert.rejects(db.query('SELECT publish_marketing_email_conversion($1::jsonb)', [JSON.stringify({ ...data, name: 'private' })]))
  await assert.rejects(db.query('SELECT publish_marketing_email_conversion($1::jsonb)', [JSON.stringify({ ...data, rows: [{ ...data.rows[0], email: 'private' }] })]))
  const incomplete = { ...data }; delete incomplete.checkedAt
  await assert.rejects(db.query('SELECT publish_marketing_email_conversion($1::jsonb)', [JSON.stringify(incomplete)]))
  await db.exec('SET ROLE anon')
  await assert.rejects(db.query('SELECT * FROM marketing_conversion_snapshots'))
  await assert.rejects(db.query('SELECT marketing_email_conversion()'))
  await db.exec('RESET ROLE')
  await db.close()
  console.log('marketing conversion: 25 assertions passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
