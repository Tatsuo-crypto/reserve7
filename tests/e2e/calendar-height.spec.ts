import { test, expect } from '@playwright/test'
import { RESERVATION_STORES } from '../../src/lib/reservation-store'
import { calendarDayHeight, calendarWeekHeights, calendarVisibleBookings } from '../../src/lib/calendar-month-height'
const { createTrainerPreview } = require('../fixtures/trainer-preview.cjs')

// The first of August in Japan is still July in the CI runner's UTC zone.
test.use({ timezoneId: 'Asia/Tokyo' })

test('busy weeks do not stretch empty weeks or lose overflow counts', () => {
  const rows = calendarWeekHeights([150, 37, 37, 37, 37, 37], 400)
  expect(rows.reduce((a, b) => a + b, 0)).toBeCloseTo(400)
  expect(rows[0]).toBeGreaterThan(rows[1])
  const dense = calendarWeekHeights(Array(6).fill(160), 300)
  expect(dense.reduce((a, b) => a + b, 0)).toBeCloseTo(300)
  expect(calendarVisibleBookings([24, 24, 24, 24, 24, 24], dense[0])).toBe(0)
  expect(calendarVisibleBookings([15, 15, 15, 15, 15, 15], 120)).toBe(5)
  expect(calendarDayHeight([15, 15, 15, 15, 15, 15])).toBe(114)
})

for (const role of ['admin', 'trainer']) for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 724 }, { width: 390, height: 664 }, { width: 390, height: 844 }]) {
  test(`six-week month fits without scrolling: ${role} ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    await page.clock.install({ time: new Date('2026-08-01T08:00:00+09:00') })
    const fixture = createTrainerPreview(new Date('2026-08-01T08:00:00+09:00'))
    const errors: string[] = []
    const writes: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const dates = ['2026-08-01', '2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24', '2026-08-31']
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      if (route.request().method() !== 'GET' && !url.pathname.startsWith('/api/auth/')) writes.push(url.pathname)
      if (url.pathname === '/api/auth/session') return route.fulfill({ json: role === 'admin' ? { user: { id: 'admin', name: '確認担当', email: RESERVATION_STORES[0].calendarId, role: 'ADMIN' }, expires: '2099-01-01' } : null })
      if (url.pathname === '/api/calendar') return route.fulfill({ json: { data: { weekStartsOn: 1, calendarId: RESERVATION_STORES[0].calendarId, trainers: [], shifts: [], templates: [], reservations: dates.flatMap(date => ['長谷川10/10', '佐々木10/10', '小笠原10/10', 'ゲスト 三宅', '上村3/10', '西島1/7', '米谷1/4'].map((title, index) => ({ id: `${date}-${index}`, title, startTime: `${date}T${String(index + 1).padStart(2, '0')}:00:00Z`, endTime: `${date}T${String(index + 2).padStart(2, '0')}:00:00Z`, trainerId: fixture.actor.id, calendarId: RESERVATION_STORES[0].calendarId, client: { id: index === 3 ? 'guest' : `member-${index}`, fullName: title.replace(/\d+\/\d+$/, ''), plan: '月10回' } }))) } } })
      if (url.pathname === '/api/admin/stores/options') return route.fulfill({ json: { stores: RESERVATION_STORES.map(store => ({ id: store.id, name: store.fullName })) } })
      if (url.pathname === '/api/admin/diet-updates') return route.fulfill({ json: { unreadCount: 0, unreadMemberIds: [] } })
      const result = await fixture.handle(route.request().method(), route.request().url(), route.request().postDataJSON() || {})
      await route.fulfill({ status: result.status, json: result.body })
    })
    await page.goto(role === 'admin' ? '/dashboard?tab=home' : '/trainer/height-preview')
    await expect(page.locator('[data-calendar-date="2026-08-31"]')).toBeVisible()
    await page.evaluate(async () => { await document.fonts.ready })
    await expect.poll(() => page.evaluate(() => {
      const legend = document.querySelector('[data-calendar-legend]')!.getBoundingClientRect()
      const nav = document.querySelector('[data-bottom-nav]')!.getBoundingClientRect()
      return legend.bottom - nav.top
    })).toBeLessThanOrEqual(-2)
    expect(await page.evaluate(() => scrollY)).toBe(0)
    expect(await page.locator('[data-calendar-grid]').evaluate(grid => grid.getBoundingClientRect().bottom)).toBeLessThan(viewport.height)
    if (role === 'admin') {
      const cancel = page.getByRole('link', { name: 'キャンセル済み', exact: true })
      await expect(cancel).toHaveCount(1)
      expect(await cancel.evaluate(link => link.getBoundingClientRect().top - document.querySelector('[data-calendar-legend]')!.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0)
      // Simulate the dock mounting after the first calendar measurement.
      await page.evaluate(() => {
        const nav = document.querySelector('[data-bottom-nav]')!
        nav.remove()
        requestAnimationFrame(() => requestAnimationFrame(() => document.body.appendChild(nav)))
      })
      await page.clock.runFor(100)
      await expect.poll(() => page.evaluate(() => document.querySelector('[data-calendar-legend]')!.getBoundingClientRect().bottom - document.querySelector('[data-bottom-nav]')!.getBoundingClientRect().top)).toBeLessThanOrEqual(-2)
    }
    for (const date of dates) {
      const day = page.locator(`[data-calendar-date="${date}"]`)
      const count = await day.locator('[data-calendar-reservation]').count()
      if (viewport.height >= 664) expect(count).toBeGreaterThan(0)
      await expect(day.locator('[data-calendar-overflow]')).toHaveText(`+${7 - count}`)
      expect(count).toBeLessThanOrEqual(5)
      expect(await day.evaluate(element => Array.from(element.querySelectorAll('[data-calendar-reservation],[data-calendar-overflow]')).every(chip => chip.getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom + .5))).toBe(true)
    }
    await page.screenshot({ path: testInfo.outputPath(`${role}-${viewport.width}-${viewport.height}.png`) })
    expect(errors).toEqual([])
    expect(writes).toEqual([])
  })
}
