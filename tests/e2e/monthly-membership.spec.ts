import { test, expect, type Page } from '@playwright/test'
import { contractStartDate, discountedMonthlyFee, manualPlanSchema, monthlyPlanChangeSchema, planFields, planSuggestions, readManualPlan, recordedMonthlyPricing } from '../../src/lib/monthly-membership'
import { monthlyContract } from '../../src/lib/membership-ledger'
import { applyCurrentMembership } from '../../src/lib/membership-utils'
import { memberReservationTitle } from '../../src/lib/calendar-label-layout'

const MUSASHISAKAI_STORE_ID = '43296d78-13f3-4061-8d75-d38dfe907a5d'

test.use({ timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' })

const baseChange = { month: '2026-10', plan: '月4回', monthlyFee: 26400, status: 'active' as const }
test('numbered calendar titles use the family name with or without a name separator', () => {
  expect(memberReservationTitle('山田太郎1/8')).toBe('山田1/8')
  expect(memberReservationTitle('山田　太郎1/8')).toBe('山田1/8')
  expect(memberReservationTitle('山田1/8')).toBe('山田1/8')
  expect(memberReservationTitle('予約不可')).toBe('予約不可')
})

test('on a phone the contract start has a distinct editor and reloads after correction', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.clock.setFixedTime(new Date('2026-12-29T12:00:00+09:00'))
  let startDate = '2026-12-29'
  const payments = [
    { month: '2027-01', plan: '月8回', expectedAmount: 32670, actualAmount: null, status: 'future', membershipStatus: 'active' },
    { month: '2026-12', plan: '月8回', expectedAmount: 32670, actualAmount: null, status: 'unpaid', membershipStatus: 'active' },
  ]
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/session') {
      return route.fulfill({ json: { user: { id: 'admin-demo', role: 'ADMIN', email: 'admin@example.test' }, expires: '2099-01-01' } })
    }
    if (path.endsWith('/payments')) {
      return route.fulfill({ json: { data: {
        member: { id: 'contract-preview', fullName: '確認用 会員' },
        payments: payments.filter(row => row.month >= startDate.slice(0, 7)),
        contractStart: { date: startDate, earliestMonth: '2026-12' },
      } } })
    }
    if (path.endsWith('/monthly-plan')) {
      expect(route.request().method()).toBe('PATCH')
      expect(route.request().postDataJSON()).toEqual({ expectedStart: '2026-12-29', month: '2027-01' })
      startDate = '2027-01-01'
      return route.fulfill({ json: { data: { startDate, reservationTitlesRefreshed: true } } })
    }
    return route.fulfill({ json: { data: [] } })
  })
  await page.goto('/admin/members/contract-preview/history')
  await page.getByRole('button', { name: '開始月を変更' }).click()
  const editor = page.getByRole('dialog', { name: '契約開始月の変更' })
  await expect(editor.getByRole('button', { name: '変更を保存' })).toBeDisabled()
  await editor.getByRole('button', { name: '開始月', exact: true }).click()
  await page.getByRole('dialog', { name: '開始月', exact: true }).getByRole('button', { name: '2027年1月', exact: true }).click()
  await expect(editor.getByText('2026年12月 → 2027年1月')).toBeVisible()
  if (process.env.CONTRACT_START_SCREENSHOT) await page.screenshot({ path: process.env.CONTRACT_START_SCREENSHOT })
  await editor.getByRole('button', { name: '変更を保存' }).click()
  await expect(page.getByRole('row').filter({ hasText: /2026年\s*12月/ })).toHaveCount(0)
  await expect(page.getByRole('row').filter({ hasText: /2027年\s*1月/ }).getByRole('button', { name: '編集' })).toBeVisible()
})

test('contract validation rejects missing amounts and empty or inconsistent plans', () => {
  for (const monthlyFee of [undefined, null, '', '26400', -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(monthlyPlanChangeSchema.safeParse({ ...baseChange, monthlyFee }).success).toBe(false)
  }
  for (const plan of ['', ' ', null, '退会', '休会']) {
    expect(monthlyPlanChangeSchema.safeParse({ ...baseChange, plan }).success).toBe(false)
  }
  for (const month of ['2026-13', '2026-00', '2026-1', 'invalid']) {
    expect(monthlyPlanChangeSchema.safeParse({ ...baseChange, month }).success).toBe(false)
  }
  expect(monthlyPlanChangeSchema.safeParse({ ...baseChange, status: 'suspended' }).success).toBe(false)
  expect(monthlyPlanChangeSchema.safeParse({ ...baseChange, monthlyFee: 0 }).success).toBe(true)
})

test('future changes do not replace the currently effective contract', () => {
  const member = { status: 'active', plan: '月4回', monthly_fee: 26400 }
  const histories = [
    { status: 'active' as const, plan: '月4回', monthly_fee: 26400, start_date: '2026-11-01', end_date: '2026-11-30' },
    { status: 'active' as const, plan: '月2回', monthly_fee: 15400, start_date: '2026-12-01', end_date: null },
  ]
  expect(applyCurrentMembership(member, histories, '2026-11-04')).toEqual(member)
  expect(applyCurrentMembership(member, histories, '2026-12-01')).toMatchObject({ plan: '月2回', monthly_fee: 15400 })
})

test('explicit discount facts are validated and read from the billed contract, without inferring a rate', () => {
  const pricing = { baseMonthlyFee: 26620, discountPercent: 10 }
  expect(discountedMonthlyFee(pricing)).toBe(23958)
  expect(discountedMonthlyFee({ baseMonthlyFee: 12345, discountPercent: 12.34 })).toBe(10821)
  expect(monthlyPlanChangeSchema.safeParse({ ...baseChange, monthlyFee: 23958, pricing }).success).toBe(true)
  for (const invalid of [{ ...pricing, discountPercent: 0 }, { ...pricing, discountPercent: 100.01 }, { ...pricing, discountPercent: 10.001 }, { ...pricing, baseMonthlyFee: 0 }, { ...pricing, baseMonthlyFee: 26620.1 }]) {
    expect(monthlyPlanChangeSchema.safeParse({ ...baseChange, monthlyFee: 23958, pricing: invalid }).success).toBe(false)
  }
  expect(monthlyPlanChangeSchema.safeParse({ ...baseChange, monthlyFee: 25000, pricing }).success).toBe(false)
  expect(recordedMonthlyPricing({ monthly_fee: 25000 })).toBeNull()
  const row = { status: 'active', plan: '月4回', monthly_fee: 23958, base_monthly_fee: 26620, discount_percent: 10, start_date: '2026-10-01', end_date: null }
  const nextMonth = monthlyContract({}, [row], '2026-11')
  expect(recordedMonthlyPricing(nextMonth.row)).toEqual(pricing)
  expect(recordedMonthlyPricing({ ...row, monthly_fee: 25000 })).toBeNull()
})

test('returning members are directed to their existing contract before duplicate registration', async ({ page }) => {
  const writes: any[] = []
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/session') return route.fulfill({ json: { user: { role: 'ADMIN', email: 'tandjgym@gmail.com' }, expires: '2099-01-01' } })
    if (path === '/api/admin/stores') return route.fulfill({ json: { stores: [{ id: 'store', name: '1号店' }] } })
    if (path === '/api/admin/members' && route.request().method() === 'POST') {
      writes.push(route.request().postDataJSON())
      return route.fulfill({ status: 409, json: { error: '同じ氏名の会員が登録されています', duplicates: [{ id: 'existing', full_name: '復帰 会員' }] } })
    }
    return route.fulfill({ json: { data: [] } })
  })
  await page.goto('/admin/members/new')
  await page.getByLabel('氏名', { exact: true }).fill('復帰 会員')
  await page.getByRole('button', { name: '登録', exact: true }).click()
  await expect(page.getByRole('link', { name: '復帰 会員の契約・復帰を設定' })).toHaveAttribute('href', '/admin/members/existing/history')
  expect(writes[0].allowDuplicateName).toBe(false)
  await page.getByRole('checkbox', { name: '同姓同名の別人として登録する' }).check()
  await page.getByRole('button', { name: '登録', exact: true }).click()
  await expect.poll(() => writes.length).toBe(2)
  expect(writes[1].allowDuplicateName).toBe(true)
})

test('manual plan labels keep the chosen count, arbitrary categories and exact fee', () => {
  for (const count of ['2', '4', '6', '8']) {
    const fields = { course: 'ダイエット（全12回）', count, category: '10%引き（紹介）' }
    const plan = manualPlanSchema.parse(fields)
    expect(readManualPlan(plan)).toEqual(fields)
    expect(monthlyPlanChangeSchema.parse({ ...baseChange, plan, monthlyFee: 20301 }).monthlyFee).toBe(20301)
  }
  const fields = { course: 'パーソナル', count: '4', category: '通常' }
  for (const course of ['', '体験プラン', '休会中', '未契約', '退会', '個別 月4回（通常）']) {
    expect(manualPlanSchema.safeParse({ ...fields, course }).success).toBe(false)
  }
  for (const change of [{ count: '3' }, { count: '' }, { category: ' ' }]) {
    expect(manualPlanSchema.safeParse({ ...fields, ...change }).success).toBe(false)
  }
  expect(planFields('月4回')).toEqual({ course: '', count: '4', category: '' })
  expect(planFields('個別 月3回')).toEqual({ course: '個別 月3回', count: '', category: '' })
})

test('manual plan suggestions contain separate unique options and exclude freeform legacy records', () => {
  const first = { plan: 'トレーニング 月4回（学生）', monthly_fee: 15123, user_id: 'private', memo: '非公開', full_name: '架空会員' }
  const second = { plan: 'トレーニング 月8回（通常）', monthly_fee: 30000 }
  expect(planSuggestions([first, first, second, { plan: '自由入力の旧プラン', monthly_fee: 44000 },
    { plan: 'example@example.test 月4回（通常）', monthly_fee: 99999 }])).toEqual({
    courses: ['トレーニング'], categories: ['学生', '通常'], fees: [15123, 30000],
  })
})

test('manual plan starts on the registration day for a first mid-month contract and persists into the next month', () => {
  const start_date = contractStartDate('2026-11', '2026-11-17')
  expect(start_date).toBe('2026-11-17')
  expect(contractStartDate('2026-12', '2026-11-17')).toBe('2026-12-01')
  const history = [{ start_date, end_date: null, plan: '個別 月2回（通常）', monthly_fee: 12345, status: 'active' }]
  expect(monthlyContract({}, history, '2026-10').amount).toBe(0)
  expect(monthlyContract({}, history, '2026-11').amount).toBe(12345)
  expect(monthlyContract({}, history, '2026-12').amount).toBe(12345)
})

const paid = {
  month: '2026-11', plan: '月4回', expectedAmount: 23958, actualAmount: 23958, status: 'paid',
  paymentDate: '2026-11-01', membershipStatus: 'active', memo: '既存の入金メモ',
  pricing: { baseMonthlyFee: 26620, discountPercent: 10 },
}

async function contractFixture(page: Page, storeId: string, register = false) {
  await page.clock.setFixedTime(new Date('2026-11-20T12:00:00+09:00'))
  const writes: any[] = []
  const initial = register ? {
    month: '2026-11', plan: '未契約', expectedAmount: 0, actualAmount: null, status: 'n/a',
    paymentDate: null, membershipStatus: 'active', memo: null, pricing: null,
  } : paid
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const stored = writes.slice().reverse().find(row => row.month === '2026-11')
    const current = {
      ...initial, storeId, ...(stored && { plan: stored.plan, membershipStatus: stored.status, expectedAmount: stored.monthlyFee, pricing: stored.pricing }),
    }
    const member = { id: 'contract-preview', fullName: '確認用 会員', plan: current.plan, storeId, monthlyFee: current.expectedAmount, status: current.membershipStatus }
    let result: any = { data: [] }
    if (path === '/api/auth/session') result = { user: { id: 'admin-demo', role: 'ADMIN', email: 'tandjgym@gmail.com' }, expires: '2099-01-01' }
    if (path === '/api/admin/members/contract-preview') result = { data: { ...member, full_name: member.fullName, monthly_fee: member.monthlyFee, store_id: storeId } }
    if (path === '/api/admin/members/contract-preview/payments') {
      const scheduled = writes.filter(row => row.month > '2026-11').map(row => ({
        ...initial, storeId, month: row.month, plan: row.plan, expectedAmount: row.monthlyFee, status: 'future',
      }))
      result = { data: {
        member, payments: register ? [...scheduled, current] : [current, { ...paid, month: '2026-10', storeId: 'previous' }],
        suggestions: {
          [storeId]: { courses: ['基礎トレーニング'], categories: ['学生料金'], fees: [19999] },
          previous: { courses: ['移籍前コース'], categories: ['移籍前区分'], fees: [8888] },
        },
      } }
    }
    if (path === '/api/admin/members/contract-preview/monthly-plan') {
      writes.push(route.request().postDataJSON())
      result = { data: { success: true } }
    }
    await route.fulfill({ json: result })
  })
  await page.goto('/admin/members/contract-preview/history' + (register ? '?register=1' : ''))
  return writes
}

for (const [store, width] of [['sekimae', 320], [MUSASHISAKAI_STORE_ID, 390]] as const) {
  test(`manual registration at ${width}px uses store suggestions without calculating fees`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 740 })
    const writes = await contractFixture(page, store, true)
    const dialog = page.getByRole('dialog', { name: '月額プラン登録' })
    const amount = dialog.getByLabel('月額費用', { exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('開始月')).toHaveValue('2026-11')
    await expect(dialog.getByLabel('コース', { exact: true })).toHaveValue('')
    await expect(dialog.getByLabel('料金区分', { exact: true })).toHaveValue('')
    await expect(amount).toHaveValue('')
    await dialog.getByRole('button', { name: 'コースの候補' }).click()
    await expect(page.getByRole('button', { name: '移籍前コース' })).toHaveCount(0)
    await page.getByRole('button', { name: '基礎トレーニング' }).click()
    for (const count of ['2', '4', '6', '8']) await dialog.getByRole('button', { name: count + '回' }).click()
    await dialog.getByRole('button', { name: '料金区分の候補' }).click()
    await page.getByRole('button', { name: '学生料金' }).click()
    await expect(amount).toHaveValue('')
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog.getByRole('alert')).toContainText('月額費用を入力')
    expect(writes).toHaveLength(0)
    await dialog.getByRole('button', { name: '月額費用の候補' }).click()
    await page.getByRole('button', { name: '19,999円' }).click()
    await expect(amount).toHaveValue('19999')
    await amount.fill('２０，３０１')
    await dialog.getByLabel('料金区分', { exact: true }).fill('10%引き')
    await dialog.getByLabel('コース', { exact: true }).fill('個別指導')
    await dialog.getByLabel('開始月').fill('2026-12')
    await expect(amount).toHaveValue('２０，３０１')
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy()
    await expect(dialog.getByRole('button', { name: '保存' })).toBeInViewport()
    await page.screenshot({ path: testInfo.outputPath(`registration-${width}.png`) })
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(page).toHaveURL(/\/admin\/members\/contract-preview\/edit$/)
    expect(writes[0]).toMatchObject({ month: '2026-12', plan: '個別指導 月8回（10%引き）', monthlyFee: 20301, applyScope: 'continuing', pricing: null, preservePayment: true })
    await page.goto('/admin/members/contract-preview/history?register=1')
    await expect(page.getByRole('row').filter({ hasText: '2026年12月' })).toContainText(writes[0].plan)
    await expect(dialog).toHaveCount(0)
  })
}

test('editing, suspending and restoring contracts preserves payments and prior months', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 620 })
  const writes = await contractFixture(page, MUSASHISAKAI_STORE_ID)
  const dialog = page.getByRole('dialog', { name: '月額プランの設定' })
  const edit = (month: string) => page.getByRole('row').filter({ hasText: month }).getByRole('button', { name: '編集' }).click()
  async function save() {
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/payments')),
      dialog.getByRole('button', { name: '保存' }).click(),
    ])
    await expect(dialog).toHaveCount(0)
  }
  await edit('2026年10月')
  await expect(dialog.getByRole('button', { name: '適用範囲' })).toHaveText('この月のみ')
  await expect(dialog.getByLabel('月額費用', { exact: true })).toHaveValue('23958')
  await expect(dialog.getByLabel('料金区分', { exact: true })).toHaveValue('10%引き')
  await dialog.getByRole('button', { name: 'コースの候補' }).click()
  await expect(page.getByRole('button', { name: '移籍前コース' })).toBeVisible()
  await page.keyboard.press('Escape')
  await save()
  expect(writes[0]).toMatchObject({ plan: '月4回', month: '2026-10', pricing: paid.pricing, applyScope: 'month', preservePayment: true })
  await edit('2026年11月')
  await dialog.getByRole('button', { name: '在籍状態' }).click()
  await page.getByRole('button', { name: '休会' }).click()
  await save()
  expect(writes[1]).toMatchObject({ plan: '休会', status: 'suspended', monthlyFee: 0, pricing: null, preservePayment: true })
  await page.getByRole('button', { name: 'プランを追加・復帰' }).click()
  await dialog.getByLabel('コース', { exact: true }).fill('個別')
  await dialog.getByRole('button', { name: '6回' }).click()
  await dialog.getByLabel('料金区分', { exact: true }).fill('復帰割')
  await dialog.getByLabel('月額費用', { exact: true }).fill('21890')
  await save()
  expect(writes[2]).toMatchObject({ plan: '個別 月6回（復帰割）', status: 'active', monthlyFee: 21890, pricing: null, preservePayment: true })
  await edit('2026年11月')
  await expect(dialog.getByLabel('コース', { exact: true })).toHaveValue('個別')
  await expect(dialog.getByLabel('料金区分', { exact: true })).toHaveValue('復帰割')
  await expect(dialog.getByRole('button', { name: '6回', pressed: true })).toBeVisible()
  await expect(dialog.getByLabel('月額費用', { exact: true })).toHaveValue('21890')
  await dialog.getByText('入金日・メモ').click()
  await expect(dialog.getByLabel('メモ（任意）')).toHaveValue(paid.memo)
  await dialog.getByLabel('メモ（任意）').fill('確認済み')
  await save()
  expect(writes[3]).toMatchObject({ memo: '確認済み', paymentDate: '2026-11-01', preservePayment: false })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy()
})
