'use client'

import { useEffect, useState } from 'react'
import type { BookingSlot } from '@/lib/booking-availability'
import Icon from '@/components/ui/icons'
import Button from '@/components/ui/Button'

export default function TrainerBookingTimePicker({ token, storeId, trainerId, duration, value, onChange, onValidityChange }: {
  token: string
  storeId: string
  trainerId: string
  duration: number
  value: string
  onChange: (value: string) => void
  onValidityChange: (valid: boolean) => void
}) {
  const date = value.slice(0, 10)
  const key = `${storeId}:${trainerId}:${date}:${duration}`
  const [result, setResult] = useState<{ key: string; slots: BookingSlot[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const slots = result?.key === key ? result.slots : []
  const ready = !loading && !error && result?.key === key
  const valid = !!ready && slots.some(slot => slot.localStart === value)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    if (!date || !storeId || !trainerId) {
      setLoading(false)
      return
    }
    const params = new URLSearchParams({ token, storeId, trainerId, date, duration: String(duration) })
    fetch(`/api/trainer/booking-slots?${params}`, { cache: 'no-store' })
      .then(async response => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || '空き時間を取得できませんでした')
        if (!cancelled) setResult({ key, slots: data.slots || [] })
      })
      .catch(error => { if (!cancelled) setError(error instanceof Error ? error.message : '空き時間を取得できませんでした') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [date, duration, key, retry, storeId, token, trainerId])

  useEffect(() => { onValidityChange(valid) }, [valid, onValidityChange])

  return (
    <div className="space-y-2">
      <div>
        <label htmlFor="bookingDate" className="mb-1 block text-xs font-normal text-text-secondary">日付 *</label>
        <input id="bookingDate" type="date" value={date} required
          onChange={event => onChange(event.target.value ? `${event.target.value}T${value.slice(11, 16) || '12:00'}` : '')}
          className="w-full min-w-0 rounded-lg border border-border-strong px-2 py-2 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500" />
      </div>
      <div>
        <label htmlFor="startTime" className="mb-1 block text-xs font-normal text-text-secondary">空き時間 *</label>
        <select id="startTime" required value={valid ? value : ''} disabled={!ready || !slots.length}
          onChange={event => onChange(event.target.value)}
          className="w-full min-w-0 rounded-lg border border-border-strong px-3 py-2 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500 disabled:opacity-60">
          <option value="">{!date ? '日付を選択してください' : loading || (!error && result?.key !== key) ? '確認中...' : error ? '取得できませんでした' : slots.length ? '時間を選択してください' : 'この日は空き時間がありません'}</option>
          {slots.map(slot => <option key={slot.startTime} value={slot.localStart}>{slot.label}</option>)}
        </select>
      </div>
      {error && <div role="alert" className="flex items-center justify-between gap-2 text-xs text-red-600">
        <span>{error}</span>
        <Button type="button" variant="ghost" aria-label="空き時間を再取得" title="空き時間を再取得" onClick={() => setRetry(count => count + 1)} className="h-10 w-10 shrink-0 p-0"><Icon name="refresh" size={18} /></Button>
      </div>}
    </div>
  )
}
