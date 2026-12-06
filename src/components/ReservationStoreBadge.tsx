import { getReservationStore } from '@/lib/reservation-store'

export default function ReservationStoreBadge({ calendarId }: { calendarId?: string | null }) {
  const store = getReservationStore(calendarId)
  if (!store) return null
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-normal leading-none ${store.badgeClass}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${store.dotClass}`} aria-hidden="true" />
      {store.name}
    </span>
  )
}
