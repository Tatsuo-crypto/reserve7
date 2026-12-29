import { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { getAuthenticatedUser, createErrorResponse, createSuccessResponse } from '@/lib/api-utils'
import { contractStartDate, monthlyPlanChangeSchema } from '@/lib/monthly-membership'
import { japanDate, monthBounds } from '@/lib/membership-ledger'
import { updateMonthlyTitles } from '@/lib/title-utils'
import { addMonths, format, parseISO } from 'date-fns'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

const startCorrection = z.object({
  expectedStart: z.string().date(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
})

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await getAuthenticatedUser()
    if (!user?.isAdmin) return createErrorResponse('管理者権限が必要です', 403)
    const parsed = startCorrection.safeParse(await request.json())
    if (!parsed.success) return createErrorResponse('開始月を確認してください。', 400)
    const { data, error } = await supabaseAdmin.rpc('correct_first_monthly_plan_start', {
      p_user_id: params.id,
      p_expected_start: parsed.data.expectedStart,
      p_target_month: monthBounds(parsed.data.month).start,
      p_actor: user.email,
    })
    if (error?.code === 'P0001') return createErrorResponse(error.message, 409)
    if (error?.code === 'P0002') return createErrorResponse(error.message, 404)
    if (error) throw error

    const originalMonth = parsed.data.expectedStart.slice(0, 7)
    const [first, last] = [originalMonth, parsed.data.month].sort()
    const end = format(addMonths(parseISO(last + '-01'), 3), 'yyyy-MM-dd')
    const { data: reservations, error: reservationsError } = await supabaseAdmin.from('reservations')
      .select('start_time').eq('client_id', params.id)
      .gte('start_time', first + '-01T00:00:00+09:00')
      .lt('start_time', end + 'T00:00:00+09:00')
    const months = Array.from(new Set((reservations || []).map(row => japanDate(new Date(row.start_time)).slice(0, 7))))
    let reservationTitlesRefreshed = !reservationsError
    for (const month of months) {
      const [year, index] = month.split('-').map(Number)
      const saved = await updateMonthlyTitles(params.id, year, index - 1, false)
      if (!saved) reservationTitlesRefreshed = false
    }
    return createSuccessResponse({ startDate: data, reservationTitlesRefreshed })
  } catch (error) {
    console.error('Contract start correction failed:', error)
    return createErrorResponse('開始月を変更できませんでした。履歴を開き直してください。', 500)
  }
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await getAuthenticatedUser()
    if (!user?.isAdmin) return createErrorResponse('管理者権限が必要です', 403)
    const parsed = monthlyPlanChangeSchema.safeParse(await request.json())
    if (!parsed.success) return createErrorResponse(parsed.error.issues[0]?.message || '入力内容を確認してください', 400)
    const change = parsed.data
    const { start, end } = monthBounds(change.month)
    const { data: first, error: firstError } = await supabaseAdmin.from('membership_history')
      .select('start_date, plan').eq('user_id', params.id).order('start_date').limit(1).maybeSingle()
    if (firstError) throw firstError
    if (first?.plan === '未契約' && first.start_date > end && change.applyScope === 'continuing') {
      return createErrorResponse('会員登録月以降の開始月を選択してください。', 400)
    }
    // Commit the contract, payment and current snapshot in one transaction.
    const { data, error } = await supabaseAdmin.rpc('save_member_contract', {
      p_user_id: params.id,
      p_start_date: contractStartDate(change.month, first?.start_date),
      p_end_date: change.applyScope === 'month' ? end : null,
      p_status: change.status,
      p_plan: change.plan,
      p_monthly_fee: change.monthlyFee,
      p_store_id: null,
      p_actor: user.email,
      // Leave both the receipt and memo untouched on contract-only edits.
      p_payment: change.preservePayment ? null : { target_date: start, payment_date: change.paymentDate || null, memo: change.memo || null },
      ...(change.pricing !== undefined ? { p_pricing: change.pricing || {} } : {}),
    })
    if (error) throw error
    return createSuccessResponse({ success: true, ...data })
  } catch (error) {
    console.error('Monthly plan update error:', error)
    return createErrorResponse('保存できませんでした。変更は反映されていません。画面を再読み込みしてお試しください。', 500)
  }
}
