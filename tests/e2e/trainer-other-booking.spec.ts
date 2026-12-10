import { test, expect } from '@playwright/test'
import { RESERVATION_STORES } from '../../src/lib/reservation-store'
import { availableBookingSlots } from '../../src/lib/booking-availability'
const { createTrainerPreview } = require('../fixtures/trainer-preview.cjs')

const [one, two] = RESERVATION_STORES
const trainers = [
  { id: 'preview-trainer', full_name: '森下', store_id: two.id, status: 'active' },
  { id: 'enomoto', full_name: '榎本', store_id: two.id, status: 'active' },
  { id: 'mitsui', full_name: '三井', store_id: one.id, status: 'active' },
]
test.use({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })

for (const width of [320, 390, 1280]) {
  for (const target of [trainers[1], trainers[2]]) {
    test(`Morishita can book for ${target.full_name} at ${width}px`, async ({ page }, testInfo) => {
      const fixture = createTrainerPreview(new Date('2026-12-23T08:00:00+09:00'))
      fixture.actor.name = '森下'
      await page.clock.install({ time: new Date('2026-12-11T08:00:00+09:00') })
      await page.setViewportSize({ width, height: 844 })
      const queries: string[] = []
      await page.route('**/api/**', async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.pathname === '/api/admin/trainers') return route.fulfill({ json: { trainers } })
        if (url.pathname === '/api/trainer/booking-slots') {
          const id = url.searchParams.get('trainerId') || fixture.actor.id
          const date = url.searchParams.get('date')!
          queries.push(id)
          const working = id === 'preview-trainer' ? [] : [{ startTime: `${date}T10:00:00+09:00`, endTime: `${date}T17:00:00+09:00` }]
          return route.fulfill({ json: { slots: availableBookingSlots({ date, duration: Number(url.searchParams.get('duration')), now: 0, working, busy: [] }) } })
        }
        const result = await fixture.handle(request.method(), request.url(), request.postDataJSON() || {})
        await route.fulfill({ status: result.status, json: result.body })
      })
      await page.goto('/trainer/preview')
      if (target.id === 'mitsui') {
        await page.getByRole('button', { name: '店舗を選択：2号店', exact: true }).click()
        await page.getByRole('button', { name: '1号店', exact: true }).click()
      }
      await page.locator('[data-calendar-date="2026-12-23"]').click()
      await expect(page.getByText('予約できる時間はありません', { exact: true })).toBeVisible()
      const select = page.getByRole('combobox', { name: '担当トレーナー', exact: true })
      await expect(select.locator('option')).toHaveCount(3)
      await select.selectOption(target.id)
      await expect(page.getByRole('button', { name: '16:00〜17:00に予約する', exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`day-${target.id}-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: '16:00〜17:00に予約する', exact: true }).click()
      await expect(page.getByLabel('担当トレーナー', { exact: true })).toHaveValue(target.id)
      await expect(page.getByRole('combobox', { name: '空き時間', exact: false })).toHaveValue('2026-12-23T16:00')
      await page.getByLabel('会員選択', { exact: false }).selectOption('preview-member')
      await page.getByRole('button', { name: '予約作成', exact: true }).click()
      await expect(page).toHaveURL(/\/trainer\/preview$/)
      const write = fixture.writes.find((item: any) => item.path === '/api/admin/reservations')
      expect(write.body).toMatchObject({ trainerId: target.id, calendarId: target.id === 'mitsui' ? one.id : two.id })
      expect(queries).toContain(target.id)
    })
  }
}

for (const store of [one, two]) {
  test(`store ${store.name} timeline omits foreign shift columns but retains visiting appointments`, async ({ page }) => {
    let visiting = false
    await page.clock.install({ time: new Date('2026-12-11T08:00:00+09:00') })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      let result: any = {}
      if (url.pathname === '/api/auth/session') result = { user: { id: 'admin', name: '確認担当', email: store.calendarId, role: 'ADMIN' }, expires: '2099-01-01' }
      else if (url.pathname === '/api/admin/stores/options') result = { stores: RESERVATION_STORES.map(row => ({ id: row.id, name: row.fullName })) }
      else if (url.pathname === '/api/admin/diet-updates') result = { unreadCount: 0, unreadMemberIds: [] }
      else if (url.pathname === '/api/calendar') result = { data: {
        calendarId: store.calendarId, trainers: trainers.map(row => ({ id: row.id, name: row.full_name, storeId: row.store_id })),
        shifts: [], templates: trainers.filter(row => row.store_id === store.id).map(row => ({ id: row.id, trainerId: row.id, dayOfWeek: 3, startTime: '10:00:00', endTime: '17:00:00' })),
        reservations: visiting ? [{ id: 'visit', title: '担当セッション1/4', trainerId: store.id === one.id ? 'enomoto' : 'mitsui', calendarId: store.calendarId, startTime: '2026-12-23T01:00:00Z', endTime: '2026-12-23T02:00:00Z', client: { id: 'member', fullName: '担当セッション', plan: '月4回' } }] : [],
      } }
      await route.fulfill({ json: result })
    })
    await page.goto('/dashboard?tab=home')
    await page.locator('[data-calendar-date="2026-12-23"]').click()
    const foreign = store.id === one.id ? 'enomoto' : 'mitsui'
    await expect(page.locator(`[data-trainer-column="${foreign}"]`)).toHaveCount(0)
    const own = store.id === one.id ? 'mitsui' : 'enomoto'
    await expect(page.locator(`[data-trainer-column="${own}"]`)).toBeVisible()
    visiting = true
    await page.reload()
    await page.locator('[data-calendar-date="2026-12-23"]').click()
    await expect(page.locator(`[data-trainer-column="${foreign}"]`)).toBeVisible()
    await expect(page.getByText('担当セッション1/4', { exact: true })).toBeVisible()
  })
}
