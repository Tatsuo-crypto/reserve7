import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { PGlite } from '@electric-sql/pglite'
import * as colors from '../../src/lib/google-calendar-colors'

function loadResolver(rows: Record<string, any>) {
  const calls: string[] = []
  const db = {
    from(table: string) {
      calls.push(table)
      const query = {
        select() { return query }, eq() { return query },
        async single() { return rows[table] || { data: null, error: { message: 'missing' } } },
      }
      return query
    },
  }
  const module = { exports: {} as any }
  const code = ts.transpileModule(fs.readFileSync('src/lib/reservation-calendar-color.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require: (name: string) => name === './supabase' ? { supabaseAdmin: db } : colors,
  })
  return { resolve: module.exports.getReservationCalendarColor, calls }
}

test('only store 2 reads a saved trainer color', async () => {
  const { resolve, calls } = loadResolver({
    reservations: { data: { trainer_id: 'trainer' } }, trainers: { data: { google_calendar_color_id: '10' } },
  })
  expect(await resolve('tandjgym@gmail.com', 'r')).toBeUndefined()
  expect(await resolve(colors.TRAINER_COLOR_CALENDAR_ID)).toBeUndefined()
  expect(calls).toHaveLength(0)
  expect(await resolve(colors.TRAINER_COLOR_CALENDAR_ID, 'r')).toBe('10')
})

test('removing an assignment clears the old event color and lookup failures remain retryable', async () => {
  expect(await loadResolver({ reservations: { data: { trainer_id: null } } }).resolve(colors.TRAINER_COLOR_CALENDAR_ID, 'r')).toBeNull()
  expect(await loadResolver({
    reservations: { data: { trainer_id: 't' } }, trainers: { data: { google_calendar_color_id: null } },
  }).resolve(colors.TRAINER_COLOR_CALENDAR_ID, 'r')).toBeNull()
  await expect(loadResolver({}).resolve(colors.TRAINER_COLOR_CALENDAR_ID, 'r')).rejects.toThrow('Failed to read reservation color')
  expect(await loadResolver({
    reservations: { data: { trainer_id: 't' } },
    trainers: { error: { code: '42703', message: 'column google_calendar_color_id does not exist' } },
  }).resolve(colors.TRAINER_COLOR_CALENDAR_ID, 'r')).toBeUndefined()
  expect(colors.isGoogleEventColorId('12')).toBe(false)
  expect(colors.isGoogleEventColorId(9)).toBe(false)
})

test('migration assigns distinct stable colors and requeues only matching future events', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      CREATE TABLE trainers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz DEFAULT now());
      CREATE TABLE reservations (id text, trainer_id uuid, calendar_id text, start_time timestamptz,
        external_event_id text, calendar_sync_status text, calendar_sync_action text, calendar_sync_error text);
      INSERT INTO trainers(id, created_at) VALUES
        ('00000000-0000-4000-8000-000000000001','2025-01-01'),
        ('00000000-0000-4000-8000-000000000002','2025-01-02'),
        ('00000000-0000-4000-8000-000000000003','2025-01-03');
    `)
    const sql = fs.readFileSync('tests/fixtures/20261107_trainer_calendar_colors.sql', 'utf8')
    await db.exec(sql)
    const before = (await db.query('SELECT google_calendar_color_id FROM trainers ORDER BY created_at')).rows
    expect(before).toEqual([{ google_calendar_color_id: '9' }, { google_calendar_color_id: '10' }, { google_calendar_color_id: '6' }])
    await db.exec(sql)
    expect((await db.query('SELECT google_calendar_color_id FROM trainers ORDER BY created_at')).rows).toEqual(before)
    await db.exec("INSERT INTO trainers DEFAULT VALUES")
    expect((await db.query('SELECT count(DISTINCT google_calendar_color_id)::int AS count FROM trainers')).rows).toEqual([{ count: 4 }])
    await expect(db.exec("UPDATE trainers SET google_calendar_color_id = '12'")).rejects.toThrow()
    await db.exec(`
      INSERT INTO reservations VALUES
        ('future','00000000-0000-4000-8000-000000000002','${colors.TRAINER_COLOR_CALENDAR_ID}',now()+interval '1 day','event','synced','create',NULL),
        ('store1','00000000-0000-4000-8000-000000000002','tandjgym@gmail.com',now()+interval '1 day','event','synced','create',NULL),
        ('past','00000000-0000-4000-8000-000000000002','${colors.TRAINER_COLOR_CALENDAR_ID}',now()-interval '1 day','event','synced','create',NULL),
        ('other','00000000-0000-4000-8000-000000000003','${colors.TRAINER_COLOR_CALENDAR_ID}',now()+interval '1 day','event','synced','create',NULL),
        ('inflight','00000000-0000-4000-8000-000000000002','${colors.TRAINER_COLOR_CALENDAR_ID}',now()+interval '1 day','event','processing','update',NULL),
        ('new','00000000-0000-4000-8000-000000000002','${colors.TRAINER_COLOR_CALENDAR_ID}',now()+interval '1 day',NULL,'pending','create',NULL);
      UPDATE trainers SET google_calendar_color_id='11' WHERE id='00000000-0000-4000-8000-000000000002';
    `)
    expect((await db.query("SELECT id, calendar_sync_status FROM reservations WHERE calendar_sync_action = 'update' ORDER BY id")).rows)
      .toEqual([{ id: 'future', calendar_sync_status: 'pending' }, { id: 'inflight', calendar_sync_status: 'pending' }])
    expect((await db.query("SELECT calendar_sync_action FROM reservations WHERE id='new'")).rows).toEqual([{ calendar_sync_action: 'create' }])
  } finally { await db.close() }
})

for (const width of [320, 1280]) {
  test(`trainer color picker saves the selected color at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90000)
    await page.setViewportSize({ width, height: 900 })
    const writes: any[] = []
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const store = { id: 'store-test', name: '2号店', calendar_id: colors.TRAINER_COLOR_CALENDAR_ID, status: 'active' }
    const trainer = { id: 'trainer-test', full_name: '確認用トレーナー', email: '', store_id: store.id, status: 'active', google_calendar_color_id: '9', created_at: '2026-01-01' }
    await page.route('**/api/**', async route => {
      const { pathname } = new URL(route.request().url())
      let result: any = {}
      if (pathname === '/api/auth/session') result = { user: { id: 'admin-test', role: 'ADMIN', name: '確認用', storeId: store.id }, expires: '2099-01-01' }
      else if (pathname === '/api/admin/stores') result = { stores: [store] }
      else if (pathname === '/api/admin/trainers') result = { trainers: [trainer] }
      else if (pathname === '/api/admin/trainers/trainer-test') {
        writes.push(route.request().postDataJSON())
        result = { trainer }
      }
      await route.fulfill({ json: result })
    })
    await page.goto('/admin/trainers')
    await page.getByRole('button', { name: '編集', exact: true }).click()
    const picker = page.getByRole('group', { name: 'Googleカレンダーの色（2号店）' })
    await expect(picker.getByRole('button', { name: 'ブルー', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await picker.getByRole('button', { name: 'グリーン', exact: true }).click()
    await expect(picker.getByRole('button', { name: 'グリーン', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`trainer-color-${width}.png`), fullPage: true })
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0].googleCalendarColorId).toBe('10')
    expect(errors).toEqual([])
  })
}
