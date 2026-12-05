import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/api-utils'
import { supabaseAdmin } from '@/lib/supabase'
export const dynamic = 'force-dynamic'
export async function GET() {
  const auth = await requireAuth()
  if (auth instanceof NextResponse) return auth
  if (!auth.isAdmin) return NextResponse.json({ error: '管理者のみ利用できます' }, { status: 403 })
  const { data, error } = await supabaseAdmin.from('reservation_cancellations')
    .select('id,snapshot,cancelled_at,restored_at,restored_reservation_id')
    .eq('calendar_id', auth.user.calendarId || auth.user.storeId)
    .is('restored_at', null).order('cancelled_at', { ascending: false })
  if (error) return NextResponse.json({ error: 'キャンセル履歴を取得できません' }, { status: 503 })
  // Do not expose the full stored snapshot to the client.
  return NextResponse.json({ reservations: (data || []).map(a => ({
    id: a.id, title: a.snapshot.title, startTime: a.snapshot.start_time,
    endTime: a.snapshot.end_time, cancelledAt: a.cancelled_at,
  })) })
}
