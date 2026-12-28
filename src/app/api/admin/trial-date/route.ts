import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/api-utils'
import { supabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'
const target = z.object({ storeId: z.string().uuid(), memberId: z.string().uuid() }).strict()
const change = target.extend({ trialDate: z.string().date().refine(date => !date.startsWith('0000')).nullable() })
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
const fail = (status: number) => NextResponse.json({ error: '体験日を確認してください。' }, { status, headers })

export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser()
  if (!user?.isAdmin) return fail(403)
  const result = target.safeParse(Object.fromEntries(request.nextUrl.searchParams))
  if (!result.success) return fail(400)
  const { memberId, storeId } = result.data
  if (storeId !== user.storeId) return fail(403)

  const { data, error } = await supabaseAdmin.rpc('trial_dates_for_store', { p_store: user.storeId, p_member: memberId })
  if (error?.code === 'PGRST202' || error?.code === '42883') return NextResponse.json({ trial: null }, { headers })
  if (error || !Array.isArray(data)) return fail(503)
  if (!data.length) return NextResponse.json({ trial: null }, { headers })
  if (data.length !== 1 || data[0]?.memberId !== memberId || typeof data[0].booked !== 'boolean') return fail(503)
  const { trialDate, trialTime, reservationId, booked, source, outcome } = data[0]
  return NextResponse.json({ trial: { trialDate, trialTime, reservationId, booked, source, outcome } }, { headers })
}

export async function PATCH(request: NextRequest) {
  const user = await getAuthenticatedUser()
  if (!user?.isAdmin) return fail(403)
  if (request.headers.get('sec-fetch-site') === 'cross-site' || !request.headers.get('content-type')?.startsWith('application/json')) return fail(403)
  const result = change.safeParse(await request.json().catch(() => null))
  if (!result.success) return fail(400)
  const { memberId, storeId, trialDate } = result.data
  if (storeId !== user.storeId) return fail(403)

  // The RPC checks the member's store and reservation again inside the write.
  const { data, error } = await supabaseAdmin.rpc('set_manual_trial_date', {
    p_store: user.storeId, p_member: memberId, p_date: trialDate,
  })
  if (error) return fail(503)
  if (data !== true) return fail(409)
  return NextResponse.json({ success: true }, { headers })
}
