// Run with node scripts/test-acquisition-mobile.cjs. No .env, real sessions or live APIs.
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const useWebKit = process.argv.includes('--webkit')
const out = path.resolve(root, '../outputs', useWebKit ? 'acquisition-mobile-webkit' : 'acquisition-mobile-test')
const baseURL = 'http://127.0.0.1:19167'
const id = n => '11111111-1111-4111-8111-' + String(n).padStart(12, '0')
const shops = [
  { id: '77439c86-679a-409a-8000-2e5297e5c0e8', name: '関前店', key: 'sekimae', member: id(11), receipt: 'S-001', applicant: '架空 あおい', date: '2026-03-02', route: 'Googleマップ', reason: '口コミ・評判' },
  { id: '43296d78-13f3-4061-8d75-d38dfe907a5d', name: '武蔵境店', key: 'musashisakai', member: id(12), receipt: 'M-001', applicant: '架空 みどり', date: '2026-03-03', route: '紹介', reason: '予約の取りやすさ' },
]

async function run() {
  const { chromium, webkit } = require('@playwright/test')
  for (const file of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    assert(!fs.existsSync(path.join(root, file)), 'Use an isolated checkout without environment files')
  }
  fs.mkdirSync(out, { recursive: true })
  const mode = process.argv.includes('--built') ? 'start' : 'dev'
  const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), mode, '--hostname', '127.0.0.1', '--port', '19167'], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      NEXT_TELEMETRY_DISABLED: '1',
      NEXTAUTH_URL: baseURL, NEXTAUTH_SECRET: 'fictional-mobile-test-only',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_URL: 'http://127.0.0.1:9',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-only', SUPABASE_SERVICE_ROLE_KEY: 'test-only',
      npm_config_offline: 'true', npm_config_registry: 'http://127.0.0.1:9/',
    },
  })
  let browser
  const stop = () => { if (server.exitCode === null && !server.killed) server.kill('SIGTERM') }
  process.once('exit', stop)
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Next dev launch timeout')), 60000)
      server.once('exit', () => { clearTimeout(timer); reject(new Error('Next dev exited before startup')) })
      server.stdout.on('data', data => {
        process.stdout.write(data)
        if (/Ready in/.test(String(data))) { clearTimeout(timer); resolve() }
      })
    })
    browser = useWebKit ? await webkit.launch() :
      await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking'] })
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
      const context = await browser.newContext({ baseURL, viewport, isMobile: true, hasTouch: true, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })
      const state = await mockApi(context)
      await checkMobile(await context.newPage(), state, viewport.width)
      await context.close()
      console.log('PASS', viewport.width, 'px')
    }
    console.log('Screenshots:', out)
  } finally {
    stop()
    await browser?.close()
  }
}

async function mockApi(context) {
  const stores = shops.map(({ id, name }) => ({ id, name }))
  const state = { outcomes: {}, dates: {}, created: [], linked: [], saved: {}, patches: [], errors: [], unavailable: false }
  const response = (url, method, body) => {
    const { pathname, searchParams } = url
    const memberId = searchParams.get('memberId')
    const storeId = searchParams.get('storeId')
    switch (method + ' ' + pathname) {
      case 'GET /api/auth/session':
        return { user: { id: id(100), name: '検証用', email: 'admin@example.invalid', role: 'ADMIN' }, expires: '2099-01-01T00:00:00Z' }
      case 'GET /api/admin/diet-updates': return { unreadCount: 0, unreadMemberIds: [] }
      case 'GET /api/admin/stores':
      case 'GET /api/admin/stores/options': return { stores }
      case 'GET /api/admin/trainers': return { trainers: [{ id: id(80), full_name: '確認担当', status: 'active', store_id: shops[0].id }] }
      case 'GET /api/shifts': return { shifts: [] }
      case 'GET /api/admin/reservations/trials':
        if (!state.jump) return { options: shops.filter(shop => shop.id === storeId).map(shop =>
          ({ name: shop.applicant, label: shop.applicant, trialUserId: shop.member, ...state.dates[shop.member] })) }
        assert.equal(storeId, state.jump.storeId)
        return { options: [
          { name: '架空 同名', label: '架空 同名 末尾S-111', trialUserId: id(15) },
          { name: '架空 同名', label: '架空 同名 末尾S-222', trialReceipt: 'S-222' },
        ] }
      case 'GET /api/admin/members':
        if (state.upcoming) return { data: { members: [
          { id: id(11), full_name: '架空 登録済み', status: 'active', customer_stage: 'trial', plan: '未契約', enrolled: true, nextPlanStart: '2027-01-01' },
          { id: id(14), full_name: '架空 未登録', status: 'active', customer_stage: 'trial', plan: '未契約', enrolled: true },
          { id: id(15), full_name: '架空 在籍', status: 'active', plan: '月4回', gender: 'female' },
          { id: id(16), full_name: '架空 休会', status: 'suspended', plan: '休会', gender: 'male' },
        ], trials: [] } }
        if (state.jump) return { data: { members: [], trialStoreId: state.jump.storeId, trials: [
          { memberId: id(15), name: '架空 同名', receipt: 'S-111', trialDate: null },
          { memberId: null, name: '架空 同名', receipt: 'S-222', trialDate: null },
          { memberId: id(16), name: '架空 前日', trialDate: '2026-12-27' },
          { memberId: id(17), name: '架空 本日', trialDate: '2026-12-28' },
        ] } }
        return { data: { members: [], trials: shops.filter(shop => shop.key === state.store).map(shop => ({
          name: shop.applicant, date: shop.date, receipt: shop.receipt, memberId: shop.member, outcome: state.outcomes[shop.member] ?? null,
          trialDate: state.dates[shop.member]?.trialDate ?? null, trialTime: state.dates[shop.member]?.trialTime,
        })) } }
      case 'GET /api/admin/trial-date':
        return { trial: state.dates[memberId] ? {
          ...state.dates[memberId], outcome: state.outcomes[memberId] ?? null,
          source: memberId === id(13) && !state.linked.length ? null : storeId === shops[0].id ? 'maps' : 'ads',
        } : null }
      case 'PATCH /api/admin/trial-date':
        assert.equal(body.storeId, shops.find(shop => shop.member === body.memberId).id)
        assert.equal(state.dates[body.memberId].booked, false)
        state.dates[body.memberId].trialDate = body.trialDate
        state.dates[body.memberId].trialTime = null
        return { success: true }
      case 'PATCH /api/admin/marketing/receipts':
        assert.equal(body.previous, state.outcomes[body.memberId] ?? null)
        assert.equal(body.storeId, body.memberId === id(13) ? shops[0].id : shops.find(shop => shop.member === body.memberId).id)
        state.outcomes[body.memberId] = body.outcome
        return { outcome: body.outcome }
      case 'GET /api/admin/marketing/receipts': {
        const shop = shops.find(s => s.id === storeId)
        assert(shop)
        if (memberId && memberId !== id(13)) assert.equal(memberId, shop.member)
        const linked = memberId && (memberId !== id(13) || state.linked.length > 0)
        return { linked: !!linked, outcome: linked ? state.outcomes[memberId] ?? null : null, receipts: linked ? [] : [
          { name: shop.applicant, date: shop.date, receipt: shop.receipt },
          { name: shop.applicant, date: '2026-03-06', receipt: shop.receipt.replace('001', '002') },
        ] }
      }
      case 'POST /api/admin/marketing/receipts':
        state.linked.push(body)
        return { success: true }
      case 'POST /api/admin/members':
        state.created.push(body)
        return { data: { member: { id: shops.find(s => s.id === body.storeId).member } } }
      case 'PATCH /api/admin/members':
        state.patches.push(body)
        return { success: true }
      case 'GET /api/lifestyle/settings':
        return { data: { habit_targets: state.saved[searchParams.get('userId')] ?? { steps: 8000, counseling_profile: { job: '検証用' } } } }
      case 'POST /api/lifestyle/settings':
        if (state.saveFails) return { success: false }
        state.saved[body.userId] = body.habit_targets
        return { success: true }
      case 'GET /api/admin/marketing/conversion':
        return conversion(state)
    }
    if (method === 'GET' && pathname.startsWith('/api/admin/members/')) {
      const person = pathname.split('/').pop()
      const shop = person === id(13) ? shops[0] : shops.find(s => s.member === person)
      assert(shop)
      return { data: { id: person, nextPlanStart: state.upcoming ? '2027-01-01' : null, store_id: shop.id, full_name: shop.applicant, created_at: shop.date, email: 'fixture@example.invalid' } }
    }
    throw new Error('Unmocked API: ' + method + ' ' + pathname)
  }

  context.on('page', page => page.on('pageerror', error => state.errors.push(error.message)))
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    try {
      assert.equal(url.origin, baseURL, 'External request blocked')
      if (!url.pathname.startsWith('/api/')) return route.continue()
      const json = response(url, request.method(), request.postDataJSON())
      return route.fulfill({ json })
    } catch (error) {
      state.errors.push(error.message)
      return route.abort()
    }
  })
  return state
}

function conversion(state) {
  const snapshot = {
    from: '2025-12-31', through: '2026-03-01',
    rows: [
      { date: '2025-12-31', store: 'musashisakai', status: 'enrolled', count: 1 },
      { date: '2026-03-01', store: 'sekimae', status: 'not_found', count: 1 },
    ],
  }
  if (state.unavailable) return { ...snapshot, trialSummaryUnavailable: true }
  const replies = shops.map((shop, i) => {
    const { route, gymReason } = state.saved[shop.member].counseling_profile
    return { date: shop.date, store: shop.key, source: i ? 'ads' : 'maps', discovery: route === '紹介' ? '知人の紹介' : route,
      reason: gymReason, status: state.outcomes[shop.member] ?? 'pending', count: 1 }
  })
  return { ...snapshot, trialSummary: { through: '2026-03-04', rows: [
    // Overlap with the email snapshot. This person appears once in the total.
    { date: '2026-03-01', store: 'sekimae', source: 'maps', discovery: null, reason: null, status: 'pending', count: 1 },
    ...replies,
    { date: '2026-03-04', store: 'musashisakai', source: 'ads', discovery: 'Google検索', reason: '料金', status: 'enrolled', count: 2 },
  ] } }
}

async function checkMobile(page, state, width) {
  const expect = require('@playwright/test').expect.configure({ timeout: 15000 })
  page.setDefaultTimeout(15000)
  // WebKit reports aborted prefetches as page errors when test navigation interrupts a previous page.
  const visit = async url => {
    if (useWebKit && page.url() !== 'about:blank') await page.waitForLoadState('networkidle')
    return url ? page.goto(url) : page.reload()
  }
  const receipt = page.locator('select[name=receipt]')
  const fullName = page.locator('input[name=fullName]')
  const store = page.locator('select[name=storeId]')
  const route = page.locator('select[name=route]')
  const reason = page.locator('select[name=gymReason]')
  const marketing = page.getByRole('group', { name: 'マーケティング' })
  const startReason = page.locator('textarea[name=startReason]')
  const goal = page.locator('textarea[name=changeGoal]')
  const shoot = async (name, focus) => {
    await page.evaluate(async () => { await document.fonts.ready })
    if (focus) await focus.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, name + ': horizontal overflow')
    assert.deepEqual(state.errors, [])
    await page.screenshot({ path: path.join(out, name + '-' + width + '.png'), animations: 'disabled' })
  }
  await page.clock.install({ time: new Date('2026-12-28T23:59:00+09:00') })
  state.jump = { storeId: shops[0].id }
  await page.context().addCookies([{ name: 'admin_store_preference', value: state.jump.storeId, url: baseURL }])
  for (const key of [id(15), 'S-222']) {
    await visit('/admin/members')
    const list = page.getByRole('region', { name: '体験者', exact: true })
    await expect(list.getByText('日程未定')).toHaveCount(2)
    await expect(list).toContainText('体験（12/28）')
    await expect(list).not.toContainText('架空 前日')
    await shoot('pending', list)
    await expect(list.getByRole('link').filter({ hasText: 'S-111' })).toHaveAttribute('href', '/admin/members/' + id(15) + '/edit')
    await list.getByRole('link').filter({ hasText: key === id(15) ? /^日程未定$/ : 'S-222' }).click()
    await expect(page.locator('#bookingStore')).toHaveValue(state.jump.storeId)
    await expect(page.locator('#trialChoice')).toHaveValue(key)
    await expect(page.locator('#trialStartDate')).toHaveValue('')
    await expect(page.locator('#startTime')).toHaveValue('10:00')
    await expect(page.getByRole('button', { name: '予約作成' })).toBeDisabled()
    await shoot(key === id(15) ? 'book-person' : 'book-receipt', page.locator('#trialChoice'))
    await page.locator('#startTime').fill('11:00')
    await expect(page.getByRole('button', { name: '予約作成' })).toBeDisabled()
    await page.locator('#trialStartDate').fill('2026-12-29')
    await expect(page.locator('#startTime')).toHaveValue('11:00')
    await expect(page.getByRole('button', { name: '予約作成' })).toBeEnabled()
  }
  await visit('/admin/members')
  const pending = page.getByRole('region', { name: '体験者', exact: true })
  await expect(pending).toContainText('体験（12/28）')
  await page.clock.fastForward(61000)
  await expect(pending).not.toContainText('架空 本日')
  await expect(pending.getByText('日程未定')).toHaveCount(2)
  await shoot('after-midnight', pending)
  state.jump = null
  await page.context().clearCookies()
  for (const shop of shops) {
    const time = shop.key === 'musashisakai' ? '10:00' : '10:45'
    state.dates[shop.member] = { trialDate: '2027-01-07', trialTime: time, booked: false }
    await visit('/admin/members/new')
    await expect(receipt).toBeVisible()
    await fullName.fill('手入力')
    await receipt.selectOption('S-002')
    await expect(fullName).not.toBeEditable()
    await store.selectOption(shops[1].id)
    await expect(receipt.locator('option[value="M-001"]')).toHaveCount(1)
    await expect(receipt.locator('option[value="S-002"]')).toHaveCount(0)
    await expect(receipt).toHaveValue('')
    await expect(fullName).toBeEditable()
    await expect(fullName).toHaveValue('手入力')
    if (await store.inputValue() !== shop.id) await store.selectOption(shop.id)
    await expect(receipt.locator('option').nth(1)).toHaveText([shop.date, shop.applicant, shop.receipt].join(' '))
    await receipt.selectOption(shop.receipt)
    await expect(fullName).toHaveValue(shop.applicant)
    await expect(fullName).not.toBeEditable()
    await shoot('register-' + shop.key, receipt)
    await page.getByRole('button', { name: '登録', exact: true }).click()
    await page.waitForURL('**/admin/members/' + shop.member + '/edit')
    const created = state.created.at(-1)
    assert.equal(created.storeId, shop.id)
    assert.equal(created.receipt, shop.receipt)
    assert.equal(created.fullName, shop.applicant)
    assert.equal(created.plan, null)
    const day = page.locator('input[name="trialDate"]')
    const booking = page.getByRole('link', { name: '予約を登録' })
    const when = page.locator('time[datetime="2027-01-07T' + time + ':00+09:00"]')
    await expect(when).toHaveText('1/7（木） ' + time)
    await expect(booking).toBeVisible()
    const link = new URL(await booking.getAttribute('href'), baseURL)
    assert.equal(link.pathname, '/admin/reservations/new')
    assert.equal(link.searchParams.get('storeId'), shop.id)
    assert.equal(link.searchParams.get('trialUserId'), shop.member)
    assert.equal(link.searchParams.get('startTime'), '2027-01-07T' + time)
    await expect(day).toHaveCount(0)
    await shoot('verified-' + shop.key, when)
    await page.context().addCookies([{ name: 'admin_store_preference', value: shop.id, url: baseURL }])
    await visit()
    await booking.click()
    await expect(page.locator('#bookingStore')).toHaveValue(shop.id)
    await expect(page.locator('#trialChoice')).toHaveValue(shop.member)
    const trialDay = page.locator('#trialStartDate')
    const clock = page.locator('#startTime')
    await expect(trialDay).toHaveValue('2027-01-07')
    await expect(clock).toHaveValue(time)
    await expect(page.locator('#duration')).toHaveValue('60')
    await page.locator('#trainerId').selectOption(id(80))
    await expect(page.getByRole('button', { name: '予約作成' })).toBeEnabled()
    await expect(page.getByText(/終了予定/)).toContainText(time.replace('10:', '11:'))
    for (const field of [trialDay, clock, page.locator('#duration'), page.locator('#trialChoice'), page.locator('#trainerId')]) {
      const box = await field.boundingBox()
      assert(box.height >= 44 && box.width >= 120 && box.x + box.width <= width)
    }
    await shoot('timed-booking-' + shop.key, width === 390 ? null : trialDay)
    await visit('/admin/reservations/new')
    await expect(clock).toHaveValue('2026-12-29T10:00')
    await page.getByText('体験', { exact: true }).click()
    await page.locator('#trialChoice').selectOption(shop.member)
    await expect(trialDay).toHaveValue('2027-01-07')
    await expect(clock).toHaveValue(time)
    await page.locator('#trialChoice').selectOption('manual')
    await expect(trialDay).toHaveValue('')
    await expect(clock).toHaveValue('10:00')
    await visit('/admin/reservations/new?startTime=2027-01-09T14%3A15')
    await page.getByText('体験', { exact: true }).click()
    await page.locator('#trialChoice').selectOption(shop.member)
    await expect(trialDay).toHaveValue('2027-01-09')
    await expect(clock).toHaveValue('14:15')
    await page.context().clearCookies()
    await visit('/admin/members/' + shop.member + '/edit')
    await page.getByRole('button', { name: /体験日/ }).click()
    await expect(day).toBeEditable()
    await expect(booking).toHaveCount(0)
    await day.fill('2027-01-04')
    await expect.poll(() => state.dates[shop.member].trialDate).toBe('2027-01-04')
    await expect(when).toHaveCount(0)
    await expect(booking).toBeVisible()
    await expect(booking).not.toHaveAttribute('href', /startTime/)
    await page.context().addCookies([{ name: 'admin_store_preference', value: shop.id, url: baseURL }])
    await booking.click()
    await expect(page.locator('#trialChoice')).toHaveValue(shop.member)
    await expect(trialDay).toHaveValue('2027-01-04')
    await expect(clock).toHaveValue('10:00')
    await page.context().clearCookies()
    state.dates[shop.member] = { trialDate: '2027-01-06', trialTime: '11:30', booked: true }
    await visit('/admin/members/' + shop.member + '/edit')
    await expect(page.getByText('予約済み', { exact: true })).toBeVisible()
    await expect(booking).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'カウンセリング' }).getByRole('button')).toHaveCount(5)
    await expect(page.getByRole('link', { name: /集客表を見る|会員情報/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^(基本情報|入会情報)$/ })).toHaveCount(0)
    const decisions = page.getByRole('group', { name: '体験結果' })
    await expect(decisions).toHaveCount(1)
    await expect(decisions.getByRole('button')).toHaveText(['入会', '検討中', '見送り'])
    await expect(day).toHaveCount(0)
    const booked = page.locator('time[datetime="2027-01-06T11:30:00+09:00"]')
    await expect(booked).toHaveText('1/6（水） 11:30')
    await shoot('booked-' + shop.key, booked)
    if (width === 390) assert(await decisions.evaluate(element =>
      element.getBoundingClientRect().bottom < document.querySelector('[data-bottom-nav]').getBoundingClientRect().top))
    await page.getByRole('button', { name: shop.applicant + 'の基本情報' }).click()
    await expect(fullName).toHaveValue(shop.applicant)
    await expect(page.locator('input[name="heightCm"]')).toBeVisible()
    await expect(page.getByRole('button', { name: '入会情報' })).toBeVisible()
    await page.getByRole('button', { name: '一覧へ' }).first().click()
    await expect(marketing).toContainText('申込経路')
    await expect(marketing.locator('span').filter({ hasText: shop.key === 'sekimae' ? /^Googleマップ$/ : /^Google広告$/ })).toBeVisible()
    await expect(marketing.getByRole('combobox')).toHaveCount(2)
    await expect(startReason).toHaveCount(0)
    await expect(goal).toHaveCount(0)
    await expect(route).toHaveValue('')
    await expect(reason).toHaveValue('')
    await route.selectOption(shop.route)
    await reason.selectOption(shop.reason)
    await expect(page.getByText('自動保存済み', { exact: true })).toBeVisible()
    await expect(receipt).toHaveCount(0)
    const saved = state.saved[shop.member]
    assert.equal(saved.steps, 8000)
    assert.equal(saved.counseling_profile.job, '検証用')
    assert.equal(saved.counseling_profile.route, shop.route)
    assert.equal(saved.counseling_profile.gymReason, shop.reason)
    assert.equal(state.patches.length, 0, 'Counseling answers must not rewrite the member record')
    await shoot('counseling-' + shop.key, route)
    await page.getByRole('button', { name: '目的・悩み・目標' }).click()
    await expect(marketing).toHaveCount(0)
    await startReason.fill('運動する時間が減った')
    await goal.fill('体力をつけたい')
    await expect(page.getByText('自動保存済み', { exact: true })).toBeVisible()
    await shoot('goals-' + shop.key, startReason)
    assert.equal(state.saved[shop.member].counseling_profile.startReason, '運動する時間が減った')
    assert.equal(state.saved[shop.member].counseling_profile.changeGoal, '体力をつけたい')
    await visit()
    await expect(route).toHaveValue(shop.route)
    await expect(reason).toHaveValue(shop.reason)
    state.store = shop.key
    await visit('/admin/members')
    const trial = page.getByRole('region', { name: '体験者', exact: true }).getByRole('link')
    await expect(trial).toContainText(shop.applicant)
    await expect(trial).toContainText('体験（1/6） 11:30')
    state.dates[shop.member].trialDate = '2027-01-07'
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    await expect(trial).toContainText('体験（1/7）')
    await shoot('intake-' + shop.key, trial)
    const before = state.created.length
    await trial.click()
    await page.waitForURL('**/admin/members/' + shop.member + '/edit')
    await expect(reason).toHaveValue(shop.reason)
    const selectOutcome = async name => {
      const button = page.getByRole('button', { name, exact: true })
      await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
      const register = page.getByRole('link', { name: '月額プランを登録' })
      if (name === '入会') await expect(register).toHaveAttribute('href', '/admin/members/' + shop.member + '/history?register=1')
      else await expect(register).toHaveCount(0)
    }
    const checkFinished = async () => {
      await visit('/admin/members')
      await expect(page.getByText('現在の在籍者', { exact: true })).toBeVisible()
      await expect(trial).toHaveCount(0)
    }
    await page.getByRole('button', { name: '会話メモ' }).click()
    await page.locator('textarea[name=basicMemo]').fill('保存直前の記録')
    await page.getByRole('button', { name: '一覧へ' }).first().click()
    await selectOutcome('検討中')
    assert.equal(state.saved[shop.member].counseling_profile.basicMemo, '保存直前の記録')
    await checkFinished()
    await visit('/admin/members/' + shop.member + '/edit')
    await expect(page.getByRole('button', { name: '検討中', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await selectOutcome(shop.key === 'sekimae' ? '入会' : '見送り')
    await shoot('outcome-' + shop.key, page.getByRole('group', { name: '体験結果' }))
    await visit()
    await expect(page.getByRole('button', { name: shop.key === 'sekimae' ? '入会' : '見送り', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await checkFinished()
    assert.equal(before, state.created.length)
  }
  state.upcoming = true
  await visit('/admin/members')
  const joined = page.getByRole('region', { name: '入会済み' }).getByRole('link')
  await expect(joined).toHaveCount(2)
  await expect(joined.first()).toHaveAttribute('href', '/admin/members/' + id(14) + '/history?register=1')
  await expect(joined.last()).toHaveAttribute('href', '/admin/members/' + id(11) + '/history')
  await expect(joined.last()).toContainText('1月から登録済み')
  await shoot('registered', joined.first())
  await page.getByRole('button', { name: '休会', exact: true }).click()
  await expect(joined).toHaveCount(0)
  await expect(page.getByRole('link', { name: /架空 休会/ })).toBeVisible()
  await page.getByRole('button', { name: '全員', exact: true }).click()
  await page.getByRole('searchbox', { name: '氏名で検索' }).fill('架空在籍')
  await expect(page.getByRole('link', { name: /架空 在籍/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /架空 休会/ })).toHaveCount(0)
  await visit('/admin/members/' + id(11) + '/edit')
  await expect(page.getByRole('link', { name: '月額プラン', exact: true })).toHaveAttribute('href', '/admin/members/' + id(11) + '/history')
  await expect(page.getByRole('link', { name: '集客表を見る' })).toHaveAttribute('href', '/admin/marketing')
  await expect(page.getByRole('group', { name: 'カウンセリング' }).getByRole('button')).toHaveCount(6)
  await expect(page.getByRole('link', { name: '月額プランを登録' })).toHaveCount(0)
  // A rejected autosave must keep the form and all answers available for retry.
  state.saveFails = true
  await reason.selectOption('その他')
  await page.getByRole('link', { name: '月額プラン', exact: true }).click()
  await expect(page.getByRole('button', { name: '再試行' })).toBeVisible()
  await expect(page).toHaveURL(baseURL + '/admin/members/' + id(11) + '/edit')
  await expect(reason).toHaveValue('その他')
  state.saveFails = false
  await page.getByRole('button', { name: '再試行' }).click()
  await expect.poll(() => state.saved[id(11)].counseling_profile.gymReason).toBe('その他')
  await reason.selectOption(shops[0].reason)
  await expect.poll(() => state.saved[id(11)].counseling_profile.gymReason).toBe(shops[0].reason)
  state.upcoming = false
  assert.equal(state.created.length, 2)
  assert.equal(state.linked.length, 0)
  state.dates[id(13)] = { trialDate: '2027-01-05', booked: false }
  await visit('/admin/members/' + id(13) + '/edit')
  const manualButton = page.getByRole('button', { name: '検討中', exact: true })
  const previousEdits = state.patches.length
  await manualButton.click()
  await expect(manualButton).toHaveAttribute('aria-pressed', 'true')
  assert.equal(state.outcomes[id(13)], 'considering')
  await visit()
  await expect(manualButton).toHaveAttribute('aria-pressed', 'true')
  await expect(marketing).toContainText('—')
  await receipt.selectOption('S-002')
  const link = page.getByRole('button', { name: '紐づける' })
  await shoot('existing-member', link)
  assert.equal(state.linked.length, 0)
  await link.click()
  await expect(receipt).toHaveCount(0)
  assert.deepEqual(state.linked, [{ receipt: 'S-002', memberId: id(13), storeId: shops[0].id }])
  await visit()
  await expect(route).toBeVisible()
  await expect(receipt).toHaveCount(0)
  assert(!state.saved[id(13)])
  assert.equal(state.patches.length, previousEdits)
  await expect(manualButton).toHaveAttribute('aria-pressed', 'true')
  await expect(marketing.locator('span').filter({ hasText: /^Googleマップ$/ })).toBeVisible()

  await visit('/admin/marketing')
  const totals = async (applicants, enrolled, rate) => {
    await expect(page.locator('[data-conversion-total]')).toHaveText([applicants + '人', enrolled + '人', rate])
  }
  const group = async (table, label, applicants, enrolled) => {
    const row = page.getByRole('table', { name: table }).getByRole('row').filter({ hasText: label })
    await expect(row.getByRole('cell')).toHaveText([applicants + '人', enrolled + '人'])
  }
  await totals(6, 4, '66.7%')
  await expect(page.locator('[data-conversion-store=sekimae] td')).toHaveText(['2人', '1人', '50.0%'])
  await expect(page.locator('[data-conversion-store=musashisakai] td')).toHaveText(['4人', '3人', '75.0%'])
  await shoot('marketing')
  await page.getByText('体験のきっかけ・決め手', { exact: true }).click()
  await group('流入元別', 'Google広告', 3, 2)
  await group('流入元別', 'Googleマップ', 2, 1)
  await group('知ったきっかけ', 'Googleマップ', 1, 1)
  await group('知ったきっかけ', '知人の紹介', 1, 0)
  await group('選んだ理由', '料金', 2, 2)
  await group('選んだ理由', '口コミ・評判', 1, 1)
  await group('選んだ理由', '予約の取りやすさ', 1, 0)
  const breakdown = page.getByRole('table', { name: '知ったきっかけ' })
  await shoot('marketing-breakdown', breakdown)
  const shopFilter = page.getByLabel('集計店舗')
  await shopFilter.selectOption('sekimae')
  await totals(2, 1, '50.0%')
  await group('選んだ理由', '口コミ・評判', 1, 1)
  await expect(breakdown.locator('tbody tr')).toHaveCount(1)
  await shoot('breakdown-sekimae', breakdown)
  await shopFilter.selectOption('musashisakai')
  await totals(4, 3, '75.0%')
  await group('選んだ理由', '予約の取りやすさ', 1, 0)
  await expect(breakdown.locator('tbody tr')).toHaveCount(2)
  await shoot('breakdown-musashisakai', breakdown)
  await page.getByLabel('集計期間').selectOption('2026')
  await totals(3, 2, '66.7%')
  await expect(page.locator('[data-conversion-period="2026-03"] td')).toHaveText(['3人', '2人', '66.7%'])
  await page.getByLabel('集計期間').selectOption('2025')
  await totals(1, 1, '100.0%')
  await expect(breakdown).toHaveCount(0)
  await page.getByLabel('集計期間').selectOption('all')
  await shopFilter.selectOption('all')
  state.unavailable = true
  await page.getByRole('button', { name: '再読み込み' }).click()
  await expect(page.getByText(/前回の受付分/)).toBeVisible()
  await totals(6, 4, '66.7%')
  await visit()
  await expect(page.getByText(/確定分のみ/)).toBeVisible()
  await totals(2, 1, '50.0%')
  assert.deepEqual(state.errors, [])
}

if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1 })
