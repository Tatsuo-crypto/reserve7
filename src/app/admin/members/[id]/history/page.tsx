'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { japanDate } from '@/lib/membership-ledger'
import type { MonthlyPlanPricing, PlanSuggestions } from '@/lib/monthly-membership'
import Icon from '@/components/ui/icons'
import Button from '@/components/ui/Button'
import PlanEditor, { type PaymentItem } from './PlanEditor'
import ContractStartEditor from './ContractStartEditor'
import { formatContractMonth } from '@/lib/monthly-membership'

interface MemberDetail {
  id: string
  storeId?: string | null
  fullName: string
  plan?: string
  status?: string
  monthlyFee?: number | null
  pricing?: MonthlyPlanPricing | null
}

interface HistoryData {
  member: MemberDetail
  payments: PaymentItem[]
  suggestions?: Record<string, PlanSuggestions>
  contractStart?: { date: string; earliestMonth: string } | null
}

function monthItem({ member, payments }: HistoryData, month: string, add = false): PaymentItem {
  const existing = payments.find(row => row.month === month)
  if (existing && !add) return existing
  const previous = existing ?? payments.find(row => row.month < month)
  const plan = previous?.plan ?? member.plan ?? ''
  const active = (previous?.membershipStatus ?? member.status) === 'active' && plan && plan !== '未契約'
  return {
    month,
    storeId: previous?.storeId ?? member.storeId,
    plan: active ? plan : '',
    expectedAmount: active ? (previous ? previous.expectedAmount : member.monthlyFee ?? null) : null,
    actualAmount: existing?.actualAmount ?? null,
    status: existing?.status ?? 'unpaid',
    paymentDate: existing?.paymentDate ?? null,
    memo: existing?.memo,
    membershipStatus: 'active',
    pricing: active ? (previous ? previous.pricing : member.pricing) : null,
  }
}

export default function MemberHistoryPage({ params }: { params: { id: string } }) {
  const { data: session, status } = useSession()
  const router = useRouter()
  const memberId = params.id
  const currentMonth = japanDate().slice(0, 7)
  const [history, setHistory] = useState<HistoryData | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [registering, setRegistering] = useState(false)
  const [editingItem, setEditingItem] = useState<PaymentItem | null>(null)
  const [editingStart, setEditingStart] = useState(false)
  const member = history?.member
  const payments = history?.payments ?? []
  const loading = !history && !error

  const loadHistory = useCallback(async (start = false) => {
    try {
      const res = await fetch(`/api/admin/members/${memberId}/payments`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      const { data }: { data: HistoryData } = await res.json()
      if (!data?.member) throw new Error()
      setHistory(data)
      setError('')
      const hasContract = data.payments.some(row => row.plan && row.plan !== '未契約')
      if (start && !hasContract && new URLSearchParams(window.location.search).get('register') === '1') {
        setRegistering(true)
        setEditingItem(monthItem(data, currentMonth, true))
      }
    } catch {
      setError('月額プラン履歴を取得できません。画面を再読み込みしてください。')
    }
  }, [memberId, currentMonth])

  useEffect(() => {
    if (status === 'loading') return
    if (status === 'unauthenticated') return router.push('/login')
    if (session?.user.role !== 'ADMIN') return router.push('/dashboard')
    void loadHistory(true)
  }, [session?.user.role, status, router, loadHistory])

  function openMonth(month: string, add = false) {
    if (history) setEditingItem(monthItem(history, month, add))
  }

  function closeEditor(saved = false) {
    if (registering) return router.replace(`/admin/members/${memberId}/edit`)
    setEditingItem(null)
    if (saved) void loadHistory()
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
    <div className="min-h-screen bg-surface-base py-5">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-5">
          <div className="flex items-center justify-center">
            <div className="text-center">
              <h1 className="text-xl font-medium text-text-primary">月額プラン履歴</h1>
              <p className="mt-1 text-sm font-normal text-text-muted tracking-wider uppercase">{member.fullName} 様</p>
            </div>
          </div>
        </div>

        {history?.contractStart && (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface-raised px-4 py-2">
            <div>
              <span className="block text-xs text-text-muted">契約開始月</span>
              <span className="text-sm font-semibold tabular-nums">{formatContractMonth(history.contractStart.date.slice(0, 7))}</span>
            </div>
            <Button type="button" variant="secondary" size="sm" className="min-h-11 shrink-0"
              onClick={() => setEditingStart(true)}>開始月を変更</Button>
          </div>
        )}
        {notice && <p role="status" className="mb-3 text-sm text-text-secondary">{notice}</p>}

        {/* Monthly Plan/Payment Settings */}
        <div className="bg-surface-raised rounded-2xl shadow-sm border border-border-subtle overflow-hidden mb-10">
          <div className="px-4 py-4 border-b border-border-subtle flex items-center justify-between">
            <div>
              <h3 className="text-base font-medium text-text-primary">契約・入金</h3>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => openMonth(currentMonth, true)}
              title="プランを追加・復帰"
              className="min-h-11"
            >
              <Icon name="plus" size={18} />プランを追加・復帰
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
                      const isCurrentMonth = p.month === currentMonth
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
                              {p.plan ? <>{p.plan}{p.pricing && <span className="block sm:inline text-xs sm:text-sm">・{p.pricing.discountPercent}%引き</span>}</> : <span className="text-text-muted">未設定</span>}
                            </div>
                          </td>
                          <td className="px-1 sm:px-4 py-4">
                            <span className="break-all text-sm font-normal text-text-primary tabular-nums">
                              {p.expectedAmount === null ? '料金未設定' : `¥${p.expectedAmount.toLocaleString()}`}
                            </span>
                            <div className="mt-1 break-all text-xs text-text-muted">{p.actualAmount !== null ? `入金済み ¥${p.actualAmount.toLocaleString()}` : p.expectedAmount === 0 ? '' : '入金未確認'}</div>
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
                              className={`min-h-11 whitespace-nowrap text-xs font-normal px-2 sm:px-3 py-2 rounded-xl border transition-all ${
                                isFutureMonth 
                                  ? 'bg-brand-500/15 text-brand-600 border-brand-500/20 hover:bg-brand-500/25'
                                  : 'bg-surface-raised text-brand-600 border-border-subtle hover:border-brand-500/30 hover:bg-brand-500/15'
                              }`}
                              onClick={() => setEditingItem(p)}
                            >
                              編集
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

        {editingItem && (
          <PlanEditor key={editingItem.month} memberId={memberId} name={member.fullName}
            item={editingItem} currentMonth={currentMonth} registering={registering}
            suggestions={history?.suggestions?.[editingItem.storeId ?? member.storeId ?? '']}
            onMonth={openMonth} onCancel={() => closeEditor()} onSaved={() => closeEditor(true)} />
        )}
        {editingStart && history?.contractStart && (
          <ContractStartEditor memberId={memberId} contractStart={history.contractStart} onClose={(saved, message) => {
            setEditingStart(false)
            if (saved) {
              setNotice(message || '')
              void loadHistory()
            }
          }} />
        )}
      </div>
    </div>
  )
}
