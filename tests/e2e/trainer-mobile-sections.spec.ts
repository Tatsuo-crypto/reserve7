import { test, expect } from '@playwright/test'
const { createTrainerPreview } = require('../fixtures/trainer-preview.cjs')

test.use({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })
const materials = [
  { id: 'pdf', title: 'トレーニング前後のストレッチと安全に動くための確認事項', description: '肩・股関節の動かし方と、その日の状態に合わせた調整', materialType: 'pdf', openUrl: '/material-test/pdf' },
  { id: 'image', title: 'フォームの確認', description: null, materialType: 'image', openUrl: '/material-test/image' },
  { id: 'video', title: 'スクワットの動画', description: '動作の確認', materialType: 'video', openUrl: '/material-test/video' },
  { id: 'link', title: 'TrainingReferenceWithoutSpacesForCheckingNarrowPhoneLayout', description: 'https://example.test/reference/long-path-without-natural-word-breaks', materialType: 'link', openUrl: '/material-test/link' },
]

for (const width of [320, 390, 1280]) {
  test(`trainer materials use a compact readable list at ${width}px`, async ({ page }, testInfo) => {
    const fixture = createTrainerPreview()
    await page.setViewportSize({ width, height: 844 })
    await page.route('**/api/**', async route => {
      const result = new URL(route.request().url()).pathname === '/api/trainer/materials'
        ? { status: 200, body: { materials } }
        : await fixture.handle(route.request().method(), route.request().url())
      await route.fulfill({ status: result.status, json: result.body })
    })
    await page.context().route('**/material-test/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Material opened</h1>' }))
    await page.goto('/trainer/preview/materials')
    await expect(page.getByRole('heading', { name: '資料', exact: true })).toBeVisible()
    await expect(page.locator('[data-trainer-identity]')).toContainText(fixture.actor.name)
    await expect(page.getByRole('heading', { name: '共有資料', exact: true })).toHaveCSS('font-size', '13px')
    await expect(page.locator('[data-material-row]')).toHaveCount(4)
    await expect(page.getByText('4件', { exact: true })).toBeVisible()
    const sizes = await page.locator('[data-material-row]').evaluateAll(rows => rows.map(row => {
      const title = row.querySelector('span.flex-1 > span') as HTMLElement
      return { titleFits: title.scrollWidth <= title.clientWidth, fontSize: getComputedStyle(title).fontSize, fontWeight: getComputedStyle(title).fontWeight }
    }))
    expect(sizes.every(row => row.titleFits && row.fontSize === '13px' && row.fontWeight === '500')).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`materials-${width}.png`), fullPage: true })
    const popupPromise = page.context().waitForEvent('page')
    await page.locator('[data-material-row]').first().click()
    const popup = await popupPromise
    await expect(popup.getByRole('heading', { name: 'Material opened' })).toBeVisible()
    await popup.close()
  })

  test(`empty attendance has no redundant shift button and readonly status is explicit at ${width}px`, async ({ page }) => {
    const fixture = createTrainerPreview()
    await page.setViewportSize({ width, height: 568 })
    await page.route('**/api/**', async route => {
      const result = await fixture.handle(route.request().method(), route.request().url())
      if (new URL(route.request().url()).pathname === '/api/trainer/attendance') Object.assign(result.body, { shifts: [], readOnly: true })
      await route.fulfill({ status: result.status, json: result.body })
    })
    await page.goto('/trainer/preview/attendance')
    await expect(page.getByText('今日のシフトはありません', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'シフトを確認', exact: true })).toHaveCount(0)
    await expect(page.getByRole('note')).toHaveText('確認用画面（閲覧のみ）')
    await expect(page.getByText(/準備中/)).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'シフト', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(fixture.writes).toEqual([])
  })
}

test('materials distinguish an error from an empty list and can retry', async ({ page }) => {
  const fixture = createTrainerPreview()
  let materialRequests = 0
  let materialError = true
  await page.setViewportSize({ width: 320, height: 568 })
  await page.route('**/api/**', async route => {
    if (new URL(route.request().url()).pathname === '/api/trainer/materials') {
      materialRequests++
      return route.fulfill({ status: materialError ? 500 : 200, json: { materials: [] } })
    }
    const result = await fixture.handle(route.request().method(), route.request().url())
    await route.fulfill({ status: result.status, json: result.body })
  })
  await page.goto('/trainer/preview/materials')
  await expect(page.getByText('資料を取得できませんでした', { exact: true })).toBeVisible()
  await expect(page.getByText('共有された資料はありません', { exact: true })).toHaveCount(0)
  const requestsBeforeRetry = materialRequests
  materialError = false
  await page.getByRole('button', { name: '再読込', exact: true }).click()
  await expect(page.getByText('共有された資料はありません', { exact: true })).toBeVisible()
  await expect(page.getByText('0件', { exact: true })).toBeVisible()
  expect(materialRequests).toBeGreaterThan(requestsBeforeRetry)
})

test('readonly attendance does not offer to write real punches', async ({ page }) => {
  const fixture = createTrainerPreview()
  await page.route('**/api/**', async route => {
    const result = await fixture.handle(route.request().method(), route.request().url())
    if (new URL(route.request().url()).pathname === '/api/trainer/attendance') result.body.readOnly = true
    await route.fulfill({ status: result.status, json: result.body })
  })
  await page.goto('/trainer/preview/attendance')
  await expect(page.getByRole('button', { name: '出勤する', exact: true })).toBeDisabled()
  await expect(page.getByText(/準備中/)).toHaveCount(0)
  expect(fixture.writes).toEqual([])
})
