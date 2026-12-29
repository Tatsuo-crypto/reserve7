import { test, expect, chromium, webkit } from '@playwright/test'
import { RESERVATION_STORES } from '../../src/lib/reservation-store'
const { createTrainerPreview } = require('../fixtures/trainer-preview.cjs')

test.use({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block', deviceScaleFactor: 2 })

for (const width of [320, 390, 1280]) {
  test(`five rows, single-line guests and consistent trainer controls at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 })
    await page.clock.install({ time: new Date('2026-12-07T08:00:00+09:00') })
    const fixture = createTrainerPreview(new Date('2026-12-07T08:00:00+09:00'))
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/calendar') {
        const names = ['森下1/4', 'ゲスト\n三宅', '上村3/10', '体験（架空 さくら）', '予約不可', '米谷1/4', '竹田2/4']
        const days = [{ day: 7, total: 7 }, { day: 8, total: 6 }, { day: 9, total: 5 }]
        const reservations = days.flatMap(({ day, total }) => names.slice(0, total).map((title, index) => ({
          id: `${day}-${index}`, title: day === 8 && index === 2 ? 'とても長い名前でも折り返さずに表示する予約の例3/10' : title,
          startTime: `2026-12-${String(day).padStart(2, '0')}T${String(index + 1).padStart(2, '0')}:00:00Z`,
          endTime: `2026-12-${String(day).padStart(2, '0')}T${String(index + 2).padStart(2, '0')}:00:00Z`,
          calendarId: RESERVATION_STORES[1].calendarId, trainerId: fixture.actor.id,
          client: index === 3 ? { id: 'trial', fullName: '体験予約', plan: null }
            : { id: index === 1 ? 'guest' : `member-${index}`, fullName: index === 1 ? '三宅' : title.replace(/\d+\/\d+$/, ''), plan: '月4回' },
        })))
        return route.fulfill({ json: { data: { reservations, shifts: [], templates: [], trainers: [], weekStartsOn: 1 } } })
      }
      const result = await fixture.handle(route.request().method(), route.request().url(), route.request().postDataJSON() || {})
      await route.fulfill({ status: result.status, json: result.body })
    })
    await page.goto('/trainer/preview')
    const seventh = page.locator('[data-calendar-date="2026-12-07"]')
    const eighth = page.locator('[data-calendar-date="2026-12-08"]')
    const ninth = page.locator('[data-calendar-date="2026-12-09"]')
    await expect(seventh.locator('[data-calendar-reservation]')).toHaveCount(4)
    await expect(seventh.locator('[data-calendar-overflow]')).toHaveText('+3')
    await expect(eighth.locator('[data-calendar-reservation]')).toHaveCount(4)
    await expect(eighth.locator('[data-calendar-overflow]')).toHaveText('+2')
    await expect(ninth.locator('[data-calendar-reservation]')).toHaveCount(5)
    await expect(ninth.locator('[data-calendar-overflow]')).toHaveCount(0)
    const trial = seventh.locator('[data-calendar-reservation]').last()
    await expect(trial).toHaveText('架空様')
    await expect(trial).not.toHaveAttribute('title', /架空|さくら/)
    const longLabel = eighth.locator('[data-calendar-label-line]').nth(2)
    await expect(longLabel).toHaveCSS('white-space', 'nowrap')
    await expect(longLabel).toHaveCSS('transform', 'none')
    await expect(longLabel).toHaveCSS('text-overflow', 'ellipsis')
    const blocked = ninth.locator('[data-calendar-reservation]').last()
    await expect(blocked).toHaveCSS('background-color', 'rgb(212, 212, 216)')
    await expect(blocked).toHaveCSS('color', 'rgb(24, 24, 27)')
    expect(await longLabel.evaluate(line => {
      const slot = line.parentElement!.getBoundingClientRect()
      const text = line.getBoundingClientRect()
      return text.left >= slot.left && text.right <= slot.right
    })).toBe(true)
    expect(await eighth.locator('[data-calendar-reservation]').evaluateAll(rows =>
      new Set(rows.map(row => row.getBoundingClientRect().height)).size)).toBe(1)
    const guest = seventh.locator('[data-calendar-reservation]').filter({ hasText: '三宅' })
    await expect(guest).toHaveText('三宅')
    await expect(guest.locator('[data-calendar-label-line]')).toHaveCount(1)
    await expect(ninth.locator('[data-calendar-reservation]').last()).toHaveText('予約不可')
    await expect(ninth.locator('[data-calendar-reservation]').last().locator('[data-calendar-label-line]')).toHaveCount(1)
    await expect(page.locator('[data-calendar-legend] > div')).toHaveCSS('font-size', '9.5px')
    for (const name of ['前の月', '次の月', '予約状況を更新']) {
      const button = page.getByRole('button', { name, exact: true })
      await expect(button.locator('svg')).toHaveAttribute('width', '16')
      await expect(button).toHaveCSS('width', '44px')
    }
    await expect(page.locator('header').getByRole('button', { name: '戻る', exact: true })).toHaveCount(0)
    await expect(page.locator('header').getByRole('button', { name: '予約する', exact: true })).toHaveCount(0)
    await expect(page.locator('[data-trainer-identity]')).toContainText(fixture.actor.name)
    const selector = page.getByRole('button', { name: '店舗を選択：2号店', exact: true })
    await expect(selector).toHaveCSS('border-radius', '9999px')
    await selector.click()
    await expect(page.locator('#trainer-store-menu')).toHaveCSS('border-radius', '16px')
    await expect(page.getByRole('button', { name: '2号店', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.screenshot({ path: testInfo.outputPath(`trainer-store-menu-${width}.png`), fullPage: true })
    await page.keyboard.press('Escape')
    await expect(selector).toBeFocused()
    await expect(page.locator('#trainer-store-menu')).toHaveCount(0)
    await selector.click()
    await page.getByRole('button', { name: '1号店', exact: true }).click()
    await expect(page.getByRole('button', { name: '店舗を選択：1号店', exact: true })).toBeVisible()
    await expect(page.locator('#trainer-store-menu')).toHaveCount(0)
    const fits = await seventh.evaluate(day => Array.from(day.querySelectorAll('[data-calendar-reservation], [data-calendar-overflow]')).every(item => item.getBoundingClientRect().bottom <= day.getBoundingClientRect().bottom))
    expect(fits).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`trainer-calendar-${width}.png`), fullPage: true })
    await seventh.locator('[data-calendar-overflow]').click()
    await expect(page.locator('[data-store-day-reservation]')).toHaveCount(7)
    await expect(page.locator('[data-store-day-reservation]').filter({ hasText: '体験（架空 さくら）' })).toBeVisible()
    if (width === 390) await page.screenshot({ path: testInfo.outputPath('trainer-store-trial-day.png') })
    await page.getByRole('button', { name: '月表示', exact: true }).click()
    await expect(seventh).toBeVisible()
    await page.getByRole('link', { name: 'シフト', exact: true }).click()
    await expect(page.locator('[data-trainer-identity]')).toContainText(fixture.actor.name)
    await expect(page.locator('header').getByText('2号店', { exact: true })).toBeVisible()
    await expect(page.locator('header').getByRole('link', { name: '戻る', exact: true })).toHaveCount(0)
    expect(fixture.writes).toEqual([])
    expect(errors).toEqual([])
  })
}

for (const engine of ['chromium', 'webkit'] as const) {
  test.describe(`${engine} phone calendar height`, () => {
    for (const viewport of [{ width: 320, height: 480 }, { width: 390, height: 664 }, { width: 430, height: 740 }]) {
      test(`six-week month keeps readable dates and reachable bookings at ${viewport.width}x${viewport.height}`, async ({}, testInfo) => {
        const browser = await ({ chromium, webkit }[engine]).launch()
        const context = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Asia/Tokyo', serviceWorkers: 'block', baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000' })
        const page = await context.newPage()
        try {
        await page.clock.install({ time: new Date('2026-08-01T08:00:00+09:00') })
        const fixture = createTrainerPreview(new Date('2026-08-01T08:00:00+09:00'))
        await page.route('**/api/**', async route => {
          const url = new URL(route.request().url())
          if (url.pathname === '/api/calendar') return route.fulfill({ json: { data: {
            reservations: ['長谷川10/10', 'ゲスト\n三宅', '予約不可', '体験 - 伊藤太郎', '西島1/7', '米谷1/4', '竹田2/4'].map((title, index) => ({
              id: `booking-${index}`, title, trainerId: fixture.actor.id, calendarId: RESERVATION_STORES[1].calendarId,
              startTime: `2026-08-03T${String(index + 1).padStart(2, '0')}:00:00Z`, endTime: `2026-08-03T${String(index + 2).padStart(2, '0')}:00:00Z`,
              client: { id: index === 1 ? 'guest' : index === 2 ? 'blocked' : `member-${index}`, fullName: title.replace(/\d+\/\d+$/, ''), plan: '月10回' },
            })), shifts: [], trainers: [], templates: [], weekStartsOn: 1,
          } } })
          const result = await fixture.handle(route.request().method(), route.request().url(), route.request().postDataJSON() || {})
          await route.fulfill({ status: result.status, json: result.body })
        })
        await page.goto('/trainer/preview')
        const day = page.locator('[data-calendar-date="2026-08-03"]')
        await expect(day.locator('[data-calendar-overflow]')).toBeVisible()
        const bookings = day.locator('[data-calendar-reservation]')
        await expect(bookings).toHaveCount(4)
        await expect(day.locator('[data-calendar-overflow]')).toHaveText('+3')
        const rowHeights = await page.locator('[data-calendar-grid]').evaluate(grid =>
          getComputedStyle(grid).gridTemplateRows.split(' ').map(value => parseFloat(value)))
        expect(rowHeights).toHaveLength(6)
        expect(Math.max(...rowHeights) - Math.min(...rowHeights)).toBeLessThanOrEqual(1)
        const sizes = await bookings.evaluateAll(chips => chips.map(chip => parseFloat(getComputedStyle(chip).fontSize)))
        expect(new Set(sizes).size).toBe(1)
        await expect(bookings.last()).toHaveText('伊藤様')
        expect(await day.locator('[data-calendar-label-line], [data-calendar-overflow] > span').evaluateAll(lines => lines.flatMap(line => {
          const bounds = line.parentElement!.getBoundingClientRect()
          const range = document.createRange()
          range.selectNodeContents(line)
          const text = range.getBoundingClientRect()
          const fits = getComputedStyle(line).transform === 'none' && text.left >= bounds.left && text.right <= bounds.right &&
            text.top >= bounds.top - 0.1 && text.bottom <= bounds.bottom + 0.1
          return fits ? [] : [{ label: line.textContent, bounds: bounds.toJSON(), text: text.toJSON() }]
        }))).toEqual([])
        expect(Math.min(...sizes)).toBeGreaterThanOrEqual(6)
        expect(Math.max(...sizes)).toBeLessThanOrEqual(9.5)
        await expect(bookings.locator('[data-calendar-label-line]')).toHaveCount(4)
        await expect(bookings.filter({ hasText: '三宅' }).locator('[data-calendar-label-line]')).toHaveCount(1)
        expect(await day.evaluate(element => Array.from(element.querySelectorAll('[data-calendar-reservation], [data-calendar-overflow]')).every(chip => chip.getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom + 0.5))).toBe(true)
        await expect.poll(() => page.evaluate(() => document.querySelector('[data-calendar-legend]')!.getBoundingClientRect().bottom - document.querySelector('[data-bottom-nav]')!.getBoundingClientRect().top)).toBeLessThanOrEqual(-2)
        expect(await page.locator('header').evaluate(header => header.getBoundingClientRect().top)).toBe(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await page.screenshot({ path: testInfo.outputPath(`six-week-phone-${engine}-${viewport.width}.png`) })
        expect(fixture.writes).toEqual([])
        } finally { await browser.close() }
      })
    }
  })
}
