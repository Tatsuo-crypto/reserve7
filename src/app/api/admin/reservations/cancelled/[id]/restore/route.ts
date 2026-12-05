import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/api-utils'
import { supabaseAdmin } from '@/lib/supabase'
import { runBackgroundTask } from '@/lib/background-task'
import { retryPendingCalendarCreates } from '@/lib/reservation-calendar-sync'
import { updateAllTitles, updateMonthlyTitles, usesCumulativeCount } from '@/lib/title-utils'
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  if (request.headers.get('origin') !== request.nextUrl.origin)
    return NextResponse.json({ error: '無効なリクエストです' }, { status: 403 })
  const auth = await requireAuth()
  if (auth instanceof NextResponse) return auth
  if (!auth.isAdmin) return NextResponse.json({ error: '管理者のみ利用できます' }, { status: 403 })
  const { data: id, error } = await supabaseAdmin.rpc('restore_cancelled_reservation', {
    p_id: params.id, p_calendar: auth.user.calendarId || auth.user.storeId, p_actor: auth.user.email,
  })
  if (error) return NextResponse.json({ error: error.code === 'P0001' ? error.message : '予約を復元できませんでした' }, { status: 409 })
  const { data: reservation } = await supabaseAdmin.from('reservations').select('client_id,start_time,users!client_id(plan)').eq('id', id).single()
  runBackgroundTask('restored-reservation-sync', async () => {
    if (reservation?.client_id) {
      const user = Array.isArray(reservation.users) ? reservation.users[0] : reservation.users
      if (usesCumulativeCount((user as any)?.plan || '')) await updateAllTitles(reservation.client_id)
      else {
        const jst = new Date(Date.parse(reservation.start_time) + 9 * 60 * 60 * 1000)
        await updateMonthlyTitles(reservation.client_id, jst.getUTCFullYear(), jst.getUTCMonth())
      }
    }
    await retryPendingCalendarCreates()
  })
  return NextResponse.json({ reservationId: id, message: '予約を復元しました' })
}
