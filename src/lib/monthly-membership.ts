import { z } from 'zod'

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
  pricing: monthlyPlanPricingSchema.nullish(),
}).superRefine((value, context) => {
  if (value.status === 'active' && ['休会', '退会'].includes(value.plan)) {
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
