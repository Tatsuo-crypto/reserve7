import { test, expect } from '@playwright/test'
import { RESERVATION_STORES } from '../../src/lib/reservation-store'
import { calendarVisibleBookings } from '../../src/lib/calendar-month-height'
const { createTrainerPreview } = require('../fixtures/trainer-preview.cjs')

// The first of August in Japan is still July in the CI runner's UTC zone.
test.use({ timezoneId: 'Asia/Tokyo' })

test('only days with more than five bookings reserve the last row for overflow', () => {
  expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map(total => calendarVisibleBookings(total)))
    .toEqual([0, 1, 2, 3, 4, 5, 4, 4, 4])
})

// One date per week, mixing busy, sparse and empty weeks.
const titles = ['長谷川10/10', '佐々木10/10', '小笠原10/10', '上村3/10', '西島1/7', '米谷1/4', '竹田2/4']
const days = [
  { date: '2026-08-01', total: 1, overflow: 0 },
  { date: '2026-08-03', total: 5, overflow: 0 },
  { date: '2026-08-10', total: 6, overflow: 2 },
  { date: '2026-08-17', total: 7, overflow: 3 },
  { date: '2026-08-24', total: 0, overflow: 0 },
  { date: '2026-08-31', total: 5, overflow: 0 },
]

for (const role of ['admin', 'trainer']) for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 724 }, { width: 390, height: 664 }, { width: 390, height: 844 }]) {
  test(`six-week month fits without scrolling: ${role} ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    await page.clock.install({ time: new Date('2026-08-01T08:00:00+09:00') })
    const fixture = createTrainerPreview(new Date('2026-08-01T08:00:00+09:00'))
    const errors: string[] = []
    const writes: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const reservations = days.flatMap(({ date, total }) => titles.slice(0, total).map((title, index) => ({
      id: `${date}-${index}`, title,
      startTime: `${date}T${String(index + 1).padStart(2, '0')}:00:00Z`,
      endTime: `${date}T${String(index + 2).padStart(2, '0')}:00:00Z`,
      trainerId: fixture.actor.id, calendarId: RESERVATION_STORES[0].calendarId,
      client: { id: `member-${index}`, fullName: title.replace(/\d+\/\d+$/, ''), plan: '月10回' },
    })))
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      if (route.request().method() !== 'GET' && !url.pathname.startsWith('/api/auth/')) writes.push(url.pathname)
      if (url.pathname === '/api/auth/session') return route.fulfill({ json: role === 'admin' ? { user: { id: 'admin', name: '確認担当', email: RESERVATION_STORES[0].calendarId, role: 'ADMIN' }, expires: '2099-01-01' } : null })
      if (url.pathname === '/api/calendar') return route.fulfill({ json: { data: {
        weekStartsOn: 1, calendarId: RESERVATION_STORES[0].calendarId, trainers: [], shifts: [], templates: [], reservations,
      } } })
      if (url.pathname === '/api/admin/stores/options') return route.fulfill({ json: { stores: RESERVATION_STORES.map(store => ({ id: store.id, name: store.fullName })) } })
      if (url.pathname === '/api/admin/diet-updates') return route.fulfill({ json: { unreadCount: 0, unreadMemberIds: [] } })
      const result = await fixture.handle(route.request().method(), route.request().url(), route.request().postDataJSON() || {})
      await route.fulfill({ status: result.status, json: result.body })
    })
    await page.goto(role === 'admin' ? '/dashboard?tab=home' : '/trainer/height-preview')
    await expect(page.locator('[data-calendar-date="2026-08-31"]')).toBeVisible()
    await page.evaluate(async () => { await document.fonts.ready })
    await expect.poll(() => page.evaluate(() =>
      Math.abs(document.querySelector('[data-calendar-toolbar]')!.getBoundingClientRect().top -
               document.querySelector('header')!.getBoundingClientRect().bottom)
    )).toBeLessThanOrEqual(1)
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
    const rowHeights = await page.locator('[data-calendar-grid]').evaluate(grid =>
      getComputedStyle(grid).gridTemplateRows.split(' ').map(value => parseFloat(value)))
    expect(rowHeights).toHaveLength(6)
    expect(Math.max(...rowHeights) - Math.min(...rowHeights)).toBeLessThanOrEqual(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    for (const { date, total, overflow } of days) {
      const day = page.locator(`[data-calendar-date="${date}"]`)
      const bookings = day.locator('[data-calendar-reservation]')
      await expect(bookings).toHaveText(titles.slice(0, total - overflow))
      await expect(bookings.locator('[data-calendar-label-line]')).toHaveCount(total - overflow)
      const more = day.locator('[data-calendar-overflow]')
      if (overflow) {
        await expect(more).toHaveText(`+${overflow}`)
        await expect(more).toBeVisible()
      } else {
        await expect(more).toHaveCount(0)
      }
      const fits = await day.evaluate(element => {
        const bounds = element.getBoundingClientRect()
        const chips = Array.from(element.querySelectorAll('[data-calendar-reservation],[data-calendar-overflow]'))
        if (chips.some((chip, i) => chip.hasAttribute('data-calendar-overflow') && i !== 4)) return false
        const rows = chips.map(chip => chip.getBoundingClientRect())
        return rows.every((row, i) => row.height > 0 && row.bottom <= bounds.bottom + 0.5 &&
          row.top >= (i ? rows[i - 1].bottom : bounds.top) - 0.5)
      })
      expect(fits, date).toBe(true)
    }
    await page.screenshot({ path: testInfo.outputPath(`${role}-${viewport.width}-${viewport.height}.png`) })
    expect(errors).toEqual([])
    expect(writes).toEqual([])
  })
}
