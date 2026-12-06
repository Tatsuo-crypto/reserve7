export const CALENDAR_LABEL_FONT_SIZE = 9.5
export const CALENDAR_LABEL_MIN_FONT_SIZE = 7.5
export const CALENDAR_LABEL_LINE_HEIGHT = 11
export const CALENDAR_LABEL_MIN_HEIGHT = 16

export type CalendarLabelLayout = { fontSize: number; lines: string[]; height: number }

export function calendarLabelLayout(text: string, width: number, measure: (value: string) => number): CalendarLabelLayout {
  const available = Math.max(1, width - 0.05)
  const fittedSize = Math.min(CALENDAR_LABEL_FONT_SIZE, CALENDAR_LABEL_FONT_SIZE * available / Math.max(1, measure(text)))
  if (fittedSize >= CALENDAR_LABEL_MIN_FONT_SIZE) {
    return { fontSize: Math.floor(fittedSize * 4) / 4, lines: [text], height: CALENDAR_LABEL_MIN_HEIGHT }
  }

  const numbered = text.match(/^(.+?)(\d+\/\d+)$/)
  const parts = numbered ? [numbered[1], numbered[2]] : [text]
  const widestPart = Math.max(1, ...parts.map(measure))
  const fontSize = Math.max(CALENDAR_LABEL_MIN_FONT_SIZE, Math.floor(Math.min(CALENDAR_LABEL_FONT_SIZE, CALENDAR_LABEL_FONT_SIZE * available / widestPart) * 4) / 4)
  const lines: string[] = []
  for (const part of parts) {
    let line = ''
    for (const character of Array.from(part)) {
      if (line && measure(line + character) * fontSize / CALENDAR_LABEL_FONT_SIZE > available) {
        lines.push(line)
        line = character
      } else {
        line += character
      }
    }
    if (line) lines.push(line)
  }
  return { fontSize, lines, height: Math.max(CALENDAR_LABEL_MIN_HEIGHT, lines.length * CALENDAR_LABEL_LINE_HEIGHT + 2) }
}
