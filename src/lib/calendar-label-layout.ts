export const CALENDAR_LABEL_FONT_SIZE = 9.5

export type CalendarLabelLayout = { fontSize: number; lines: [string] }

// Measure at the normal font size. A long label must never take a second slot.
export function calendarLabelLayout(
  text: string,
  width: number,
  measure: (value: string) => number,
  maxFontSize = CALENDAR_LABEL_FONT_SIZE,
): CalendarLabelLayout {
  const title = text.replace(/\s+/g, ' ').trim()
  // Narrow cells can lose up to half a pixel per glyph when a browser
  // rounds the advance at the final (smaller) font size.
  const inset = width < 42 ? Math.min(4, Array.from(title).length / 2) : 1
  const fitted = CALENDAR_LABEL_FONT_SIZE * (width - inset) / Math.max(1, measure(title))
  const fontSize = Math.max(6, Math.min(maxFontSize, Math.floor(fitted * 10) / 10))
  return { fontSize, lines: [title] }
}
