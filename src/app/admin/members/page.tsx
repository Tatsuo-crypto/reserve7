'use client'

import { useState, useEffect, Suspense } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import TrackingModal from './TrackingModal'
import type { Member } from '@/types'
import Icon from '@/components/ui/icons'
import AppModal from '@/components/ui/AppModal'
import {
  getPlanRank,
  getStatusRank,
  getStatusText,
  generateMemberAccessUrl
} from '@/lib/utils/member'
import { useStoreChange } from '@/hooks/useStoreChange'
import { countsAsMember, japanDate } from '@/lib/membership-ledger'
import { invalidateClientFetchCache } from '@/lib/client-fetch-cache'

type MemberRow = Member & {
  registration_source?: string
  customer_stage?: string
  enrolled?: boolean
  nextPlanStart?: string | null
  planUnavailable?: boolean
}
const filters = [['active', '在籍'], ['suspended', '休会'], ['withdrawn', '退会'], ['all', '全員']]
const genders = [['', 'すべて'], ['female', '女性'], ['male', '男性'], ['other', 'その他']]

type Applicant = {
  trialTime?: string | null
  name: string
  date: string | null
  outcome: string | null
  trialDate: string | null
} & ({ memberId: string; receipt: string | null } | { memberId: null; receipt: string })

function trialLabel(person: Applicant) {
  if (!person.trialDate) return '日程未定'
  // The database returns a Japan calendar date, independent of the device time zone.
  const [, month, day] = person.trialDate.split('-')
  return `体験（${Number(month)}/${Number(day)}）${person.trialTime ? ` ${person.trialTime}` : ''}`
}

function trialHref(person: Applicant, storeId: string) {
  if (person.trialDate) return person.memberId ? `/admin/members/${person.memberId}/edit` : null
  const params = new URLSearchParams({ storeId })
  if (person.memberId) params.set('trialUserId', person.memberId)
  else if (person.receipt) params.set('trialReceipt', person.receipt)
  return `/admin/reservations/new?${params}`
}

function searchName(value: string) {
  return value.normalize('NFKC').replace(/\s/g, '').toLowerCase()
}

function MembersPageContent() {
  const { count: storeChangeCount, currentStoreId } = useStoreChange()
  const { data: session, status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const trainerToken = searchParams.get('trainerToken')
  const canViewMembers = status === 'authenticated' && session?.user?.role === 'ADMIN'
  const memberScope = JSON.stringify([session?.user?.id ?? session?.user?.email, currentStoreId, storeChangeCount])
  const [trials, setTrials] = useState<Applicant[] | null>([])
  const [trialStoreId, setTrialStoreId] = useState('')
  const [members, setMembers] = useState<MemberRow[]>([])
  const [loadedMemberScope, setLoadedMemberScope] = useState<string | null>(null)
  const [selectedPlan, setSelectedPlan] = useState<string | null>(null)
  const [filterOpen, setFilterOpen] = useState(false)
  const [gender, setGender] = useState('')
  const [filter, setFilter] = useState('active')
  const [nameQuery, setNameQuery] = useState('')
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
    setGender('')
    setFilter('active')
    setFilterOpen(false)
    setNameQuery('')
    setMembers([])
    setTrials([])
    setError('')

    let inFlight = false
    const fetchMembers = async () => {
      if (inFlight || document.hidden) return
      inFlight = true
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
        setTrialStoreId(data.trialStoreId || currentStoreId || '')
        const today = japanDate()
        setTrials(data.trials === null ? null : (data.trials || []).filter((person: Applicant) => !person.outcome && (!person.trialDate || person.trialDate >= today)))
        setError('')
      } catch (error) {
        if (controller.signal.aborted) return
        console.error('Fetch Error:', error)
        setError('会員データを取得できませんでした。画面を再読み込みしてください。')
      } finally {
        inFlight = false
        if (!controller.signal.aborted) {
          setLoadedMemberScope(memberScope)
        }
      }
    }

    // Re-evaluate a list left open at midnight in Japan, even on a device in another zone.
    let midnight: number
    const scheduleRefresh = () => {
      const tomorrow = Date.parse(japanDate() + 'T00:00:00+09:00') + 86400000
      midnight = window.setTimeout(() => {
        void fetchMembers()
        scheduleRefresh()
      }, Math.max(100, tomorrow - Date.now()))
    }
    scheduleRefresh()
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void fetchMembers() }
    void fetchMembers()
    window.addEventListener('focus', fetchMembers)
    window.addEventListener('pageshow', restore)
    document.addEventListener('visibilitychange', fetchMembers)
    return () => {
      controller.abort()
      window.clearTimeout(midnight)
      window.removeEventListener('focus', fetchMembers)
      window.removeEventListener('pageshow', restore)
      document.removeEventListener('visibilitychange', fetchMembers)
    }
  }, [canViewMembers, memberScope, currentStoreId])

  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [memberToDelete, setMemberToDelete] = useState<{ id: string, name: string } | null>(null)
  const [showTrackingModal, setShowTrackingModal] = useState(false)
  const [selectedMember, setSelectedMember] = useState<{ id: string, name: string } | null>(null)

  // Sorting state
  const [sortKey, setSortKey] = useState<'plan' | 'status' | 'created' | null>(null)
  const [sortAsc, setSortAsc] = useState(true)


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

  const trialIds = new Set(trials?.map(person => person.memberId))
  const uncontracted = (member: MemberRow) => !member.plan || member.plan === '未契約'
  const isTrial = (member: MemberRow) => uncontracted(member) && (
    member.customer_stage === 'trial' || member.registration_source === 'trial_web' ||
    member.registration_source === 'trial_mail' || trialIds.has(member.id)
  )
  const query = searchName(nameQuery)
  const matches = (name: string) => searchName(name || '').includes(query)
  const showIntake = filter === 'active' && !gender && !selectedPlan
  const applicants = showIntake ? trials?.filter(person => matches(person.name)) ?? [] : []
  const joined = showIntake ? members.filter(member => member.status === 'active' && member.enrolled &&
    uncontracted(member) && matches(member.full_name))
    .sort((a, b) => Number(!!a.nextPlanStart) - Number(!!b.nextPlanStart)) : []
  const active = members.filter(member => member.status === 'active' && !isTrial(member))
  const totalActive = active.filter(member => countsAsMember(member)).length
  const filtered = sortedMembers.filter(member =>
    (filter === 'all' || filter === member.status) &&
    (filter !== 'active' || (!member.enrolled || !uncontracted(member)) && !isTrial(member) && !trialIds.has(member.id)) &&
    (!gender || gender === member.gender) && matches(member.full_name))
  const plans = new Map<string, number>()
  for (const member of filtered) {
    const label = member.plan || '未設定'
    plans.set(label, (plans.get(label) ?? 0) + 1)
  }
  const sortedPlans = Array.from(plans.keys()).sort((a, b) => a.localeCompare(b, 'ja', { numeric: true }))
  const visibleMembers = filtered.filter(member => !selectedPlan || (member.plan || '未設定') === selectedPlan)
  const trialNameCounts = new Map<string, number>()
  for (const person of applicants) {
    trialNameCounts.set(person.name, (trialNameCounts.get(person.name) ?? 0) + 1)
  }
  const group = 'divide-y divide-border-subtle rounded-2xl border border-border-subtle bg-surface-raised px-4'
  const row = 'flex min-h-12 items-center justify-between gap-2 py-2 text-base'
  const heading = 'mb-1.5 ml-2 text-sm font-semibold text-text-secondary'
  const arrow = <Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />
  const segments = (items: string[][], value: string, select: (value: string) => void) => (
    <div className="grid grid-cols-4 gap-0.5 rounded-xl bg-surface-overlay p-1">
      {items.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={key === value}
          className="min-h-10 rounded-lg text-sm aria-pressed:bg-surface-raised aria-pressed:font-semibold aria-pressed:shadow-sm"
          onClick={() => { select(key); setSelectedPlan(null) }}>{label}</button>
      ))}
    </div>
  )
  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 pb-12 pt-3 text-text-primary">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-surface-overlay pl-3">
          <Icon name="search" size={18} className="shrink-0 text-text-secondary" />
          <input type="search" aria-label="氏名で検索" placeholder="氏名で検索" value={nameQuery}
            onChange={event => setNameQuery(event.target.value)}
            className="min-h-11 min-w-0 flex-1 border-0 bg-transparent text-base" />
          <button type="button" aria-label="性別・プランで絞り込み" aria-pressed={!!gender || !!selectedPlan}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-brand-600"
            onClick={() => setFilterOpen(true)}>
            <Icon name="funnel" size={20} />
          </button>
        </div>
        <Link href="/admin/members/new" aria-label="体験者を登録" title="体験者を登録"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white">
          <Icon name="plus" size={25} />
        </Link>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {trials === null && <p role="alert" className="text-sm text-red-700">体験者を取得できませんでした。再読み込みしてください。</p>}
      {applicants.length > 0 && (
        <section aria-label="体験者">
          <h2 className={heading}>体験者</h2>
          <div className={group}>
            {applicants.map(person => {
              const href = trialHref(person, trialStoreId)
              const key = person.memberId ?? person.receipt
              const name = <span className="min-w-0 break-words">
                {person.name}
                {(trialNameCounts.get(person.name) ?? 0) > 1 && (
                  <span className="block text-xs text-text-secondary">
                    {person.date && `${person.date.slice(5).replace('-', '/')} 申込　`}末尾{(person.receipt || person.memberId)?.slice(-6)}
                  </span>
                )}
              </span>
              const date = <span className="flex shrink-0 items-center gap-1 text-sm tabular-nums text-brand-600">
                {trialLabel(person)}{href && arrow}
              </span>
              // Profile and booking remain independently accessible before a date is set.
              if (!person.trialDate && person.memberId && href) return (
                <div key={key} className="flex items-center justify-between gap-2">
                  <Link prefetch={false} href={`/admin/members/${person.memberId}/edit`} className={row + ' min-w-0 flex-1'}>{name}</Link>
                  <Link prefetch={false} href={href} aria-label={person.name + 'の予約へ'} className={row}>{date}</Link>
                </div>
              )
              return href
                ? <Link key={key} prefetch={false} href={href} className={row}>{name}{date}</Link>
                : <div key={key} className={row}>{name}{date}</div>
            })}
          </div>
        </section>
      )}
      {joined.length > 0 && (
        <section aria-label="入会済み">
          <h2 className={heading}>入会済み</h2>
          <div className={group}>
            {joined.map(member => (
              <Link key={member.id} prefetch={false} href={`/admin/members/${member.id}/history${member.nextPlanStart || member.planUnavailable ? '' : '?register=1'}`} className={row}>
                <span className="min-w-0 break-words">{member.full_name}</span>
                <span className="flex max-w-[62%] shrink-0 items-center gap-1 text-sm text-brand-600">
                  {member.nextPlanStart ? `${Number(member.nextPlanStart.slice(5, 7))}月から登録済み`
                    : member.planUnavailable ? '月額プランを確認' : '月額プランを登録'}
                  {arrow}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
      <div className="flex items-baseline gap-3 px-2">
        <span className="text-sm text-text-secondary">現在の在籍者</span>
        <span className="text-xl font-semibold tabular-nums">{totalActive}人</span>
      </div>
      {segments(filters, filter, setFilter)}
      {(gender || selectedPlan) && <div className="flex items-center justify-between gap-2 px-2 text-sm">
        <span className="min-w-0 break-words">{[gender && genders.find(([key]) => key === gender)?.[1], selectedPlan].filter(Boolean).join('・')}</span>
        <button type="button" className="min-h-11 text-brand-600" onClick={() => { setSelectedPlan(null); setGender('') }}>解除</button>
      </div>}
      <div className={group}>
        {visibleMembers.length === 0 && <p className="py-4 text-center text-sm text-text-secondary">該当する会員がいません</p>}
        {visibleMembers.map(member => (
          <Link key={member.id} prefetch={false} className={row}
            href={isTrial(member) ? `/admin/members/${member.id}/edit` : `/admin/members/${member.id}?name=${encodeURIComponent('会員')}`}>
            <span className="min-w-0 break-words">{member.full_name}</span>
            <span className="flex max-w-[52%] shrink-0 items-center gap-1 text-right text-sm text-text-secondary">
              <span className="min-w-0 break-words">{member.enrolled && uncontracted(member) ? '入会済み' : isTrial(member) ? '体験'
                : filter === 'all' ? getStatusText(member.status) : member.plan || '未設定'}</span>
              {arrow}
            </span>
          </Link>
        ))}
      </div>
      {filterOpen && (
        <AppModal title="絞り込み" onClose={() => setFilterOpen(false)} size="sm" align="bottom" bodyClassName="space-y-3 px-4 pb-4"
          footer={<button type="button" className="min-h-11 w-full text-base font-semibold text-brand-600" onClick={() => setFilterOpen(false)}>完了</button>}>
          <h3 className={heading}>性別</h3>
          {segments(genders, gender, setGender)}
          <h3 className={heading}>プラン別内訳</h3>
          <div className="divide-y divide-border-subtle">
            {[null, ...sortedPlans].map(plan => (
              <button key={plan ?? ''} type="button" className={row + ' w-full'} aria-pressed={selectedPlan === plan} onClick={() => setSelectedPlan(plan)}>
                <span className="min-w-0 whitespace-normal break-words text-left [word-break:normal]">{plan || 'すべてのプラン'}</span>
                <span className="flex items-center gap-2 text-sm text-text-secondary">
                  {plan ? plans.get(plan) : filtered.length}人
                  <span className="w-5">{selectedPlan === plan && <Icon name="check" size={18} className="text-brand-600" />}</span>
                </span>
              </button>
            ))}
          </div>
        </AppModal>
      )}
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
