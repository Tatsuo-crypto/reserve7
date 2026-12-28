import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/api-utils'
import { supabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'
const fields = z.object({ storeId: z.string().uuid(), memberId: z.string().uuid() })
const body = fields.extend({ receipt: z.string().regex(/^[A-Z0-9-]{4,40}$/i) }).strict()
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
const fail = (status: number) => NextResponse.json({ error: '体験申込みを確認してください。' }, { status, headers })

// New-member registration can select a store. Existing profiles use the active admin store.
export async function GET(req: NextRequest) {
  const user = await getAuthenticatedUser()
  if (!user?.isAdmin) return fail(403)
  const result = fields.partial({ memberId: true }).safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!result.success) return fail(400)
  const { storeId, memberId } = result.data
  if (memberId && storeId !== user.storeId) return fail(403)
  const { data, error } = await supabaseAdmin.rpc('marketing_trial_options', {
    p_store: storeId, p_member: memberId ?? null,
  })
  if (error || !Array.isArray(data?.receipts)) return fail(503)
  let outcome = null
  if (data.linked && memberId) {
    const person = await supabaseAdmin.rpc('marketing_trial_people', { p_store: storeId, p_member: memberId })
    if (person.error || person.data?.length !== 1) return fail(503)
    outcome = person.data[0].outcome
  }
  return NextResponse.json({
    outcome, linked: data.linked === true,
    receipts: data.receipts.map(({ receipt, date, name }: {receipt: string; date: string; name: string}) => ({ receipt, date, name })),
  }, { headers })
}

export async function POST(req: NextRequest) {
  const user = await getAuthenticatedUser()
  if (!user?.isAdmin) return fail(403)
  if (req.headers.get('sec-fetch-site') === 'cross-site' || !req.headers.get('content-type')?.startsWith('application/json')) return fail(403)
  const result = body.safeParse(await req.json().catch(() => null))
  if (!result.success) return fail(400)
  const { receipt, memberId, storeId } = result.data
  if (storeId !== user.storeId) return fail(403)
  const { data, error } = await supabaseAdmin.rpc('marketing_trial_attach', {
    p_receipt: receipt, p_store: storeId, p_member: memberId, p_name: null,
  })
  if (error || data !== memberId) return fail(409)
  return NextResponse.json({ linked: true }, { headers })
}

const value = z.enum(['enrolled', 'considering', 'declined'])
const decision = fields.extend({ outcome: value, previous: value.nullable() }).strict()

export async function PATCH(req: NextRequest) {
  const user = await getAuthenticatedUser()
  if (!user?.isAdmin) return fail(403)
  if (req.headers.get('sec-fetch-site') === 'cross-site' || !req.headers.get('content-type')?.startsWith('application/json')) return fail(403)
  const result = decision.safeParse(await req.json().catch(() => null))
  if (!result.success) return fail(400)
  const { memberId, storeId, outcome, previous } = result.data
  if (storeId !== user.storeId) return fail(403)
  const { data, error } = await supabaseAdmin.rpc('marketing_trial_decide', {
    p_member: memberId, p_store: storeId, p_outcome: outcome, p_previous: previous,
  })
  if (error || data !== true) return fail(409)
  return NextResponse.json({ outcome }, { headers })
}
