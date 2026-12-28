import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'

const receipt = z.string().regex(/^[a-zA-Z0-9-]{4,40}$/)
const choice = z.union([
  z.object({ trialUserId: z.string().uuid(), trialReceipt: z.undefined() }),
  z.object({ trialReceipt: receipt, trialUserId: z.undefined() }),
])
const applicant = z.object({ name: z.string().min(1), date: z.string().nullable(), receipt })
const person = applicant.extend({
  memberId: z.string().uuid(), receipt: receipt.nullable(), outcome: z.string().nullish(),
  trialDate: z.string().nullish(), trialTime: z.string().nullish(), booked: z.boolean().optional(),
})

export type TrialBookingOption = z.infer<typeof choice> & {
  name: string; label: string; trialDate?: string | null; trialTime?: string | null; booked?: boolean
}

async function trialPeople(storeId: string) {
  const { data, error } = await supabaseAdmin.rpc('trial_dates_for_store', { p_store: storeId, p_member: null })
  if (error) throw new Error('体験者を取得できません')
  // Receipt-only applications are resolved separately by their verified receipt.
  return person.array().parse(data.filter((item: { memberId: string | null }) => item.memberId !== null)).filter(item => !item.outcome)
}

async function unlinkedReceipts(storeId: string) {
  const { data, error } = await supabaseAdmin.rpc('marketing_trial_options', { p_store: storeId, p_member: null })
  if (error) throw new Error('体験申込みを取得できません')
  return applicant.array().parse(data?.receipts)
}

export async function listTrialBookingOptions(storeId: string): Promise<TrialBookingOption[]> {
  const [people, receipts] = await Promise.all([trialPeople(storeId), unlinkedReceipts(storeId)])
  // A receipt may have been attached between the two reads. Prefer its profile.
  const linked = new Set(people.map(item => item.receipt))
  const applicants = [...people, ...receipts.filter(item => !linked.has(item.receipt))]
  const names = new Map<string, number>()
  for (const item of applicants) names.set(item.name, (names.get(item.name) || 0) + 1)
  return applicants
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.name.localeCompare(b.name, 'ja'))
    .map(item => {
      const { name, date } = item
      const ref = 'memberId' in item ? item.receipt || item.memberId : item.receipt
      const suffix = names.get(name)! > 1 ? ` 末尾${ref.slice(-6)}` : ''
      const label = name + (date ? `（${date.slice(5).replace('-', '/')} 申込）` : '') + suffix
      if (!('memberId' in item)) return { name, label, trialReceipt: item.receipt }
      // date は申込日。既存予約を新しい予約の初期値には使わない。
      return {
        name, label, trialUserId: item.memberId, booked: item.booked,
        trialDate: item.booked ? null : item.trialDate,
        trialTime: item.booked ? null : item.trialTime,
      }
    })
}

// 申込者名は表示専用。保存時に所属店・本人・受付の紐付けを照合し直す。
export async function resolveTrialBooking(storeId: string, input: unknown) {
  const parsed = choice.safeParse(input)
  if (!parsed.success) return null
  const { trialUserId, trialReceipt } = parsed.data
  if (trialReceipt !== undefined) {
    const item = (await unlinkedReceipts(storeId)).find(item => item.receipt === trialReceipt)
    return item && { name: item.name, trial_user_id: null, public_trial_receipt: item.receipt }
  }
  const user = (await trialPeople(storeId)).find(item => item.memberId === trialUserId)
  return user && { name: user.name, trial_user_id: user.memberId, public_trial_receipt: user.receipt }
}
