'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Button from '@/components/ui/Button'
import Icon from '@/components/ui/icons'
import { type BookingSlot } from '@/lib/booking-availability'
import { getReservationStore } from '@/lib/reservation-store'

type BusyEvent = { id: string; date: string; time: string; type: string; title: string; clientName?: string; clientFullName?: string }

export default function TrainerStoreDayView({ date, events, token, storeId, trainerId, onDateChange }: {
  date: string
  events: BusyEvent[]
  token: string
  storeId: string
  trainerId: string
  onDateChange: (date: string) => void
}) {
  const router = useRouter()
  const [slots, setSlots] = useState<BookingSlot[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setSlots([])
    const params = new URLSearchParams({ token, storeId, trainerId, date, duration: '60' })
    fetch(`/api/trainer/booking-slots?${params}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('空き時間を取得できませんでした')
        return response.json()
      })
      .then(data => { if (!controller.signal.aborted) setSlots(data.slots || []) })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [date, token, storeId, trainerId, retry])

  const changeDay = (offset: number) => {
    const next = new Date(Date.parse(`${date}T00:00:00+09:00`) + offset * 86400000)
    onDateChange(next.toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' }))
  }
  const dayEvents = events.filter(event => event.date === date).sort((a, b) => a.time.localeCompare(b.time))
  const store = getReservationStore(storeId)
  return <section data-store-booking-day className="mx-auto max-w-3xl px-3 pb-4">
    <div className="mb-4 grid grid-cols-[44px_minmax(0,1fr)_44px] items-center">
      <Button unstyled type="button" aria-label="前の日" title="前の日" onClick={() => changeDay(-1)} className="flex h-11 w-11 items-center justify-center rounded-full text-text-secondary"><Icon name="chevronLeft" size={16} /></Button>
      <h2 className="text-center text-sm text-text-primary">{new Date(`${date}T00:00:00+09:00`).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'Asia/Tokyo' })}</h2>
      <Button unstyled type="button" aria-label="次の日" title="次の日" onClick={() => changeDay(1)} className="flex h-11 w-11 items-center justify-center rounded-full text-text-secondary"><Icon name="chevronRight" size={16} /></Button>
    </div>
    <div className="mb-6">
      <h3 className="mb-2 text-sm font-medium text-text-primary">{store?.name}の予約状況</h3>
      {dayEvents.length === 0 ? <p className="py-3 text-xs text-text-muted">予約はありません</p> : <div className="divide-y divide-border-subtle">
        {dayEvents.map(event => <div key={event.id} data-store-day-reservation className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3 py-3 text-xs">
          <span className="tabular-nums text-text-secondary">{event.time.replace(' - ', '〜')}</span>
          <span className="min-w-0 break-words text-sm text-text-primary">{event.type === 'blocked' ? '予約不可' : event.type === 'training' ? '研修' : event.clientFullName || event.clientName || event.title}</span>
        </div>)}
      </div>}
    </div>
    <div>
      <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-medium text-text-primary">空き時間</h3><span className="text-xs text-text-muted">60分</span></div>
      {loading ? <p role="status" className="py-4 text-xs text-text-muted">確認中…</p>
        : error ? <div role="alert" className="flex items-center justify-between gap-3 py-3 text-xs text-text-secondary"><span>{error}</span><Button type="button" size="sm" variant="secondary" onClick={() => setRetry(value => value + 1)}>再試行</Button></div>
          : slots.length === 0 ? <p className="py-4 text-xs text-text-muted">予約できる時間はありません</p>
            : <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {slots.map(slot => <Button key={slot.localStart} type="button" variant="secondary" aria-label={`${slot.label}に予約する`}
                className="min-h-11 px-1 text-xs tabular-nums text-brand-700"
                onClick={() => router.push(`/admin/reservations/new?${new URLSearchParams({ trainerToken: token, storeId, trainerId, startTime: slot.localStart })}`)}>{slot.label}</Button>)}
            </div>}
    </div>
  </section>
}
