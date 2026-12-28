import { test, expect } from '@playwright/test'
import { NextRequest, NextResponse } from 'next/server'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { z } from 'zod'
import * as stores from '../../src/lib/reservation-store'
import * as googleColors from '../../src/lib/google-calendar-colors'
import { readManualPlan } from '../../src/lib/monthly-membership'
import { PGlite } from '@electric-sql/pglite'
import { availableBookingSlots, bookingDay } from '../../src/lib/booking-availability'

const [one, two] = stores.RESERVATION_STORES
const startTime = '2026-12-10T01:00:00.000Z'
const endTime = '2026-12-10T02:00:00.000Z'

function browserBookingSlots(url: URL) {
  const date = url.searchParams.get('date') || '2026-12-10'
  const duration = Number(url.searchParams.get('duration') || 60)
  return { slots: availableBookingSlots({ date, duration, now: 0, working: [{ startTime: `${date}T09:00:00+09:00`, endTime: `${date}T21:00:00+09:00` }], busy: [] }) }
}

function load(file: string, mocks: Record<string, any>) {
  const testModule = { exports: {} as any }
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(code, {
    module: testModule, exports: testModule.exports, Date, Promise, URL, Set, Map, AbortController, setTimeout, clearTimeout,
    console: { log() {}, error() {}, warn() {} },
    require(name: string) {
      if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`)
      return mocks[name]
    },
  })
  return testModule.exports
}

function fixture() {
  const rows: Record<string, any[]> = {
    stores: stores.RESERVATION_STORES.map(store => ({ id: store.id, name: store.fullName, calendar_id: store.calendarId, status: 'active' })),
    trainers: [
      { id: 'trainer-one', full_name: '確認担当A', store_id: one.id, status: 'active', access_token: 'token-one', google_calendar_id: 'personal-one' },
      { id: 'trainer-two', full_name: '確認担当B', store_id: two.id, status: 'active', access_token: 'token-two', google_calendar_id: 'personal-two' },
      { id: 'inactive', full_name: '退職担当', store_id: two.id, status: 'inactive' },
    ],
    users: [
      { id: 'member-one', full_name: '確認会員A', email: 'a@example.test', store_id: one.id, plan: '月4回', access_token: 'client-a' },
      { id: 'member-two', full_name: '確認会員B', email: 'b@example.test', store_id: two.id, plan: '月4回', access_token: 'client-b' },
    ],
    trainer_shifts: ['trainer-one', 'trainer-two'].map(trainer_id => ({ id: trainer_id, trainer_id, start_time: '2026-12-10T00:00:00.000Z', end_time: '2026-12-10T12:00:00.000Z' })),
    trainer_shift_templates: [], reservations: [], blocked_times: [],
  }
  let user: any = { id: 'admin', email: 'tandjgym@gmail.com', isAdmin: true, storeId: one.id, calendarId: one.calendarId }
  let failConflicts = false
  let failedTable: string | null = null
  let sequence = 0
  const background: Promise<unknown>[] = []
  const calendarCalls: any[] = []
  const notices: any[] = []
  const rpcCalls: any[] = []
  const trialPeople = [
    { memberId: '11111111-1111-4111-8111-111111111111', name: '確認 体験', date: '2026-12-05', receipt: 'S-001', trialDate: '2026-12-06', outcome: null as string | null },
    { memberId: '22222222-2222-4222-8222-222222222222', name: '確認 体験', date: null, receipt: null, trialDate: null, outcome: null as string | null },
  ]
  const receipts = [{ name: '確認 体験', date: '2026-12-06', receipt: 'S-002' }]
  const db = {
    async rpc(name: string, args: any) {
      rpcCalls.push({ name, args })
      if (name === 'trial_member_roster') {
        expect(args).toEqual({ p_store: one.id })
        if (name === failedTable) return { data: null, error: { message: 'unavailable' } }
        const enrolled = trialPeople.filter(person => person.outcome === 'enrolled').map(person => person.memberId)
        return { data: { trials: trialPeople.filter(person => !person.outcome), enrolled }, error: null }
      }
      if (name === 'trial_dates_for_store' || name === 'marketing_trial_options') {
        expect(args).toEqual({ p_store: one.id, p_member: null })
        if (name === failedTable) return { data: null, error: { message: 'unavailable' } }
        return { data: name === 'trial_dates_for_store' ? trialPeople : { receipts }, error: null }
      }
      if (name !== 'cancel_reservation_recoverably') throw new Error('Unexpected RPC')
      rows.reservations = rows.reservations.filter(row => row.id !== args.p_id)
      return { data: 'cancellation-test', error: null }
    },
    from(table: string) {
      const filters: ((row: any) => boolean)[] = []
      let action = 'select'
      let payload: any
      let maximum = Infinity
      let fields = ''
      const query: any = {
        select(value = '') { fields = value; return query },
        eq(key: string, value: any) { filters.push(row => row[key] === value); return query },
        neq(key: string, value: any) { filters.push(row => row[key] !== value); return query },
        in(key: string, values: any[]) { filters.push(row => values.includes(row[key])); return query },
        contains(key: string, values: any[]) { filters.push(row => values.every(value => row[key]?.includes(value))); return query },
        is(key: string, value: any) { filters.push(row => (row[key] ?? null) === value); return query },
        gt(key: string, value: any) { filters.push(row => row[key] > value); return query },
        lt(key: string, value: any) { filters.push(row => row[key] < value); return query },
        lte(key: string, value: any) { filters.push(row => row[key] <= value); return query },
        gte(key: string, value: any) { filters.push(row => row[key] >= value); return query },
        order() { return query }, limit(value: number) { maximum = value; return query },
        abortSignal() { return query },
        insert(value: any) { action = 'insert'; payload = value; return query },
        update(value: any) { action = 'update'; payload = value; return query },
        delete() { action = 'delete'; return query },
        single() { return execute(true) }, maybeSingle() { return execute(true) },
        then(resolve: any, reject: any) { return execute(false).then(resolve, reject) },
      }
      async function execute(single: boolean) {
        if (table === failedTable) return { data: null, error: { code: 'test-error', message: 'unavailable' } }
        if (failConflicts && table === 'reservations' && fields === 'id, calendar_id') return { data: null, error: { message: 'unavailable' } }
        const tableRows = rows[table] || []
        let selected = tableRows.filter(row => filters.every(filter => filter(row))).slice(0, maximum)
        if (action === 'insert') {
          selected = (Array.isArray(payload) ? payload : [payload]).map(value => ({ id: `reservation-${++sequence}`, ...value }))
          tableRows.push(...selected)
        }
        if (action === 'update') selected.forEach(row => Object.assign(row, payload))
        if (action === 'delete') rows[table] = tableRows.filter(row => !selected.includes(row))
        const data = selected.map(row => ({ ...row, ...(table === 'reservations' ? { users: rows.users.find(member => member.id === row.client_id) || null } : {}) }))
        return { data: single ? data[0] || null : data, error: null }
      }
      return query
    },
  }
  const noop = async () => {}
  const mocks: Record<string, any> = {
    'next/server': { NextResponse }, '@/lib/supabase': { supabaseAdmin: db },
    '@/lib/api-utils': {
      requireAdminAuth: async () => ({ user }), requireAuth: async () => ({ user, isAdmin: user.isAdmin }), getAuthenticatedUser: async () => user,
      handleApiError: () => NextResponse.json({ error: '確認に失敗しました' }, { status: 500 }),
      createErrorResponse: (error: string, status: number) => NextResponse.json({ error }, { status }),
      createSuccessResponse: (data: any) => NextResponse.json({ success: true, data }),
    },
    '@/lib/google-calendar': { createGoogleCalendarService: () => null },
    '@/lib/title-utils': { generateReservationTitle: async () => '確認会員1/4', updateMonthlyTitles: noop, updateAllTitles: noop, usesCumulativeCount: () => false, getPersonalSessionNotificationLabel: () => 'パーソナル' },
    '@/lib/email': Object.fromEntries(['sendTrainerNotification', 'sendClientNotification', 'sendClientCancellationNotification', 'sendTrainerCancellationNotification', 'sendClientUpdateNotification', 'sendTrainerUpdateNotification'].map(name => [name, noop])),
    '@/lib/push': { sendPushNotificationToUser: async (id: string, payload: any) => { notices.push({ id, ...payload }) } },
    '@/lib/background-task': { runBackgroundTask: (_name: string, work: () => Promise<unknown>) => { const task = Promise.resolve().then(work); background.push(task); return task } },
    '@/lib/reservation-store': stores,
    '@/lib/google-calendar-colors': googleColors,
    '@/lib/booking-availability': { bookingDay, availableBookingSlots: (values: any) => availableBookingSlots({ ...values, now: 0 }) },
    '@/lib/reservation-calendar-sync': {
      markCalendarCreatePending: noop, markCalendarUpdatePending: noop,
      createReservationCalendarEvent: async (payload: any) => { calendarCalls.push({ action: 'create', ...payload }) },
      updateReservationCalendarEvent: async (payload: any) => { calendarCalls.push({ action: 'update', ...payload }) },
      enqueueCalendarDeleteJob: async (payload: any) => { calendarCalls.push({ action: 'enqueue-delete', ...payload }); return 'job' },
      processCalendarDeleteJob: async (_id: string, payload: any) => { calendarCalls.push({ action: 'delete', ...payload }) },
    },
  }
  mocks['@/lib/booking-store'] = load('src/lib/booking-store.ts', mocks)
  mocks['@/lib/booking-trial'] = load('src/lib/booking-trial.ts', { ...mocks, zod: { z } })
  const trials = load('src/app/api/admin/reservations/trials/route.ts', mocks)
  const members = () => load('src/app/api/admin/members/route.ts', {
    ...mocks, 'next-auth': { getServerSession: async () => null }, 'next/headers': {},
    '@/lib/auth-config': {}, '@/lib/auth-utils': { getStoreDisplayName: () => one.name }, '@/lib/constants': {},
    '@/lib/membership-ledger': { japanDate: () => '2026-12-10' },
    '@/lib/membership-utils': { applyCurrentMembership: (member: unknown) => member },
  }).GET(new NextRequest('http://test/api/admin/members?compact=true&trials=true'))
  const create = load('src/app/api/admin/reservations/route.ts', mocks)
  const change = load('src/app/api/reservations/[id]/route.ts', mocks)
  const trainers = load('src/app/api/admin/trainers/route.ts', mocks)
  const calendar = load('src/app/api/calendar/route.ts', mocks)
  const slotsApi = load('src/app/api/trainer/booking-slots/route.ts', mocks)
  const titles = load('src/lib/title-utils.ts', {
    './monthly-membership': { readManualPlan },
    './supabase': { supabaseAdmin: db },
    './google-calendar': { createGoogleCalendarService: () => ({ updateEvent: async (eventId: string, payload: any) => {
      calendarCalls.push({ action: 'renumber', eventId, ...payload })
      return { trainerEventId: 'renumbered-personal-event' }
    } }) },
  })
  const request = (path: string, values: any, method = 'POST') => new NextRequest(`http://test${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })
  const save = (values: any = {}, token = '') => create.POST(request(`/api/admin/reservations${token ? `?token=${token}` : ''}`, { clientId: 'member-one', startTime, duration: 60, calendarId: one.calendarId, trainerId: 'trainer-two', ...values }))
  const update = (values: any = {}, token = '') => change.PUT(request(`/api/reservations/existing${token ? `?token=${token}` : ''}`, { title: '確認会員1/4', startTime, endTime, ...values }, 'PUT'), { params: { id: 'existing' } })
  const cancel = () => change.DELETE(new NextRequest('http://test/api/reservations/existing', { method: 'DELETE' }), { params: { id: 'existing' } })
  return { rows, save, update, cancel, trainers, calendar, slotsApi, titles, notices, calendarCalls, rpcCalls, members, trials, trialPeople, receipts, flush: () => Promise.all(background),
    setUser: (value: any) => { user = value }, failConflictCheck: () => { failConflicts = true },
    failTable: (table: string) => { failedTable = table },
  }
}

test('members show undated, today and future unfinished trials while the picker retains past profiles', async () => {
  const f = fixture()
  const [past, manual] = f.trialPeople
  for (const person of f.trialPeople) {
    f.rows.users.push({ id: person.memberId, full_name: person.name, store_id: one.id, customer_stage: 'trial' })
  }
  const list = async () => (await (await f.members()).json()).data
  const options = async () => (await (await f.trials.GET(new NextRequest(`http://test/api/admin/reservations/trials?storeId=${one.id}`))).json()).options
  expect((await list()).trials).toEqual([manual])
  expect((await list()).trialStoreId).toBe(one.id)
  past.trialDate = '2026-12-10'
  expect((await list()).trials).toEqual([past, manual])
  past.trialDate = '2026-12-11'
  expect((await list()).trials).toEqual([past, manual])
  f.receipts.push({ name: past.name, receipt: past.receipt!, date: past.date! })
  expect((await options()).map((row: any) => row.trialUserId || row.trialReceipt)).toEqual(['S-002', past.memberId, manual.memberId])
  f.receipts.pop()
  for (const outcome of ['considering', 'declined', 'enrolled']) {
    past.outcome = outcome
    const data = await list()
    expect(data.trials).toEqual([manual])
    expect(data.members.map((row: any) => row.id)).toEqual(['member-one', past.memberId, manual.memberId])
    expect(data.members.map((row: any) => row.enrolled)).toEqual([false, outcome === 'enrolled', false])
    expect((await options()).map((row: any) => row.trialUserId || row.trialReceipt)).toEqual(['S-002', manual.memberId])
    expect((await f.save({ clientId: 'TRIAL', trialUserId: past.memberId })).status).toBe(409)
  }
  f.failTable('trial_member_roster')
  expect((await list()).trials).toBeNull()
})

test('trial suggestions use the verified schedule, not the application date or a previous booking', async () => {
  const f = fixture()
  Object.assign(f.trialPeople[0], { trialDate: '2027-01-07', trialTime: '10:00', booked: false })
  Object.assign(f.trialPeople[1], { trialDate: '2027-01-08', trialTime: '16:45', booked: true })
  const response = await f.trials.GET(new NextRequest(`http://test/api/admin/reservations/trials?storeId=${one.id}`))
  const { options } = await response.json()
  expect(options[0]).not.toHaveProperty('trialDate')
  expect(options[1]).toMatchObject({ trialUserId: f.trialPeople[0].memberId, trialDate: '2027-01-07', trialTime: '10:00' })
  expect(options[2]).toMatchObject({ booked: true, trialDate: null, trialTime: null })
})

test('trial options and reservations use the selected store, verified identity and optional receipt', async () => {
  const f = fixture()
  const options = (storeId: string) => f.trials.GET(new NextRequest(`http://test/api/admin/reservations/trials?storeId=${storeId}`))
  expect((await options(two.id)).status).toBe(409)
  expect(f.rpcCalls).toHaveLength(0)
  const response = await options(one.id)
  expect(response.headers.get('cache-control')).toContain('no-store')
  const data = await response.json()
  expect(data.options.map((item: any) => item.trialUserId || item.trialReceipt)).toEqual(['S-002', ...f.trialPeople.map(item => item.memberId)])
  expect(new Set(data.options.map((item: any) => item.label)).size).toBe(3)
  for (const item of f.trialPeople) {
    const g = fixture()
    expect((await g.save({ clientId: 'TRIAL', trialUserId: item.memberId, title: '別人', notes: 'メモ' })).status).toBe(200)
    expect(g.rows.reservations[0]).toMatchObject({
      client_id: null, trial_user_id: item.memberId, public_trial_receipt: item.receipt,
      title: '体験 - 確認 体験', notes: '[体験] 確認 体験 - メモ',
    })
    expect(g.notices).toEqual([])
  }
  expect((await f.save({ clientId: 'TRIAL', trialReceipt: 'S-002' })).status).toBe(200)
  expect(f.rows.reservations[0]).toMatchObject({ client_id: null, trial_user_id: null, public_trial_receipt: 'S-002' })
})

test('trial links fail closed on mismatched selections, outdated receipts, trainer access and read failures', async () => {
  const f = fixture()
  const trial = { clientId: 'TRIAL', trialUserId: f.trialPeople[0].memberId }
  expect((await f.save(trial, 'token-one')).status).toBe(403)
  expect((await f.save({ ...trial, clientId: 'GUEST' })).status).toBe(400)
  expect((await f.save({ ...trial, calendarId: two.id })).status).toBe(409)
  expect((await f.save({ ...trial, trialReceipt: 'S-002' })).status).toBe(409)
  expect((await f.save({ ...trial, trialUserId: 'invalid' })).status).toBe(409)
  expect((await f.save({ ...trial, trialUserId: '33333333-3333-4333-8333-333333333333' })).status).toBe(409)
  f.receipts.length = 0
  expect((await f.save({ clientId: 'TRIAL', trialReceipt: 'S-002' })).status).toBe(409)
  f.failTable('trial_dates_for_store')
  expect((await f.save(trial)).status).toBe(503)
  expect(f.rows.reservations).toHaveLength(0)
  expect((await f.save({ clientId: 'TRIAL', title: '体験 - 確認 体験' }, 'token-one')).status).toBe(200)
  expect(f.rows.reservations[0]).not.toHaveProperty('trial_user_id')
  expect(f.rows.reservations[0]).not.toHaveProperty('public_trial_receipt')
})

test('a trainer belonging to store 2 can book a store 1 member at store 1', async () => {
  const f = fixture()
  expect((await f.save({}, 'token-two')).status).toBe(200)
  await f.flush()
  expect(f.rows.reservations[0]).toMatchObject({ calendar_id: one.calendarId, trainer_id: 'trainer-two', client_id: 'member-one' })
  expect(f.calendarCalls[0]).toMatchObject({ calendarId: one.calendarId, trainerCalendarEmail: 'personal-two' })
  expect(f.notices[0].body).toContain('T&J GYM 1号店')
})

test('store 2 also accepts a store 1 trainer without moving the member', async () => {
  const f = fixture()
  expect((await f.save({ clientId: 'member-two', calendarId: two.id, trainerId: 'trainer-one' }, 'token-one')).status).toBe(200)
  expect(f.rows.reservations[0]).toMatchObject({ calendar_id: two.calendarId, trainer_id: 'trainer-one' })
  expect(f.rows.users[1].store_id).toBe(two.id)
})

test('an old admin form cannot silently book a different store after switching stores', async () => {
  const f = fixture()
  f.setUser({ id: 'admin', email: 'admin@example.test', isAdmin: true, storeId: two.id, calendarId: two.calendarId })
  expect((await f.save()).status).toBe(409)
  expect(f.rows.reservations).toHaveLength(0)
})

test('members are scoped to the chosen store, while shared members remain bookable', async () => {
  const f = fixture()
  expect((await f.save({ clientId: 'member-two' }, 'token-two')).status).toBe(400)
  f.rows.users[1].shared_calendar_store_ids = [one.id]
  expect((await f.save({ clientId: 'member-two' }, 'token-two')).status).toBe(200)
  expect(f.rows.users[1].store_id).toBe(two.id)
})

test('a trainer cannot be double-booked across stores, but adjacent sessions are allowed', async () => {
  const f = fixture()
  f.rows.reservations.push({ id: 'busy', calendar_id: two.calendarId, trainer_id: 'trainer-two', start_time: startTime, end_time: endTime })
  const conflict = await f.save({}, 'token-two')
  expect(conflict.status).toBe(409)
  expect((await conflict.json()).error).toContain('2号店')
  expect((await f.save({ startTime: endTime }, 'token-two')).status).toBe(200)
})

test('inactive trainers and unavailable conflict checks never create a booking', async () => {
  const f = fixture()
  expect((await f.save({ trainerId: 'inactive' })).status).toBe(409)
  f.failConflictCheck()
  expect((await f.save()).status).toBe(500)
  expect(f.rows.reservations).toHaveLength(0)
})

test('availability blocks can still overlap existing sessions without allowing another lesson', async () => {
  const f = fixture()
  f.rows.reservations.push({ id: 'busy', calendar_id: one.calendarId, trainer_id: 'trainer-two', start_time: startTime, end_time: endTime })
  expect((await f.save({ clientId: 'BLOCKED', title: '予約不可' })).status).toBe(200)
  expect((await f.save({ clientId: 'member-two', calendarId: two.calendarId }, 'token-two')).status).toBe(409)
})

function savedReservation(trainerId = 'trainer-one') {
  return { id: 'existing', client_id: 'member-one', calendar_id: one.calendarId, trainer_id: trainerId, title: '確認会員1/4', start_time: startTime, end_time: endTime, external_event_id: 'shared-event', trainer_external_event_id: 'old-personal-event' }
}

test('changing the assigned trainer leaves the venue unchanged and cleans up the former calendar', async () => {
  const f = fixture()
  f.rows.reservations.push(savedReservation())
  expect((await f.update({ trainerId: 'trainer-two' }, 'token-two')).status).toBe(200)
  await f.flush()
  expect(f.rows.reservations[0]).toMatchObject({ calendar_id: one.calendarId, trainer_id: 'trainer-two', trainer_external_event_id: null })
  expect(f.calendarCalls).toEqual(expect.arrayContaining([
    expect.objectContaining({ action: 'enqueue-delete', calendarId: 'personal-one', eventId: 'old-personal-event' }),
    expect.objectContaining({ action: 'update', calendarId: one.calendarId, trainerCalendarEmail: 'personal-two', trainerExternalEventId: null }),
  ]))
  expect(f.notices[0].body).toContain('1号店')
})

test('editing an existing booking enforces trainer conflicts across stores too', async () => {
  const f = fixture()
  f.rows.reservations.push(savedReservation(), { id: 'busy', calendar_id: two.calendarId, trainer_id: 'trainer-two', start_time: startTime, end_time: endTime })
  expect((await f.update({ trainerId: 'trainer-two' })).status).toBe(409)
  expect(f.rows.reservations[0].trainer_id).toBe('trainer-one')
})

test('cancellation notifications identify the booking venue, not the trainer home store', async () => {
  const f = fixture()
  f.rows.reservations.push(savedReservation('trainer-two'))
  expect((await f.cancel()).status).toBe(200)
  expect(f.rpcCalls).toEqual([{ name: 'cancel_reservation_recoverably', args: { p_id: 'existing', p_actor: 'tandjgym@gmail.com' } }])
  expect(f.notices[0].body).toContain('1号店')
  expect(f.notices[0].body).not.toContain('2号店')
})

test('renumbering session titles also updates the personal calendar without changing stores', async () => {
  for (const cumulative of [false, true]) {
    const f = fixture()
    f.rows.reservations.push({ ...savedReservation('trainer-two'), title: 'old title' })
    if (cumulative) f.rows.users[0].plan = 'ダイエットコース'
    const result = cumulative
      ? await f.titles.updateAllTitles('member-one')
      : await f.titles.updateMonthlyTitles('member-one', 2026, 11)
    expect(result).toBe(true)
    expect(f.calendarCalls[0]).toMatchObject({ action: 'renumber', calendarId: one.calendarId, trainerCalendarEmail: 'personal-two', trainerExternalEventId: 'old-personal-event' })
    expect(f.rows.reservations[0].trainer_external_event_id).toBe('renumbered-personal-event')
  }
})

test('store-label backfill reuses only future saved member bookings without touching history or in-flight work', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      CREATE TABLE trainers (id text PRIMARY KEY, google_calendar_id text);
      CREATE TABLE reservations (id text, calendar_id text, trainer_id text, client_id text, start_time timestamptz,
        external_event_id text, calendar_sync_status text, calendar_sync_action text, calendar_sync_error text);
      INSERT INTO trainers VALUES ('t','personal');
      INSERT INTO reservations VALUES
        ('one','${one.calendarId}','t','m',now()+interval '1 day','e1','synced','create',NULL),
        ('two','${two.calendarId}','t','m',now()+interval '1 day','e2','synced','create',NULL),
        ('past','${one.calendarId}','t','m',now()-interval '1 day','e3','synced','create',NULL),
        ('inflight','${one.calendarId}','t','m',now()+interval '1 day','e4','processing','update',NULL),
        ('new','${one.calendarId}','t','m',now()+interval '1 day',NULL,'pending','create',NULL),
        ('blocked','${one.calendarId}','t',NULL,now()+interval '1 day','e6','synced','create',NULL);
    `)
    await db.exec(fs.readFileSync('tests/fixtures/20261203_reservation_store_calendar_labels.sql', 'utf8'))
    expect((await db.query("SELECT id, external_event_id FROM reservations WHERE calendar_sync_status='pending' AND calendar_sync_action='update' ORDER BY id")).rows)
      .toEqual([{ id: 'one', external_event_id: 'e1' }, { id: 'two', external_event_id: 'e2' }])
    expect((await db.query("SELECT id, calendar_sync_status FROM reservations WHERE id IN ('past','inflight') ORDER BY id")).rows)
      .toEqual([{ id: 'inflight', calendar_sync_status: 'processing' }, { id: 'past', calendar_sync_status: 'synced' }])
  } finally { await db.close() }
})

test('booking allows all active trainers but store shift backgrounds contain only the home-store trainers', async () => {
  const f = fixture()
  f.rows.trainer_shift_templates.push(
    { id: 'template-one', trainer_id: 'trainer-one', day_of_week: 3, start_time: '09:00:00', end_time: '21:00:00' },
    { id: 'template-two', trainer_id: 'trainer-two', day_of_week: 3, start_time: '10:00:00', end_time: '17:00:00' },
  )
  const response = await f.trainers.GET(new NextRequest('http://test/api/admin/trainers?booking=true&storeId=ignored'))
  expect((await response.json()).trainers.map((trainer: any) => trainer.id)).toEqual(['trainer-one', 'trainer-two'])
  const calendar = await f.calendar.GET(new NextRequest(`http://test/api/calendar?token=token-two&storeId=${one.id}&scope=availability`))
  const data = (await calendar.json()).data
  expect(data.calendarId).toBe(one.calendarId)
  expect(data.trainers.map((trainer: any) => trainer.id)).toEqual(['trainer-one', 'trainer-two'])
  expect(data.shifts.map((shift: any) => shift.trainerId)).toEqual(['trainer-one'])
  expect(data.templates.map((shift: any) => shift.trainerId)).toEqual(['trainer-one'])
  expect(data.trainers.find((trainer: any) => trainer.id === 'trainer-two').storeId).toBe(two.id)
  f.setUser({ id: 'admin', isAdmin: true, storeId: two.id, calendarId: two.calendarId })
  const second = (await (await f.calendar.GET(new NextRequest('http://test/api/calendar?scope=availability'))).json()).data
  expect(second.shifts.map((shift: any) => shift.trainerId)).toEqual(['trainer-two'])
  expect(second.templates.map((shift: any) => shift.trainerId)).toEqual(['trainer-two'])
})

test('a logged-in trainer can use another trainer working hours without using their own shifts', async () => {
  const f = fixture()
  f.rows.trainer_shifts = []
  f.rows.trainer_shift_templates.push({ trainer_id: 'trainer-one', day_of_week: 4, start_time: '10:00:00', end_time: '17:00:00' })
  const get = async (trainerId: string) => (await (await f.slotsApi.GET(new NextRequest(`http://test/api/trainer/booking-slots?token=token-two&trainerId=${trainerId}&storeId=${one.id}&date=2026-12-10&duration=60`))).json()).slots
  expect(await get('trainer-two')).toEqual([])
  expect((await get('trainer-one')).map((slot: any) => slot.localStart)).toContain('2026-12-10T16:00')
})

test('personal calendar is scoped to the authenticated trainer across stores, not request-supplied trainer or store ids', async () => {
  const f = fixture()
  f.rows.reservations.push(
    { ...savedReservation('trainer-two'), id: 'own-one' },
    { ...savedReservation('trainer-two'), id: 'own-two', calendar_id: two.calendarId, client_id: 'member-two' },
    { ...savedReservation('trainer-one'), id: 'other' },
  )
  const mine = await f.calendar.GET(new NextRequest(`http://test/api/calendar?token=token-two&view=mine&storeId=${one.id}&trainerId=trainer-one&scope=reservations`))
  const data = (await mine.json()).data
  expect(data.personalTrainerId).toBe('trainer-two')
  expect(data.calendarId).toBeNull()
  expect(data.reservations.map((row: any) => row.id)).toEqual(['own-one', 'own-two'])
  const admin = (await (await f.calendar.GET(new NextRequest('http://test/api/calendar?scope=reservations'))).json()).data
  expect(admin.calendarId).toBe(one.calendarId)
  expect(admin.reservations.map((row: any) => row.id)).toEqual(['own-one', 'other'])
  expect((await f.calendar.GET(new NextRequest('http://test/api/calendar?token=client-a&view=mine'))).status).toBe(403)
  expect((await f.calendar.GET(new NextRequest('http://test/api/calendar?token=invalid&view=mine'))).status).toBe(401)
})

test('store booking view shows reservation names for every trainer without unnecessary emails or notes', async () => {
  const f = fixture()
  f.rows.reservations.push({ ...savedReservation('trainer-two'), notes: 'private note' }, { ...savedReservation('trainer-one'), id: 'another-booking' })
  const result = await f.calendar.GET(new NextRequest(`http://test/api/calendar?token=token-two&view=store&storeId=${one.id}&scope=reservations`))
  const data = (await result.json()).data
  expect(data.reservations).toHaveLength(2)
  for (const row of data.reservations) {
    expect(row.title).toBe('確認会員1/4')
    expect(row.client).toEqual({ id: 'member-one', fullName: '確認会員A', plan: '月4回' })
    expect(row.notes).toBeUndefined()
    expect(row.trainerId).toBeTruthy()
  }
  expect(JSON.stringify(data)).not.toMatch(/a@example\.test|private note/)
})

test('booking slots combine personal conflicts, store capacity and store-wide blocked time', async () => {
  const f = fixture()
  f.rows.reservations.push(
    { id: 'other-store', calendar_id: two.calendarId, trainer_id: 'trainer-two', start_time: startTime, end_time: endTime },
    { id: 'venue', calendar_id: one.calendarId, trainer_id: 'trainer-one', start_time: '2026-12-10T04:00:00.000Z', end_time: '2026-12-10T05:00:00.000Z' },
  )
  f.rows.blocked_times.push({ calendar_id: one.calendarId, start_time: '2026-12-10T06:00:00.000Z', end_time: '2026-12-10T07:00:00.000Z' })
  const get = async (storeId: string, duration = 60) => (await (await f.slotsApi.GET(new NextRequest(`http://test/api/trainer/booking-slots?token=token-two&storeId=${storeId}&date=2026-12-10&duration=${duration}`))).json()).slots.map((slot: any) => slot.localStart.slice(11))
  const firstStore = await get(one.id)
  expect(firstStore).toContain('09:00')
  expect(firstStore).not.toContain('09:30')
  expect(firstStore).not.toContain('10:00')
  expect(firstStore).toContain('11:00')
  expect(firstStore).not.toContain('13:00')
  expect(firstStore).not.toContain('15:00')
  expect(firstStore).toContain('16:00')
  const secondStore = await get(two.id)
  expect(secondStore).not.toContain('10:00')
  expect(secondStore).toContain('13:00')
  expect(secondStore).toContain('15:00')
  expect(await get(one.id, 90)).not.toContain('09:00')
})

test('booking slots use templates when present and fail closed on invalid authentication or unavailable data', async () => {
  const f = fixture()
  f.rows.trainer_shifts = []
  const request = (query = '') => new NextRequest(`http://test/api/trainer/booking-slots?token=token-two&date=2026-12-10&duration=60${query}`)
  expect((await (await f.slotsApi.GET(request())).json()).slots).toEqual([])
  f.rows.trainer_shift_templates.push({ trainer_id: 'trainer-two', day_of_week: 4, start_time: '09:00:00', end_time: '12:00:00' })
  const slots = (await (await f.slotsApi.GET(request())).json()).slots
  expect(slots[0].localStart).toBe('2026-12-10T09:00')
  expect(slots.at(-1).localStart).toBe('2026-12-10T11:00')
  expect((await f.slotsApi.GET(new NextRequest('http://test/api/trainer/booking-slots?date=2026-12-10'))).status).toBe(401)
  expect((await f.slotsApi.GET(request('&trainerId=inactive'))).status).toBe(404)
  expect((await f.slotsApi.GET(new NextRequest('http://test/api/trainer/booking-slots?token=token-two&date=2026-02-30'))).status).toBe(400)
  expect((await f.slotsApi.GET(new NextRequest('http://test/api/trainer/booking-slots?token=token-two&date=2026-12-10&duration=0'))).status).toBe(400)
  f.failTable('reservations')
  expect((await f.slotsApi.GET(request())).status).toBe(503)
})

test('slot generation handles JST boundaries, elapsed time and adjacent reservations', async () => {
  expect(bookingDay('2026-02-30')).toBeNull()
  expect(bookingDay('2026-12-10')?.start).toBe(Date.parse('2026-12-09T15:00:00Z'))
  const result = availableBookingSlots({ date: '2026-12-10', duration: 60,
    now: Date.parse('2026-12-10T00:15:00Z'),
    working: [{ startTime: '2026-12-10T09:00:00+09:00', endTime: '2026-12-10T12:00:00+09:00' }],
    busy: [{ startTime: '2026-12-10T11:00:00+09:00', endTime: '2026-12-10T12:00:00+09:00' }],
  })
  expect(result.map(slot => slot.localStart.slice(11))).toEqual(['09:30', '10:00'])
})

for (const width of [375, 1280]) {
  test(`booking form preserves the selected venue and offers both trainers at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 900 })
    const writes: any[] = []
    const memberStores: string[] = []
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      let result: any = {}
      if (url.pathname === '/api/auth/session') result = null
      else if (url.pathname === '/api/auth/trainer-token') result = { trainer: { id: 'trainer-two', name: '確認担当B', storeId: two.id, stores: stores.RESERVATION_STORES.map(store => ({ id: store.id, name: store.name })) } }
      else if (url.pathname === '/api/admin/members') {
        memberStores.push(url.searchParams.get('storeId') || '')
        result = { data: { members: [{ id: 'member-one', full_name: '確認会員A', status: 'active', plan: '月4回' }] } }
      } else if (url.pathname === '/api/admin/trainers') result = { trainers: [
        { id: 'trainer-one', full_name: '確認担当A', store_id: one.id, status: 'active' },
        { id: 'trainer-two', full_name: '確認担当B', store_id: two.id, status: 'active' },
      ] }
      else if (url.pathname === '/api/shifts') result = { data: { shifts: [], templates: [] } }
      else if (url.pathname === '/api/trainer/booking-slots') result = browserBookingSlots(url)
      else if (url.pathname === '/api/admin/reservations') {
        writes.push(route.request().postDataJSON())
        result = { reservation: { id: 'new' } }
      }
      await route.fulfill({ json: result })
    })
    await page.goto(`/admin/reservations/new?trainerToken=token-two&storeId=${one.id}&startTime=2026-12-10T10:00&trainerId=trainer-two`)
    await expect(page.getByLabel('担当トレーナー')).toHaveValue('trainer-two', { timeout: 15000 })
    await expect(page.getByLabel('担当トレーナー').locator('option')).toHaveCount(3)
    await expect(page.getByRole('combobox', { name: '店舗', exact: true })).toHaveValue(one.id)
    const badge = await page.getByRole('combobox', { name: '店舗', exact: true }).boundingBox()
    expect(badge!.y).toBeGreaterThanOrEqual(56)
    await page.getByLabel('会員選択', { exact: false }).selectOption('member-one')
    await expect(page.getByLabel('担当トレーナー')).toBeEnabled()
    expect(memberStores.every(value => value === one.id)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`booking-${width}.png`), fullPage: true })
    await page.getByRole('button', { name: '予約作成', exact: true }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toMatchObject({ calendarId: one.id, clientId: 'member-one', trainerId: 'trainer-two' })
    await expect(page.getByText('予約が正常に作成されました', { exact: true })).toBeVisible()
    await expect(page).toHaveURL(/\/trainer\/token-two$/)
    await expect(page.getByRole('heading', { name: '店舗予約', exact: true })).toBeVisible()
    await expect(page.locator('[data-store-booking-calendar="true"]')).toBeVisible()
    expect(errors).toEqual([])
  })
}

for (const width of [375, 1280]) {
  for (const asTrainer of [false, true]) {
    test(`booking store selector reloads members and preserves entered values (${asTrainer ? 'trainer' : 'admin'}, ${width}px)`, async ({ page }, testInfo) => {
      test.setTimeout(90_000)
      await page.setViewportSize({ width, height: 900 })
      await page.context().addCookies([{ name: 'admin_store_preference', value: one.id, url: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000' }])
      const writes: any[] = []
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url())
        let result: any = {}
        if (url.pathname === '/api/auth/session') result = asTrainer ? null : { user: { id: 'admin', role: 'ADMIN', email: two.calendarId }, expires: '2099-01-01' }
        else if (url.pathname === '/api/auth/trainer-token') result = { trainer: { id: 'trainer-two', name: '確認担当B', storeId: two.id } }
        else if (url.pathname === '/api/admin/members') {
          const cookieStore = (await page.context().cookies()).find(cookie => cookie.name === 'admin_store_preference')?.value
          const selectedStore = asTrainer ? url.searchParams.get('storeId') : cookieStore
          result = { data: { members: [{ id: selectedStore === two.id ? 'member-two' : 'member-one', full_name: selectedStore === two.id ? '確認会員B' : '確認会員A', status: 'active', plan: '月4回' }] } }
        } else if (url.pathname === '/api/admin/trainers') result = { trainers: [
          { id: 'trainer-one', full_name: '確認担当A', store_id: one.id, status: 'active' },
          { id: 'trainer-two', full_name: '確認担当B', store_id: two.id, status: 'active' },
        ] }
        else if (url.pathname === '/api/shifts') result = { data: { shifts: [], templates: [] } }
        else if (url.pathname === '/api/trainer/booking-slots') result = browserBookingSlots(url)
        else if (url.pathname === '/api/admin/reservations') { writes.push(route.request().postDataJSON()); result = { reservation: { id: 'new' } } }
        await route.fulfill({ json: result })
      })
      await page.goto(`/admin/reservations/new?storeId=${one.id}&startTime=2026-12-10T10:00&trainerId=trainer-two${asTrainer ? '&trainerToken=token-two' : ''}`)
      const storeSelector = page.getByRole('combobox', { name: '店舗', exact: true })
      await expect(storeSelector).toHaveValue(one.id)
      await page.getByLabel('会員選択', { exact: false }).selectOption('member-one')
      await page.locator('textarea[name="notes"]').fill('店舗を変えても残すメモ')
      if (asTrainer) await page.getByLabel('空き時間', { exact: false }).selectOption('2026-12-10T11:30')
      else await page.getByLabel('開始日時', { exact: false }).fill('2026-12-10T11:30')
      await page.locator('#duration').selectOption('90')
      await page.getByLabel('担当トレーナー').selectOption('trainer-one')
      await storeSelector.selectOption(two.id)
      await expect(page.getByLabel('会員選択', { exact: false }).locator('option[value="member-two"]')).toBeAttached()
      await expect(page.getByLabel('会員選択', { exact: false })).toHaveValue('')
      await expect(page.getByLabel('会員選択', { exact: false }).locator('option[value="member-one"]')).toHaveCount(0)
      await expect(page.getByLabel('担当トレーナー')).toHaveValue('trainer-one')
      await expect(page.locator('textarea[name="notes"]')).toHaveValue('店舗を変えても残すメモ')
      await expect(page.getByLabel(asTrainer ? '空き時間' : '開始日時', { exact: false })).toHaveValue('2026-12-10T11:30')
      await expect(page.locator('#duration')).toHaveValue('90')
      await expect(storeSelector).toHaveValue(two.id)
      await expect(page).toHaveURL(new RegExp(`storeId=${two.id}`))
      if (!asTrainer) expect((await page.context().cookies()).find(cookie => cookie.name === 'admin_store_preference')?.value).toBe(two.id)
      await page.getByLabel('会員選択', { exact: false }).selectOption('member-two')
      const bounds = await storeSelector.boundingBox()
      expect(bounds!.y).toBeGreaterThanOrEqual(56)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`store-selector-${asTrainer ? 'trainer' : 'admin'}-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: '予約作成', exact: true }).click()
      await expect.poll(() => writes.length).toBe(1)
      expect(writes[0]).toMatchObject({ calendarId: two.id, clientId: 'member-two', trainerId: 'trainer-one', startTime: '2026-12-10T02:30:00.000Z', duration: 90, notes: '店舗を変えても残すメモ' })
      expect(errors).toEqual([])
    })
  }

  test(`personal calendar shows both stores and only the authenticated trainer column at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 900 })
    await page.clock.install({ time: new Date('2026-12-03T01:00:00Z') })
    const errors: string[] = []
    const calendarRequests: string[] = []
    const writes: string[] = []
    const created: any[] = []
    let calendarUnavailable = true
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      if (route.request().method() !== 'GET' && !url.pathname.startsWith('/api/auth/')) writes.push(url.pathname)
      let result: any = {}
      if (url.pathname === '/api/auth/session') result = null
      else if (url.pathname === '/api/auth/trainer-token') result = { trainer: { id: 'trainer-two', name: '確認担当B', storeId: two.id, stores: stores.RESERVATION_STORES.map(store => ({ id: store.id, name: store.name })) } }
      else if (url.pathname === '/api/calendar') {
        calendarRequests.push(url.searchParams.get('view') || '')
        if (calendarUnavailable) {
          await route.fulfill({ status: 503, json: { error: 'unavailable' } })
          return
        }
        result = { data: {
          calendarId: null, personalTrainerId: 'trainer-two', weekStartsOn: 1,
          reservations: [...stores.RESERVATION_STORES.map((store, index) => ({ id: `booking-${store.id}`, title: '確認会員1/4', startTime: index ? '2026-12-10T05:00:00Z' : startTime, endTime: index ? '2026-12-10T06:00:00Z' : endTime, calendarId: store.calendarId, trainerId: 'trainer-two', client: { id: 'member', fullName: '確認会員', email: 'member@example.test', plan: '月4回' } })), ...created],
          trainers: [{ id: 'trainer-one', name: '確認担当A' }, { id: 'trainer-two', name: '確認担当B' }],
          shifts: ['trainer-one', 'trainer-two'].map(trainerId => ({ id: trainerId, trainerId, startTime, endTime })), templates: [],
        } }
      } else if (url.pathname === '/api/admin/trainers') result = { trainers: [{ id: 'trainer-two', full_name: '確認担当B', store_id: two.id, status: 'active' }] }
      else if (url.pathname === '/api/admin/members') result = { data: { members: [{ id: 'new-member', full_name: '追加会員', status: 'active', plan: '月4回' }] } }
      else if (url.pathname === '/api/shifts') result = { data: { shifts: [], templates: [] } }
      else if (url.pathname === '/api/trainer/booking-slots') result = browserBookingSlots(url)
      else if (url.pathname === '/api/admin/reservations') {
        const body = route.request().postDataJSON()
        created.push({ id: 'new-reservation', title: '追加会員1/4', startTime: body.startTime, endTime: new Date(Date.parse(body.startTime) + body.duration * 60000).toISOString(), calendarId: two.calendarId, trainerId: body.trainerId, client: { id: 'new-member', fullName: '追加会員', email: 'member@example.test', plan: '月4回' } })
        result = { reservation: { id: 'new-reservation' } }
      }
      await route.fulfill({ json: result })
    })
    await page.goto(`/trainer/token-two?view=mine&storeId=${one.id}`)
    await expect(page.getByRole('alert').filter({ hasText: '予約を取得できませんでした' })).toBeVisible()
    calendarUnavailable = false
    await page.getByRole('button', { name: '担当予定を再取得', exact: true }).click()
    const firstStoreEvent = page.getByTitle(/^1号店 確認会員/)
    await expect(firstStoreEvent).toBeVisible()
    await expect(firstStoreEvent).toHaveText('確認会員1/4')
    await expect(firstStoreEvent).toHaveCSS('background-color', 'rgb(5, 150, 105)')
    await expect(page.getByTitle(/^2号店 確認会員/)).toHaveText('確認会員1/4')
    await expect(page.getByTitle(/^2号店 確認会員/)).toHaveCSS('background-color', 'rgb(234, 88, 12)')
    await expect(page.locator('[data-calendar-legend]').getByText(/^[12]号店$/)).toHaveCount(2)
    await expect(page.getByRole('button', { name: '1号店', exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '担当予定', exact: true })).toBeVisible()
    const calendarEdges = await page.locator('[data-personal-schedule="true"]').evaluate(calendar => {
      const parent = calendar.parentElement!.getBoundingClientRect()
      const bounds = calendar.getBoundingClientRect()
      const grid = calendar.querySelectorAll('.grid-cols-7')[1]
      const firstCell = grid.firstElementChild!.getBoundingClientRect()
      const lastCell = grid.children[6].getBoundingClientRect()
      return { parentLeft: parent.left, parentRight: parent.right, left: bounds.left, right: bounds.right, firstCellLeft: firstCell.left, lastCellRight: lastCell.right }
    })
    expect(calendarEdges.left).toBeGreaterThanOrEqual(calendarEdges.parentLeft)
    expect(calendarEdges.right).toBeLessThanOrEqual(calendarEdges.parentRight)
    expect(calendarEdges.firstCellLeft).toBeGreaterThanOrEqual(0)
    expect(calendarEdges.lastCellRight).toBeLessThanOrEqual(calendarEdges.parentRight)
    const countBeforeRefresh = calendarRequests.length
    await page.getByRole('button', { name: '担当予定を更新', exact: true }).click()
    await expect.poll(() => calendarRequests.length).toBeGreaterThan(countBeforeRefresh)
    expect(calendarRequests.every(view => view === 'mine')).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`personal-calendar-${width}.png`), fullPage: true })
    await firstStoreEvent.click()
    await expect(page.getByText('確認担当A', { exact: true })).toHaveCount(0)
    await expect(page.getByText('確認担当B', { exact: true }).last()).toBeVisible()
    await expect(page.getByTitle(/^1号店 確認会員/)).toHaveText('確認会員1/4')
    const timelineBounds = await page.locator('[data-reservation-timeline]').boundingBox()
    const navBounds = await page.locator('[data-bottom-nav]').boundingBox()
    expect(timelineBounds!.y + timelineBounds!.height).toBeLessThanOrEqual(navBounds!.y)
    await page.screenshot({ path: testInfo.outputPath(`timeline-${width}.png`), fullPage: true })
    const secondStoreEvent = page.getByTitle(/^2号店 確認会員/)
    await expect(secondStoreEvent).toBeVisible()
    await expect(secondStoreEvent).toHaveText('確認会員1/4')
    await expect(secondStoreEvent).toHaveCSS('background-color', 'rgb(234, 88, 12)')
    await expect(page.locator('[data-calendar-legend]').getByText(/^[12]号店$/)).toHaveCount(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect(page.locator('header').getByRole('button', { name: '予約する', exact: true })).toHaveCount(0)
    await page.getByRole('link', { name: '店舗予約', exact: true }).click()
    await page.locator('[data-calendar-date="2026-12-03"]').click()
    await page.getByRole('button', { name: '12:00〜13:00に予約する', exact: true }).click()
    await expect(page).toHaveURL(/\/admin\/reservations\/new\?/)
    expect(new URL(page.url()).searchParams.get('trainerId')).toBe('trainer-two')
    expect(new URL(page.url()).searchParams.get('storeId')).toBe(two.id)
    expect(writes).toEqual([])
    await expect(page.getByLabel('担当トレーナー')).toHaveValue('trainer-two')
    await page.getByLabel('会員選択', { exact: false }).selectOption('new-member')
    await page.getByRole('combobox', { name: '空き時間', exact: false }).selectOption('2026-12-03T12:00')
    await expect(page.getByRole('button', { name: '予約作成', exact: true })).toBeEnabled()
    await page.getByRole('button', { name: '予約作成', exact: true }).click()
    await expect(page).toHaveURL(/\/trainer\/token-two$/)
    await expect(page.getByTitle(/^2号店 追加会員/)).toBeVisible()
    expect(writes).toEqual(['/api/admin/reservations'])
    expect(errors).toEqual([])
  })

  test(`administrator calendar remains store-scoped with all trainer columns at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 900 })
    await page.clock.install({ time: new Date('2026-12-03T01:00:00Z') })
    await page.context().addCookies([{ name: 'admin_store_preference', value: one.id, url: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000' }])
    const views: string[] = []
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      let result: any = {}
      if (url.pathname === '/api/auth/session') result = { user: { id: 'admin', role: 'ADMIN', email: one.calendarId }, expires: '2099-01-01' }
      else if (url.pathname === '/api/admin/stores') result = { stores: stores.RESERVATION_STORES.map(store => ({ id: store.id, name: store.fullName, calendar_id: store.calendarId, status: 'active' })) }
      else if (url.pathname === '/api/calendar') {
        views.push(url.searchParams.get('view') || '')
        result = { data: { calendarId: one.calendarId, weekStartsOn: 1,
          reservations: ['trainer-one', 'trainer-two'].map((trainerId, index) => ({ id: trainerId, trainerId, title: `確認${index}1/4`, startTime, endTime, calendarId: one.calendarId, client: { id: `member-${index}`, fullName: `確認${index}`, email: 'member@example.test' } })),
          trainers: [{ id: 'trainer-one', name: '確認担当A' }, { id: 'trainer-two', name: '確認担当B' }],
          shifts: [], templates: [],
        } }
      }
      await route.fulfill({ json: result })
    })
    await page.goto('/dashboard?tab=home')
    await expect(page.locator('[data-personal-schedule="false"]')).toBeVisible({ timeout: 15000 })
    const chips = page.getByTitle(/^1号店 確認/)
    await expect(chips).toHaveCount(2)
    expect(views.every(view => view !== 'mine')).toBe(true)
    await chips.first().click()
    await expect(page.getByText('確認担当A', { exact: true })).toBeVisible()
    await expect(page.getByText('確認担当B', { exact: true })).toBeVisible()
    await expect(page.getByText('予約可能時間(シフト)', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`admin-calendar-${width}.png`), fullPage: true })
  })
}

test('trainer booking defaults to self, retries failed availability and requires a new valid slot when the venue changes', async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 375, height: 900 })
  let unavailable = true
  const writes: any[] = []
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    let result: any = {}
    if (url.pathname === '/api/auth/session') result = null
    else if (url.pathname === '/api/auth/trainer-token') result = { trainer: { id: 'trainer-two', name: '確認担当B', storeId: two.id } }
    else if (url.pathname === '/api/admin/members') {
      const second = url.searchParams.get('storeId') === two.id
      result = { data: { members: [{ id: second ? 'member-two' : 'member-one', full_name: second ? '確認会員B' : '確認会員A', status: 'active', plan: '月4回' }] } }
    } else if (url.pathname === '/api/admin/trainers') result = { trainers: [{ id: 'trainer-two', full_name: '確認担当B', status: 'active', store_id: two.id }] }
    else if (url.pathname === '/api/shifts') result = { data: { shifts: [], templates: [] } }
    else if (url.pathname === '/api/trainer/booking-slots') {
      if (unavailable) { await route.fulfill({ status: 503, json: { error: '空き時間を確認できませんでした' } }); return }
      const hour = url.searchParams.get('storeId') === one.id ? '10:00' : '14:00'
      result = { slots: browserBookingSlots(url).slots.filter(slot => slot.localStart.endsWith(hour)) }
    } else if (url.pathname === '/api/admin/reservations') { writes.push(route.request().postDataJSON()); result = { reservation: { id: 'new' } } }
    await route.fulfill({ json: result })
  })
  await page.goto(`/admin/reservations/new?trainerToken=token-two&storeId=${one.id}&startTime=2026-12-10T10:00`)
  await expect(page.getByLabel('担当トレーナー')).toHaveValue('trainer-two')
  await expect(page.getByRole('alert').filter({ hasText: '空き時間を確認できませんでした' })).toBeVisible()
  const submit = page.getByRole('button', { name: '予約作成', exact: true })
  await expect(submit).toBeDisabled()
  unavailable = false
  await page.getByRole('button', { name: '空き時間を再取得', exact: true }).click()
  await expect(page.getByRole('combobox', { name: '空き時間', exact: false })).toHaveValue('2026-12-10T10:00')
  await page.getByRole('combobox', { name: '店舗', exact: true }).selectOption(two.id)
  await expect(page.getByRole('combobox', { name: '空き時間', exact: false }).locator('option[value="2026-12-10T14:00"]')).toBeAttached()
  await expect(page.getByRole('combobox', { name: '空き時間', exact: false })).toHaveValue('')
  await expect(submit).toBeDisabled()
  await page.getByRole('combobox', { name: '空き時間', exact: false }).selectOption('2026-12-10T14:00')
  await page.getByLabel('会員選択', { exact: false }).selectOption('member-two')
  await expect(submit).toBeEnabled()
  await page.screenshot({ path: testInfo.outputPath('available-slot-selection.png'), fullPage: true })
  await submit.click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ calendarId: two.id, trainerId: 'trainer-two', clientId: 'member-two', startTime: '2026-12-10T05:00:00.000Z' })
})
