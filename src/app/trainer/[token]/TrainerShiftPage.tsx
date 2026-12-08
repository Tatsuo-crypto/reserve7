'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Shift, ShiftTemplate, ShiftTemplateException } from '@/types'
import ShiftCalendar from '@/components/shifts/ShiftCalendar'
import TrainerTemplateModal from '@/components/shifts/TrainerTemplateModal'
import AppModal from '@/components/ui/AppModal'
import Icon from '@/components/ui/icons'
import Button from '@/components/ui/Button'
import { addWorkDays, templateShiftsForDate, tokyoWorkDate, workDayOfWeek } from '@/lib/trainer-workdays'

type ShiftDraft = { id?: string; templateId?: string; date: string; start: string; end: string }
const clock = (value: string) => new Date(value).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' })
const dayLabel = (date: string) => new Date(`${date}T00:00:00+09:00`).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'Asia/Tokyo' })

export default function TrainerShiftPage({ token, trainerName }: { token: string; trainerName?: string }) {
  const [currentDate, setCurrentDate] = useState(tokyoWorkDate())
  const [shifts, setShifts] = useState<Shift[]>([])
  const [templates, setTemplates] = useState<ShiftTemplate[]>([])
  const [exceptions, setExceptions] = useState<ShiftTemplateException[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [draftError, setDraftError] = useState('')
  const [draft, setDraft] = useState<ShiftDraft | null>(null)
  const [templateOpen, setTemplateOpen] = useState(false)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedShiftIds, setSelectedShiftIds] = useState<string[]>([])
  const requestId = useRef(0)
  const weekStart = addWorkDays(currentDate, -((workDayOfWeek(currentDate) + 6) % 7))
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => addWorkDays(weekStart, index)), [weekStart])
  const fetchData = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ token, start: `${weekStart}T00:00:00+09:00`, end: `${addWorkDays(weekStart, 7)}T00:00:00+09:00` })
      const [shiftResponse, templateResponse] = await Promise.all([fetch(`/api/trainer/shifts?${params}`, { cache: 'no-store' }), fetch(`/api/trainer/shifts/templates?token=${encodeURIComponent(token)}`, { cache: 'no-store' })])
      if (!shiftResponse.ok || !templateResponse.ok) throw new Error('シフトを取得できませんでした')
      const [shiftData, templateData] = await Promise.all([shiftResponse.json(), templateResponse.json()])
      if (id !== requestId.current) return
      setShifts(shiftData.shifts || [])
      setExceptions(shiftData.exceptions || [])
      setTemplates(templateData.templates || [])
      setSelectedShiftIds([])
    } catch (reason) { if (id === requestId.current) setError(reason instanceof Error ? reason.message : '取得できませんでした') }
    finally { if (id === requestId.current) setLoading(false) }
  }, [token, weekStart])
  useEffect(() => { void fetchData() }, [fetchData])

  const request = async (method: string, body: object | URLSearchParams) => {
    const response = await fetch(method === 'DELETE' ? `/api/trainer/shifts?${body}` : '/api/trainer/shifts', {
      method, ...(method === 'DELETE' ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, ...body }) }),
    })
    if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || '保存できませんでした') }
  }
  const saveDraft = async () => {
    if (!draft) return
    if (!draft.date || !draft.start || !draft.end || draft.end <= draft.start) { setDraftError('開始と終了の時刻を確認してください'); return }
    setSaving(true); setDraftError('')
    try {
      await request(draft.id ? 'PUT' : 'POST', { id: draft.id, startTime: `${draft.date}T${draft.start}:00+09:00`, endTime: `${draft.date}T${draft.end}:00+09:00`, templateId: draft.templateId, workDate: draft.date })
      const savedDate = draft.date
      setDraft(null)
      setMessage('シフトを保存しました')
      if (savedDate < weekStart || savedDate >= addWorkDays(weekStart, 7)) setCurrentDate(savedDate)
      else await fetchData()
    } catch (reason) { setDraftError(reason instanceof Error ? reason.message : '保存できませんでした') }
    finally { setSaving(false) }
  }
  const deleteDraft = async () => {
    if (!draft || !confirm('この日のシフトを削除しますか？')) return
    setSaving(true); setDraftError('')
    try {
      await request('DELETE', new URLSearchParams({ token, ...(draft.id ? { id: draft.id } : { templateId: draft.templateId || '', workDate: draft.date }) }))
      setDraft(null); setMessage('シフトを削除しました'); await fetchData()
    } catch (reason) { setDraftError(reason instanceof Error ? reason.message : '削除できませんでした') }
    finally { setSaving(false) }
  }
  const batch = async (action: string) => {
    if (action === 'generate_from_templates' && !confirm('この週のシフトを固定シフトで置き換えますか？')) return
    if (action === 'bulk_delete' && !confirm('選択したシフトを削除しますか？')) return
    setSaving(true); setError('')
    try {
      const response = await fetch('/api/trainer/shifts/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, action, shiftIds: selectedShiftIds, startDate: `${weekStart}T00:00:00+09:00`, endDate: `${addWorkDays(weekStart, 7)}T00:00:00+09:00`, sourceStartDate: `${addWorkDays(weekStart, -7)}T00:00:00+09:00` }) })
      if (!response.ok) throw new Error('シフトを反映できませんでした')
      const result = await response.json()
      setMessage(`${result.count || 0}件のシフトを${action === 'bulk_delete' ? '削除' : '反映'}しました`)
      await fetchData()
    } catch (reason) { setError(reason instanceof Error ? reason.message : '反映できませんでした') }
    finally { setSaving(false) }
  }
  const openDraft = (date: string) => { setMessage(''); setDraftError(''); setDraft({ date, start: '09:00', end: '18:00' }) }

  return <div>
    <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-sm font-medium">自分のシフト</h2><Button type="button" size="sm" onClick={() => openDraft(currentDate)} className="min-h-11 gap-1"><Icon name="plus" size={16} />シフトを追加</Button></div>
    {message && <p role="status" className="mb-3 flex items-center gap-1 text-xs text-brand-700"><Icon name="checkCircle" size={14} />{message}</p>}
    <div className="mb-3 grid grid-cols-[44px_minmax(0,1fr)_44px] items-center">
      <Button unstyled type="button" aria-label="前の週" title="前の週" className="flex h-11 w-11 items-center justify-center rounded-full text-text-secondary" onClick={() => setCurrentDate(addWorkDays(currentDate, -7))}><Icon name="chevronLeft" size={16} /></Button>
      <div className="text-center text-sm tabular-nums">{dayLabel(weekStart)}〜{dayLabel(addWorkDays(weekStart, 6))}</div>
      <Button unstyled type="button" aria-label="次の週" title="次の週" className="flex h-11 w-11 items-center justify-center rounded-full text-text-secondary" onClick={() => setCurrentDate(addWorkDays(currentDate, 7))}><Icon name="chevronRight" size={16} /></Button>
    </div>
    {error && <div role="alert" className="mb-3 flex items-center justify-between gap-3 text-xs text-red-700"><span>{error}</span><Button variant="secondary" size="sm" onClick={() => void fetchData()}>再試行</Button></div>}
    {loading ? <p role="status" className="py-8 text-center text-xs text-text-muted">読み込み中…</p> : <div data-trainer-shift-list className="divide-y divide-border-subtle">
      {days.map(date => {
        const actual = shifts.filter(shift => tokyoWorkDate(shift.start_time) === date)
        const trainerId = templates[0]?.trainer_id || actual[0]?.trainer_id || ''
        const fixed = templateShiftsForDate(trainerId, date, templates, exceptions, actual)
        const rows = [...actual, ...fixed].sort((a, b) => a.start_time.localeCompare(b.start_time))
        return <section key={date} className="grid grid-cols-[72px_minmax(0,1fr)_36px] items-start gap-2 py-3">
          <div className="pt-2 text-xs text-text-secondary">{dayLabel(date)}{date === tokyoWorkDate() && <span className="mt-1 block text-[10px] text-brand-600">今日</span>}</div>
          <div className="min-w-0 space-y-2">{rows.length === 0 ? <div className="py-2 text-xs text-text-muted">シフトなし</div> : rows.map(shift => {
            const templateId = shift.id.startsWith('template:') ? shift.id.split(':')[1] : undefined
            return <button key={shift.id} type="button" data-trainer-shift className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-left text-xs text-brand-700"
              onClick={() => { setDraftError(''); setDraft({ date, start: clock(shift.start_time), end: clock(shift.end_time), ...(templateId ? { templateId } : { id: shift.id }) }) }}>
              <span className="tabular-nums">{clock(shift.start_time)}〜{clock(shift.end_time)}</span><span className="flex shrink-0 items-center gap-1 text-[10px]">{templateId ? '固定' : '登録済み'}<Icon name="chevronRight" size={14} /></span>
            </button>
          })}</div>
          <Button unstyled type="button" aria-label={`${dayLabel(date)}のシフトを追加`} title="シフトを追加" onClick={() => openDraft(date)} className="flex h-11 w-9 items-center justify-center text-text-muted"><Icon name="plus" size={18} /></Button>
        </section>
      })}
    </div>}
    <details className="mt-5 border-t border-border-subtle py-3"><summary className="cursor-pointer text-xs text-text-secondary">固定シフト・コピー</summary><div className="mt-3 flex flex-wrap gap-2">
      <Button variant="secondary" size="sm" disabled={saving} onClick={() => setTemplateOpen(true)}><Icon name="settings" size={15} className="mr-1" />固定シフト設定</Button>
      <Button variant="secondary" size="sm" disabled={saving} onClick={() => void batch('copy_previous_week')}><Icon name="copy" size={15} className="mr-1" />先週をコピー</Button>
      <Button variant="secondary" size="sm" disabled={saving} onClick={() => void batch('generate_from_templates')}><Icon name="refresh" size={15} className="mr-1" />この週に反映</Button>
    </div></details>
    <details className="border-t border-border-subtle py-3"><summary className="cursor-pointer text-xs text-text-secondary">週カレンダー</summary><div className="mt-3">
      <div className="mb-3 flex flex-wrap items-center gap-2"><Button variant="secondary" size="sm" onClick={() => { setSelectionMode(value => !value); setSelectedShiftIds([]) }}>{selectionMode ? '選択を終了' : '複数選択'}</Button>{selectionMode && <Button variant="destructive" size="sm" disabled={saving || selectedShiftIds.length === 0} onClick={() => void batch('bulk_delete')}>選択した{selectedShiftIds.length}件を削除</Button>}</div>
      <ShiftCalendar currentDate={new Date(`${currentDate}T12:00:00+09:00`)} shifts={shifts} templates={templates} templateExceptions={exceptions} trainerName={trainerName}
      selectionMode={selectionMode} selectedShiftIds={selectedShiftIds} onShiftSelect={id => setSelectedShiftIds(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id])}
      onShiftCreate={async (start, end) => { setDraftError(''); setDraft({ date: tokyoWorkDate(start), start: clock(start.toISOString()), end: clock(end.toISOString()) }) }}
      onTemplateUpdate={async (templateId, date, start, end) => { await request('POST', { templateId, workDate: tokyoWorkDate(date), startTime: start.toISOString(), endTime: end.toISOString() }); await fetchData() }}
      onTemplateDelete={async (templateId, date) => { await request('DELETE', new URLSearchParams({ token, templateId: templateId || '', workDate: tokyoWorkDate(date) })); await fetchData() }}
      onShiftUpdate={async (id, start, end) => { await request('PUT', { id, startTime: start.toISOString(), endTime: end.toISOString() }); await fetchData() }}
      onShiftDelete={async id => { await request('DELETE', new URLSearchParams({ token, id })); await fetchData() }} /></div></details>
    {templateOpen && <TrainerTemplateModal isOpen token={token} onClose={() => setTemplateOpen(false)} onSave={() => void fetchData()} />}
    {draft && <AppModal title={draft.id || draft.templateId ? 'シフトを変更' : 'シフトを追加'} onClose={() => { if (!saving) setDraft(null) }} size="sm" footer={<>
      {(draft.id || draft.templateId) && <Button variant="destructive" size="sm" disabled={saving} onClick={() => void deleteDraft()}>削除</Button>}
      <Button variant="secondary" size="sm" disabled={saving} onClick={() => setDraft(null)}>キャンセル</Button><Button size="sm" disabled={saving} onClick={() => void saveDraft()}>{saving ? '保存中…' : '保存'}</Button>
    </>}><div className="space-y-4">
      <label className="block text-xs text-text-secondary">日付<input type="date" aria-label="シフトの日付" disabled={!!draft.templateId} value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })} className="mt-1 min-h-11 w-full border border-border-strong px-3" /></label>
      <div className="grid grid-cols-2 gap-3"><label className="block text-xs text-text-secondary">開始<input type="time" aria-label="シフトの開始" value={draft.start} onChange={event => setDraft({ ...draft, start: event.target.value })} className="mt-1 min-h-11 w-full border border-border-strong px-3" /></label><label className="block text-xs text-text-secondary">終了<input type="time" aria-label="シフトの終了" value={draft.end} onChange={event => setDraft({ ...draft, end: event.target.value })} className="mt-1 min-h-11 w-full border border-border-strong px-3" /></label></div>
      {draftError && <p role="alert" className="text-xs text-red-700">{draftError}</p>}
    </div></AppModal>}
  </div>
}
