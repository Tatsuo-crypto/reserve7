/** Isolated local database. Optional schedule reads never write to the source. */
import type { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const LOCAL_TRIAL_IDS = {
  sekimaeStore: '77439c86-679a-409a-8000-2e5297e5c0e8',
  musashisakaiStore: '43296d78-13f3-4061-8d75-d38dfe907a5d',
  mitsui: '10000000-0000-4000-8000-000000000001',
  enomoto: '10000000-0000-4000-8000-000000000002',
  morishita: '10000000-0000-4000-8000-000000000003',
} as const

type LocalState = { db: PGlite; now: string | null; source?: { envFile: string; refreshedAt: number; refreshedDay?: string; pending?: Promise<void> } }
type LocalGlobal = typeof globalThis & { __websiteTrialLocal?: Promise<LocalState> }
const shared = globalThis as LocalGlobal

function requireLocalMode() {
  if (process.env.TRIAL_LOCAL_MODE !== '1' || process.env.NODE_ENV === 'production') {
    throw new Error('The trial fixture database is restricted to local development')
  }
}

function checkedNow(value?: string) {
  if (!value) return null
  if (!Number.isFinite(Date.parse(value))) throw new Error('Invalid local trial clock')
  return new Date(value).toISOString()
}

const schema = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
  END $$;
  CREATE TABLE stores(id uuid PRIMARY KEY,name text,calendar_id text,status text NOT NULL DEFAULT 'active');
  CREATE TABLE trainers(id uuid PRIMARY KEY,full_name text NOT NULL,store_id uuid REFERENCES stores(id),status text NOT NULL DEFAULT 'active');
  CREATE TABLE trainer_shifts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),trainer_id uuid REFERENCES trainers(id),start_time timestamptz NOT NULL,end_time timestamptz NOT NULL);
  CREATE TABLE trainer_shift_templates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),trainer_id uuid REFERENCES trainers(id),day_of_week integer,start_time time,end_time time);
  CREATE TABLE trainer_shift_template_exceptions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),trainer_id uuid REFERENCES trainers(id),template_id uuid REFERENCES trainer_shift_templates(id),work_date date,start_time time,end_time time);
  CREATE TABLE reservations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_id uuid,title text NOT NULL,start_time timestamptz NOT NULL,end_time timestamptz NOT NULL,notes text,calendar_id text NOT NULL,trainer_id uuid REFERENCES trainers(id),created_at timestamptz DEFAULT now(),calendar_sync_status text DEFAULT 'synced',calendar_sync_action text DEFAULT 'create');
  CREATE TABLE blocked_times(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),calendar_id text NOT NULL,start_time timestamptz NOT NULL,end_time timestamptz NOT NULL,recurrence_type text DEFAULT 'none',recurrence_end date,reason text);
`

async function initialise(now?: string): Promise<LocalState> {
  requireLocalMode()
  // Resolve natively so Next's bundler cannot rewrite PGlite's WASM/data URLs.
  const nativeModule = await import(/* webpackIgnore: true */ 'node:module')
  const nativeRequire = nativeModule.createRequire(path.join(process.cwd(), 'package.json'))
  const { PGlite: LocalPGlite } = nativeRequire('@electric-sql/pglite') as typeof import('@electric-sql/pglite')
  const db = new LocalPGlite()
  try {
    await db.exec(schema)
    await db.query(`INSERT INTO stores(id,name,calendar_id) VALUES ($1,'関前店（ローカル）','local-sekimae@example.test'),($2,'武蔵境店（ローカル）','local-musashisakai@example.test')`, [LOCAL_TRIAL_IDS.sekimaeStore, LOCAL_TRIAL_IDS.musashisakaiStore])
    await db.query(`INSERT INTO trainers(id,full_name,store_id) VALUES ($1,'三井（ローカル確認用）',$4),($2,'榎本（ローカル確認用）',$5),($3,'森下（ローカル確認用）',$5)`, [LOCAL_TRIAL_IDS.mitsui, LOCAL_TRIAL_IDS.enomoto, LOCAL_TRIAL_IDS.morishita, LOCAL_TRIAL_IDS.sekimaeStore, LOCAL_TRIAL_IDS.musashisakaiStore])
    const migration = await readFile(path.join(process.cwd(), 'supabase/migrations/20261215_website_trial_booking.sql'), 'utf8')
    await db.exec(migration)
    const envFile = process.env.TRIAL_LOCAL_READONLY_ENV_FILE
    if (!envFile) {
      await db.query(`INSERT INTO trainer_shift_templates(trainer_id,day_of_week,start_time,end_time) SELECT $1,n,'09:00'::time,'21:00'::time FROM generate_series(1,6) n`, [LOCAL_TRIAL_IDS.mitsui])
      await db.query(`INSERT INTO trainer_shift_templates(trainer_id,day_of_week,start_time,end_time) SELECT $1,n,'09:00'::time,'20:00'::time FROM generate_series(1,6) n`, [LOCAL_TRIAL_IDS.enomoto])
      await db.query(`INSERT INTO trainer_shift_templates(trainer_id,day_of_week,start_time,end_time) VALUES ($1,0,'09:00','20:00')`, [LOCAL_TRIAL_IDS.morishita])
    }
    return { db, now: checkedNow(now || process.env.TRIAL_LOCAL_NOW), ...(envFile ? { source: { envFile, refreshedAt: 0 } } : {}) }
  } catch (error) {
    await db.close()
    throw error
  }
}

const localUuid = (table: string, id: string) => {
  const value = createHash('sha256').update(`${table}:${id}`).digest('hex').slice(0, 32)
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
}

async function refreshReadonlySchedule(state: LocalState, force: boolean) {
  const source = state.source
  if (!source) return
  if (source.pending) return source.pending
  const todayJst = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
  if (!force && source.refreshedDay === todayJst && Date.now() - source.refreshedAt < 30000) return
  source.pending = (async () => {
    const { readReadonlyTrialSchedule } = await import('./public-trial-readonly-source')
    const snapshot = await readReadonlyTrialSchedule(source.envFile)
    const closuresFile = process.env.TRIAL_LOCAL_CLOSURES_FILE
    const closures: { store: 'sekimae' | 'musashisakai'; start: string; end: string }[] = []
    if (closuresFile) {
      const config = JSON.parse(await readFile(closuresFile, 'utf8'))
      if (!Array.isArray(config.closures)) throw new Error('Local closure configuration is unavailable')
      for (const entry of config.closures) {
        if (!['sekimae', 'musashisakai'].includes(entry.store) || !/^\d{4}-\d{2}-\d{2}$/.test(entry.from) || !/^\d{4}-\d{2}-\d{2}$/.test(entry.through) || entry.from > entry.through) throw new Error('Local closure dates are invalid')
        const end = new Date(`${entry.through}T00:00:00+09:00`)
        if (!Number.isFinite(end.getTime())) throw new Error('Local closure dates are invalid')
        end.setUTCDate(end.getUTCDate() + 1)
        closures.push({ store: entry.store, start: `${entry.from}T00:00:00+09:00`, end: end.toISOString() })
      }
    }
    const calendar = new Map(snapshot.stores.map(store => [store.calendar_id, store.id === LOCAL_TRIAL_IDS.sekimaeStore ? 'local-sekimae@example.test' : 'local-musashisakai@example.test']))
    const staff = new Map<string, string>()
    for (const [family, storeId, localId] of [
      ['三井', LOCAL_TRIAL_IDS.sekimaeStore, LOCAL_TRIAL_IDS.mitsui],
      ['榎本', LOCAL_TRIAL_IDS.musashisakaiStore, LOCAL_TRIAL_IDS.enomoto],
      ['森下', LOCAL_TRIAL_IDS.musashisakaiStore, LOCAL_TRIAL_IDS.morishita],
    ]) {
      const matches = snapshot.trainers.filter(trainer => trainer.full_name.includes(family) && trainer.store_id === storeId && trainer.status === 'active')
      if (matches.length !== 1) throw new Error('Read-only trainer mapping is unavailable')
      staff.set(matches[0].id, localId)
    }
    const trainerId = (id: string) => {
      const value = staff.get(id)
      if (!value) throw new Error('Read-only shift trainer is unavailable')
      return value
    }
    await state.db.transaction(async tx => {
      // Replace imported schedules, while preserving simulated local trial holds.
      await tx.exec(`DELETE FROM trainer_shift_template_exceptions; DELETE FROM trainer_shifts; DELETE FROM trainer_shift_templates; DELETE FROM blocked_times; DELETE FROM reservations WHERE notes='local-readonly-source';`)
      for (const store of snapshot.stores) await tx.query('UPDATE stores SET status=$2 WHERE id=$1', [store.id, store.status])
      for (const row of snapshot.trainer_shift_templates) await tx.query('INSERT INTO trainer_shift_templates(id,trainer_id,day_of_week,start_time,end_time) VALUES($1,$2,$3,$4,$5)', [localUuid('template', row.id), trainerId(row.trainer_id), row.day_of_week, row.start_time, row.end_time])
      for (const row of snapshot.trainer_shifts) await tx.query('INSERT INTO trainer_shifts(id,trainer_id,start_time,end_time) VALUES($1,$2,$3,$4)', [localUuid('shift', row.id), trainerId(row.trainer_id), row.start_time, row.end_time])
      for (const row of snapshot.trainer_shift_template_exceptions) await tx.query('INSERT INTO trainer_shift_template_exceptions(id,trainer_id,template_id,work_date,start_time,end_time) VALUES($1,$2,$3,$4,$5,$6)', [localUuid('exception', row.id), trainerId(row.trainer_id), row.template_id ? localUuid('template', row.template_id) : null, row.work_date, row.start_time, row.end_time])
      for (const row of snapshot.reservations) await tx.query(`INSERT INTO reservations(id,title,start_time,end_time,notes,calendar_id,trainer_id) VALUES($1,'既存の予定（読み取り）',$2,$3,'local-readonly-source',$4,$5)`, [localUuid('reservation', row.id), row.start_time, row.end_time, calendar.get(row.calendar_id) || 'local-other@example.test', row.trainer_id ? staff.get(row.trainer_id) || null : null])
      for (const row of snapshot.blocked_times) {
        const calendarId = calendar.get(row.calendar_id)
        if (!calendarId) throw new Error('Read-only blocked calendar is unavailable')
        await tx.query('INSERT INTO blocked_times(id,calendar_id,start_time,end_time,recurrence_type,recurrence_end) VALUES($1,$2,$3,$4,$5,$6)', [localUuid('block', row.id), calendarId, row.start_time, row.end_time, row.recurrence_type, row.recurrence_end])
      }
      for (const closure of closures) await tx.query(`INSERT INTO blocked_times(calendar_id,start_time,end_time,recurrence_type,reason) VALUES($1,$2,$3,'none','ユーザー確認済みの休業日（ローカル）')`, [closure.store === 'sekimae' ? 'local-sekimae@example.test' : 'local-musashisakai@example.test', closure.start, closure.end])
    })
    source.refreshedAt = Date.now()
    source.refreshedDay = new Date(Date.parse(snapshot.fetchedAt) + 9 * 3600000).toISOString().slice(0, 10)
  })().catch(error => {
    source.refreshedAt = 0
    throw error
  }).finally(() => { source.pending = undefined })
  return source.pending
}

export async function getLocalTrialDatabase(forceRefresh = false): Promise<LocalState> {
  requireLocalMode()
  if (!shared.__websiteTrialLocal) shared.__websiteTrialLocal = initialise().catch(error => {
    delete shared.__websiteTrialLocal
    throw error
  })
  const state = await shared.__websiteTrialLocal
  await refreshReadonlySchedule(state, forceRefresh)
  return state
}

/** Test-only in-process reset; no HTTP reset endpoint is exposed. */
export async function resetLocalTrialDatabase(options: {
  now?: string
  seed?: (db: PGlite) => Promise<void>
} = {}): Promise<LocalState> {
  requireLocalMode()
  if (shared.__websiteTrialLocal) {
    const previous = await shared.__websiteTrialLocal
    await previous.db.close()
  }
  shared.__websiteTrialLocal = initialise(options.now)
  const state = await shared.__websiteTrialLocal
  if (options.seed) await options.seed(state.db)
  return state
}
