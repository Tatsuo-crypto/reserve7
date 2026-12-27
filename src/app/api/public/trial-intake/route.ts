import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { trialStoreSchema, validWebsiteTrialAuthorization } from '@/lib/public-trial'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const delivery = z.object({
  receipt: z.string().regex(/^(?:TJ-[A-Za-z0-9]{16}|(?:MS|SK)-[0-9]{8}-[A-Za-z0-9]{8})$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().trim().min(1).max(100).refine(value => !/[<>@]/.test(value) && !value.split("").some(c => c.charCodeAt(0) < 32)),
  store: trialStoreSchema,
  source: z.enum(['unknown', 'googleOrganic', 'search', 'maps', 'direct', 'ads', 'referral', 'other']),
}).strict()
const probe = z.object({ store: trialStoreSchema, probe: z.literal(true) }).strict()
function reply(status: number) {
  return NextResponse.json({ success: status === 200 }, { status, headers: { 'Cache-Control': 'no-store' } })
}

// Only the website server can deliver a receipt. Never echo applicant data or database errors.
export async function POST(request: NextRequest) {
  if (!validWebsiteTrialAuthorization(request.headers.get('authorization'))) return reply(401)
  if (process.env.TRIAL_LOCAL_MODE === '1') return reply(503)
  if (!request.headers.get('content-type')?.startsWith('application/json')) return reply(415)
  if (Number(request.headers.get('content-length')) > 4096) return reply(413)
  const body = z.union([delivery, probe]).safeParse(await request.json().catch(() => null))
  if (!body.success) return reply(400)
  try {
    const { supabaseAdmin } = await import('@/lib/supabase')
    const { data, error } = await supabaseAdmin.rpc('marketing_trial_receive', { p_item: body.data })
    return reply(!error && data === true ? 200 : 503)
  } catch {
    return reply(503)
  }
}
