'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Button from '@/components/ui/Button'
import Icon from '@/components/ui/icons'
import TrainerHeader from '@/components/trainer/TrainerHeader'
import { tokyoWorkDate } from '@/lib/trainer-workdays'

type Punch = { id: string; startTime: string; endTime: string; attendanceId: string | null; attended: boolean; checkedInAt: string | null; checkedOutAt: string | null }
type History = { id: string; date: string; checkedInAt: string | null; checkedOutAt: string | null; attended: boolean; scheduledStart: string; scheduledEnd: string }
type AttendanceData = { trainer: { name: string }; date: string; shifts: Punch[]; punchesAvailable: boolean; readOnly?: boolean; nextShift: { date: string; startTime: string; endTime: string } | null; history: { month: string; items: History[] } }
const time = (value: string | null) => value ? new Date(value).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' }) : '—'
const dateLabel = (value: string) => new Date(`${value}T00:00:00+09:00`).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'Asia/Tokyo' })

export default function TrainerAttendancePage() {
  const token = String(useParams()?.token || '')
  const [data, setData] = useState<AttendanceData | null>(null)
  const [month, setMonth] = useState(tokyoWorkDate().slice(0, 7))
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const requestId = useRef(0)
  const fetchAttendance = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    try {
      const response = await fetch(`/api/trainer/attendance?${new URLSearchParams({ token, month })}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('出退勤の記録を取得できませんでした')
      const result = await response.json()
      if (id === requestId.current) { setData(result); setError('') }
    } catch (reason) { if (id === requestId.current) setError(reason instanceof Error ? reason.message : '取得できませんでした') }
    finally { if (id === requestId.current) setLoading(false) }
  }, [token, month])
  useEffect(() => { void fetchAttendance() }, [fetchAttendance])
  const punch = async (shift: Punch, action: 'check_in' | 'check_out') => {
    setSaving(shift.id); setError(''); setMessage('')
    try {
      const response = await fetch('/api/trainer/attendance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, action, shiftId: shift.id, attendanceId: shift.attendanceId }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || '打刻を保存できませんでした')
      setMessage(`${action === 'check_in' ? '出勤' : '退勤'}を記録しました`)
      await fetchAttendance()
    } catch (reason) { setError(reason instanceof Error ? reason.message : '保存できませんでした') }
    finally { setSaving(null) }
  }
  return <div className="min-h-screen bg-surface-base pb-28">
    <TrainerHeader title="出退勤" subtitle={data?.trainer.name} trainerToken={token} />
    <main className="mx-auto max-w-2xl px-3 pt-[4.5rem] sm:px-4">
      {error && <div role="alert" className="mb-4 flex items-center justify-between gap-3 text-xs text-red-700"><span>{error}</span><Button variant="secondary" size="sm" onClick={() => void fetchAttendance()}>再読込</Button></div>}
      {message && <p role="status" className="mb-3 flex items-center gap-2 text-xs text-brand-700"><Icon name="checkCircle" size={16} />{message}</p>}
      {data?.readOnly && <p role="note" className="mb-3 text-xs text-text-muted">確認用画面（閲覧のみ）</p>}
      <section className="mb-6">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-medium">今日の出退勤</h2><span className="text-xs text-text-muted">{dateLabel(data?.date || tokyoWorkDate())}</span></div>
        {loading && !data ? <p role="status" className="py-6 text-center text-xs text-text-muted">読み込み中…</p> : data?.shifts.length === 0 ? <div className="border-y border-border-subtle py-4 text-xs text-text-muted">今日のシフトはありません{data.nextShift && <div className="mt-2 text-text-secondary">次回 {dateLabel(data.nextShift.date)} {time(data.nextShift.startTime)}〜{time(data.nextShift.endTime)}</div>}</div> : data?.shifts.map(shift => <div key={shift.id} className="mb-3 rounded-lg border border-border-subtle bg-surface-raised p-4">
          <div className="mb-3 flex items-center justify-between gap-3"><span className="text-sm tabular-nums">{time(shift.startTime)}〜{time(shift.endTime)}</span><span className={`rounded px-2 py-1 text-[10px] ${shift.checkedOutAt ? 'bg-surface-overlay text-text-secondary' : shift.checkedInAt || shift.attended ? 'bg-brand-100 text-brand-700' : 'bg-surface-overlay text-text-muted'}`}>{shift.checkedOutAt ? '退勤済み' : shift.checkedInAt ? '出勤中' : shift.attended ? '出勤済み' : '未出勤'}</span></div>
          <div className="flex items-center justify-between gap-3"><div className="flex gap-5 text-xs text-text-secondary"><span>出勤 <span className="ml-1 tabular-nums">{time(shift.checkedInAt)}</span></span><span>退勤 <span className="ml-1 tabular-nums">{time(shift.checkedOutAt)}</span></span></div>
            {!shift.checkedOutAt && (shift.checkedInAt ? <Button size="sm" variant="secondary" disabled={!!saving || !data.punchesAvailable || data.readOnly} onClick={() => void punch(shift, 'check_out')}>{saving === shift.id ? '保存中…' : '退勤する'}</Button> : !shift.attended && <Button size="sm" disabled={!!saving || !data.punchesAvailable || data.readOnly || data.date !== tokyoWorkDate()} onClick={() => void punch(shift, 'check_in')}>{saving === shift.id ? '保存中…' : '出勤する'}</Button>)}
          </div>
        </div>)}
        {data && !data.punchesAvailable && <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-red-700"><span>打刻の保存先を確認できませんでした</span><Button type="button" variant="secondary" size="sm" onClick={() => void fetchAttendance()}>再読込</Button></div>}
      </section>
      <section className="border-t border-border-subtle pt-4">
        <div className="mb-4 flex items-center justify-between gap-3"><h2 className="text-sm font-medium">出退勤の履歴</h2><input aria-label="履歴の月" type="month" value={month} onChange={event => { if (event.target.value) setMonth(event.target.value) }} className="min-h-11 w-40 border-0 bg-transparent text-right text-xs" /></div>
        <div className="grid grid-cols-[minmax(0,1fr)_64px_64px] gap-2 border-b border-border-subtle py-2 text-xs text-text-muted"><span>日付</span><span className="text-right">出勤</span><span className="text-right">退勤</span></div>
        {data?.history.items.length === 0 ? <p className="py-5 text-center text-xs text-text-muted">この月の記録はありません</p> : data?.history.items.map(record => <details key={record.id} data-attendance-history className="border-b border-border-subtle">
          <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_64px_64px] items-center gap-2 py-4 text-xs"><span className="flex min-w-0 items-center gap-1 text-text-secondary">{dateLabel(record.date)}<Icon name="chevronDown" size={12} /></span><span className="text-right tabular-nums">{time(record.checkedInAt)}</span><span className="text-right tabular-nums">{time(record.checkedOutAt)}</span></summary>
          <div className="pb-3 text-xs text-text-muted">勤務予定 {time(record.scheduledStart)}〜{time(record.scheduledEnd)}{!record.checkedInAt && <span className="mt-1 block">出勤済み・打刻時刻は未記録</span>}</div>
        </details>)}
      </section>
    </main>
  </div>
}
