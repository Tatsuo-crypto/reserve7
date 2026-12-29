import { z } from 'zod'

export const monthlyCounts = ['2', '4', '6', '8'] as const

export function formatContractMonth(month: string) {
  const [year, number] = month.split('-')
  return `${year}年${Number(number)}月`
}

// Store the human-readable label on the contract itself. Payment memos are
// month-specific and must never supply shared suggestions or billing details.
const manualPlanPattern = /^(.+?) 月([2468])回（(.+)）$/
export const manualPlanSchema = z.object({
  course: z.string().trim().min(1, 'コースを入力してください。')
    .refine(value => !/^(体験|未契約|休会|退会)| 月[2468]回（|[\r\n]/.test(value), 'コース名を確認してください。'),
  count: z.enum(monthlyCounts, { errorMap: () => ({ message: '月の回数を選択してください。' }) }),
  category: z.string().trim().min(1, '料金区分を入力してください。').regex(/^[^\r\n]+$/, '料金区分を確認してください。'),
}).transform(({ course, count, category }) => `${course} 月${count}回（${category}）`)
  .pipe(z.string().max(50, 'コースと料金区分は合わせて44文字以内にしてください。'))

export function readManualPlan(plan?: string | null) {
  const match = plan?.match(manualPlanPattern)
  return match ? { course: match[1], count: match[2], category: match[3] } : null
}

export function planFields(plan: string, pricing?: MonthlyPlanPricing | null) {
  const manual = readManualPlan(plan)
  if (manual) return manual
  const legacy = /^(?:(.+) )?月([2468])回$/.exec(plan)
  return {
    course: legacy ? legacy[1] || '' : plan,
    count: legacy?.[2] || '',
    category: pricing ? `${pricing.discountPercent}%引き` : '',
  }
}

export type PlanSuggestions = { courses: string[]; categories: string[]; fees: number[] }

export function planSuggestions(rows: { plan: string | null; monthly_fee: number | null }[]): PlanSuggestions {
  const courses = new Set<string>()
  const categories = new Set<string>()
  const fees = new Set<number>()
  for (const row of rows) {
    const fields = readManualPlan(row.plan)
    if (!fields || /@|https?:\/\/|\d[\d -]{8,}\d/i.test((row.plan || '').normalize('NFKC'))) continue
    courses.add(fields.course)
    categories.add(fields.category)
    if (row.monthly_fee != null && row.monthly_fee >= 0) fees.add(row.monthly_fee)
  }
  return { courses: Array.from(courses), categories: Array.from(categories), fees: Array.from(fees) }
}

// A new member's first placeholder starts on the registration day. The RPC
// treats any later record as a scheduled change, even an uncontracted one.
export function contractStartDate(month: string, firstDate?: string) {
  return firstDate?.startsWith(month + '-') ? firstDate : month + '-01'
}

export const monthlyPlanPricingSchema = z.object({
  baseMonthlyFee: z.number().int().positive().max(2147483647),
  discountPercent: z.number().positive().max(100).refine(value => value === Math.round(value * 100) / 100, '割引率は小数点以下2桁までで入力してください'),
})

export type MonthlyPlanPricing = z.infer<typeof monthlyPlanPricingSchema>

export function discountedMonthlyFee({ baseMonthlyFee, discountPercent }: MonthlyPlanPricing) {
  return Math.floor(baseMonthlyFee * (10000 - Math.round(discountPercent * 100)) / 10000)
}

// Show only recorded facts that agree with the authoritative monthly_fee.
// In particular, a non-standard fee alone never implies a discount.
export function recordedMonthlyPricing(row?: { base_monthly_fee?: number | null; discount_percent?: number | null; monthly_fee?: number | null } | null): MonthlyPlanPricing | null {
  const parsed = monthlyPlanPricingSchema.safeParse({ baseMonthlyFee: row?.base_monthly_fee, discountPercent: row?.discount_percent })
  return parsed.success && discountedMonthlyFee(parsed.data) === row?.monthly_fee ? parsed.data : null
}

export const monthlyPlanChangeSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, '対象月を選択してください'),
  plan: z.string().trim().min(1, 'プランを選択してください'),
  monthlyFee: z.number().int().nonnegative().max(2147483647),
  status: z.enum(['active', 'suspended', 'withdrawn']).default('active'),
  applyScope: z.enum(['month', 'continuing']).default('month'),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value, '入金日を確認してください').nullish(),
  memo: z.string().nullish(),
  preservePayment: z.boolean().optional(),
  pricing: monthlyPlanPricingSchema.nullish(),
}).superRefine((value, context) => {
  const fields = readManualPlan(value.plan)
  if (fields && (!manualPlanSchema.safeParse(fields).success || value.status !== 'active' || value.pricing)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'コース・料金区分を確認してください。' })
  }
  if (value.status === 'active' && ['休会', '退会', '未契約'].includes(value.plan)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'プランと在籍状態を一致させてください' })
  }
  if (value.status !== 'active' && value.monthlyFee !== 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: '休会・退会の月額費用は0円にしてください' })
  }
  if (value.pricing && (value.status !== 'active' || value.monthlyFee !== discountedMonthlyFee(value.pricing))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: '割引前の月額・割引率・月額費用を確認してください' })
  }
})

export type MonthlyPlanChange = z.infer<typeof monthlyPlanChangeSchema>
