import { test, expect } from '@playwright/test'
import { RESERVATION_STORES } from '../../src/lib/reservation-store'
import { calendarLabelLayout } from '../../src/lib/calendar-label-layout'

const [one, two] = RESERVATION_STORES
const labels = ['長谷川10/10', '森下1/4', '佐々木10/10', '小笠原10/10', '上村2/10', '西島1/8', '長谷川10/10']
const examples = [...labels.map((label, index) => ({ label, day: 7 + index })), ...['小笠原10/10', '佐々木10/10', '勅使河10/10'].map(label => ({ label, day: 7 }))]

test.use({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })

for (const width of [320, 375, 390, 460, 1280]) {
  for (const personal of [false, true]) {
    test(`three-character surnames and double-digit counts fit at ${width}px (${personal ? 'trainer' : 'admin'})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.clock.install({ time: new Date('2026-12-03T01:00:00Z') })
      const errors: string[] = []
      const writes: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('**/api/**', async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (request.method() !== 'GET' && !url.pathname.startsWith('/api/auth/')) writes.push(url.pathname)
        let result: unknown = {}
        if (url.pathname === '/api/auth/session') result = personal ? null : { user: { id: 'admin', name: '確認担当', email: one.calendarId, role: 'ADMIN' }, expires: '2099-01-01' }
        else if (url.pathname === '/api/auth/trainer-token') result = { trainer: { id: 'trainer', name: '確認担当', storeId: two.id } }
        else if (url.pathname === '/api/admin/stores/options') result = { stores: RESERVATION_STORES.map(store => ({ id: store.id, name: store.fullName })) }
        else if (url.pathname === '/api/admin/diet-updates') result = { unreadCount: 0, unreadMemberIds: [] }
        else if (url.pathname === '/api/calendar') result = { data: {
          weekStartsOn: 1, calendarId: one.calendarId,
          reservations: examples.map(({ label: title, day }, index) => ({
            id: `booking-${index}`, title,
            startTime: `2026-12-${String(day).padStart(2, '0')}T01:00:00Z`,
            endTime: `2026-12-${String(day).padStart(2, '0')}T02:00:00Z`,
            calendarId: index % 2 ? two.calendarId : one.calendarId, trainerId: 'trainer',
            client: { id: `member-${index}`, fullName: title.replace(/\d+\/\d+$/, ''), plan: '月10回' },
          })),
          trainers: [{ id: 'trainer', name: '確認担当' }], shifts: [], templates: [],
        } }
        await route.fulfill({ json: result })
      })
      await page.goto(personal ? '/trainer/label-preview' : '/dashboard?tab=home')
      const chips = page.locator('[data-calendar-reservation]')
      await expect(chips).toHaveCount(width === 320 ? examples.length - 1 : examples.length)
      await page.evaluate(async () => { await document.fonts.ready })
      await expect(chips.filter({ hasText: '森下1/4' })).toHaveCSS('font-size', '9.5px')
      if (width === 320) {
        await expect(chips.first().locator('[data-calendar-label-line]')).toHaveCount(2)
        await page.setViewportSize({ width: 460, height: 900 })
        await expect(chips.first().locator('[data-calendar-label-line]')).toHaveCount(1)
        await page.setViewportSize({ width, height: 900 })
        await expect(chips.first().locator('[data-calendar-label-line]')).toHaveCount(2)
        await expect(page.locator('[data-calendar-overflow]')).toHaveText('+1')
      }
      const metrics = await chips.evaluateAll(elements => elements.map(element => {
        const bounds = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        const lines = Array.from(element.querySelectorAll('[data-calendar-label-line]')).map(line => {
          const text = document.createRange()
          text.selectNodeContents(line)
          const textBounds = text.getBoundingClientRect()
          return { left: textBounds.left, right: textBounds.right, center: (textBounds.left + textBounds.right) / 2 }
        })
        return { label: element.textContent, fontSize: parseFloat(style.fontSize), left: bounds.left, right: bounds.right, bottom: bounds.bottom, dayBottom: element.parentElement!.parentElement!.getBoundingClientRect().bottom, leftPadding: parseFloat(style.paddingLeft), rightPadding: parseFloat(style.paddingRight), center: (bounds.left + bounds.right) / 2, lines }
      }))
      for (const metric of metrics) {
        expect(metric.fontSize).toBeGreaterThanOrEqual(7.5)
        expect(metric.fontSize).toBeLessThanOrEqual(9.5)
        for (const line of metric.lines) {
          expect(line.left, metric.label || '').toBeGreaterThanOrEqual(metric.left + metric.leftPadding - 0.05)
          expect(line.right, metric.label || '').toBeLessThanOrEqual(metric.right - metric.rightPadding + 0.05)
          expect(Math.abs(line.center - metric.center)).toBeLessThan(0.1)
        }
        expect(metric.left).toBeGreaterThanOrEqual(0)
        expect(metric.right).toBeLessThanOrEqual(width)
        expect(metric.bottom).toBeLessThanOrEqual(metric.dayBottom)
      }
      await expect(page.locator('.text-cell').first()).toHaveCSS('font-size', '10px')
      await expect.poll(() => page.evaluate(() => {
        const legend = document.querySelector('[data-calendar-legend]')!.getBoundingClientRect()
        const nav = document.querySelector('[data-bottom-nav]')!.getBoundingClientRect()
        return legend.bottom - nav.top
      })).toBeLessThanOrEqual(-2)
      await page.screenshot({ path: testInfo.outputPath(`calendar-labels-${personal ? 'trainer' : 'admin'}-${width}.png`), fullPage: true })
      expect(writes).toEqual([])
      expect(errors).toEqual([])
    })
  }
}

test('label fitting retains the readable default and wraps before using tiny text', () => {
  const measure = (text: string) => Array.from(text).length * 5
  expect(calendarLabelLayout('森下1/4', 50, measure)).toMatchObject({ fontSize: 9.5, lines: ['森下1/4'], height: 16 })
  const compact = calendarLabelLayout('長谷川10/10', 36, measure)
  expect(compact.lines).toEqual(['長谷川10/10'])
  expect(compact.fontSize).toBeGreaterThanOrEqual(7.5)
  expect(compact.fontSize).toBeLessThan(9.5)
  expect(calendarLabelLayout('長谷川10/10', 25, measure)).toMatchObject({ lines: ['長谷川', '10/10'], height: 24 })
  const longName = calendarLabelLayout('長谷川小笠原10/10', 20, measure)
  expect(longName.fontSize).toBeGreaterThanOrEqual(7.5)
  expect(longName.lines.join('')).toBe('長谷川小笠原10/10')
  for (const line of longName.lines) expect(measure(line) * longName.fontSize / 9.5).toBeLessThanOrEqual(20)
})
