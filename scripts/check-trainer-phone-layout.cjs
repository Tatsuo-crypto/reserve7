const fs = require('node:fs')
const assert = require('node:assert/strict')
const { chromium, webkit, expect } = require('@playwright/test')

async function main() {
  const base = process.env.TRAINER_REAL_PREVIEW_URL || 'http://127.0.0.1:3005'
  const results = []
  for (const [engine, launcher] of Object.entries({ chromium, webkit })) {
    const browser = await launcher.launch()
    try {
      for (const viewport of [{ width: 320, height: 480 }, { width: 375, height: 553 }, { width: 390, height: 664 }, { width: 430, height: 740 }]) {
        const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })
        const page = await context.newPage()
        const writes = []
        const errors = []
        page.on('request', request => { if (request.method() !== 'GET' && !new URL(request.url()).pathname.startsWith('/api/auth/')) writes.push(request.method()) })
        page.on('pageerror', error => errors.push(error.message))
        await page.goto(`${base}/trainer/morishita`)
        await expect(page.locator('[data-trainer-identity]')).toHaveText('森下トレーナー')
        await expect(page.locator('[data-calendar-reservation]').first()).toBeVisible()
        await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
        const initial = await page.evaluate(() => {
          const nav = document.querySelector('[data-bottom-nav]').getBoundingClientRect()
          const legend = document.querySelector('[data-calendar-legend]').getBoundingClientRect()
          const fonts = {}
          const chips = Array.from(document.querySelectorAll('[data-calendar-reservation]'))
          for (const chip of chips) {
            const kind = chip.title.includes('予約不可') ? 'blocked' : chip.title.includes('ゲスト') ? 'guest' : 'member'
            const font = getComputedStyle(chip).fontSize
            fonts[kind] ||= []
            if (!fonts[kind].includes(font)) fonts[kind].push(font)
          }
          return {
            horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
            needsVerticalScroll: legend.bottom > nav.top,
            fontSizes: fonts,
            fiveBookingLimit: Array.from(document.querySelectorAll('[data-calendar-date]')).every(day => day.querySelectorAll('[data-calendar-reservation]').length <= 5),
            chipsFitTheirDay: chips.every(chip => chip.getBoundingClientRect().bottom <= chip.parentElement.parentElement.getBoundingClientRect().bottom + 0.5),
          }
        })
        assert(!initial.horizontalOverflow)
        assert(initial.fiveBookingLimit && initial.chipsFitTheirDay)
        for (const sizes of Object.values(initial.fontSizes)) assert.deepEqual(sizes, ['9.5px'])
        const prefix = `/tmp/reserve7-phone-${engine}-${viewport.width}x${viewport.height}-20261207`
        await page.screenshot({ path: `${prefix}-top.png` })
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        await expect.poll(() => page.evaluate(() => document.querySelector('[data-calendar-legend]').getBoundingClientRect().bottom - document.querySelector('[data-bottom-nav]').getBoundingClientRect().top)).toBeLessThanOrEqual(-2)
        const fixed = await page.locator('header').evaluate(header => header.getBoundingClientRect().top)
        assert(Math.abs(fixed) < 1)
        await page.screenshot({ path: `${prefix}-bottom.png` })
        assert.deepEqual(writes, [])
        assert.deepEqual(errors, [])
        results.push({ engine, ...viewport, ...initial, bottomReachable: true, fixedHeader: true, realDataWrites: 0, screenshots: [`${prefix}-top.png`, `${prefix}-bottom.png`] })
        await context.close()
      }
    } finally { await browser.close() }
  }
  fs.writeFileSync('/tmp/reserve7-phone-layout-result-20261207.json', JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results.map(({ screenshots, ...result }) => result)))
}
main().catch(error => { console.error(error.message); process.exit(1) })
