'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import Button from '@/components/ui/Button'
import { useStoreChange } from '@/hooks/useStoreChange'
type Cancelled = { id: string; title: string; startTime: string; endTime: string; cancelledAt: string }
const date = (value: string) => new Date(value).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })
export default function CancelledReservations() {
  const [rows, setRows] = useState<Cancelled[]>([])
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const { count } = useStoreChange()
  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const response = await fetch('/api/admin/reservations/cancelled', { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || '履歴を取得できません')
      setRows(data.reservations)
    } catch (e) { setError(e instanceof Error ? e.message : '履歴を取得できません') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load, count])
  async function restore(row: Cancelled) {
    if (busy || !window.confirm(`${row.title}\n${date(row.startTime)} の予約を復元しますか？`)) return
    setBusy(row.id); setError(''); setMessage('')
    try {
      const response = await fetch(`/api/admin/reservations/cancelled/${row.id}/restore`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || '復元できません')
      setMessage(`${row.title}の予約を復元しました。カレンダーへの同期は順次行われます。`)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : '復元できません') }
    finally { setBusy(null) }
  }
  return <main className="min-h-screen bg-surface-base px-4 py-6 text-text-primary">
    <div className="mx-auto max-w-2xl">
      <Link href="/dashboard" className="text-brand-600">予約カレンダーへ</Link>
      <h1 className="mt-6 text-xl font-semibold">キャンセル済み</h1>
      <p className="mt-2 text-sm text-text-secondary">選択中の店舗の履歴です。空きがある場合、元の日時に復元できます。</p>
      {error && <p role="alert" className="mt-4 text-red-600">{error}</p>}
      {message && <p role="status" className="mt-4 text-brand-600">{message}</p>}
      {loading ? <p className="mt-6">読み込み中…</p> : !error && rows.length === 0 ? <p className="mt-6 text-text-secondary">キャンセル済みの予約はありません。</p> : null}
      <ul className="mt-6 divide-y divide-border-default">
        {rows.map(row => <li key={row.id} className="flex items-center justify-between gap-4 py-5">
          <div><h2 className="font-semibold">{row.title}</h2><p className="mt-1">{date(row.startTime)}</p>
          <p className="mt-1 text-sm text-text-secondary">{Math.round((Date.parse(row.endTime) - Date.parse(row.startTime)) / 60000)}分 · キャンセル済み</p></div>
          <Button disabled={busy !== null || Date.parse(row.startTime) <= Date.now()} onClick={() => void restore(row)}>{busy === row.id ? '復元中…' : '復元'}</Button>
        </li>)}
      </ul>
    </div>
  </main>
}
