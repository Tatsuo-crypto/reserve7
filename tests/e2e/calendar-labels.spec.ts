import { test, expect } from '@playwright/test'
import { RESERVATION_STORES } from '../../src/lib/reservation-store'
import { trialMonthTitle, trialDayTitle } from '../../src/lib/calendar-label-layout'

const [one, two] = RESERVATION_STORES
const labels = ['長谷川10/10', '森下1/4', '佐々木10/10', '小笠原10/10', '上村2/10', '西島1/8', '長谷川10/10', '体験 - 架空 さくら', '体験 - 伊藤太郎']
const examples = [...labels.map((label, index) => ({ label, day: 7 + index })), ...['小笠原10/10', '佐々木10/10', '勅使河10/10'].map(label => ({ label, day: 7 }))]

test.use({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block', deviceScaleFactor: 2 })

for (const width of [320, 375, 389, 390, 460, 1280]) {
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
      await page.goto(personal ? '/trainer/label-preview?view=mine' : '/dashboard?tab=home')
      const chips = page.locator('[data-calendar-reservation]')
      await expect(chips).toHaveCount(examples.length)
      await page.evaluate(async () => { await document.fonts.ready })
      await expect(chips.filter({ hasText: '森下1/4' })).toHaveCount(1)
      const trial = page.locator('[data-calendar-date="2026-12-14"] [data-calendar-reservation]')
      await expect(trial).toHaveText('架空様')
      await expect(page.locator('[data-calendar-date="2026-12-15"] [data-calendar-reservation]')).toHaveText('伊藤様')
      await expect(trial).not.toHaveAttribute('title', /架空|さくら/)
      await expect(trial).toHaveCSS('border-radius', '3px')
      await expect(trial).toHaveCSS('height', '14px')
      if (width === 320) {
        const longLabel = chips.filter({ hasText: '長谷川10/10' }).first()
        await expect(longLabel.locator('[data-calendar-label-line]')).toHaveCount(1)
        const fontSize = () => longLabel.evaluate(chip => parseFloat(getComputedStyle(chip).fontSize))
        await expect.poll(fontSize).toBeLessThan(9.5)
        const compactSize = await fontSize()
        await page.setViewportSize({ width: 460, height: 900 })
        await expect.poll(fontSize).toBeGreaterThan(compactSize)
        await expect(longLabel.locator('[data-calendar-label-line]')).toHaveCount(1)
        await page.setViewportSize({ width, height: 900 })
        await expect.poll(fontSize).toBe(compactSize)
        await expect(page.locator('[data-calendar-overflow]')).toHaveCount(0)
      }
      const metrics = await chips.evaluateAll(elements => elements.map(element => {
        const bounds = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        const lines = Array.from(element.querySelectorAll('[data-calendar-label-line]')).map(line => {
          const text = document.createRange()
          text.selectNodeContents(line)
          const textBounds = text.getBoundingClientRect()
          const middle = (textBounds.top + textBounds.bottom) / 2
          const singleLine = Array.from(text.getClientRects()).every(rect => rect.top < middle && middle < rect.bottom)
          return { transform: getComputedStyle(line).transform, fits: line.scrollWidth <= line.clientWidth, top: textBounds.top, bottom: textBounds.bottom, left: textBounds.left, right: textBounds.right, center: (textBounds.left + textBounds.right) / 2, singleLine }
        })
        return { label: element.textContent, top: bounds.top, fontSize: parseFloat(style.fontSize), left: bounds.left, right: bounds.right, bottom: bounds.bottom, dayBottom: element.parentElement!.parentElement!.getBoundingClientRect().bottom, leftPadding: parseFloat(style.paddingLeft), rightPadding: parseFloat(style.paddingRight), center: (bounds.left + bounds.right) / 2, lines }
      }))
      expect(new Set(metrics.map(item => item.fontSize)).size).toBe(1)
      for (const metric of metrics) {
        expect(Number.isInteger(metric.fontSize)).toBe(true)
        expect(metric.fontSize).toBeGreaterThanOrEqual(6)
        expect(metric.fontSize).toBeLessThanOrEqual(9.5)
        expect(metric.lines, metric.label || '').toHaveLength(1)
        for (const line of metric.lines) {
          expect(line.transform, metric.label || '').toBe('none')
          expect(line.fits, metric.label || '').toBe(true)
          expect(line.top, metric.label || '').toBeGreaterThanOrEqual(metric.top - 0.1)
          expect(line.bottom, metric.label || '').toBeLessThanOrEqual(metric.bottom + 0.1)
          expect(line.singleLine, metric.label || '').toBe(true)
          expect(line.left, metric.label || '').toBeGreaterThanOrEqual(metric.left + metric.leftPadding - 0.5)
          expect(line.right, metric.label || '').toBeLessThanOrEqual(metric.right - metric.rightPadding + 0.5)
          expect(Math.abs(line.center - metric.center)).toBeLessThan(0.5)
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
      await trial.click()
      await expect(page.locator('[data-reservation-timeline]').getByText('体験 - 架空 さくら', { exact: true })).toBeVisible()
      if (width === 390) await page.screenshot({ path: testInfo.outputPath(`calendar-day-${personal ? 'trainer' : 'admin'}.png`) })
      expect(writes).toEqual([])
      expect(errors).toEqual([])
    })
  }
}

test('trial detail uses the name on the booking or a linked client', () => {
  expect(trialDayTitle({ title: '体験（架空 さくら）', clientFullName: '体験予約' })).toBe('体験（架空 さくら）')
  expect(trialDayTitle({ title: '体験', clientFullName: '架空 さくら' })).toBe('体験（架空 さくら）')
  expect(trialDayTitle({ title: '体験予約', clientFullName: '体験予約' })).toBe('体験予約')
  expect(trialDayTitle({ title: '森下1/4' })).toBeUndefined()
})

test('trial month view shows only the surname with one honorific', () => {
  expect(trialMonthTitle({ title: '体験（架空 さくら）', clientFullName: '体験予約' })).toBe('架空様')
  expect(trialMonthTitle({ title: '体験予約', clientFullName: '長谷川　はな' })).toBe('長谷川様')
  expect(trialMonthTitle({ title: '体験 - 伊藤太郎' })).toBe('伊藤様')
  expect(trialMonthTitle({ title: '体験 - 佐々木あい' })).toBe('佐々木様')
  expect(trialMonthTitle({ title: '体験 - 山田様' })).toBe('山田様')
  expect(trialMonthTitle({ title: '体験予約', clientFullName: '体験予約' })).toBe('体験')
  expect(trialMonthTitle({ title: '体験申込（日時調整中）' })).toBe('体験')
  expect(trialMonthTitle({ title: '森下1/4' })).toBeUndefined()
})
