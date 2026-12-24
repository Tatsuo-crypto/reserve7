const DAY_HEIGHT = 20
const OVERFLOW_HEIGHT = 14
const MAX_BOOKINGS = 5

export function calendarDayHeight(heights: number[]) {
  const visible = heights.slice(0, MAX_BOOKINGS)
  return DAY_HEIGHT + visible.reduce((sum, height) => sum + height + 1, 0)
    + (heights.length > MAX_BOOKINGS ? OVERFLOW_HEIGHT : 0)
}

export function calendarWeekHeights(required: number[], available: number) {
  const minimum = DAY_HEIGHT + OVERFLOW_HEIGHT + 1
  const budget = Math.max(required.length * minimum, Math.floor(available))
  const needs = required.map(height => Math.max(minimum, height))
  const total = needs.reduce((sum, height) => sum + height, 0)
  if (total <= budget) return needs.map(height => height + (budget - total) / needs.length)
  const demand = total - minimum * needs.length
  const spare = budget - minimum * needs.length
  return needs.map(height => minimum + (height - minimum) * spare / demand)
}

export function calendarVisibleBookings(heights: number[], rowHeight: number) {
  let used = DAY_HEIGHT
  let count = 0
  for (let index = 0; index < Math.min(heights.length, MAX_BOOKINGS); index++) {
    used += heights[index] + 1
    const overflow = index + 1 < heights.length ? OVERFLOW_HEIGHT : 0
    if (used + overflow > rowHeight - 1) break
    count = index + 1
  }
  return count
}
