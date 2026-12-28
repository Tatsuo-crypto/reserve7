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

  return <div className="min-w-0 rounded-2xl border border-border-subtle bg-surface-raised px-4 py-2 text-base">
    {trial.booked ? (
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-2">
        <span>体験日</span>
        {trial.trialDate && <time dateTime={trial.trialTime ? `${trial.trialDate}T${trial.trialTime}:00+09:00` : trial.trialDate}
          className="font-medium tabular-nums">
          {trial.trialDate.replace(/-0?/g, '/')}{trial.trialTime && ' ' + trial.trialTime}
        </time>}
      </div>
    ) : (
      <>
        <div className="flex items-center justify-between">
          <label htmlFor="trialDate">体験日</label>
          {!trial.outcome && <Link prefetch={false} href={`/admin/reservations/new?${new URLSearchParams({ storeId, trialUserId: memberId })}`}
            className="flex min-h-11 items-center gap-1 text-brand-600">予約へ<Icon name="chevronRight" size={16} /></Link>}
        </div>
        <div className="flex items-center gap-2">
          <input id="trialDate" name="trialDate" type="date" value={value ?? ''} disabled={disabled}
            onChange={event => { if (event.currentTarget.validity.valid) void save(event.currentTarget.value || null) }}
            className="h-12 min-w-0 flex-1 rounded-lg border border-border-strong px-3 text-base focus:ring-2 focus:ring-brand-500" />
          {value && trial.trialTime && saving === undefined && (
            <time className="shrink-0 font-medium tabular-nums" dateTime={trial.trialTime}>{trial.trialTime}</time>
          )}
          {value && <button type="button" aria-label="体験日をクリア" disabled={disabled} onClick={() => void save(null)}
            className="min-h-11 shrink-0 px-2 text-sm text-brand-600">クリア</button>}
        </div>
      </>
    )}
    {saving !== undefined && <p role="status" className="mt-1 text-sm text-text-secondary">保存中…</p>}
    {message && <p role="alert" className="mt-1 text-sm text-red-700">{message}</p>}
  </div>
}
