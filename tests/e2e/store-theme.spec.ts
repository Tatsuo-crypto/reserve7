import { expect, test, type Page } from '@playwright/test'
import { availableBookingSlots } from '../../src/lib/booking-availability'
import { RESERVATION_STORES } from '../../src/lib/reservation-store'

const [one, two] = RESERVATION_STORES
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000'

test.use({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })

async function mockScreens(page: Page, accountStore: (typeof RESERVATION_STORES)[number] = one) {
  const writes: string[] = []
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-12-03T01:00:00Z') })
  await page.route('**/api/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() !== 'GET' && !url.pathname.startsWith('/api/auth/')) writes.push(url.pathname)
    const viewerStore = url.searchParams.get('token')?.includes('one') ? one : two
    const user = { id: `member-${viewerStore.id}`, name: '確認 会員', email: 'member@example.test', storeId: viewerStore.id, plan: '月4回' }
    const trainer = { id: 'trainer-preview', name: '確認担当', storeId: viewerStore.id }
    let result: unknown = {}
    if (url.pathname === '/api/auth/session') result = { user: { id: 'admin-preview', name: '確認用', email: accountStore.calendarId, role: 'ADMIN' }, expires: '2099-01-01' }
    else if (url.pathname === '/api/auth/trainer-token') result = { trainer }
    else if (url.pathname === '/api/auth/token') result = { user }
    else if (url.pathname === '/api/admin/stores/options') result = { stores: RESERVATION_STORES.map(store => ({ id: store.id, name: store.fullName })) }
    else if (url.pathname === '/api/calendar') result = { data: {
      calendarId: accountStore.calendarId, weekStartsOn: 1,
      reservations: RESERVATION_STORES.map(store => ({
        id: `booking-${store.id}`, title: `${store.theme}会員1/4`,
        startTime: '2026-12-10T01:00:00Z', endTime: '2026-12-10T02:00:00Z', calendarId: store.calendarId,
        trainerId: trainer.id, client: { id: `member-${store.id}`, fullName: `${store.theme}会員`, plan: '月4回' },
      })),
      trainers: [{ id: trainer.id, name: trainer.name }], shifts: [], templates: [],
    } }
    else if (url.pathname === '/api/admin/members') result = { data: { members: [{ id: 'member-preview', full_name: '確認会員', plan: '月4回', status: 'active' }] } }
    else if (url.pathname === '/api/admin/trainers') result = { trainers: [{ id: trainer.id, full_name: trainer.name, store_id: two.id, status: 'active' }] }
    else if (url.pathname === '/api/admin/diet-updates') result = { unreadCount: 0, unreadMemberIds: [] }
    else if (url.pathname === '/api/shifts') result = { data: { shifts: [], templates: [] } }
    else if (url.pathname === '/api/trainer/booking-slots') {
      const date = url.searchParams.get('date') || '2026-12-10'
      result = { slots: availableBookingSlots({ date, duration: Number(url.searchParams.get('duration') || 60), now: 0, working: [{ startTime: `${date}T09:00:00+09:00`, endTime: `${date}T21:00:00+09:00` }], busy: [] }) }
    }
    else if (url.pathname === '/api/client/bootstrap') result = {
      user, settings: { visible_tabs: { input: false, analyze: false, progress: false } },
      goals: [], todayDietLog: null, nextReservation: null, futureReservations: [], todayLesson: null,
    }
    else if (url.pathname === '/api/client/notifications') result = { notifications: [], unreadCount: 0 }
    else if (url.pathname === '/api/diet/goals') result = { goals: [] }
    else if (url.pathname === '/api/client/reservations') result = { reservations: [] }
    else if (url.pathname.endsWith('/materials')) result = { materials: [] }
    await route.fulfill({ json: result })
  })
  return { writes, errors }
}

async function expectTheme(page: Page, theme: 'green' | 'orange') {
  await expect(page.locator('html')).toHaveAttribute('data-store-theme', theme)
  const active = page.locator('[data-bottom-nav] .ui-dock-item-active')
  await expect(active).toHaveCount(1)
  await expect(active).toHaveCSS('color', theme === 'orange' ? 'rgb(194, 65, 12)' : 'rgb(35, 123, 89)')
  await expect(active).toHaveCSS('background-color', theme === 'orange' ? 'rgb(255, 237, 213)' : 'rgb(220, 238, 226)')
}

for (const width of [390, 1280]) {
  test(`administrator theme follows store switching and keeps booking colors at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const { writes, errors } = await mockScreens(page)
    await page.context().addCookies([{ name: 'admin_store_preference', value: two.id, url: baseURL }])
    await page.goto('/dashboard?tab=home')
    await expectTheme(page, 'orange')
    await expect(page.locator('.bg-brand-500').first()).toHaveCSS('background-color', 'rgb(202, 76, 9)')
    await expect(page.getByTitle(/^1号店 green会員/)).toHaveCSS('background-color', 'rgb(5, 150, 105)')
    await expect(page.getByTitle(/^2号店 orange会員/)).toHaveCSS('background-color', 'rgb(234, 88, 12)')
    await expect.poll(() => page.evaluate(() => {
      const legend = document.querySelector('[data-calendar-legend]')!.getBoundingClientRect()
      const nav = document.querySelector('[data-bottom-nav]')!.getBoundingClientRect()
      return legend.bottom - nav.top
    })).toBeLessThanOrEqual(-2)
    await page.screenshot({ path: testInfo.outputPath(`admin-orange-${width}.png`), fullPage: true })
    await page.getByRole('button', { name: '2号店', exact: true }).click()
    await page.getByRole('button', { name: '1号店', exact: true }).click()
    await expectTheme(page, 'green')
    await expect(page.locator('.bg-brand-500').first()).toHaveCSS('background-color', 'rgb(41, 132, 97)')
    await page.getByRole('button', { name: '1号店', exact: true }).click()
    await page.getByRole('button', { name: '2号店', exact: true }).click()
    await expectTheme(page, 'orange')
    expect(writes).toEqual([])
    expect(errors).toEqual([])
  })

  test(`trainer theme ignores admin cookies and booking theme follows its venue at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width, height: 900 })
    const { writes, errors } = await mockScreens(page)
    await page.context().addCookies([{ name: 'admin_store_preference', value: one.id, url: baseURL }])
    await page.goto('/trainer/trainer-two?view=mine')
    await expectTheme(page, 'orange')
    await expect(page.locator('header').getByText('2号店', { exact: true })).toHaveCSS('color', 'rgb(194, 65, 12)')
    await expect(page.getByTitle(/^1号店 green会員/)).toHaveCSS('background-color', 'rgb(5, 150, 105)')
    await expect(page.getByTitle(/^2号店 orange会員/)).toHaveCSS('background-color', 'rgb(234, 88, 12)')
    await page.screenshot({ path: testInfo.outputPath(`trainer-orange-${width}.png`), fullPage: true })
    await page.getByRole('link', { name: '資料', exact: true }).click()
    await expectTheme(page, 'orange')
    await page.goto(`/admin/reservations/new?trainerToken=trainer-two&storeId=${two.id}&startTime=2026-12-10T10:00`)
    const selector = page.getByRole('combobox', { name: '店舗', exact: true })
    await expect(selector).toHaveValue(two.id)
    await expect(page.locator('html')).toHaveAttribute('data-store-theme', 'orange')
    await page.getByLabel('会員選択', { exact: false }).selectOption('member-preview')
    await page.getByRole('combobox', { name: '空き時間', exact: false }).selectOption('2026-12-10T10:00')
    const submit = page.getByRole('button', { name: '予約作成', exact: true })
    await expect(submit).toBeEnabled()
    await expect(submit).toHaveCSS('background-color', 'rgb(202, 76, 9)')
    await page.screenshot({ path: testInfo.outputPath(`booking-orange-${width}.png`), fullPage: true })
    await selector.selectOption(one.id)
    await expect(page.locator('html')).toHaveAttribute('data-store-theme', 'green')
    await expect(selector).toHaveValue(one.id)
    await page.getByLabel('会員選択', { exact: false }).selectOption('member-preview')
    await expect(submit).toBeEnabled()
    await expect(submit).toHaveCSS('background-color', 'rgb(41, 132, 97)')
    await selector.selectOption(two.id)
    await expect(page.locator('html')).toHaveAttribute('data-store-theme', 'orange')
    expect((await page.context().cookies()).find(cookie => cookie.name === 'admin_store_preference')?.value).toBe(one.id)
    expect(writes).toEqual([])
    expect(errors).toEqual([])
  })

  test(`member theme follows membership instead of the administrator store at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const { writes, errors } = await mockScreens(page)
    await page.context().addCookies([{ name: 'admin_store_preference', value: one.id, url: baseURL }])
    await page.goto('/client/member-two?from=admin')
    await expect(page.getByTestId('member-name')).toBeVisible()
    await expectTheme(page, 'orange')
    await page.screenshot({ path: testInfo.outputPath(`member-orange-${width}.png`), fullPage: true })
    await page.context().addCookies([{ name: 'admin_store_preference', value: two.id, url: baseURL }])
    await page.goto('/client/member-one?from=admin')
    await expectTheme(page, 'green')
    expect(writes).toEqual([])
    expect(errors).toEqual([])
  })
}

test('administrator theme uses the signed-in store when no preference is saved', async ({ page }) => {
  await mockScreens(page, two)
  await page.goto('/dashboard?tab=home')
  await expectTheme(page, 'orange')
})
