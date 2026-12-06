import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { findBookingStore } from '@/lib/booking-store'
import { availableBookingSlots, bookingDay } from '@/lib/booking-availability'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const params = new URL(request.url).searchParams
    const token = params.get('token')
    if (!token) return NextResponse.json({ error: '認証が必要です' }, { status: 401 })
    const { data: actor, error: authError } = await supabaseAdmin.from('trainers')
      .select('id, store_id').eq('access_token', token).eq('status', 'active').single()
    if (authError || !actor) return NextResponse.json({ error: '無効なトークンです' }, { status: 401 })

    const date = params.get('date') || ''
    const day = bookingDay(date)
    const duration = Number(params.get('duration') || 60)
    if (!day || ![30, 60, 90, 120].includes(duration)) {
      return NextResponse.json({ error: '日付と時間を確認してください' }, { status: 400 })
    }
    const store = await findBookingStore(params.get('storeId') || actor.store_id)
    if (!store) return NextResponse.json({ error: '店舗が見つかりません' }, { status: 404 })
    const trainerId = params.get('trainerId') || actor.id
    const { data: trainer, error: trainerError } = await supabaseAdmin.from('trainers')
      .select('id').eq('id', trainerId).eq('status', 'active').single()
    if (trainerError || !trainer) return NextResponse.json({ error: 'トレーナーが見つかりません' }, { status: 404 })

    const start = new Date(day.start).toISOString()
    const end = new Date(day.end).toISOString()
    const weekday = new Date(day.start + 9 * 60 * 60 * 1000).getUTCDay()
    const [shifts, templates, assigned, venue, blocked] = await Promise.all([
      supabaseAdmin.from('trainer_shifts').select('start_time, end_time').eq('trainer_id', trainerId).lt('start_time', end).gt('end_time', start),
      supabaseAdmin.from('trainer_shift_templates').select('start_time, end_time').eq('trainer_id', trainerId).eq('day_of_week', weekday),
      supabaseAdmin.from('reservations').select('start_time, end_time').eq('trainer_id', trainerId).lt('start_time', end).gt('end_time', start),
      store.calendar_id === 'tandjgym2goutenn@gmail.com'
        ? Promise.resolve({ data: [], error: null })
        : supabaseAdmin.from('reservations').select('start_time, end_time').eq('calendar_id', store.calendar_id).lt('start_time', end).gt('end_time', start),
      supabaseAdmin.from('blocked_times').select('start_time, end_time').eq('calendar_id', store.calendar_id).lt('start_time', end).gt('end_time', start),
    ])
    if (shifts.error || templates.error || assigned.error || venue.error) {
      return NextResponse.json({ error: '空き時間を確認できませんでした' }, { status: 503 })
    }
    const missingBlockedTable = blocked.error && (['42P01', 'PGRST205'].includes(blocked.error.code) || /does not exist|Could not find the table/i.test(blocked.error.message))
    if (blocked.error && !missingBlockedTable) return NextResponse.json({ error: '予約不可の時間を確認できませんでした' }, { status: 503 })
    const intervals = (rows: { start_time: string; end_time: string }[] | null) => (rows || []).map(row => ({ startTime: row.start_time, endTime: row.end_time }))
    const working = [
      ...intervals(shifts.data),
      ...(templates.data || []).map(template => ({ startTime: `${date}T${String(template.start_time).slice(0, 5)}:00+09:00`, endTime: `${date}T${String(template.end_time).slice(0, 5)}:00+09:00` })),
    ]
    const slots = availableBookingSlots({ date, duration, working, busy: [...intervals(assigned.data), ...intervals(venue.data), ...intervals(blocked.data)] })
    return NextResponse.json({ slots, date, duration, storeId: store.id, trainerId }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Trainer booking slots error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: '空き時間を取得できませんでした' }, { status: 503 })
  }
}
