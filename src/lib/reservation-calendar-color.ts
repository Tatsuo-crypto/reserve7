import { supabaseAdmin } from './supabase'
import { isGoogleEventColorId, TRAINER_COLOR_CALENDAR_ID } from './google-calendar-colors'

// Read the saved assignment, not a name or list position that can change later.
export async function getReservationCalendarColor(calendarId: string, reservationId?: string): Promise<string | null | undefined> {
  if (calendarId !== TRAINER_COLOR_CALENDAR_ID || !reservationId) return undefined

  const { data: reservation, error } = await supabaseAdmin
    .from('reservations')
    .select('trainer_id')
    .eq('id', reservationId)
    .eq('calendar_id', calendarId)
    .single()
  if (error) throw new Error(`Failed to read reservation color: ${error.message}`)
  if (!reservation.trainer_id) return null

  const { data: trainer, error: trainerError } = await supabaseAdmin
    .from('trainers')
    .select('google_calendar_color_id')
    .eq('id', reservation.trainer_id)
    .single()
  if (trainerError?.code === '42703' && trainerError.message.includes('google_calendar_color_id')) {
    // Keep reservation sync available while the additive migration is being rolled out.
    return undefined
  }
  if (trainerError) throw new Error(`Failed to read trainer color: ${trainerError.message}`)
  return isGoogleEventColorId(trainer.google_calendar_color_id) ? trainer.google_calendar_color_id : null
}
