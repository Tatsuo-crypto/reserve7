'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { format, addMonths, startOfMonth, parseISO } from 'date-fns'
import { PLAN_LIST, PLAN_FEES } from '@/lib/constants'
import { discountedMonthlyFee, monthlyPlanChangeSchema, monthlyPlanPricingSchema, type MonthlyPlanPricing } from '@/lib/monthly-membership'
import Icon from '@/components/ui/icons'
import Button from '@/components/ui/Button'

interface PaymentItem {
  month: string
  plan: string
  expectedAmount: number | null
  actualAmount: number | null
  status: 'paid' | 'unpaid' | 'future' | 'n/a'
  paymentDate: string | null
  targetDate: string | null
  membershipStatus: string
  memo?: string
  needsReview?: boolean
  pricing?: MonthlyPlanPricing | null
}

interface MemberDetail {
  id: string
  fullName: string
  email: string
  plan?: string
  status?: string
  monthlyFee?: number | null
  pricing?: MonthlyPlanPricing | null
}

export default function MemberHistoryPage({ params }: { params: { id: string } }) {
  const { data: session, status } = useSession()
  const router = useRouter()
  const memberId = params.id

  const [member, setMember] = useState<MemberDetail | null>(null)
  const [payments, setPayments] = useState<PaymentItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Edit Modal State
  const [editingItem, setEditingItem] = useState<PaymentItem | null>(null)
  const [editForm, setEditForm] = useState({
    plan: '',
    monthlyFee: '',
    status: 'active',
    paymentDate: '',
    memo: ''
  })
  const [saving, setSaving] = useState(false)
  const [applyScope, setApplyScope] = useState<'month' | 'continuing'>('continuing')
  const [formError, setFormError] = useState('')
  const [discountEnabled, setDiscountEnabled] = useState(false)
  const [discountBase, setDiscountBase] = useState('')
  const [discountPercent, setDiscountPercent] = useState('')

  const setDiscountForm = (pricing: MonthlyPlanPricing | null | undefined) => {
    setDiscountEnabled(Boolean(pricing))
    setDiscountBase(pricing ? String(pricing.baseMonthlyFee) : '')
    setDiscountPercent(pricing ? String(pricing.discountPercent) : '')
  }

  const updateDiscount = (base: string, percent: string) => {
    setFormError('')
    setDiscountBase(base)
    setDiscountPercent(percent)
    const pricing = monthlyPlanPricingSchema.safeParse({ baseMonthlyFee: Number(base), discountPercent: Number(percent) })
    if (pricing.success) setEditForm(current => ({ ...current, monthlyFee: String(discountedMonthlyFee(pricing.data)) }))
  }

  const fetchPayments = async () => {
    try {
      const payRes = await fetch(`/api/admin/members/${memberId}/payments`)
      if (payRes.ok) {
        const payJson = await payRes.json()
        setPayments(payJson.data?.payments || [])
        if (payJson.data?.member) setMember(payJson.data.member)
      } else {
        throw new Error('月額プラン履歴を取得できませんでした')
      }
    } catch (e) {
      console.error('Failed to fetch payments', e)
    }
  }

  useEffect(() => {
    if (status === 'loading') return
    if (!session) {
      router.push('/login')
      return
    }
    if (session.user.role !== 'ADMIN') {
      router.push('/dashboard')
      return
    }

    const fetchData = async () => {
      try {
        const memberRes = await fetch(`/api/admin/members/${memberId}`)
        if (!memberRes.ok) throw new Error('会員情報を取得できませんでした。画面を再読み込みしてください。')
        const memberJson = await memberRes.json()
        const m = memberJson.data
        if (!m) throw new Error('会員が見つかりません')
        setMember({ 
          id: m.id, 
          fullName: m.full_name, 
          email: m.email, 
          plan: m.plan,
          status: m.status,
          monthlyFee: m.monthly_fee,
        })

        await fetchPayments()
      } catch (e: any) {
        setError(e.message || '読み込めませんでした。画面を再読み込みしてください。')
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [session, status, memberId, router])

  const handleEditClick = (item: PaymentItem) => {
    setEditingItem(item)
    setFormError('')
    const currentMonth = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' }).slice(0, 7)
    setApplyScope(item.month < currentMonth ? 'month' : 'continuing')
    setDiscountForm(item.pricing)
    
    let initialPlan = item.plan || ''
    if (item.membershipStatus === 'suspended') {
      initialPlan = '休会'
    } else if (item.membershipStatus === 'withdrawn') {
      initialPlan = '退会'
    }

    setEditForm({
      plan: initialPlan,
      monthlyFee: String(item.expectedAmount ?? ''),
      status: item.membershipStatus,
      paymentDate: item.paymentDate ? item.paymentDate.split('T')[0] : '',
      memo: item.memo || ''
    })
  }

  const handleSaveMonth = async () => {
    if (!editingItem) return
    setFormError('')
    
    let newStatus = 'active'
    if (editForm.plan === '休会') {
      newStatus = 'suspended'
    } else if (editForm.plan === '退会') {
      newStatus = 'withdrawn'
    }

    if (!editForm.monthlyFee.trim()) {
      setFormError('月額費用を入力してください。0円の場合は0と入力してください。')
      return
    }
    const parsed = monthlyPlanChangeSchema.safeParse({
        month: editingItem.month,
        plan: editForm.plan,
        monthlyFee: Number(editForm.monthlyFee),
        status: newStatus,
        applyScope,
        paymentDate: editForm.paymentDate || null,
        memo: editForm.memo || null,
        pricing: discountEnabled ? { baseMonthlyFee: Number(discountBase), discountPercent: Number(discountPercent) } : null
    })
    if (!parsed.success) {
      setFormError(discountEnabled ? '割引前の月額を1円以上、割引率を0より大きく100%以下（小数点以下2桁まで）で入力してください。' : 'プランを選択し、月額費用を0以上の整数で入力してください。')
      return
    }
    setSaving(true)
    try {
      
      const res = await fetch(`/api/admin/members/${memberId}/monthly-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data)
      })

      if (!res.ok) {
        const err = await res.json()
        alert(`保存できませんでした。${err.error}`)
        return
      }

      setEditingItem(null)
      await fetchPayments()
    } catch (e) {
      console.error(e)
      alert('保存できませんでした。もう一度お試しください。')
    } finally {
      setSaving(false)
    }
  }

  const handleAddMonth = () => {
    setFormError('')
    setApplyScope('continuing')
    const nextMonth = parseISO(`${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' }).slice(0, 7)}-01`)

    const monthStr = format(nextMonth, 'yyyy-MM')
    
    const newItem: PaymentItem = {
      month: monthStr,
      plan: member?.status === 'active' ? member.plan || '' : '',
      expectedAmount: member?.status === 'active' ? member.monthlyFee ?? null : null,
      actualAmount: null,
      status: 'future',
      paymentDate: null,
      targetDate: null,
      membershipStatus: 'active',
      pricing: member?.status === 'active' ? member.pricing : null
    }

    setEditingItem(newItem)
    setDiscountForm(newItem.pricing)
    setEditForm({
      plan: newItem.plan,
      monthlyFee: newItem.expectedAmount === null ? '' : String(newItem.expectedAmount),
      status: 'active',
      paymentDate: '',
      memo: ''
    })
  }

  const formatMonth = (ym: string) => {
    const [y, m] = ym.split('-')
    return `${y}年${parseInt(m)}月`
  }

  if (status === 'loading' || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-text-secondary font-normal uppercase tracking-widest">読み込み中...</div>
    )
  }

  if (error || !member) {
    return (
      <div className="min-h-screen flex items-center justify-center text-red-600 font-normal uppercase tracking-widest">{error || '会員が見つかりません'}</div>
    )
  }

  return (
    <div className="min-h-screen bg-surface-base py-8">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-10">
          <div className="flex items-center justify-center">
            <div className="text-center">
              <h1 className="text-xl font-medium text-text-primary">月額プラン履歴</h1>
              <p className="mt-1 text-sm font-normal text-text-muted tracking-wider uppercase">{member.fullName} 様</p>
            </div>
          </div>
        </div>

        {/* Monthly Plan/Payment Settings */}
        <div className="bg-surface-raised rounded-2xl shadow-sm border border-border-subtle overflow-hidden mb-10">
          <div className="px-8 py-6 border-b border-border-subtle flex items-center justify-between">
            <div>
              <h3 className="text-base font-medium text-text-primary">契約・入金</h3>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleAddMonth}
              title="プランを追加・復帰"
              className="w-12 h-12 p-0 bg-brand-500 text-white rounded-2xl shadow-md hover:shadow-xl transition-all duration-300 group"
            >
              <Icon name="plus" size={24} className="transition-transform duration-300" />
            </Button>
          </div>
          <div className="p-0">
            {payments.length === 0 ? (
              <div className="py-20 text-center">
                <div className="w-16 h-16 bg-surface-base rounded-full flex items-center justify-center mx-auto mb-4">
                  <Icon name="clock" size={32} className="text-text-muted" />
                </div>
                <p className="text-text-muted font-normal">データがありません</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full table-fixed sm:table-auto divide-y divide-border-subtle">
                  <thead className="bg-surface-base/50">
                    <tr>
                      <th className="w-[26%] sm:w-auto px-1 sm:px-8 py-4 text-left text-xs font-normal text-text-muted uppercase tracking-widest">対象月</th>
                      <th className="w-[28%] sm:w-auto px-1 sm:px-4 py-4 text-left text-xs font-normal text-text-muted uppercase tracking-widest">プラン</th>
                      <th className="w-[26%] sm:w-auto px-1 sm:px-4 py-4 text-left text-xs font-normal text-text-muted uppercase tracking-widest">予定金額</th>
                      <th className="hidden lg:table-cell px-8 py-4 text-left text-xs font-normal text-text-muted uppercase tracking-widest">メモ</th>
                      <th className="w-[20%] sm:w-auto px-1 sm:px-8 py-4 text-right text-xs font-normal text-text-muted uppercase tracking-widest">操作</th>
                    </tr>
                  </thead>
                  <tbody className="bg-surface-raised divide-y divide-border-subtle">
                    {payments.map((p, idx) => {
                      const isFutureMonth = p.status === 'future'
                      const isCurrentMonth = p.month === new Date().toISOString().slice(0, 7)
                      return (
                        <tr
                          key={`${p.month}-${idx}`}
                          className={`group transition-colors ${isFutureMonth ? 'bg-brand-500/10 hover:bg-brand-500/15' : 'hover:bg-surface-base/50'}`}
                        >
                          <td className="px-1 sm:px-8 py-4">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                              <span className="text-sm font-normal text-text-primary tabular-nums">
                                <span className="block sm:inline">{p.month.slice(0, 4)}年</span>{parseInt(p.month.slice(5))}月
                              </span>
                              <div className="flex gap-1">
                                {isFutureMonth && (
                                  <span className="text-xs font-normal bg-brand-500/15 text-brand-600 px-1.5 py-0.5 rounded-full uppercase tracking-tighter">予定</span>
                                )}
                                {isCurrentMonth && (
                                  <span className="text-xs font-normal bg-surface-overlay text-text-secondary px-1.5 py-0.5 rounded-full uppercase tracking-tighter">今月</span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-1 sm:px-4 py-4">
                            <div className="break-words text-sm font-normal text-text-secondary" title={p.plan || ''}>
                              {p.plan ? <>{p.plan}{p.pricing && <span className="block sm:inline text-xs sm:text-sm whitespace-nowrap">・{p.pricing.discountPercent}%引き</span>}</> : <span className="text-text-muted font-normal italic">未設定</span>}
                            </div>
                          </td>
                          <td className="px-1 sm:px-4 py-4">
                            <span className="text-sm font-normal text-text-primary tabular-nums whitespace-nowrap">
                              {p.expectedAmount === null ? '料金未設定' : `¥${p.expectedAmount.toLocaleString()}`}
                            </span>
                            <div className="mt-1 text-xs text-text-muted">{p.actualAmount !== null ? `入金済み ¥${p.actualAmount.toLocaleString()}` : p.expectedAmount === 0 ? '' : '入金未確認'}</div>
                          </td>
                          <td className="hidden lg:table-cell px-8 py-4">
                            <span className="text-xs font-normal text-text-muted line-clamp-1 max-w-[200px]">
                              {p.memo || '-'}
                            </span>
                          </td>
                          <td className="px-1 sm:px-8 py-4 text-right">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className={`text-xs font-normal uppercase tracking-widest px-2 sm:px-3 py-2 rounded-2xl border transition-all ${
                                isFutureMonth 
                                  ? 'bg-brand-500/15 text-brand-600 border-brand-500/20 hover:bg-brand-500/25'
                                  : 'bg-surface-raised text-brand-600 border-border-subtle hover:border-brand-500/30 hover:bg-brand-500/15'
                              }`}
                              onClick={() => handleEditClick(p)}
                            >
                              {isFutureMonth ? '設定' : '編集'}
                            </Button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Edit Modal */}
        {editingItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center">
            <div className="absolute inset-0 bg-black/30" onClick={() => setEditingItem(null)} />
            <div role="dialog" aria-modal="true" aria-labelledby="monthly-plan-dialog-title" className="relative max-h-[90dvh] overflow-y-auto bg-surface-raised rounded-lg shadow-lg w-full max-w-md p-6">
              <div className="flex items-center gap-2 mb-4">
                <h3 id="monthly-plan-dialog-title" className="text-sm font-semibold">{formatMonth(editingItem.month)} の設定</h3>
                {editingItem.status === 'future' && (
                  <span className="text-xs bg-brand-500/15 text-brand-600 px-2 py-0.5 rounded-lg font-normal">翌月以降の予定</span>
                )}
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="monthly-plan-month" className="block text-sm font-normal text-text-secondary mb-1">対象月</label>
                  <input id="monthly-plan-month" type="month" value={editingItem.month} onChange={event => setEditingItem({ ...editingItem, month: event.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="monthly-plan-scope" className="block text-sm font-normal text-text-secondary mb-1">適用範囲</label>
                  <select id="monthly-plan-scope" className="w-full border rounded-lg px-3 py-2 text-sm" value={applyScope} onChange={event => setApplyScope(event.target.value as 'month' | 'continuing')}>
                    <option value="continuing">この月から次の設定まで</option>
                    <option value="month">この月のみ</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="monthly-plan-name" className="block text-sm font-normal text-text-secondary mb-1">プラン</label>
                  <select
                    id="monthly-plan-name"
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                    value={editForm.plan}
                    onChange={(e) => {
                      setFormError('')
                      const newPlan = e.target.value
                      if (newPlan === editForm.plan) return
                      let newFee = editForm.monthlyFee
                      
                      if (newPlan === '休会' || newPlan === '退会') {
                        newFee = '0'
                      } else if (PLAN_FEES[newPlan] !== undefined) {
                        newFee = String(PLAN_FEES[newPlan])
                      }
                      
                      setEditForm({ ...editForm, plan: newPlan, monthlyFee: newFee })
                      setDiscountForm(null)
                    }}
                  >
                    <option value="">プランなし</option>
                    <option value="休会">休会</option>
                    <option value="退会">退会</option>
                    {editForm.plan && !['休会', '退会', ...PLAN_LIST].includes(editForm.plan) && <option value={editForm.plan}>{editForm.plan}</option>}
                    {PLAN_LIST.map(p => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="monthly-plan-fee" className="block text-sm font-normal text-text-secondary mb-1">月額費用</label>
                  <input
                    id="monthly-plan-fee"
                    type="text"
                    inputMode="numeric"
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                    value={editForm.monthlyFee}
                    readOnly={discountEnabled}
                    onChange={(e) => {
                      setFormError('')
                      const v = e.target.value.replace(/[^0-9]/g, '')
                      setEditForm({ ...editForm, monthlyFee: v })
                    }}
                    placeholder="例: 13200"
                  />
                </div>

                {!['休会', '退会'].includes(editForm.plan) && (
                  <div className="rounded-lg border border-border-subtle p-3 space-y-3">
                    <label className="flex items-center gap-2 text-sm text-text-secondary">
                      <input type="checkbox" checked={discountEnabled} onChange={event => {
                        setFormError('')
                        setDiscountEnabled(event.target.checked)
                        if (event.target.checked) {
                          setDiscountBase('')
                          setDiscountPercent('')
                        } else if (discountBase) {
                          setEditForm({ ...editForm, monthlyFee: discountBase })
                        }
                      }} />
                      割引を設定
                    </label>
                    {discountEnabled && <>
                      <div>
                        <label htmlFor="monthly-plan-base-fee" className="block text-sm text-text-secondary mb-1">割引前の月額（円）</label>
                        <input id="monthly-plan-base-fee" type="text" inputMode="numeric" className="w-full border rounded-lg px-3 py-2 text-sm" value={discountBase} onChange={event => updateDiscount(event.target.value.replace(/[^0-9]/g, ''), discountPercent)} />
                      </div>
                      <div>
                        <label htmlFor="monthly-plan-discount" className="block text-sm text-text-secondary mb-1">割引率（%）</label>
                        <input id="monthly-plan-discount" type="number" min="0.01" max="100" step="0.01" inputMode="decimal" className="w-full border rounded-lg px-3 py-2 text-sm" value={discountPercent} onChange={event => updateDiscount(discountBase, event.target.value)} placeholder="例: 10" />
                      </div>
                      <p className="text-xs text-text-muted">月額費用は割引後の金額です。1円未満は切り捨てます。</p>
                    </>}
                  </div>
                )}

                {editingItem.status !== 'future' && (
                  <div>
                    <label className="block text-sm font-normal text-text-secondary mb-1">入金日（任意）</label>
                    <input
                      type="date"
                      className="w-full border rounded-lg px-3 py-2 text-sm"
                      value={editForm.paymentDate}
                      onChange={(e) => setEditForm({ ...editForm, paymentDate: e.target.value })}
                    />
                  </div>
                )}

                <div>
                  <label className="block text-sm font-normal text-text-secondary mb-1">メモ（任意）</label>
                  <textarea
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                    rows={3}
                    value={editForm.memo}
                    onChange={(e) => setEditForm({ ...editForm, memo: e.target.value })}
                    placeholder="この月に関するメモを入力"
                  />
                </div>
                
                {formError && <p role="alert" className="text-xs text-red-600">{formError}</p>}
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="px-4 py-2 text-sm rounded-lg border hover:bg-surface-base"
                  onClick={() => setEditingItem(null)}
                  disabled={saving}
                >
                  キャンセル
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className={`px-4 py-2 text-sm rounded-lg text-white disabled:opacity-50 ${
                    editingItem.status === 'future'
                      ? 'bg-brand-600 hover:bg-brand-600'
                      : 'bg-brand-600 hover:bg-brand-600'
                  }`}
                  onClick={handleSaveMonth}
                  disabled={saving}
                >
                  {saving ? '保存中...' : (editingItem.status === 'future' ? '予定を保存' : '保存')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
