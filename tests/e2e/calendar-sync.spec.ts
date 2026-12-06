import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { runBackgroundTask } from '../../src/lib/background-task'
import * as reservationStore from '../../src/lib/reservation-store'

test.describe.configure({ mode: 'serial' })

function load(file: string, mocks: Record<string, any>, env: Record<string, string> = {}) {
  const module = { exports: {} as any }
  const source = ts.transpileModule(fs.readFileSync(path.join(process.cwd(), file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(source, {
    module, exports: module.exports, process: { env }, Date, Promise,
    console: { log() {}, warn() {}, error() {} },
    require(name: string) {
      if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`)
      return mocks[name]
    },
  })
  return module.exports
}

function parts(value: string) {
  const result: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    if (value[i] === ')') depth--
    if (value[i] === ',' && depth === 0) { result.push(value.slice(start, i)); start = i + 1 }
  }
  return [...result, value.slice(start)]
}

function matches(row: any, expression: string): boolean {
  if (expression.startsWith('and(')) return parts(expression.slice(4, -1)).every(item => matches(row, item))
  const [, column, operator, value] = expression.match(/^([\w_]+)\.(eq|in|lt|is)\.(.*)$/) || []
  if (!column) throw new Error(`Invalid filter: ${expression}`)
  if (operator === 'eq') return row[column] === value
  if (operator === 'in') return value.slice(1, -1).split(',').includes(row[column])
  if (operator === 'is') return value === 'null' && row[column] == null
  return row[column] != null && Date.parse(row[column]) < Date.parse(value)
}

function syncFixture(rows: any[]) {
  const calls: any[] = []
  let failPersistence = false
  const db = {
    from(table: string) {
      const filters: ((row: any) => boolean)[] = []
      let update: any
      let maximum = Infinity
      const query: any = {
        update(value: any) { update = value; return query },
        select() { return query },
        eq(key: string, value: any) { filters.push(row => row[key] === value); return query },
        in(key: string, values: any[]) { filters.push(row => values.includes(row[key])); return query },
        gte(key: string, value: string) { filters.push(row => Date.parse(row[key]) >= Date.parse(value)); return query },
        or(value: string) { filters.push(row => parts(value).some(item => matches(row, item))); return query },
        order() { return query },
        limit(value: number) { maximum = value; return query },
        maybeSingle() { return execute(true) },
        single() { return execute(true) },
        then(resolve: any, reject: any) { return execute(false).then(resolve, reject) },
      }
      async function execute(single: boolean) {
        if (table !== 'reservations') return { data: single ? null : [], error: null }
        if (update?.external_event_id && failPersistence) {
          failPersistence = false
          return { data: null, error: { message: 'temporary write failure' } }
        }
        const selected = rows.filter(row => filters.every(filter => filter(row))).slice(0, maximum)
        if (update) selected.forEach(row => Object.assign(row, update))
        return { data: single ? selected[0] || null : selected.map(row => ({ ...row })), error: null }
      }
      return query
    },
  }
  const calendar = {
    async createEvent(payload: any) { calls.push({ action: 'create', ...payload }); return { eventId: `r${payload.reservationId}` } },
    async updateEvent(eventId: string, payload: any) { calls.push({ action: 'update', eventId, ...payload }) },
  }
  const api = load('src/lib/reservation-calendar-sync.ts', {
    '@/lib/supabase': { supabaseAdmin: db },
    '@/lib/google-calendar': { createGoogleCalendarService: () => calendar },
    '@/lib/title-utils': { getReservationCalendarTitle: (title: string) => title },
  })
  return { api, calls, calendar, failNextPersistence: () => { failPersistence = true } }
}

function reservation(status: string, minutesAgo = 11, id = 'reservation') {
  return {
    id, title: 'Test reservation', start_time: new Date(Date.now() + 86400000).toISOString(),
    end_time: new Date(Date.now() + 90000000).toISOString(), calendar_id: 'calendar',
    calendar_sync_status: status, calendar_sync_action: 'create',
    calendar_sync_attempted_at: new Date(Date.now() - minutesAgo * 60000).toISOString(), external_event_id: null,
  }
}

function payload(row: any) {
  return { reservationId: row.id, title: row.title, startTime: row.start_time, endTime: row.end_time, calendarId: row.calendar_id, clientName: 'Test', clientEmail: 'trial@system' }
}

test('background work registers with Vercel request context before the response ends', async () => {
  const key = Symbol.for('@vercel/request-context')
  const previous = (globalThis as any)[key]
  const registered: Promise<void>[] = []
  let complete = false
  let finish!: () => void
  const waiting = new Promise<void>(resolve => { finish = resolve })
  try {
    ;(globalThis as any)[key] = { get: () => ({ waitUntil: (promise: Promise<void>) => registered.push(promise) }) }
    const task = runBackgroundTask('test', async () => { await waiting; complete = true })
    expect(registered).toEqual([task])
    expect(complete).toBe(false)
    finish()
    await registered[0]
    expect(complete).toBe(true)
  } finally { (globalThis as any)[key] = previous }
})

test('background errors are caught, including synchronous task failures', async () => {
  const errors: any[] = []
  const previous = console.error
  console.error = (...args) => { errors.push(args) }
  try {
    await runBackgroundTask('test-error', () => { throw new Error('expected') })
    expect(errors).toHaveLength(1)
    expect(errors[0][0]).toContain('test-error')
  } finally { console.error = previous }
})

for (const state of ['pending', 'failed', 'processing']) {
  test(`${state} reservation retries without sending notifications`, async () => {
    const row = reservation(state)
    const { api, calls } = syncFixture([row])
    await api.retryPendingCalendarCreates()
    expect(row.calendar_sync_status).toBe('synced')
    expect(row.external_event_id).toBe('rreservation')
    expect(calls).toHaveLength(1)
    await api.retryPendingCalendarCreates()
    expect(calls).toHaveLength(1)
  })
}

test('fresh processing and already synced rows cannot be claimed', async () => {
  for (const row of [reservation('processing', 1), reservation('synced')]) {
    const { api, calls } = syncFixture([row])
    await api.createReservationCalendarEvent(payload(row))
    expect(calls).toHaveLength(0)
  }
})

test('processing rows without a timestamp can recover', async () => {
  const row: any = reservation('processing')
  row.calendar_sync_attempted_at = null
  const { api, calls } = syncFixture([row])
  await api.retryPendingCalendarCreates()
  expect(calls).toHaveLength(1)
  expect(row.calendar_sync_status).toBe('synced')
})

test('concurrent retries claim only once', async () => {
  const row = reservation('processing')
  const { api, calls } = syncFixture([row])
  await Promise.all([api.createReservationCalendarEvent(payload(row)), api.createReservationCalendarEvent(payload(row))])
  expect(calls).toHaveLength(1)
})

test('an older worker cannot overwrite a newer pending operation', async () => {
  const row = reservation('pending')
  const { api, calendar } = syncFixture([row])
  calendar.createEvent = async () => {
    row.calendar_sync_status = 'pending'
    row.calendar_sync_action = 'update'
    return { eventId: 'older-result' }
  }
  await api.createReservationCalendarEvent(payload(row))
  expect(row.calendar_sync_status).toBe('pending')
  expect(row.external_event_id).toBeNull()
})

test('failed persistence remains retryable', async () => {
  const row = reservation('pending')
  const { api, failNextPersistence } = syncFixture([row])
  failNextPersistence()
  await api.createReservationCalendarEvent(payload(row))
  expect(row.calendar_sync_status).toBe('failed')
  await api.retryPendingCalendarCreates()
  expect(row.calendar_sync_status).toBe('synced')
})

test('stale updates reuse their event id', async () => {
  const row: any = { ...reservation('processing'), calendar_sync_action: 'update', external_event_id: 'existing' }
  const { api, calls } = syncFixture([row])
  await api.retryPendingCalendarCreates()
  expect(calls).toMatchObject([{ action: 'update', eventId: 'existing' }])
  expect(row.calendar_sync_status).toBe('synced')
})

test('a personal calendar failure keeps the shared event id and retries as an update', async () => {
  const row: any = reservation('pending')
  const f = syncFixture([row])
  f.calendar.createEvent = async () => { throw Object.assign(new Error('personal calendar unavailable'), { sharedEventId: 'saved-shared-event' }) }
  await f.api.createReservationCalendarEvent(payload(row))
  expect(row).toMatchObject({ calendar_sync_status: 'failed', calendar_sync_action: 'update', external_event_id: 'saved-shared-event' })
  await f.api.retryPendingCalendarCreates()
  expect(f.calls).toMatchObject([{ action: 'update', eventId: 'saved-shared-event' }])
  expect(row.calendar_sync_status).toBe('synced')
})

const eventPayload = { reservationId: 'a123-4567', title: 'Test', startTime: '2026-11-19T02:00:00Z', endTime: '2026-11-19T03:00:00Z', clientName: 'Test', clientEmail: 'trial@system', calendarId: 'calendar' }
const existingEvent = { id: 'existing', summary: 'Test', status: 'confirmed', start: { dateTime: '2026-11-19T11:00:00+09:00' }, end: { dateTime: '2026-11-19T12:00:00+09:00' } }

function calendarFixture(events: any, colorId?: string | null) {
  const { GoogleCalendarService } = load('src/lib/google-calendar.ts', {
    googleapis: { google: {} }, './env': { env: {} },
    './reservation-calendar-color': { getReservationCalendarColor: async () => colorId },
    './reservation-store': reservationStore,
  })
  const service = Object.create(GoogleCalendarService.prototype)
  service.calendar = { events }
  return service
}

test('store color is sent on creation without coloring personal trainer calendars', async () => {
  const inserts: any[] = []
  const service = calendarFixture({
    async list() { return { data: { items: [] } } },
    async insert(params: any) { inserts.push(params); return { data: { id: params.requestBody.id } } },
  }, '10')
  await service.createEvent({ ...eventPayload, trainerCalendarEmail: 'trainer-calendar' })
  expect(inserts[0].requestBody.colorId).toBe('10')
  expect(inserts[1].requestBody).not.toHaveProperty('colorId')
})

for (const store of reservationStore.RESERVATION_STORES) {
  test(`personal calendar uses ${store.name} metadata and color independently of the shared trainer color`, async () => {
    const inserts: any[] = []
    const service = calendarFixture({
      async list() { return { data: { items: [] } } },
      async insert(params: any) { inserts.push(params); return { data: { id: params.requestBody.id } } },
    }, '6')
    await service.createEvent({ ...eventPayload, calendarId: store.calendarId, trainerCalendarEmail: 'personal-calendar' })
    expect(inserts[0].requestBody).toMatchObject({ summary: 'Test', colorId: '6', location: store.fullName })
    expect(inserts[1].requestBody).toMatchObject({ summary: `【${store.name}】Test`, colorId: store.googleColorId, location: store.fullName })
    expect(inserts[1].requestBody.description).toContain(`店舗：${store.fullName}`)
  })
}

test('legacy personal events are reused and labeled instead of duplicated', async () => {
  const patches: any[] = []
  const service = calendarFixture({
    async list() { return { data: { items: [existingEvent] } } },
    async patch(params: any) { patches.push(params) },
    async insert() { throw new Error('Must reuse the old event') },
  })
  await service.createEvent({ ...eventPayload, calendarId: 'tandjgym@gmail.com', trainerCalendarEmail: 'personal-calendar' })
  expect(patches).toHaveLength(1)
  expect(patches[0]).toMatchObject({ calendarId: 'personal-calendar', eventId: 'existing', requestBody: { summary: '【1号店】Test', colorId: '10' } })
})

test('retiming a booking updates both calendars using the saved personal event id', async () => {
  const updates: any[] = []
  const service = calendarFixture({ async update(params: any) { updates.push(params) } }, '6')
  expect(await service.updateEvent('shared-event', {
    ...eventPayload, calendarId: 'tandjgym2goutenn@gmail.com', trainerCalendarEmail: 'personal-calendar', trainerExternalEventId: 'personal-event',
  })).toMatchObject({ trainerEventId: 'personal-event' })
  expect(updates).toHaveLength(2)
  expect(updates[0]).toMatchObject({ calendarId: 'tandjgym2goutenn@gmail.com', requestBody: { summary: 'Test', colorId: '6' } })
  expect(updates[1]).toMatchObject({ calendarId: 'personal-calendar', eventId: 'personal-event', requestBody: { summary: '【2号店】Test', colorId: '6' } })
  expect(updates[1].requestBody.start).toEqual(updates[0].requestBody.start)
})

test('a shared calendar configured as a personal calendar is not given a second copy', async () => {
  let count = 0
  const service = calendarFixture({
    async list() { return { data: { items: [] } } },
    async insert() { count++; return { data: { id: 'event' } } },
  })
  await service.createEvent({ ...eventPayload, trainerCalendarEmail: eventPayload.calendarId })
  expect(count).toBe(1)
})

test('personal calendar errors remain retryable instead of reporting a completed sync', async () => {
  const service = calendarFixture({
    async list({ calendarId }: any) { if (calendarId === 'personal') throw new Error('permission denied'); return { data: { items: [] } } },
    async insert() { return { data: { id: 'shared' } } },
  })
  await expect(service.createEvent({ ...eventPayload, trainerCalendarEmail: 'personal' })).rejects.toThrow('permission denied')
})

test('reassigning a previously removed trainer restores the deterministic personal event', async () => {
  const ids: string[] = []
  const patches: any[] = []
  const service = calendarFixture({
    async list() { return { data: { items: [] } } },
    async insert({ calendarId, requestBody }: any) {
      if (calendarId === 'personal') {
        ids.push(requestBody.id)
        if (ids.length === 1) throw { code: 409 }
      }
      return { data: { id: requestBody.id } }
    },
    async get() { return { data: { status: 'cancelled' } } },
    async patch(params: any) { patches.push(params) },
  })
  await service.createEvent({ ...eventPayload, trainerCalendarEmail: 'personal' })
  expect(ids).toEqual(['ta1234567'])
  expect(patches).toMatchObject([{ calendarId: 'personal', eventId: 'ta1234567', requestBody: { status: 'confirmed' } }])
})

test('reservation updates replace or clear the trainer color', async () => {
  for (const color of ['6', null, undefined]) {
    let request: any
    const service = calendarFixture({ async update(params: any) { request = params } }, color)
    await service.updateEvent('existing', eventPayload)
    if (color === undefined) expect(request.requestBody).not.toHaveProperty('colorId')
    else expect(request.requestBody.colorId).toBe(color)
    expect(request.sendUpdates).toBe('none')
  }
})

test('reusing an existing event also applies its trainer color without duplicating it', async () => {
  let patch: any
  const service = calendarFixture({
    async list() { return { data: { items: [existingEvent] } } },
    async patch(params: any) { patch = params },
  }, '9')
  expect(await service.createEvent(eventPayload)).toMatchObject({ eventId: 'existing' })
  expect(patch).toMatchObject({ eventId: 'existing', requestBody: { colorId: '9' }, sendUpdates: 'none' })
})

test('id-conflict recovery also applies the color to the verified existing event', async () => {
  let patch: any
  const service = calendarFixture({
    async list() { return { data: { items: [] } } },
    async insert() { throw { code: 409 } },
    async get() { return { data: existingEvent } },
    async patch(params: any) { patch = params },
  }, '6')
  await service.createEvent(eventPayload)
  expect(patch.requestBody).toEqual({ colorId: '6' })
})

test('Google matching compares actual instants and checks later pages before inserting', async () => {
  let inserts = 0
  let pages = 0
  const service = calendarFixture({
    async list({ pageToken }: any) { pages++; return { data: pageToken ? { items: [existingEvent] } : { items: [], nextPageToken: 'page2' } } },
    async insert() { inserts++; throw new Error('Must reuse the existing event') },
  })
  expect(await service.createEvent(eventPayload)).toMatchObject({ eventId: 'existing' })
  expect(pages).toBe(2)
  expect(inserts).toBe(0)
})

test('Google lookup failures never fall through to an unchecked insert', async () => {
  let inserts = 0
  const service = calendarFixture({ async list() { throw new Error('lookup failed') }, async insert() { inserts++ } })
  await expect(service.createEvent(eventPayload)).rejects.toThrow('lookup failed')
  expect(inserts).toBe(0)
})

for (const cancelled of [false, true]) {
  test(`Google id conflicts are verified before success (cancelled=${cancelled})`, async () => {
    let insertedId: string | undefined
    const service = calendarFixture({
      async list() { return { data: { items: [] } } },
      async insert({ requestBody }: any) { insertedId = requestBody.id; throw { code: 409 } },
      async get() { return { data: { ...existingEvent, status: cancelled ? 'cancelled' : 'confirmed' } } },
    })
    if (cancelled) await expect(service.createEvent(eventPayload)).rejects.toThrow('manual review')
    else expect(await service.createEvent(eventPayload)).toMatchObject({ eventId: 'ra1234567' })
    expect(insertedId).toBe('ra1234567')
  })
}
