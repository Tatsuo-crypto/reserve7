import { useEffect, useRef, useState } from 'react'
import { addMonths, format, parseISO } from 'date-fns'
import Button from '@/components/ui/Button'
import { formatContractMonth } from '@/lib/monthly-membership'
import ChoiceSheet from './ChoiceSheet'
import styles from './history.module.css'

type Props = {
  memberId: string
  contractStart: { date: string; earliestMonth: string }
  onClose: (saved: boolean, message?: string) => void
}

export default function ContractStartEditor({ memberId, contractStart, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const current = contractStart.date.slice(0, 7)
  const [month, setMonth] = useState(current)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const last = addMonths(parseISO(current + '-01'), 12)
  const choices: { value: string; label: string }[] = []
  for (let date = last; format(date, 'yyyy-MM') >= contractStart.earliestMonth; date = addMonths(date, -1)) {
    const value = format(date, 'yyyy-MM')
    choices.push({ value, label: formatContractMonth(value) })
  }

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function save() {
    if (saving || month === current) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch(`/api/admin/members/${memberId}/monthly-plan`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedStart: contractStart.date, month }),
      })
      const body = await response.json()
      if (!response.ok) {
        setError(body.error || '開始月を変更できませんでした。')
        return
      }
      onClose(true, body.data?.reservationTitlesRefreshed === false
        ? '開始月は保存されました。予約回数の表示は更新できませんでした。'
        : undefined)
    } catch {
      setError('保存結果を確認できません。履歴を開き直してください。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="contract-start-title" className={styles.editor}
      onCancel={event => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        if (!saving) onClose(false)
      }}>
      <div className="space-y-4 p-4 sm:p-5">
        <h2 id="contract-start-title" className="text-center text-base font-semibold">契約開始月の変更</h2>
        <ChoiceSheet id="contract-start-month" title="開始月" value={month} choices={choices}
          onChange={value => { setMonth(value); setError('') }} />
        {month !== current && <p className="text-sm text-text-secondary">{formatContractMonth(current)} → {formatContractMonth(month)}</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
      <footer className="flex gap-3 border-t border-border-subtle bg-surface-raised px-4 py-3">
        <Button variant="secondary" type="button" disabled={saving} onClick={() => onClose(false)}>閉じる</Button>
        <Button type="button" className="flex-1" disabled={saving || month === current} onClick={save}>
          {saving ? '保存中…' : '変更を保存'}
        </Button>
      </footer>
    </dialog>
  )
}
