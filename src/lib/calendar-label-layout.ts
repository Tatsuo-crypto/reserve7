export const CALENDAR_LABEL_FONT_SIZE = 9.5
export const CALENDAR_LABEL_LINE_HEIGHT = 11
export const CALENDAR_LABEL_MIN_HEIGHT = 15

export type CalendarLabelLayout = { fontSize: number; lines: string[]; height: number }

export function calendarLabelLayout(text: string, width: number, measure: (value: string) => number, singleLine = false): CalendarLabelLayout {
  text = text.replace(/\s+/g, ' ').trim()
  const available = Math.max(1, width - 0.05)
  if (singleLine || measure(text) <= available) {
    return { fontSize: CALENDAR_LABEL_FONT_SIZE, lines: [text], height: CALENDAR_LABEL_MIN_HEIGHT }
  }

  const numbered = text.match(/^(.+?)(\d+\/\d+)$/)
  const parts = numbered ? [numbered[1], numbered[2]] : [text]
  const lines: string[] = []
  for (const part of parts) {
    let line = ''
    for (const character of Array.from(part)) {
      if (line && measure(line + character) > available) {
        lines.push(line)
        line = character
      } else {
        line += character
      }
    }
    if (line) lines.push(line)
  }
  return { fontSize: CALENDAR_LABEL_FONT_SIZE, lines, height: Math.max(CALENDAR_LABEL_MIN_HEIGHT, lines.length * CALENDAR_LABEL_LINE_HEIGHT + 2) }
}
