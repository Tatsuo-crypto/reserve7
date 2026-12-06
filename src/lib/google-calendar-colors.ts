export const TRAINER_COLOR_CALENDAR_ID = 'tandjgym2goutenn@gmail.com'

export const GOOGLE_EVENT_COLORS = [
  { id: '9', name: 'ブルー', background: '#5484ed' },
  { id: '10', name: 'グリーン', background: '#51b749' },
  { id: '6', name: 'オレンジ', background: '#ffb878' },
  { id: '3', name: 'パープル', background: '#dbadff' },
  { id: '11', name: 'レッド', background: '#dc2127' },
  { id: '7', name: 'シアン', background: '#46d6db' },
  { id: '4', name: 'ピンク', background: '#ff887c' },
  { id: '5', name: 'イエロー', background: '#fbd75b' },
  { id: '2', name: 'ミント', background: '#7ae7bf' },
  { id: '1', name: 'ラベンダー', background: '#a4bdfc' },
  { id: '8', name: 'グレー', background: '#e1e1e1' },
] as const

export function isGoogleEventColorId(value: unknown): value is string {
  return typeof value === 'string' && GOOGLE_EVENT_COLORS.some(color => color.id === value)
}
