const fs = require('node:fs')
const assert = require('node:assert/strict')
const { chromium, expect } = require('@playwright/test')

async function main() {
  const base = process.env.TRAINER_REAL_PREVIEW_URL || 'http://127.0.0.1:3005'
  const identity = await (await fetch(`${base}/api/auth/trainer-token?token=morishita`)).json()
  assert(identity.trainer?.name?.includes('森下'))
  const month = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' }).slice(0, 7)
  const [year, number] = month.split('-').map(Number)
  const end = `${number === 12 ? year + 1 : year}-${String(number === 12 ? 1 : number + 1).padStart(2, '0')}-01T00:00:00+09:00`
  const params = new URLSearchParams({ token: 'morishita', view: 'mine', scope: 'reservations', start: `${month}-01T00:00:00+09:00`, end })
  const mine = (await (await fetch(`${base}/api/calendar?${params}`)).json()).data
  assert(mine.reservations.length > 0)
  assert(mine.reservations.every(item => item.trainerId === identity.trainer.id))
  params.set('view', 'store'); params.set('storeId', identity.trainer.storeId)
  const store = (await (await fetch(`${base}/api/calendar?${params}`)).json()).data
  const memberBookings = store.reservations.filter(item => !['blocked', 'training', 'trial', 'guest'].includes(item.client?.id))
  assert(memberBookings.length > 0)
  assert(memberBookings.every(item => item.client.fullName && !/確認会員|予約あり/.test(item.client.fullName)))
  const browser = await chromium.launch({ headless: true })
  const captures = []
  try {
    for (const width of [320, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })
      const page = await context.newPage()
      const writes = []
      const errors = []
      page.on('request', request => { if (request.method() !== 'GET' && !new URL(request.url()).pathname.startsWith('/api/auth/')) writes.push(request.method()) })
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(`${base}/trainer/morishita?view=mine`)
      await expect(page.getByRole('heading', { name: '担当予定', exact: true })).toBeVisible()
      await expect(page.locator('[data-trainer-identity]')).toContainText(identity.trainer.name)
      await expect(page.locator('[data-calendar-reservation]').first()).toBeVisible()
      assert(!/確認会員/.test(await page.locator('body').innerText()))
      const personalScreenshot = `/tmp/reserve7-morishita-personal-${width}-20261207.png`
      await page.screenshot({ path: personalScreenshot })
      await page.getByRole('link', { name: '店舗予約', exact: true }).click()
      await expect(page.getByRole('heading', { name: '店舗予約', exact: true })).toBeVisible()
      await expect(page.locator('[data-calendar-reservation]').first()).toBeVisible()
      assert(!(await page.locator('[data-calendar-reservation]').allTextContents()).some(text => text === '予約あり'))
      await expect(page.locator('header').getByRole('button', { name: '予約する', exact: true })).toHaveCount(0)
      await expect(page.locator('header').getByRole('button', { name: '戻る', exact: true })).toHaveCount(0)
      const guestChips = page.locator('[data-calendar-reservation][title*="ゲスト"]')
      assert(await guestChips.evaluateAll(chips => chips.every(chip => chip.querySelectorAll('[data-calendar-label-line]').length === 1)))
      const storeScreenshot = `/tmp/reserve7-morishita-store-${width}-20261207.png`
      await page.screenshot({ path: storeScreenshot })
      await page.getByRole('button', { name: '店舗を選択：2号店', exact: true }).click()
      const menuScreenshot = `/tmp/reserve7-morishita-menu-${width}-20261207.png`
      await page.screenshot({ path: menuScreenshot })
      await page.keyboard.press('Escape')
      const booking = memberBookings.find(item => Date.parse(item.startTime) >= Date.now()) || memberBookings[0]
      const date = new Date(booking.startTime).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
      await page.locator(`[data-calendar-date="${date}"]`).click()
      await expect(page.locator('[data-store-day-reservation]').filter({ hasText: booking.client.fullName }).first()).toBeVisible()
      await expect(page.getByRole('status')).toHaveCount(0)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      const detailScreenshot = `/tmp/reserve7-morishita-day-${width}-20261207.png`
      await page.screenshot({ path: detailScreenshot, fullPage: true })
      await page.getByRole('link', { name: 'シフト', exact: true }).click()
      await expect(page).toHaveURL(/\/trainer\/morishita\/shifts$/)
      await expect(page.getByRole('heading', { name: 'シフト', exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: '自分のシフト', exact: true })).toBeVisible()
      await expect(page.locator('[data-trainer-identity]')).toContainText(identity.trainer.name)
      await expect(page.locator('header').getByText('2号店', { exact: true })).toBeVisible()
      await expect(page.getByRole('status')).toHaveCount(0)
      const shiftScreenshot = `/tmp/reserve7-morishita-shifts-${width}-20261207.png`
      await page.screenshot({ path: shiftScreenshot })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.deepEqual(writes, [])
      assert.deepEqual(errors, [])
      captures.push({ width, personalScreenshot, storeScreenshot, menuScreenshot, detailScreenshot, shiftScreenshot })
      await context.close()
    }
  } finally { await browser.close() }
  const result = { trainer: identity.trainer.name, ownReservations: mine.reservations.length, storeReservations: store.reservations.length, captures, realDataWrites: 0, readOnly: true }
  fs.writeFileSync('/tmp/reserve7-morishita-mobile-result-20261207.json', JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ trainer: identity.trainer.name, ownReservations: mine.reservations.length, storeReservations: store.reservations.length, mobileWidths: captures.map(item => item.width), realDataWrites: 0, namesDisplayed: true }))
}
main().catch(error => { console.error(error.message); process.exit(1) })
