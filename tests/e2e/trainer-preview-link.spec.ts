import { test, expect } from '@playwright/test'

test.use({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })
const previewUrl = process.env.TRAINER_PREVIEW_TEST_URL
test.skip(!previewUrl, '確認用サーバーを指定したときだけ実行します')
for (const width of [320, 390, 1280]) {
  test(`the delivered local preview opens without API interception at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width, height: 844 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${previewUrl}/trainer/preview`)
    await expect(page.getByRole('heading', { name: '店舗予約', exact: true })).toBeVisible()
    await expect(page.locator('[data-store-booking-calendar="true"]')).toBeVisible()
    await expect(page.getByRole('link', { name: '会員', exact: true })).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath(`preview-home-${width}.png`), fullPage: true })
    await page.getByRole('link', { name: 'シフト', exact: true }).click()
    await expect(page.locator('[data-trainer-shift-list]')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`preview-shifts-${width}.png`), fullPage: true })
    await page.getByRole('link', { name: '出退勤', exact: true }).click()
    await expect(page.getByRole('heading', { name: '出退勤の履歴' })).toBeVisible()
    await expect(page.locator('[data-attendance-history]')).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`preview-attendance-${width}.png`), fullPage: true })
    expect(errors).toEqual([])
  })
}
