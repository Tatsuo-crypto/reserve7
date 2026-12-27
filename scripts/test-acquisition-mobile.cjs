// Run with node scripts/test-acquisition-mobile.cjs. No .env, real sessions or live APIs.
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')

// next/font loads this module as a fixture, so no web font is downloaded.
module.exports = {
  'https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;600&display=swap':
    '@font-face{font-family:"Noto Sans JP";src:local("Hiragino Sans"),local("Arial");font-weight:400 600;}',
}

const root = path.resolve(__dirname, '..')
const out = path.resolve(root, '../outputs/acquisition-mobile-test')
const baseURL = 'http://127.0.0.1:19167'
const id = n => '11111111-1111-4111-8111-' + String(n).padStart(12, '0')
const shops = [
  { id: id(1), name: '関前店', key: 'sekimae', member: id(11), receipt: 'S-001', applicant: '架空 あおい', date: '2026-03-02', route: 'Googleマップ', reason: '口コミ・評判' },
  { id: id(2), name: '武蔵境店', key: 'musashisakai', member: id(12), receipt: 'M-001', applicant: '架空 みどり', date: '2026-03-03', route: '紹介', reason: '予約の取りやすさ' },
]

async function run() {
  const { chromium } = require('@playwright/test')
  for (const file of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    assert(!fs.existsSync(path.join(root, file)), 'Use an isolated checkout without environment files')
  }
  fs.mkdirSync(out, { recursive: true })
  const server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '19167'], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      NEXT_TELEMETRY_DISABLED: '1', NEXT_FONT_GOOGLE_MOCKED_RESPONSES: __filename,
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
    browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking'] })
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
  const state = { outcomes: {}, created: [], linked: [], saved: {}, patches: [], errors: [], unavailable: false }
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
      case 'GET /api/admin/members':
        return { data: { members: [], trials: shops.filter(shop => shop.key === state.store).map(shop => ({
          name: shop.applicant, date: shop.date, receipt: shop.receipt, memberId: shop.member, outcome: state.outcomes[shop.member] ?? null,
        })) } }
      case 'PATCH /api/admin/marketing/receipts':
        assert.equal(body.previous, state.outcomes[body.memberId] ?? null)
        assert.equal(body.storeId, shops.find(shop => shop.member === body.memberId).id)
        state.outcomes[body.memberId] = body.outcome
        return { outcome: body.outcome }
      case 'GET /api/admin/marketing/receipts': {
        const shop = shops.find(s => s.id === storeId)
        assert(shop)
        if (memberId && memberId !== id(13)) assert.equal(memberId, shop.member)
        const linked = memberId && (memberId !== id(13) || state.linked.length > 0)
        return { linked: !!linked, outcome: state.outcomes[memberId] ?? null, receipts: linked ? [] : [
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
        state.saved[body.userId] = body.habit_targets
        return { success: true }
      case 'GET /api/admin/marketing/conversion':
        return conversion(state)
    }
    if (method === 'GET' && pathname.startsWith('/api/admin/members/')) {
      const person = pathname.split('/').pop()
      const shop = person === id(13) ? shops[0] : shops.find(s => s.member === person)
      assert(shop)
      return { data: { id: person, store_id: shop.id, full_name: shop.applicant, created_at: shop.date, email: 'fixture@example.invalid' } }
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
  const { expect } = require('@playwright/test')
  page.setDefaultTimeout(15000)
  const receipt = page.locator('select[name=receipt]')
  const fullName = page.locator('input[name=fullName]')
  const store = page.locator('select[name=storeId]')
  const route = page.locator('select[name=route]')
  const reason = page.locator('select[name=gymReason]')
  const shoot = async (name, focus) => {
    await page.evaluate(async () => { await document.fonts.ready })
    if (focus) await focus.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, name + ': horizontal overflow')
    assert.deepEqual(state.errors, [])
    await page.screenshot({ path: path.join(out, name + '-' + width + '.png'), animations: 'disabled' })
  }
  for (const shop of shops) {
    await page.goto('/admin/members/new')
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
    assert.equal(state.patches.at(-1).memberId, shop.member)
    await shoot('counseling-' + shop.key, route)
    await page.reload()
    await expect(route).toHaveValue(shop.route)
    await expect(reason).toHaveValue(shop.reason)
    state.store = shop.key
    await page.goto('/admin/members')
    const trial = page.getByRole('region', { name: '体験者', exact: true }).getByRole('link')
    await expect(trial).toContainText(shop.applicant)
    await shoot('intake-' + shop.key, trial)
    const before = state.created.length
    await trial.click()
    await page.waitForURL('**/admin/members/' + shop.member + '/edit')
    await expect(reason).toHaveValue(shop.reason)
    const selectOutcome = async name => {
      const button = page.getByRole('button', { name, exact: true })
      await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
    await selectOutcome('検討中')
    await selectOutcome(shop.key === 'sekimae' ? '入会' : '見送り')
    await shoot('outcome-' + shop.key, page.getByRole('group', { name: '体験結果' }))
    await page.reload()
    await expect(page.getByRole('button', { name: shop.key === 'sekimae' ? '入会' : '見送り', exact: true })).toHaveAttribute('aria-pressed', 'true')
    assert.equal(before, state.created.length)
  }
  assert.equal(state.created.length, 2)
  assert.equal(state.linked.length, 0)
  await page.goto('/admin/members/' + id(13) + '/edit')
  await receipt.selectOption('S-002')
  const link = page.getByRole('button', { name: '紐づける' })
  await shoot('existing-member', link)
  assert.equal(state.linked.length, 0)
  await link.click()
  await expect(receipt).toHaveCount(0)
  assert.deepEqual(state.linked, [{ receipt: 'S-002', memberId: id(13), storeId: shops[0].id }])
  await page.reload()
  await expect(route).toBeVisible()
  await expect(receipt).toHaveCount(0)
  assert(!state.saved[id(13)])

  await page.goto('/admin/marketing')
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
  await page.reload()
  await expect(page.getByText(/確定分のみ/)).toBeVisible()
  await totals(2, 1, '50.0%')
  assert.deepEqual(state.errors, [])
}

if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1 })
