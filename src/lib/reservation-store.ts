export const RESERVATION_STORES = [
  {
    id: '77439c86-679a-409a-8000-2e5297e5c0e8',
    calendarId: 'tandjgym@gmail.com',
    name: '1号店',
    fullName: 'T&J GYM 1号店',
    theme: 'green',
    googleColorId: '10',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    chipClass: 'bg-emerald-600 text-white border border-emerald-700',
    dotClass: 'bg-emerald-600',
  },
  {
    id: '43296d78-13f3-4061-8d75-d38dfe907a5d',
    calendarId: 'tandjgym2goutenn@gmail.com',
    name: '2号店',
    fullName: 'T&J GYM 2号店',
    theme: 'orange',
    googleColorId: '6',
    badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
    chipClass: 'bg-orange-600 text-white border border-orange-700',
    dotClass: 'bg-orange-600',
  },
] as const

export function getReservationStore(identifier?: string | null) {
  return RESERVATION_STORES.find(store => store.id === identifier || store.calendarId === identifier) || null
}

export function getReservationStoreName(identifier?: string | null) {
  return getReservationStore(identifier)?.fullName || '店舗未設定'
}
