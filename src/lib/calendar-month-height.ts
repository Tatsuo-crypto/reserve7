const MAX_BOOKINGS = 5

// Five rows, including the link to the daily schedule on busy dates.
export function calendarVisibleBookings(total: number) {
  return total > MAX_BOOKINGS ? MAX_BOOKINGS - 1 : total
}

// Independent of booking counts. Reserve room for the grid and cell borders.
export function calendarMonthLayout(available: number, weeks: number, cellWidth = Infinity) {
  const height = Math.max(Math.floor(available), 1 + 41 * weeks)
  const cell = Math.floor((height - 1) / weeks) - 1
  // Give compact six-week months more room for bookings before adding padding.
  const day = cell < 47 ? 10 : cell < 90 ? 12 : 16
  const padding = cell < 94 ? 0 : 2
  const gap = cell < 66 ? 0 : 1
  const slot = Math.min(14, (cell - day - 2 * padding - (MAX_BOOKINGS - 1) * gap) / MAX_BOOKINGS)
  // Budget the border, margins and padding before fitting a name plus 10/10.
  // Use whole pixels: some browsers round each glyph up at half-pixel sizes.
  const size = Math.min(9, slot / 1.45, (cellWidth - 5) / 5.6)
  const fontSize = Math.max(6, Math.floor(size))
  return { height, day, padding, gap, slot, fontSize }
}
