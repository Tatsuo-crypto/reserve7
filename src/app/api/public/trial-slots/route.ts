import { NextRequest, NextResponse } from 'next/server'
import { assertLocalTrialRequest, getTrialAvailability, trialStoreSchema } from '@/lib/public-trial'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'no-store, max-age=0', 'Pragma': 'no-cache' }

export async function GET(request: NextRequest) {
  const store = trialStoreSchema.safeParse(new URL(request.url).searchParams.get('store'))
  if (!store.success) return NextResponse.json({ error: '店舗を確認してください。' }, { status: 400, headers })
  try {
    assertLocalTrialRequest(request)
    return NextResponse.json(await getTrialAvailability(store.data), { headers })
  } catch {
    return NextResponse.json({ error: '空き時間を確認できません。しばらくしてからお試しください。' }, { status: 503, headers })
  }
}
