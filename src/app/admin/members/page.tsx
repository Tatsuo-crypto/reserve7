'use client'

import { useState, useEffect, Suspense } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import TrackingModal from './TrackingModal'
import type { Member } from '@/types'
import Icon from '@/components/ui/icons'
import Button from '@/components/ui/Button'
import {
  getPlanRank,
  getStatusRank,
  getStatusText,
  getStatusColor,
  getStatusDotColor,
  generateMemberAccessUrl
} from '@/lib/utils/member'
import { useStoreChange } from '@/hooks/useStoreChange'
import { countsAsMember } from '@/lib/membership-ledger'
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache'

type Applicant = { memberId: string; date: string; receipt: string; name: string; outcome: string | null }

function MembersPageContent() {
  const { count: storeChangeCount, currentStoreId } = useStoreChange()
  const { data: session, status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const trainerToken = searchParams.get('trainerToken')
  const canViewMembers = status === 'authenticated' && session?.user?.role === 'ADMIN'
  const memberScope = JSON.stringify([session?.user?.id ?? session?.user?.email, currentStoreId, storeChangeCount])
  const [trials, setTrials] = useState<Applicant[] | null>([])
  const [members, setMembers] = useState<Member[]>([])
  const [loadedMemberScope, setLoadedMemberScope] = useState<string | null>(null)
  const [selectedPlan, setSelectedPlan] = useState<string | null>(null)
  const [error, setError] = useState('')

  // Check admin access
  useEffect(() => {
    if (status === 'loading') return
    if (status === 'unauthenticated') {
      router.push('/login')
      return
    }
    if (status === 'authenticated' && session?.user?.role !== 'ADMIN') {
      router.push('/dashboard')
      return
    }
  }, [status, session, router])

  // Fetch members
  useEffect(() => {
    if (!canViewMembers) return

    const controller = new AbortController()
    setSelectedPlan(null)
    setMembers([])
    setTrials([])
    setError('')

    const fetchMembers = async () => {
      try {
        // The server scopes this list to the session and current store cookie.
        const response = await fetch('/api/admin/members?compact=true&trials=true', {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const result = await response.json()
        if (controller.signal.aborted) return
        const data = result.data || result
        setMembers(data.members || [])
        setTrials(data.trials === null ? null : data.trials || [])
      } catch (error) {
        if (controller.signal.aborted) return
        console.error('Fetch Error:', error)
        setError('会員データを取得できませんでした。画面を再読み込みしてください。')
      } finally {
        if (!controller.signal.aborted) {
          setLoadedMemberScope(memberScope)
        }
      }
    }

    fetchMembers()
    return () => controller.abort()
  }, [canViewMembers, memberScope])

  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [memberToDelete, setMemberToDelete] = useState<{ id: string, name: string } | null>(null)
  const [showTrackingModal, setShowTrackingModal] = useState(false)
  const [selectedMember, setSelectedMember] = useState<{ id: string, name: string } | null>(null)

  // Sorting state
  const [sortKey, setSortKey] = useState<'plan' | 'status' | 'created' | null>(null)
  const [sortAsc, setSortAsc] = useState(true)

  // Show only active filter (UI button below table)
  const [showOnlyActive, setShowOnlyActive] = useState(true)

  // Copy access URL to clipboard
  const handleCopyAccessUrl = async (accessToken: string, memberName: string) => {
    try {
      const accessUrl = generateMemberAccessUrl(accessToken)
      await navigator.clipboard.writeText(accessUrl)
      setError(`「${memberName}」様の専用URLをコピーしました`)
      setTimeout(() => setError(''), 3000)
    } catch (err) {
      console.error('Failed to copy URL:', err)
      setError('URLをコピーできませんでした。もう一度お試しください。')
    }
  }


  // Utility functions imported from @/lib/utils/member

  const sortedMembers = (() => {
    const arr = [...members]
    if (!sortKey) return arr
    return arr.sort((a, b) => {
      let av = 0, bv = 0
      if (sortKey === 'plan') {
        av = getPlanRank(a.plan)
        bv = getPlanRank(b.plan)
      } else if (sortKey === 'status') {
        av = getStatusRank(a.status)
        bv = getStatusRank(b.status)
      } else if (sortKey === 'created') {
        av = new Date(a.created_at).getTime()
        bv = new Date(b.created_at).getTime()
      }
      const comp = av === bv ? (a.full_name || '').localeCompare(b.full_name || '') : av - bv
      return sortAsc ? comp : -comp
    })
  })()

  const handleDeleteMember = (memberId: string, memberName: string) => {
    setMemberToDelete({ id: memberId, name: memberName })
    setShowDeleteModal(true)
  }

  const confirmDeleteMember = async () => {
    if (!memberToDelete) return

    try {
      const response = await fetch('/api/admin/members', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          memberId: memberToDelete.id,
        }),
      })

      const result = await response.json()

      if (response.ok) {
        // Remove member from local state
        setMembers(prev => prev.filter(member => member.id !== memberToDelete.id))
        invalidateClientFetchCache('/api/admin/members')
        setError(`会員「${memberToDelete.name}」を削除しました`)
        setTimeout(() => setError(''), 3000)
      } else {
        setError(`会員を削除できませんでした。${result.error || 'もう一度お試しください。'}`)
      }
    } catch (error) {
      console.error('会員削除エラー:', error)
      setError('会員を削除できませんでした。もう一度お試しください。')
    } finally {
      setShowDeleteModal(false)
      setMemberToDelete(null)
    }
  }

  // Status utility functions imported from @/lib/utils/member

  // 認証状態をチェック中の場合
  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-sm font-semibold">認証状態を確認中...</div>
      </div>
    )
  }

  // 未認証の場合はリダイレクト処理中
  if (status === 'unauthenticated') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-sm font-semibold">ログインページにリダイレクト中...</div>
      </div>
    )
  }

  // データ読み込み中
  if (!canViewMembers || loadedMemberScope !== memberScope) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-sm font-semibold">会員データを読み込み中...</div>
      </div>
    )
  }

  // Calculate stats
  // AJ-1: 「会員数」には都度(プラン)・休会・退会の人を含めない。プラン別内訳は都度も1つの
  // プランとして表示したいので、こちらはstatus=activeの全員(都度含む)を対象のままにする。
  const inMemberList = (m: Member & { registration_source?: string }) =>
    m.status === 'active' && !(m.registration_source === 'trial_web' && (!m.plan || m.plan === '未契約'))
  const activeMembers = members.filter(inMemberList)
  const countedMembers = activeMembers.filter(m => countsAsMember(m))
  const totalActive = countedMembers.length

  const membersByPlan = new Map<string, Member[]>()
  for (const member of activeMembers) {
    const plan = member.plan || '未設定'
    const planMembers = membersByPlan.get(plan)
    if (planMembers) {
      planMembers.push(member)
    } else {
      membersByPlan.set(plan, [member])
    }
  }
  const sortedPlans = Array.from(membersByPlan.keys()).sort()
  const selectedPlanMembers = selectedPlan === null ? undefined : membersByPlan.get(selectedPlan)

  return (
    <div className="min-h-screen bg-surface-base pt-4 pb-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {trials === null && <p role="alert" className="mb-3 text-sm">体験者を取得できませんでした。再読み込みしてください。</p>}
        {!!trials?.length && (
          <section aria-label="体験者" className="mb-4 rounded-2xl border border-border-subtle bg-surface-raised px-4 py-3 shadow-sm">
            <h2 className="pb-2 text-base font-semibold text-text-primary">体験者</h2>
            <div className="divide-y divide-border-subtle">
              {trials.map(person => (
                <Link key={person.receipt} href={`/admin/members/${person.memberId}/edit`}
                  className="flex min-h-14 items-center justify-between gap-3 py-2 hover:bg-surface-base">
                  <span className="min-w-0 break-words text-base font-semibold text-text-primary">
                    {person.name}
                    <span className="block text-xs font-normal text-text-secondary">{person.date.slice(5).replace('-', '/')} 申込　{person.receipt}</span>
                  </span>
                  <span className="shrink-0 text-sm font-medium text-brand-600">
                    {person.outcome === 'enrolled' ? '入会' : person.outcome === 'considering' ? '検討中' : '聞き取り'} 〉
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8 items-start">
          <div className="bg-surface-raised rounded-2xl p-6 shadow-sm border border-border-subtle">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-normal text-text-muted uppercase tracking-widest mb-1">現在の在籍者</div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-text-primary tracking-tight tabular-nums">{totalActive}</span>
                  <span className="text-sm font-normal text-text-muted">名</span>
                </div>
              </div>
              <Link
                href="/admin/members/new"
                aria-label="体験者を登録"
                title="体験者を登録"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-500 text-white shadow-md transition-all active:scale-95 hover:bg-brand-600"
              >
                <Icon name="plus" size={28} />
              </Link>
            </div>
          </div>
          <section aria-labelledby="member-plans-title" className="min-w-0 md:col-span-3 bg-surface-raised rounded-2xl p-6 shadow-sm border border-border-subtle">
            <h2 id="member-plans-title" className="text-xs font-normal text-text-muted uppercase tracking-widest mb-4">プラン別内訳</h2>
            <div className="flex flex-wrap gap-2">
              {sortedPlans.map(plan => (
                <button
                  key={plan}
                  type="button"
                  aria-expanded={selectedPlan === plan}
                  aria-controls="member-plan-detail"
                  onClick={() => setSelectedPlan(current => current === plan ? null : plan)}
                  className="flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-lg border border-border-subtle bg-surface-base px-3 py-2 text-left transition-colors hover:bg-surface-overlay focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 aria-expanded:border-brand-500 aria-expanded:bg-brand-500/10"
                >
                  <span className="min-w-0 break-words text-xs text-text-secondary">{plan}</span>
                  <span className="shrink-0 text-sm text-text-primary tabular-nums">{membersByPlan.get(plan)?.length}名</span>
                  <Icon name={selectedPlan === plan ? 'chevronUp' : 'chevronDown'} size={14} className="shrink-0 text-text-muted" />
                </button>
              ))}
            </div>
            <section
              id="member-plan-detail"
              aria-labelledby="member-plan-detail-title"
              hidden={!selectedPlanMembers}
              className="mt-4 rounded-xl border border-border-subtle bg-surface-base"
            >
              {selectedPlanMembers && (
                <>
                  <h3 id="member-plan-detail-title" className="flex items-baseline justify-between gap-3 break-words border-b border-border-subtle px-3 py-2.5 text-sm text-text-primary">
                    <span className="min-w-0">{selectedPlan}</span>
                    <span className="shrink-0 text-xs text-text-secondary tabular-nums">{selectedPlanMembers.length}名</span>
                  </h3>
                  <ul className="divide-y divide-border-subtle">
                    {selectedPlanMembers.map(member => (
                      <li key={member.id}>
                        <Link
                          href={`/admin/members/${member.id}?name=${encodeURIComponent('会員')}`}
                          prefetch={false}
                          className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm text-text-primary transition-colors hover:bg-brand-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
                        >
                          <span className="min-w-0 break-words">{member.full_name}</span>
                          <Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </section>
        </div>

        {/* Toolbar */}
        <div className="bg-surface-raised rounded-2xl p-4 shadow-sm border border-border-subtle mb-6">
          <div className="mx-auto flex w-fit items-center gap-3 bg-surface-base p-1.5 rounded-2xl border border-border-subtle">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowOnlyActive(true)}
                className={`ui-control-nowrap min-w-[84px] px-5 py-3 rounded-2xl text-xs font-normal transition-all ${showOnlyActive ? 'bg-surface-raised text-brand-600 shadow-sm' : 'text-text-muted hover:text-text-secondary'}`}
              >
                在籍のみ
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowOnlyActive(false)}
                className={`ui-control-nowrap min-w-[84px] px-5 py-3 rounded-2xl text-xs font-normal transition-all ${!showOnlyActive ? 'bg-surface-raised text-brand-600 shadow-sm' : 'text-text-muted hover:text-text-secondary'}`}
              >
                全員表示
              </Button>
          </div>
        </div>

        {error && (
          <div className="mb-6 p-4 rounded-2xl bg-surface-overlay text-text-primary border border-border-strong font-normal text-sm shadow-xl flex items-center gap-3 animate-fadeIn">
            <div className="w-1.5 h-4 bg-brand-500 rounded-full"></div>
            {error}
          </div>
        )}

        {/* Member List (Simple Table Format) */}
        <div className="bg-surface-raised rounded-2xl shadow-sm border border-border-subtle overflow-hidden">
          {!members || members.length === 0 ? (
            <div className="p-20 text-center">
              <p className="text-text-muted font-normal italic">会員データが見つかりません</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[500px] text-left border-collapse">
                <thead>
                  <tr className="bg-surface-base/50 border-b border-border-subtle">
                    <th className="ui-nowrap w-[38%] px-4 py-4 text-xs font-normal text-text-muted uppercase tracking-widest">氏名</th>
                    <th className="ui-nowrap w-[34%] px-4 py-4 text-xs font-normal text-text-muted uppercase tracking-widest">プラン</th>
                    <th className="ui-nowrap w-[28%] px-4 py-4 text-center text-xs font-normal text-text-muted uppercase tracking-widest">ステータス</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(showOnlyActive ? sortedMembers.filter(inMemberList) : sortedMembers).map((member) => (
                    <tr 
                      key={member.id}
                      onClick={() => router.push(`/admin/members/${member.id}?name=${encodeURIComponent('会員')}`)}
                      className="hover:bg-brand-500/10 transition-colors cursor-pointer group"
                    >
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-2">
                          <div className={`flex-shrink-0 w-2 h-2 rounded-full ${getStatusDotColor(member.status)} shadow-sm`}></div>
                          <div className="ui-nowrap text-sm font-normal text-text-primary transition-colors group-hover:text-brand-600">
                            {member.full_name}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <span className="ui-nowrap inline-flex rounded-lg bg-surface-overlay px-2 py-0.5 text-xs font-normal text-text-secondary">
                          {member.plan || '-'}
                        </span>
                      </td>
                      <td className="px-4 py-4 text-center">
                        <span className={`ui-nowrap inline-flex rounded-full px-2 py-0.5 text-xs font-normal shadow-sm ${getStatusColor(member.status)}`}>
                          {getStatusText(member.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* トラッキングモーダル */}
        {selectedMember && (
          <TrackingModal
            isOpen={showTrackingModal}
            onClose={() => {
              setShowTrackingModal(false)
              setSelectedMember(null)
            }}
            memberId={selectedMember.id}
            memberName={selectedMember.name}
          />
        )}
      </div>
    </div>
  )
}

export default function MembersPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-surface-base flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand-600 mx-auto"></div>
          <p className="mt-4 text-text-secondary">読み込み中...</p>
        </div>
      </div>
    }>
      <MembersPageContent />
    </Suspense>
  )
}
