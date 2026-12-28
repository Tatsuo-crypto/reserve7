/// <reference lib="es2022.intl" />
import { resolveReservationType } from './reservation-colors'

export const CALENDAR_LABEL_FONT_SIZE = 9.5

// Most trials carry the name in the booking title. A linked client can also
// supply it when the title is generic. Keep the original booking untouched.
export function trialDayTitle(event: { title: string; clientFullName?: string }): string | undefined {
  if (resolveReservationType(event) !== 'trial') return
  const name = event.clientFullName?.trim()
  if (name && !/^体験(予約)?$/.test(name) && /^体験(予約)?$/.test(event.title.trim())) {
    return `体験（${name}）`
  }
  return event.title
}

const words = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('ja', { granularity: 'word' })
  : null

// Keep the full booking title in the day view. Older bookings may have no
// separator between family and given names, or only a placeholder client.
export function trialMonthTitle(event: { title: string; clientFullName?: string }): string | undefined {
  const title = trialDayTitle(event)
  if (!title) return
  const name = title.trim()
    .replace(/^体験(?:予約)?[\s:：\-－（(]*/, '')
    .split(/[)）]/)[0].trim()
    .replace(/(?:様|さん)$/, '').trim()
  if (!name || /体験|予約|日時|未定|調整中|申込|ゲスト|キャンセル/.test(name)) return '体験'
  let surname = name.split(/\s+/)[0]
  if (name === surname && surname.length >= 3) {
    // Prefer an explicit script boundary (e.g. a kanji surname and kana given name).
    const kanji = surname.match(/^([一-龯々ヶ]+)[ぁ-んァ-ヴ]/)?.[1]
    const first = words?.segment(name).containing(0)?.segment
    if (kanji) surname = kanji
    else if (first && first.length < name.length) surname = first
    else if (name.length >= 4 && /^[一-龯々]+$/.test(name)) return '体験'
  }
  return surname + '様'
}

// Use the rendered text bounds so that different Japanese fonts, including
// iOS fallbacks, share one height. Only wide labels need horizontal fitting.
export function fitCalendarLabels(grid: HTMLElement) {
  const lines = Array.from(grid.querySelectorAll<HTMLElement>('[data-calendar-label-line], [data-calendar-overflow] > span'))
  if (!lines.length) return
  for (const line of lines) line.style.transform = ''
  const range = document.createRange()
  const measurements = lines.map(line => {
    range.selectNodeContents(line)
    const text = range.getBoundingClientRect()
    const slot = line.parentElement!.getBoundingClientRect()
    return {
      line,
      x: Math.min(1, Math.max(0, slot.width - 3) / Math.max(1, text.width)),
      y: Math.min(1, Math.max(0, slot.height - 1) / Math.max(1, text.height)),
      offset: (slot.top + slot.bottom - text.top - text.bottom) / 2,
    }
  })
  const heightScale = Math.min(...measurements.map(item => item.y))
  for (const { line, x, offset } of measurements) {
    line.style.transform = `translateY(${offset * heightScale}px) scale(${x}, ${heightScale})`
  }
}
