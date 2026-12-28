const MAX_BOOKINGS = 5

// Five rows, including the link to the daily schedule on busy dates.
export function calendarVisibleBookings(total: number) {
  return total > MAX_BOOKINGS ? MAX_BOOKINGS - 1 : total
}

// Independent of booking counts. Reserve room for the grid and cell borders.
export function calendarMonthLayout(available: number, weeks: number, cellWidth = Infinity) {
  const height = Math.max(Math.floor(available), 1 + 41 * weeks)
  const cell = Math.floor((height - 1) / weeks) - 1
  const day = cell < 48 ? 10 : cell < 68 ? 12 : 16
  const padding = cell < 68 ? 0 : 2
  const gap = cell < 51 ? 0 : 1
  const slot = Math.min(13, (cell - day - 2 * padding - (MAX_BOOKINGS - 1) * gap) / MAX_BOOKINGS)
  // One size for the whole month, with room above and below Japanese glyphs.
  const fontSize = Math.max(6, Math.floor(Math.min(9, slot * 0.75, (cellWidth - 5) / 5) * 2) / 2)
  return { height, day, padding, gap, slot, fontSize }
}
