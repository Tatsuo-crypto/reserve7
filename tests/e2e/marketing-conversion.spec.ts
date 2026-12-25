import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { summarizeConversions } from '../../src/lib/marketing-conversion.cjs'

const fixture = process.env.MARKETING_TEST_DATA ? JSON.parse(readFileSync(process.env.MARKETING_TEST_DATA, 'utf8')) : {
  schemaVersion: 1, policy: 'email-application-started-plan-v1', from: '2026-01-01', through: '2026-12-25', checkedAt: '2026-12-25T00:00:00Z', enrollmentThrough: '2026-12-25',
  rows: [
    { date: '2026-01-01', store: 'sekimae', source: 'unknown', status: 'enrolled', count: 2 },
    { date: '2026-02-01', store: 'musashisakai', source: 'unknown', status: 'not_found', count: 3 },
  ],
}

test('anonymous requests cannot read the conversion API', async ({ request }) => {
  const response = await request.get('/api/admin/marketing/conversion')
  expect(response.status()).toBe(403)
  expect(await response.json()).toEqual({ error: '管理者権限が必要です' })
})

test('business report shows separate application, enrollment and rate values on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/session') return route.fulfill({ json: { user: { id: 'fixture-admin', email: 'fixture@example.test', role: 'ADMIN' }, expires: '2099-01-01T00:00:00Z' } })
    if (path === '/api/admin/business-report') return route.fulfill({ json: {
      generatedAt: fixture.checkedAt, monthly: [], currentMembers: [], planBreakdown: [],
      revenue: { activeMemberCount: 0, activeMonthlyFeeSum: 0, salesTableThisMonth: 0 },
      trial: { periodMonths: 6, count: 20, enrolled: 7, rate: 35, through: fixture.through },
    } })
    return route.fulfill({ json: {} })
  })
  await page.goto('/admin/business-report')
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: '9. 体験申込・入会' }) })
  await expect(section).toContainText('20人')
  await expect(section).toContainText('7人')
  await expect(section).toContainText('35.0%')
  expect(await section.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
})

for (const width of [320, 390, 768, 1440]) {
  test(`conversion counts, rates and store filters at ${width}px`, async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width, height: 844 })
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/auth/session') return route.fulfill({ json: { user: { id: 'fixture-admin', email: 'fixture@example.test', name: '管理者', role: 'ADMIN' }, expires: '2099-01-01T00:00:00Z' } })
      if (path === '/api/admin/marketing/conversion') return route.fulfill({ json: fixture })
      return route.fulfill({ json: {} })
    })
    await page.goto('/admin/marketing')
    const total = summarizeConversions(fixture)
    await expect(page.locator('[data-conversion-total="applicants"]')).toHaveText(total.applicants + '人', { timeout: 15_000 })
    await expect(page.locator('[data-conversion-total="enrolled"]')).toHaveText(total.enrolled + '人')
    await expect(page.locator('[data-conversion-total="rate"]')).toHaveText(total.rate!.toFixed(1) + '%')
    await expect(page.locator('[data-conversion-store="sekimae"]')).toContainText('関前店')
    await expect(page.locator('[data-conversion-store="musashisakai"]')).toContainText('武蔵境店')
    await page.screenshot({ path: testInfo.outputPath(`marketing-${width}-all.png`), fullPage: true })
    await page.getByLabel('集計期間', { exact: true }).selectOption('2026')
    await expect(page.locator('[data-conversion-period]')).toHaveCount(12)
    const year = summarizeConversions(fixture, '2026')
    await expect(page.locator('[data-conversion-total="enrolled"]')).toHaveText(year.enrolled + '人')
    for (const store of ['sekimae', 'musashisakai']) {
      await page.getByLabel('集計店舗', { exact: true }).selectOption(store)
      const value = summarizeConversions(fixture, '2026', store)
      await expect(page.locator('[data-conversion-total="applicants"]')).toHaveText(value.applicants + '人')
      await expect(page.locator('[data-conversion-total="enrolled"]')).toHaveText(value.enrolled + '人')
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await page.screenshot({ path: testInfo.outputPath(`marketing-${width}-store.png`), fullPage: true })
  })
}

test('standalone marketing table uses the same anonymous cohort and filters', async ({ page }, testInfo) => {
  const table = process.env.MARKETING_STANDALONE_HTML
  test.skip(!table, 'Optional standalone marketing file was not supplied')
  await page.setViewportSize({ width: 390, height: 844 })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/conversion-table-test', route => route.fulfill({ contentType: 'text/html', body: readFileSync(resolve(table!), 'utf8') }))
  await page.route('**/.local-marketing-private/**', route => route.fulfill({ status: 404, body: '' }))
  await page.goto('/conversion-table-test')
  const section = page.locator('#emailConversions')
  const total = summarizeConversions(fixture)
  await expect(section.locator('[data-conversion-total="applicants"]')).toHaveText(total.applicants + '人')
  await expect(section.locator('[data-conversion-total="enrolled"]')).toHaveText(total.enrolled + '人')
  await section.getByLabel('入会集計の期間').selectOption('2026')
  await expect(section.locator('[data-conversion-period]')).toHaveCount(12)
  await section.getByLabel('入会集計の店舗').selectOption('musashisakai')
  await expect(section.locator('[data-conversion-total="enrolled"]')).toHaveText(summarizeConversions(fixture, '2026', 'musashisakai').enrolled + '人')
  expect(await section.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  expect(errors).toEqual([])
  await section.screenshot({ path: testInfo.outputPath('marketing-standalone-390.png') })
})
