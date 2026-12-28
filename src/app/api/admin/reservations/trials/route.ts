import { NextRequest, NextResponse } from 'next/server'
import { requireAdminAuth } from '@/lib/api-utils'
import { findBookingStore } from '@/lib/booking-store'
import { listTrialBookingOptions } from '@/lib/booking-trial'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const auth = await requireAdminAuth()
  if (auth instanceof NextResponse) return auth
  const store = await findBookingStore(auth.user.storeId)
  if (!store || request.nextUrl.searchParams.get('storeId') !== store.id) {
    return NextResponse.json({ error: '店舗を確認してください' }, { status: 409 })
  }
  try {
    const options = await listTrialBookingOptions(store.id)
    return NextResponse.json({ options }, { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } })
  } catch {
    return NextResponse.json({ error: '体験者を取得できません' }, { status: 503 })
  }
}
