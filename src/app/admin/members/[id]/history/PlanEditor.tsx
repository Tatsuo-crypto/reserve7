import { useEffect, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import {
  manualPlanSchema, monthlyCounts, monthlyPlanChangeSchema, planFields,
  type MonthlyPlanPricing, type PlanSuggestions,
} from '@/lib/monthly-membership'
import ChoiceSheet from './ChoiceSheet'
import styles from './history.module.css'

export interface PaymentItem {
  month: string
  storeId?: string | null
  plan: string
  expectedAmount: number | null
  actualAmount: number | null
  status: 'paid' | 'unpaid' | 'future' | 'n/a'
  paymentDate: string | null
  membershipStatus: string
  memo?: string | null
  pricing?: MonthlyPlanPricing | null
}

type Props = {
  memberId: string
  name: string
  item: PaymentItem
  registering: boolean
  currentMonth: string
  suggestions?: PlanSuggestions
  onMonth: (month: string) => void
  onCancel: () => void
  onSaved: () => void
}

const options = (values: string[]) => values.map(value => ({ value, label: value }))
const cleanFee = (value: string) => value.normalize('NFKC').replace(/,/g, '').trim()

export default function PlanEditor({ memberId, name, item, registering, currentMonth, suggestions, onMonth, onCancel, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const existing = item.membershipStatus === 'active' && item.plan && item.plan !== '未契約'
  const original = planFields(existing ? item.plan : '', existing ? item.pricing : null)
  const [fields, setFields] = useState(original)
  const [month, setMonth] = useState(item.month)
  const [status, setStatus] = useState(item.membershipStatus)
  const [scope, setScope] = useState(!registering && item.month < currentMonth ? 'month' : 'continuing')
  const [fee, setFee] = useState(existing ? String(item.expectedAmount ?? '') : '')
  const [paymentDate, setPaymentDate] = useState(item.paymentDate?.split('T')[0] || '')
  const [memo, setMemo] = useState(item.memo || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const future = month > currentMonth
  const categories = Array.from(new Set([...(suggestions?.categories || []), '通常', '10%引き', '個別料金']))

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  function updateFields(change: Partial<typeof fields>) {
    setError('')
    setFields(current => ({ ...current, ...change }))
  }

  async function save() {
    if (saving) return
    setError('')
    if (!month) return setError('開始月を選択してください。')
    let plan = status === 'suspended' ? '休会' : '退会'
    let monthlyFee = 0
    let pricing = null
    if (status === 'active') {
      const unchanged = existing && fields.course.trim() === original.course
        && fields.count === original.count && fields.category.trim() === original.category
      if (unchanged) {
        // Editing a payment or a legacy fee must not rename the old contract.
        plan = item.plan
      } else {
        const label = manualPlanSchema.safeParse(fields)
        if (!label.success) return setError(label.error.issues[0].message)
        plan = label.data
      }
      if (!fee.trim()) return setError('月額費用を入力してください。')
      if (!/^\d+$/.test(cleanFee(fee))) return setError('月額費用は0以上の整数で入力してください。')
      monthlyFee = Number(cleanFee(fee))
      if (unchanged && item.expectedAmount === monthlyFee) pricing = item.pricing || null
    }
    const parsed = monthlyPlanChangeSchema.safeParse({
      month, plan, monthlyFee, status, applyScope: scope, pricing,
      paymentDate: paymentDate || null, memo: memo || null,
      preservePayment: registering || (paymentDate === (item.paymentDate?.split('T')[0] || '') && memo === (item.memo || '')),
    })
    if (!parsed.success) return setError('開始月と月額費用を確認してください。')
    setSaving(true)
    try {
      const result = await fetch(`/api/admin/members/${memberId}/monthly-plan`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data),
      })
      if (!result.ok) {
        const body = await result.json()
        setError(body.error || '保存できませんでした。')
        setSaving(false)
        return
      }
      onSaved()
    } catch {
      setError('保存結果を確認できません。履歴を再読み込みしてください。')
      setSaving(false)
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="monthly-plan-title" className={styles.editor}
      onCancel={event => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        if (!saving) onCancel()
      }}>
      <div className="space-y-3 p-4 sm:p-5">
        <header className="text-center">
          <h2 className="text-base font-semibold text-text-primary" id="monthly-plan-title">{registering ? '月額プラン登録' : '月額プランの設定'}</h2>
          <p className="mt-0.5 break-all text-sm text-text-secondary">{name} 様</p>
        </header>
        <div className={registering ? '' : 'grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-2'}>
          <div>
            <label htmlFor="monthly-plan-month" className="mb-1 block text-sm text-text-secondary">{registering ? '開始月' : '対象月'}</label>
            <input id="monthly-plan-month" type="month" value={month} className="block min-h-11 w-full min-w-0 rounded-xl border border-border-subtle bg-white px-3 py-2 text-base"
              onChange={event => {
                const next = event.target.value
                setMonth(next)
                setError('')
                if (!registering && /^\d{4}-\d{2}$/.test(next)) onMonth(next)
              }} />
          </div>
          {!registering && <ChoiceSheet id="monthly-plan-status" title="在籍状態" value={status} choices={[
            { value: 'active', label: '在籍' }, { value: 'suspended', label: '休会' }, { value: 'withdrawn', label: '退会' },
          ]} onChange={value => { setStatus(value); setError('') }} />}
        </div>
        {status === 'active' && <>
          <ChoiceSheet id="monthly-plan-course" title="コース" inputMode="text" value={fields.course}
            placeholder={existing ? '未設定' : 'コース名'} choices={options(suggestions?.courses || [])}
            onChange={course => updateFields({ course })} />
          <fieldset className="min-w-0">
            <legend className="mb-1 text-sm text-text-secondary">月の回数</legend>
            <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/[0.06] p-1">
              {monthlyCounts.map(count => (
                <button type="button" key={count} aria-pressed={fields.count === count} onClick={() => updateFields({ count })}
                  className="min-h-10 rounded-lg text-sm aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:shadow-sm">
                  {fields.count === count && <span aria-hidden="true">✓ </span>}{count}回
                </button>
              ))}
            </div>
          </fieldset>
          <ChoiceSheet id="monthly-plan-category" title="料金区分" inputMode="text" value={fields.category}
            placeholder={existing ? '未設定' : '通常、10%引き、個別料金など'} choices={options(categories)}
            onChange={category => updateFields({ category })} />
          <ChoiceSheet id="monthly-plan-fee" title="月額費用" inputMode="numeric" value={fee}
            choices={(suggestions?.fees || []).map(amount => ({ value: String(amount), label: amount.toLocaleString('ja-JP') + '円' }))}
            onChange={value => { setFee(value); setError('') }} />
        </>}
        {!registering && <>
          <ChoiceSheet id="monthly-plan-scope" title="適用範囲" value={scope}
            choices={[{ value: 'continuing', label: 'この月から次の設定まで' }, { value: 'month', label: 'この月のみ' }]}
            onChange={setScope} />
          <details className="text-sm text-text-secondary">
            <summary className="cursor-pointer py-2">{future ? 'メモ' : '入金日・メモ'}</summary>
            {!future && <label className="mb-3 block">入金日（任意）
              <input type="date" className="mt-1 block w-full min-w-0 rounded-xl border px-3 py-2 text-base"
                value={paymentDate} onChange={event => setPaymentDate(event.target.value)} />
            </label>}
            <label className="block">メモ（任意）
              <textarea className="mt-1 block w-full rounded-xl border px-3 py-2 text-base" rows={3}
                value={memo} onChange={event => setMemo(event.target.value)} />
            </label>
          </details>
        </>}
      </div>
      <footer className="sticky bottom-0 border-t border-border-subtle bg-surface-raised px-4 py-3">
        {error && <p role="alert" className="mb-2 text-sm text-red-600">{error}</p>}
        <div className="flex gap-3">
          <Button variant="secondary" type="button" onClick={onCancel} disabled={saving}>キャンセル</Button>
          <Button type="button" className="flex-1" onClick={save} disabled={saving}>
            {saving ? '保存中…' : (future && !registering ? '予定を保存' : '保存')}
          </Button>
        </div>
      </footer>
    </dialog>
  )
}
