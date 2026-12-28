'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import Icon from '@/components/ui/icons'
import useSWR from 'swr'

type Trial = { trialTime?: string | null; trialDate: string | null; booked: boolean; source?: string | null; outcome?: string | null }

export function useTrial(storeId: string, memberId: string) {
  const url = storeId ? `/api/admin/trial-date?${new URLSearchParams({ storeId, memberId })}` : null
  const result = useSWR<Trial | null>(url, async url => {
    const response = await fetch(url, { cache: 'no-store' })
    if (response.status === 403) return null
    if (!response.ok) throw new Error()
    return (await response.json()).trial
  }, { revalidateOnMount: true, dedupingInterval: 0, focusThrottleInterval: 0, shouldRetryOnError: false })

  const { mutate } = result
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void mutate() }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [mutate])

  return result
}

export default function TrialDateField({ memberId, storeId, details, onSaving }: {
  onSaving: (saving: boolean) => void
  memberId: string; storeId: string; details: ReturnType<typeof useTrial>
}) {
  const [saving, setSaving] = useState<string | null>()
  const [editing, setEditing] = useState(false)
  const [message, setMessage] = useState('')
  const { data: trial, error, mutate, isValidating } = details
  const save = async (trialDate: string | null) => {
    if (!trial || trial.booked || trial.trialDate === trialDate || saving !== undefined) return
    setMessage('')
    setSaving(trialDate)
    onSaving(true)
    try {
      const response = await fetch('/api/admin/trial-date', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId, storeId, trialDate }),
      })
      if (response.status === 409) {
        await mutate()
        setMessage('予約状況が変わったため、手入力は保存していません。')
      } else if (response.ok) {
        await mutate(current => current ? { ...current, trialDate, trialTime: null } : current, { revalidate: false })
        setEditing(false)
      } else {
        throw new Error()
      }
    } catch {
      setMessage('体験日を保存できませんでした。もう一度お試しください。')
    } finally {
      setSaving(undefined)
      onSaving(false)
    }
  }

  if (error) return <p role="alert" className="text-sm text-red-700">
    体験日を取得できませんでした。
    <button type="button" className="min-h-11 text-brand-600" onClick={() => void mutate()}>再読み込み</button>
  </p>
  if (!trial) return null
  const value = saving === undefined ? trial.trialDate : saving
  const disabled = saving !== undefined || isValidating
  const time = saving === undefined ? trial.trialTime : null
  const start = value && time ? `${value}T${time}` : null
  const params = new URLSearchParams({ storeId, trialUserId: memberId })
  if (start) params.set('startTime', start)
  const date = value ? new Date(value + 'T00:00:00Z') : null
  const dateText = date && <time dateTime={start ? start + ':00+09:00' : value!} className="font-medium tabular-nums">
    {date.getUTCMonth() + 1}/{date.getUTCDate()}（{'日月火水木金土'[date.getUTCDay()]}）{time && ' ' + time}
  </time>

  return <div className="min-w-0 rounded-2xl border border-border-subtle bg-surface-raised px-4 py-2 text-base">
    <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-2">
      {trial.booked ? (
        <div>
          <div className="text-sm text-text-secondary">体験日</div>
          {dateText}
        </div>
      ) : (
        <button type="button" className="min-h-11 text-left" aria-expanded={editing}
          onClick={() => setEditing(open => !open)} disabled={disabled}>
          <span className="flex items-center gap-1 text-sm text-text-secondary">体験日<Icon name="pencil" size={14} /></span>
          {dateText || '日程未定'}
        </button>
      )}
      {trial.booked ? (
        <span className="flex items-center gap-1 text-sm font-medium text-text-secondary"><Icon name="check" size={16} />予約済み</span>
      ) : !trial.outcome && !editing && !disabled && (
        <Link prefetch={false} href={`/admin/reservations/new?${params}`}
          className="flex min-h-11 items-center gap-1 text-sm font-medium text-brand-600">予約を登録<Icon name="chevronRight" size={15} /></Link>
      )}
    </div>
    {!trial.booked && editing && (
        <div className="mt-2 flex items-center gap-2 border-t border-border-subtle pt-2">
          <label htmlFor="trialDate" className="sr-only">体験日を変更</label>
          <input id="trialDate" name="trialDate" type="date" value={value ?? ''} disabled={disabled}
            onChange={event => { if (event.currentTarget.validity.valid) void save(event.currentTarget.value || null) }}
            className="h-12 min-w-0 flex-1 rounded-lg border border-border-strong px-3 text-base focus:ring-2 focus:ring-brand-500" />
          {value && <button type="button" aria-label="体験日をクリア" disabled={disabled} onClick={() => void save(null)}
            className="min-h-11 shrink-0 px-2 text-sm text-brand-600">クリア</button>}
        </div>
    )}
    {saving !== undefined && <p role="status" className="mt-1 text-sm text-text-secondary">保存中…</p>}
    {message && <p role="alert" className="mt-1 text-sm text-red-700">{message}</p>}
  </div>
}
