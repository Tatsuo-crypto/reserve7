export type BookingInterval = { startTime: string; endTime: string }
export type BookingSlot = BookingInterval & { localStart: string; label: string }

export function bookingDay(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const start = Date.parse(`${date}T00:00:00+09:00`)
  if (!Number.isFinite(start) || new Date(start + 9 * 60 * 60 * 1000).toISOString().slice(0, 10) !== date) return null
  return { start, end: start + 24 * 60 * 60 * 1000 }
}

export function availableBookingSlots({ date, duration, working, busy, now = Date.now() }: {
  date: string
  duration: number
  working: BookingInterval[]
  busy: BookingInterval[]
  now?: number
}): BookingSlot[] {
  const day = bookingDay(date)
  if (!day || !Number.isFinite(duration) || duration <= 0) return []
  const intervals = (values: BookingInterval[]) => values.map(value => ({ start: Date.parse(value.startTime), end: Date.parse(value.endTime) }))
  const shifts = intervals(working)
  const occupied = intervals(busy)
  const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  const slots: BookingSlot[] = []
  for (let minutes = 0; minutes + duration <= 1440; minutes += 30) {
    const start = day.start + minutes * 60000
    const end = start + duration * 60000
    if (start < now || !shifts.some(shift => shift.start <= start && shift.end >= end)) continue
    if (occupied.some(item => item.start < end && item.end > start)) continue
    slots.push({
      startTime: new Date(start).toISOString(),
      endTime: new Date(end).toISOString(),
      localStart: `${date}T${clock(minutes)}`,
      label: `${clock(minutes)}〜${clock(minutes + duration)}`,
    })
  }
  return slots
}
