import { test, expect } from '@playwright/test'
import { NextRequest, NextResponse } from 'next/server'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as workdays from '../../src/lib/trainer-workdays'
import * as payroll from '../../src/lib/payroll'

function fixture() {
  const today = workdays.tokyoWorkDate()
  const dayTime = (time: string) => `${today}T${time}:00+09:00`
  const rows: Record<string, any[]> = {
    trainers: [{ id: 'owner', full_name: '確認担当', store_id: 'store', status: 'active', access_token: 'valid' }],
    trainer_shifts: [{ id: 'own-shift', trainer_id: 'owner', start_time: dayTime('09:00'), end_time: dayTime('18:00') }, { id: 'foreign-shift', trainer_id: 'other', start_time: dayTime('09:00'), end_time: dayTime('18:00') }],
    trainer_shift_templates: [{ id: 'own-template', trainer_id: 'owner', day_of_week: workdays.workDayOfWeek(today), start_time: '19:00:00', end_time: '20:00:00' }],
    trainer_shift_template_exceptions: [],
    trainer_attendance_records: [
      { id: 'past-own', trainer_id: 'owner', work_date: workdays.addWorkDays(today, -1), attended: true, checked_in_at: `${workdays.addWorkDays(today, -1)}T08:57:00+09:00`, checked_out_at: `${workdays.addWorkDays(today, -1)}T18:04:00+09:00`, clock_in: dayTime('09:00'), clock_out: dayTime('18:00') },
      { id: 'past-other', trainer_id: 'other', work_date: workdays.addWorkDays(today, -1), attended: true },
      { id: 'unattended', trainer_id: 'owner', work_date: workdays.addWorkDays(today, -1), attended: false },
    ],
  }
  const missingColumns = new Set<string>()
  const rpcCalls: any[] = []
  const writes: any[] = []
  let rpcError: any = null
  let exceptionFailure = false
  const db = {
    async rpc(name: string, args: any) { rpcCalls.push({ name, args }); return { data: rpcError ? null : { id: 'saved', checkedInAt: new Date().toISOString() }, error: rpcError } },
    from(table: string) {
      let action = 'select'; let payload: any; let fields = ''; const filters: ((row: any) => boolean)[] = []
      const query: any = {
        select(columns = '') { fields = columns; return query },
        eq(key: string, value: any) { filters.push(row => row[key] === value); return query },
        gte(key: string, value: any) { filters.push(row => row[key] >= value); return query },
        lte(key: string, value: any) { filters.push(row => row[key] <= value); return query },
        lt(key: string, value: any) { filters.push(row => row[key] < value); return query },
        order() { return query },
        insert(value: any) { payload = value; action = 'insert'; return query },
        upsert(value: any) { payload = value; action = 'insert'; return query },
        update(value: any) { payload = value; action = 'update'; return query },
        delete() { action = 'delete'; return query },
        single() { return execute(true) },
        then(resolve: any, reject: any) { return execute(false).then(resolve, reject) },
      }
      async function execute(single: boolean) {
        const missing = Array.from(missingColumns).find(column => fields.includes(column))
        if (missing) return { data: null, error: { code: '42703', message: `column ${missing} does not exist` } }
        if (exceptionFailure && table === 'trainer_shift_template_exceptions' && action !== 'select') return { data: null, error: { code: 'test', message: 'exception save failed' } }
        let selected = (rows[table] || []).filter(row => filters.every(filter => filter(row)))
        if (action !== 'select') writes.push({ table, action, payload })
        if (action === 'insert') { selected = [{ id: `created-${writes.length}`, ...payload }]; rows[table].push(...selected) }
        if (action === 'update') selected.forEach(row => Object.assign(row, payload))
        if (action === 'delete') rows[table] = rows[table].filter(row => !selected.includes(row))
        const data = selected.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !missingColumns.has(key))))
        return { data: single ? data[0] || null : data, error: null }
      }
      return query
    },
  }
  const load = (file: string) => {
    const module = { exports: {} as any }
    const mocks: Record<string, any> = { 'next/server': { NextResponse }, '@/lib/supabase': { supabaseAdmin: db }, '@/lib/payroll': payroll, '@/lib/trainer-workdays': workdays }
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
    vm.runInNewContext(code, { module, exports: module.exports, Date, Promise, URL, Map, Set, console: { error() {} }, require(name: string) { if (!(name in mocks)) throw new Error(name); return mocks[name] } })
    return module.exports
  }
  return { rows, today, dayTime, missingColumns, rpcCalls, writes, attendance: load('src/app/api/trainer/attendance/route.ts'), shifts: load('src/app/api/trainer/shifts/route.ts'), failRpc: (error: any) => { rpcError = error }, failException: () => { exceptionFailure = true } }
}
const post = (url: string, body: object) => new NextRequest(`http://test${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

test('past attendance is returned only for the authenticated trainer and selected month', async () => {
  const f = fixture()
  const previous = workdays.addWorkDays(f.today, -1)
  const response = await f.attendance.GET(new NextRequest(`http://test/api/trainer/attendance?token=valid&month=${previous.slice(0, 7)}`))
  expect(response.status).toBe(200)
  const result = await response.json()
  expect(result.history.items.map((row: any) => row.id)).toEqual(['past-own'])
  expect(result.history.items[0].checkedInAt).toContain('08:57')
  expect(result.history.items[0].checkedOutAt).toContain('18:04')
  expect(result.shifts).toHaveLength(2)
  expect(result.punchesAvailable).toBe(true)
  expect(f.writes).toEqual([])
})

test('missing punch columns never erase saved attendance state or invent timestamps', async () => {
  const f = fixture()
  f.missingColumns.add('checked_in_at'); f.missingColumns.add('checked_out_at')
  const previous = workdays.addWorkDays(f.today, -1)
  const result = await (await f.attendance.GET(new NextRequest(`http://test/api/trainer/attendance?token=valid&month=${previous.slice(0, 7)}`))).json()
  expect(result.punchesAvailable).toBe(false)
  expect(result.history.items[0]).toMatchObject({ attended: true, checkedInAt: null, checkedOutAt: null })
  expect(f.writes).toEqual([])
})

test('recorded attendance remains visible when its shift was removed', async () => {
  const f = fixture()
  f.rows.trainer_attendance_records.push({ id: 'orphan', trainer_id: 'owner', shift_id: null, work_date: f.today, attended: true, checked_in_at: f.dayTime('08:59'), clock_in: f.dayTime('10:00'), clock_out: f.dayTime('11:00') })
  const data = await (await f.attendance.GET(new NextRequest('http://test/api/trainer/attendance?token=valid'))).json()
  expect(data.shifts.some((row: any) => row.attendanceId === 'orphan')).toBe(true)
})

test('punches use server-owned shift times, reject foreign shifts and report missing storage as failure', async () => {
  const f = fixture()
  const response = await f.attendance.POST(post('/api/trainer/attendance', { token: 'valid', action: 'check_in', shiftId: 'own-shift', startTime: 'forged', endTime: 'forged' }))
  expect(response.status).toBe(200)
  expect(f.rpcCalls[0]).toMatchObject({ name: 'record_trainer_attendance_punch', args: { p_trainer_id: 'owner', p_scheduled_start: f.dayTime('09:00'), p_scheduled_end: f.dayTime('18:00'), p_action: 'check_in' } })
  expect((await f.attendance.POST(post('/api/trainer/attendance', { token: 'valid', action: 'check_in', shiftId: 'foreign-shift' }))).status).toBe(404)
  expect((await f.attendance.POST(post('/api/trainer/attendance', { token: 'invalid', action: 'check_in', shiftId: 'own-shift' }))).status).toBe(401)
  f.failRpc({ code: 'PGRST202', message: 'missing function' })
  const unavailable = await f.attendance.POST(post('/api/trainer/attendance', { token: 'valid', action: 'check_in', shiftId: 'own-shift' }))
  expect(unavailable.status).toBe(503)
  expect(await unavailable.json()).toMatchObject({ error: expect.stringContaining('保存は完了していません') })
  expect(f.writes).toEqual([])
})

test('template punches are derived from owned templates and respect day exceptions', async () => {
  const f = fixture()
  const body = { token: 'valid', action: 'check_in', shiftId: `template:own-template:${f.today}`, startTime: 'forged', endTime: 'forged' }
  expect((await f.attendance.POST(post('/api/trainer/attendance', body))).status).toBe(200)
  expect(f.rpcCalls[0].args.p_scheduled_start).toBe(new Date(f.dayTime('19:00')).toISOString())
  f.rows.trainer_shift_template_exceptions.push({ trainer_id: 'owner', template_id: 'own-template', work_date: f.today, start_time: '19:00:00', end_time: '20:00:00' })
  expect((await f.attendance.POST(post('/api/trainer/attendance', body))).status).toBe(404)
})

test('history validates dates and checkout is restricted to the owner and work date', async () => {
  const f = fixture()
  expect((await f.attendance.GET(new NextRequest('http://test/api/trainer/attendance?token=valid&month=2026-13'))).status).toBe(400)
  expect((await f.attendance.GET(new NextRequest('http://test/api/trainer/attendance?token=valid&date=2026-02-31'))).status).toBe(400)
  expect((await f.attendance.POST(post('/api/trainer/attendance', { token: 'valid', action: 'check_out', attendanceId: 'past-other' }))).status).toBe(404)
  expect((await f.attendance.POST(post('/api/trainer/attendance', { token: 'valid', action: 'check_out', attendanceId: 'past-own' }))).status).toBe(403)
})

test('template shift changes save the exception and roll back a new shift if exception saving fails', async () => {
  const f = fixture()
  const body = { token: 'valid', templateId: 'own-template', workDate: f.today, startTime: f.dayTime('18:30'), endTime: f.dayTime('20:30') }
  expect((await f.shifts.POST(post('/api/trainer/shifts', body))).status).toBe(200)
  expect(f.rows.trainer_shift_template_exceptions[0]).toMatchObject({ trainer_id: 'owner', template_id: 'own-template', work_date: f.today })
  const failing = fixture(); failing.failException()
  expect((await failing.shifts.POST(post('/api/trainer/shifts', body))).status).toBe(500)
  expect(failing.rows.trainer_shifts).toHaveLength(2)
  expect((await f.shifts.POST(post('/api/trainer/shifts', { ...body, startTime: body.endTime }))).status).toBe(400)
})

test('Japanese template weekdays are stable regardless of the server timezone', () => {
  expect(workdays.workDayOfWeek('2026-12-07')).toBe(1)
  expect(workdays.templateShiftsForDate('owner', '2026-12-07', [{ id: 'monday', trainer_id: 'owner', day_of_week: 1, start_time: '09:00:00', end_time: '18:00:00' }], [], [])).toHaveLength(1)
  expect(workdays.validWorkDate('2026-02-31')).toBe(false)
})
