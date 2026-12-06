import { supabaseAdmin } from '@/lib/supabase'

export async function findBookingStore(identifier: string) {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier)
  const { data, error } = await supabaseAdmin
    .from('stores')
    .select('id, name, calendar_id')
    .eq(isUuid ? 'id' : 'calendar_id', identifier)
    .eq('status', 'active')
    .single()
  if (error || !data?.calendar_id) return null
  return data as { id: string; name: string; calendar_id: string }
}

export async function findTrainerBookingConflict(trainerId: string, startTime: string, endTime: string, excludeId?: string) {
  let query = supabaseAdmin
    .from('reservations')
    .select('id, calendar_id')
    .eq('trainer_id', trainerId)
    .gt('end_time', startTime)
    .lt('start_time', endTime)
  if (excludeId) query = query.neq('id', excludeId)
  const { data, error } = await query.limit(1)
  if (error) throw new Error('トレーナーの予約状況を確認できませんでした')
  return data?.[0] || null
}
