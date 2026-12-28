'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import Button from '@/components/ui/Button'
import Icon, { IconName } from '@/components/ui/icons'
import { getPlanBillingLabel, isDietPlan, isPersonalPlan } from '@/lib/constants'

interface MemberDetail {
  id: string
  fullName: string
  email: string
  plan?: string
  monthlyFee?: number
  accessToken?: string
  memo?: string
  createdAt?: string
  googleCalendarEmail?: string
  birthDate?: string
  age?: number
  gender?: string
  heightCm?: number
  status?: string
  onlineReminderEnabled?: boolean
  pushNotificationEnabled?: boolean
  pushSubscriptionCount?: number
  dietSupportEnabled?: boolean
  lifestyleSettings?: LifestyleSettings | null
  nextReservation?: ReservationSummary | null
  recentTrainingSessions?: TrainingSessionSummary[]
}

type LifestyleSettings = {
  visible_items?: Record<string, boolean>
  visible_tabs?: Record<string, boolean>
  quit_goals?: unknown[]
  habit_targets?: Record<string, unknown>
}

type ReservationSummary = {
  id: string
  title?: string | null
  start_time: string
  end_time?: string | null
  notes?: string | null
}

type TrainingSessionSummary = {
  id: string
  sessionDate: string
  sessionType?: string | null
  trainerName?: string | null
  exerciseCount?: number
}

type MemberMaterial = {
  id: string
  title: string
  description: string | null
  materialType: 'pdf' | 'image' | 'video' | 'link'
  openUrl: string
}

type MemberSharedMemo = {
  id: string
  body: string
  is_published: boolean
  created_at: string
}

type MemberSection = 'status' | 'materials' | 'karte' | 'management' | 'invite'

const DEFAULT_LIFESTYLE_SETTINGS: LifestyleSettings = {
  visible_items: { steps: false, sleep: false, water: false, alcohol: false, workout: false },
  visible_tabs: { input: false, analyze: false, progress: false },
  quit_goals: [],
  habit_targets: {},
}

function MemberActionRow({
  label,
  iconName,
  href,
  onClick,
  disabled = false,
  external = false,
}: {
  label: string
  iconName: IconName
  href?: string
  onClick?: () => void
  disabled?: boolean
  external?: boolean
}) {
  const className = `group flex w-full items-center justify-between gap-4 rounded-2xl border border-border-subtle bg-surface-raised px-4 py-4 text-left transition-colors ${
    disabled
      ? 'cursor-not-allowed opacity-40'
      : 'active:scale-[0.99] hover:bg-surface-overlay/60'
  }`
  const content = (
    <>
      <div className="flex min-w-0 items-center gap-3">
        <Icon name={iconName} size={20} className="shrink-0 text-text-secondary transition-colors group-hover:text-brand-600" />
        <span className="ui-nowrap text-sm font-normal text-text-primary">{label}</span>
      </div>
      <Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />
    </>
  )

  if (disabled) {
    return <div className={className}>{content}</div>
  }

  if (onClick) {
    return (
      <Button type="button" variant="ghost" onClick={onClick} className={className}>
        {content}
      </Button>
    )
  }

  if (href && external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {content}
      </a>
    )
  }

  if (href) {
    return (
      <Link href={href} className={className}>
        {content}
      </Link>
    )
  }

  return <div className={className}>{content}</div>
}

function InlineActionButton({
  label,
  onClick,
  href,
  disabled = false,
}: {
  label: string
  onClick?: () => void
  href?: string
  disabled?: boolean
}) {
  const className = `rounded-full px-4 py-2 text-xs font-normal transition-colors ${
    disabled
      ? 'cursor-not-allowed bg-surface-overlay text-text-muted opacity-60'
      : 'bg-surface-overlay text-text-primary hover:bg-brand-500/15 hover:text-brand-600'
  }`

  if (href && !disabled) {
    return (
      <a href={href} className={className}>
        {label}
      </a>
    )
  }

  return (
    <Button type="button" variant="ghost" onClick={onClick} disabled={disabled} className={className}>
      {label}
    </Button>
  )
}

function AccordionSection({
  title,
  iconName,
  summary,
  isOpen,
  onToggle,
  children,
}: {
  title: string
  iconName: IconName
  summary?: string
  isOpen: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border-subtle bg-surface-raised">
      <Button
        type="button"
        variant="ghost"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-4 px-4 py-4 text-left hover:bg-surface-overlay/50"
      >
        <div className="flex min-w-0 items-center gap-3">
          <Icon name={iconName} size={19} className="shrink-0 text-text-secondary" />
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-text-primary">{title}</h2>
            {summary && !isOpen && (
              <p className="mt-0.5 truncate text-xs font-normal text-text-secondary">{summary}</p>
            )}
          </div>
        </div>
        <Icon name={isOpen ? 'chevronUp' : 'chevronDown'} size={17} className="shrink-0 text-text-muted" />
      </Button>
      {isOpen && <div className="border-t border-border-subtle p-4">{children}</div>}
    </section>
  )
}

function StatusRow({
  label,
  value,
  subValue,
  iconName,
  onClick,
}: {
  label: string
  value: string
  subValue?: string
  iconName: IconName
  onClick?: () => void
}) {
  const content = (
    <>
      <div className="flex min-w-0 items-center gap-3">
        <Icon name={iconName} size={20} className="shrink-0 text-text-secondary" />
        <div className="min-w-0">
          <div className="text-xs font-normal text-text-muted">{label}</div>
          <div className="ui-nowrap mt-1 overflow-hidden text-ellipsis text-sm font-normal text-text-primary">{value}</div>
          {subValue && <div className="ui-nowrap mt-0.5 overflow-hidden text-ellipsis text-xs font-normal text-text-secondary">{subValue}</div>}
        </div>
      </div>
      {onClick && <Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />}
    </>
  )

  if (onClick) {
    return (
      <Button
        type="button"
        variant="ghost"
        onClick={onClick}
        className="flex w-full items-center justify-between gap-4 rounded-2xl border border-border-subtle bg-surface-raised px-4 py-4 text-left active:scale-[0.99]"
      >
        {content}
      </Button>
    )
  }

  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl border border-border-subtle bg-surface-raised px-4 py-4">
      {content}
    </div>
  )
}

function BasicInfoItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-base px-3 py-2.5">
      <div className="text-xs text-text-muted">{label}</div>
      <div className="mt-1 font-normal tabular-nums text-text-primary">{value}</div>
    </div>
  )
}

export default function MemberDetailPage({ params }: { params: { id: string } }) {
  const { data: session, status } = useSession()
  const router = useRouter()
  const memberId = params.id

  const [member, setMember] = useState<MemberDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copySuccess, setCopySuccess] = useState('')
  const [dietModalOpen, setDietModalOpen] = useState(false)
  const [dietSaving, setDietSaving] = useState(false)
  const [dietError, setDietError] = useState('')
  const [notificationModalOpen, setNotificationModalOpen] = useState(false)
  const [notificationSaving, setNotificationSaving] = useState(false)
  const [notificationError, setNotificationError] = useState('')
  const [materials, setMaterials] = useState<MemberMaterial[]>([])
  const [sharedMemos, setSharedMemos] = useState<MemberSharedMemo[]>([])
  const [sharedMemoBody, setSharedMemoBody] = useState('')
  const [sharedMemoSaving, setSharedMemoSaving] = useState(false)
  const [sharedMemoError, setSharedMemoError] = useState('')
  const [openSections, setOpenSections] = useState<Record<MemberSection, boolean>>({
    status: true,
    materials: false,
    karte: false,
    management: false,
    invite: false,
  })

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
        // Fetch member by ID directly
        const [memberRes, materialsRes, memosRes] = await Promise.all([
          fetch(`/api/admin/members/${memberId}`),
          fetch(`/api/admin/materials?memberId=${memberId}&limit=20`),
          fetch(`/api/admin/shared-memos?userId=${memberId}&limit=10`),
        ])
        if (!memberRes.ok) throw new Error('会員情報を取得できませんでした。画面を再読み込みしてください。')
        const memberJson = await memberRes.json()
        const m = memberJson.data
        if (!m) throw new Error('会員が見つかりません')
        setMember({ 
          id: m.id, 
          fullName: m.full_name, 
          email: m.email, 
          plan: m.plan,
          monthlyFee: m.monthly_fee,
          accessToken: m.access_token,
          memo: m.memo,
          createdAt: m.created_at,
          googleCalendarEmail: m.google_calendar_email,
          birthDate: m.birth_date || '',
          age: m.age ?? undefined,
          gender: m.gender || '',
          heightCm: m.height_cm || undefined,
          status: m.status,
          onlineReminderEnabled: m.online_reminder_enabled,
          pushNotificationEnabled: m.push_notification_enabled,
          pushSubscriptionCount: m.push_subscription_count || 0,
          dietSupportEnabled: m.diet_support_enabled === true,
          lifestyleSettings: m.lifestyle_settings || null,
          nextReservation: m.next_reservation || null,
          recentTrainingSessions: m.recent_training_sessions || [],
        })
        if (materialsRes.ok) {
          const materialsJson = await materialsRes.json()
          setMaterials(materialsJson.materials || [])
        } else {
          setMaterials([])
        }
        if (memosRes.ok) {
          const memosJson = await memosRes.json()
          setSharedMemos(memosJson.memos || [])
        } else {
          setSharedMemos([])
        }

      } catch (e: any) {
        setError(e.message || '読み込めませんでした。画面を再読み込みしてください。')
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [session, status, memberId, router])

  const formatYen = (value?: number) => {
    if (!value) return '未設定'
    return `${value.toLocaleString('ja-JP')}円`
  }

  const calculateAge = (birthDate?: string) => {
    if (!birthDate) return null
    const birth = new Date(`${birthDate}T00:00:00`)
    if (Number.isNaN(birth.getTime())) return null
    const today = new Date()
    let age = today.getFullYear() - birth.getFullYear()
    const birthdayPassed = today.getMonth() > birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() >= birth.getDate())
    if (!birthdayPassed) age -= 1
    return age >= 0 ? age : null
  }

  const formatPlanFee = (member: MemberDetail) => {
    if (!member.plan) return '未入会'
    const fee = formatYen(member.monthlyFee)
    if (fee === '未設定') return fee
    return isDietPlan(member.plan) && !isPersonalPlan(member.plan) ? fee : `${fee} / 月`
  }

  const hasDietSupport = (member: MemberDetail) => member.dietSupportEnabled || isDietPlan(member.plan)

  const statusLabel = (status?: string) => {
    if (status === 'active') return '在籍'
    if (status === 'suspended') return '休会'
    if (status === 'withdrawn') return '退会'
    return '未設定'
  }

  const statusClassName = (status?: string) => {
    if (status === 'active') return 'bg-brand-500/15 text-brand-600'
    if (status === 'suspended') return 'bg-yellow-500/15 text-yellow-700'
    if (status === 'withdrawn') return 'bg-surface-overlay text-text-muted'
    return 'bg-surface-overlay text-text-secondary'
  }

  const formatDateTime = (dateStr?: string | null) => {
    if (!dateStr) return '未設定'
    const date = new Date(dateStr)
    const month = date.getMonth() + 1
    const day = date.getDate()
    const weekday = ['日', '月', '火', '水', '木', '金', '土'][date.getDay()]
    const time = date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', hour12: false })
    return `${month}/${day}(${weekday}) ${time}`
  }

  const formatDateOnly = (dateStr?: string | null) => {
    if (!dateStr) return '未設定'
    const date = new Date(`${dateStr}T00:00:00`)
    const month = date.getMonth() + 1
    const day = date.getDate()
    const weekday = ['日', '月', '火', '水', '木', '金', '土'][date.getDay()]
    return `${month}/${day}(${weekday})`
  }

  const materialTypeLabel = (type: MemberMaterial['materialType']) => {
    if (type === 'pdf') return 'PDF'
    if (type === 'image') return '画像'
    if (type === 'video') return '動画'
    return 'リンク'
  }

  const toggleSection = (section: MemberSection) => {
    setOpenSections(prev => ({ ...prev, [section]: !prev[section] }))
  }

  const saveSharedMemo = async () => {
    const body = sharedMemoBody.trim()
    if (!body) return
    setSharedMemoSaving(true)
    setSharedMemoError('')
    try {
      const res = await fetch('/api/admin/shared-memos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: memberId, body, isPublished: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || '共有メモを保存できませんでした')
      setSharedMemos(prev => data.memo ? [data.memo, ...prev] : prev)
      setSharedMemoBody('')
    } catch (e: any) {
      setSharedMemoError(e.message || '共有メモを保存できませんでした')
    } finally {
      setSharedMemoSaving(false)
    }
  }

  const notificationLabel = (member?: MemberDetail | null) => {
    if (!member?.pushNotificationEnabled) return 'OFF'
    if ((member.pushSubscriptionCount || 0) > 0) return '受信可能'
    return '端末設定待ち'
  }

  const notificationSubValue = (member?: MemberDetail | null) => {
    if (!member?.pushNotificationEnabled) return '管理者側OFF'
    if ((member.pushSubscriptionCount || 0) > 0) return '端末登録済み'
    return 'スマホ側の許可が必要'
  }

  const saveNotificationSetting = async (enabled: boolean) => {
    if (!member) return
    setNotificationSaving(true)
    setNotificationError('')

    try {
      const res = await fetch('/api/admin/members', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId,
          pushNotificationEnabled: enabled,
        }),
      })

      if (!res.ok) throw new Error('アプリ通知を更新できませんでした')

      setMember(prev => prev ? {
        ...prev,
        pushNotificationEnabled: enabled,
      } : prev)
      setNotificationModalOpen(false)
    } catch (e: any) {
      setNotificationError(e.message || '更新に失敗しました')
    } finally {
      setNotificationSaving(false)
    }
  }

  const saveDietSupport = async (enabled: boolean) => {
    if (!member) return
    setDietSaving(true)
    setDietError('')

    const currentSettings = member.lifestyleSettings || DEFAULT_LIFESTYLE_SETTINGS
    const nextVisibleTabs = {
      ...(currentSettings.visible_tabs || DEFAULT_LIFESTYLE_SETTINGS.visible_tabs),
      input: enabled,
      analyze: enabled,
      progress: enabled,
    }
    const nextVisibleItems = {
      ...(currentSettings.visible_items || DEFAULT_LIFESTYLE_SETTINGS.visible_items),
      steps: enabled,
      sleep: enabled,
      water: enabled,
      alcohol: enabled,
      workout: enabled,
    }

    try {
      const res = await fetch('/api/lifestyle/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: memberId,
          visibleItems: nextVisibleItems,
          visibleTabs: nextVisibleTabs,
          quit_goals: currentSettings.quit_goals || [],
          habit_targets: currentSettings.habit_targets || {},
        }),
      })

      if (!res.ok) throw new Error('ダイエットサポートを更新できませんでした')

      setMember(prev => prev ? {
        ...prev,
        dietSupportEnabled: enabled,
        lifestyleSettings: {
          ...currentSettings,
          visible_items: nextVisibleItems,
          visible_tabs: nextVisibleTabs,
        },
      } : prev)
      setDietModalOpen(false)
    } catch (e: any) {
      setDietError(e.message || '更新に失敗しました')
    } finally {
      setDietSaving(false)
    }
  }

  if (status === 'loading' || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-text-secondary font-normal tracking-widest uppercase">読み込み中...</div>
    )
  }

  if (error || !member) {
    return (
      <div className="min-h-screen flex items-center justify-center text-red-600 font-normal tracking-widest uppercase">{error || '会員が見つかりません'}</div>
    )
  }

  return (
    <div className="min-h-screen bg-surface-base pt-4 pb-12">
      <div className="mx-auto max-w-lg px-4 sm:px-6">
        <section className="mb-7">
          <div className="relative flex items-start justify-center">
            <h1 className="ui-nowrap max-w-[calc(100%-5rem)] overflow-hidden text-ellipsis text-center text-3xl font-normal tracking-tight text-text-primary">
              {member.fullName}
            </h1>
            <span className={`ui-nowrap absolute right-0 top-1 shrink-0 rounded-full px-3 py-1 text-xs font-normal ${statusClassName(member.status)}`}>
              {statusLabel(member.status)}
            </span>
          </div>

          <div className="mt-5 rounded-2xl border border-border-subtle bg-surface-raised p-5">
            <div className="flex items-end justify-between gap-4">
              <div>
                <div className="text-xs font-normal text-text-muted">契約</div>
                <div className="ui-nowrap mt-2 max-w-[13rem] overflow-hidden text-ellipsis text-xl font-semibold leading-tight text-text-primary">
                  {member.plan || '未設定'}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-xs font-normal text-text-muted">料金</div>
                <div className="mt-2 whitespace-nowrap text-sm font-semibold text-text-primary">
                  {formatPlanFee(member)}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-2xl border border-border-subtle bg-surface-raised p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-text-primary">基本情報</h2>
              <Link href={`/admin/members/${memberId}/edit`} className="rounded-full bg-brand-500/15 px-3 py-1.5 text-xs font-normal text-brand-600">編集</Link>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <BasicInfoItem label="誕生日" value={member.birthDate || '未登録'} />
              <BasicInfoItem label="年齢" value={member.age !== undefined && member.age !== null ? `${member.age}歳` : (calculateAge(member.birthDate) !== null ? `${calculateAge(member.birthDate)}歳` : '未登録')} />
              <BasicInfoItem label="性別" value={member.gender === 'male' ? '男性' : member.gender === 'female' ? '女性' : member.gender || '未登録'} />
              <BasicInfoItem label="身長" value={member.heightCm ? `${member.heightCm}cm` : '未登録'} />
            </div>
          </div>
        </section>

        <div className="space-y-3">
          <AccordionSection
            title="状態"
            iconName="userCircle"
            summary={`${hasDietSupport(member) ? 'ダイエット利用中' : 'ダイエットなし'} / 通知 ${notificationLabel(member)}`}
            isOpen={openSections.status}
            onToggle={() => toggleSection('status')}
          >
            <div className="space-y-3">
              <StatusRow
                label="パーソナル"
                value={isPersonalPlan(member.plan) ? '利用中' : '利用なし'}
                subValue={isPersonalPlan(member.plan) ? `${member.plan} / ${getPlanBillingLabel(member.plan)}` : '未契約'}
                iconName="user"
              />
              <StatusRow
                label="ダイエットサポート"
                value={hasDietSupport(member) ? '利用中' : '利用なし'}
                subValue={hasDietSupport(member) ? '3ヶ月 / 払い切り' : '会員画面は予約中心'}
                iconName="heart"
                onClick={() => {
                  setDietError('')
                  setDietModalOpen(true)
                }}
              />
              <StatusRow
                label="アプリ通知"
                value={notificationLabel(member)}
                subValue={notificationSubValue(member)}
                iconName="bell"
                onClick={() => {
                  setNotificationError('')
                  setNotificationModalOpen(true)
                }}
              />
              <StatusRow
                label="次回予約"
                value={member.nextReservation ? (member.nextReservation.title || '予約') : '未定'}
                subValue={member.nextReservation ? formatDateTime(member.nextReservation.start_time) : undefined}
                iconName="calendar"
              />
            </div>
          </AccordionSection>

          <AccordionSection
            title="閲覧資料"
            iconName="documentText"
            summary={(materials.length || sharedMemos.length) ? `資料${materials.length}件 / メモ${sharedMemos.length}件` : '未設定'}
            isOpen={openSections.materials}
            onToggle={() => toggleSection('materials')}
          >
            <div className="space-y-3">
              <div className="rounded-2xl border border-border-subtle bg-surface-base p-3">
                <p className="text-xs font-normal text-text-muted">共有メモ</p>
                <textarea
                  value={sharedMemoBody}
                  onChange={event => setSharedMemoBody(event.target.value)}
                  rows={3}
                  placeholder="会員に共有するメモ"
                  className="mt-2 w-full rounded-xl border border-border-subtle bg-surface-raised px-3 py-2 text-sm font-normal text-text-primary placeholder:text-text-muted"
                />
                <div className="mt-2 flex items-center justify-between gap-3">
                  <p className="min-w-0 text-xs font-normal text-text-muted">会員の資料タブに表示されます</p>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={sharedMemoSaving}
                    disabled={!sharedMemoBody.trim()}
                    onClick={saveSharedMemo}
                    className="shrink-0 rounded-full"
                  >
                    追加
                  </Button>
                </div>
                {sharedMemoError && <p className="mt-2 text-xs font-normal text-red-700">{sharedMemoError}</p>}
              </div>

              {sharedMemos.length > 0 && (
                <div className="space-y-2">
                  {sharedMemos.map(memo => (
                    <div key={memo.id} className="rounded-xl bg-surface-base px-4 py-3">
                      <p className="whitespace-pre-wrap text-sm font-normal leading-relaxed text-text-primary">{memo.body}</p>
                    </div>
                  ))}
                </div>
              )}

              {materials.length > 0 ? (
                materials.map(material => (
                  <a
                    key={material.id}
                    href={material.openUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-4 rounded-xl bg-surface-base px-4 py-3 active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-normal text-text-primary">{material.title}</div>
                      <div className="mt-0.5 text-xs font-normal text-text-secondary">{materialTypeLabel(material.materialType)}</div>
                    </div>
                    <Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />
                  </a>
                ))
              ) : (
                <div className="rounded-xl bg-surface-base px-4 py-4 text-sm font-normal text-text-secondary">
                  この会員に表示中の資料はありません
                </div>
              )}
              <Link
                href={`/admin/materials?targetUserId=${memberId}&targetUserName=${encodeURIComponent(member.fullName)}`}
                className="block rounded-full bg-brand-500/15 px-4 py-3 text-center text-xs font-normal text-brand-600"
              >
                この会員に資料を追加
              </Link>
            </div>
          </AccordionSection>

          <AccordionSection
            title="カルテ"
            iconName="clipboardList"
            summary={(member.recentTrainingSessions || []).length ? `${member.recentTrainingSessions?.length}件` : '未登録'}
            isOpen={openSections.karte}
            onToggle={() => toggleSection('karte')}
          >
            <div className="space-y-3">
              {(member.recentTrainingSessions || []).length > 0 ? (
                member.recentTrainingSessions!.map(session => (
                  <Link
                    key={session.id}
                    href={`/admin/karte/${session.id}?back=${encodeURIComponent(`/admin/members/${memberId}`)}`}
                    className="flex items-center justify-between gap-4 rounded-xl bg-surface-base px-4 py-3 active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-normal text-text-primary">{formatDateOnly(session.sessionDate)}</div>
                      <div className="mt-0.5 text-xs font-normal text-text-secondary">
                        {session.trainerName || '担当未設定'} ・ {session.exerciseCount || 0}種目
                      </div>
                    </div>
                    <Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />
                  </Link>
                ))
              ) : (
                <div className="rounded-xl bg-surface-base px-4 py-4 text-sm font-normal text-text-secondary">
                  まだカルテがありません
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Link
                  href={`/admin/karte/new?userId=${memberId}&back=${encodeURIComponent(`/admin/members/${memberId}`)}`}
                  className="rounded-full bg-brand-500/15 px-4 py-3 text-center text-xs font-normal text-brand-600"
                >
                  カルテを書く
                </Link>
                <Link
                  href={`/admin/members/${memberId}/karte`}
                  className="rounded-full bg-surface-overlay px-4 py-3 text-center text-xs font-normal text-text-primary"
                >
                  すべて見る
                </Link>
              </div>
            </div>
          </AccordionSection>

          <AccordionSection
            title="管理"
            iconName="settings"
            summary="基本情報・月額プラン"
            isOpen={openSections.management}
            onToggle={() => toggleSection('management')}
          >
            <div className="space-y-3">
              <MemberActionRow
                href={`/admin/members/${memberId}/edit`}
                label="基本情報・契約"
                iconName="pencil"
              />
              <MemberActionRow
                href={`/admin/members/${memberId}/history`}
                label="月額プラン"
                iconName="clipboardList"
              />
            </div>
          </AccordionSection>

          <AccordionSection
            title="招待URL"
            iconName="share"
            summary={member.accessToken ? '発行済み' : '未発行'}
            isOpen={openSections.invite}
            onToggle={() => toggleSection('invite')}
          >
            <div className="space-y-3">
              {member.accessToken ? (
                <MemberActionRow
                  href={`/client/${member.accessToken}?from=admin`}
                  label="会員画面を確認"
                  iconName="eye"
                  external
                />
              ) : (
                <MemberActionRow label="会員画面なし" iconName="linkSlash" disabled />
              )}

              <div className="rounded-2xl border border-border-subtle bg-surface-base p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Icon name="copy" size={18} className="shrink-0 text-text-secondary" />
                    <span className="text-sm font-normal text-text-primary">会員ページURL</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <InlineActionButton
                      label={copySuccess || 'コピー'}
                      disabled={!member.accessToken}
                      onClick={() => {
                        const url = `${window.location.origin}/client/${member.accessToken}`
                        navigator.clipboard.writeText(url)
                        setCopySuccess('コピー完了')
                        setTimeout(() => setCopySuccess(''), 2000)
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </AccordionSection>
        </div>
      </div>

      {dietModalOpen && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 p-4">
          <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-border-subtle bg-surface-raised p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold text-text-primary">ダイエットサポート</h2>
                <p className="mt-1 text-sm font-normal text-text-secondary">会員画面の表示を変更します</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setDietModalOpen(false)}
                className="h-10 w-10 shrink-0 rounded-full bg-surface-overlay p-0 text-text-secondary"
                aria-label="閉じる"
              >
                <Icon name="close" size={18} />
              </Button>
            </div>

            <div className="mt-5 space-y-3">
              <Button
                type="button"
                variant="ghost"
                disabled={dietSaving}
                onClick={() => saveDietSupport(true)}
                className={`flex w-full items-center justify-between rounded-2xl border px-4 py-4 text-left ${
                  member.dietSupportEnabled
                    ? 'border-brand-500/50 bg-brand-500/15 text-text-primary'
                    : 'border-border-subtle bg-surface-base text-text-primary'
                }`}
              >
                <span className="text-sm font-normal">利用する</span>
                {member.dietSupportEnabled && <Icon name="check" size={18} className="text-brand-600" />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={dietSaving}
                onClick={() => saveDietSupport(false)}
                className={`flex w-full items-center justify-between rounded-2xl border px-4 py-4 text-left ${
                  !member.dietSupportEnabled
                    ? 'border-brand-500/50 bg-brand-500/15 text-text-primary'
                    : 'border-border-subtle bg-surface-base text-text-primary'
                }`}
              >
                <span className="text-sm font-normal">利用しない</span>
                {!member.dietSupportEnabled && <Icon name="check" size={18} className="text-brand-600" />}
              </Button>
            </div>

            {dietError && <p className="mt-4 text-sm font-normal text-red-600">{dietError}</p>}
          </div>
        </div>
      )}

      {notificationModalOpen && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 p-4">
          <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-border-subtle bg-surface-raised p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold text-text-primary">アプリ通知</h2>
                <p className="mt-1 text-sm font-normal text-text-secondary">{notificationLabel(member)}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setNotificationModalOpen(false)}
                className="h-10 w-10 shrink-0 rounded-full bg-surface-overlay p-0 text-text-secondary"
                aria-label="閉じる"
              >
                <Icon name="close" size={18} />
              </Button>
            </div>

            <div className="mt-5 rounded-2xl bg-surface-base p-4">
              <div className="flex flex-wrap gap-2">
                {['予約確定', '変更', 'キャンセル', 'リマインダー'].map(item => (
                  <span key={item} className="rounded-full bg-surface-overlay px-3 py-1 text-xs font-normal text-text-primary">
                    {item}
                  </span>
                ))}
              </div>
              <p className="mt-3 text-xs font-normal text-text-secondary">
                {notificationSubValue(member)}
              </p>
            </div>

            <div className="mt-5 space-y-3">
              <Button
                type="button"
                variant="ghost"
                disabled={notificationSaving}
                onClick={() => saveNotificationSetting(true)}
                className={`flex w-full items-center justify-between rounded-2xl border px-4 py-4 text-left ${
                  member.pushNotificationEnabled
                    ? 'border-brand-500/50 bg-brand-500/15 text-text-primary'
                    : 'border-border-subtle bg-surface-base text-text-primary'
                }`}
              >
                <span className="text-sm font-normal">ON</span>
                {member.pushNotificationEnabled && <Icon name="check" size={18} className="text-brand-600" />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={notificationSaving}
                onClick={() => saveNotificationSetting(false)}
                className={`flex w-full items-center justify-between rounded-2xl border px-4 py-4 text-left ${
                  !member.pushNotificationEnabled
                    ? 'border-brand-500/50 bg-brand-500/15 text-text-primary'
                    : 'border-border-subtle bg-surface-base text-text-primary'
                }`}
              >
                <span className="text-sm font-normal">OFF</span>
                {!member.pushNotificationEnabled && <Icon name="check" size={18} className="text-brand-600" />}
              </Button>
            </div>

            {notificationError && <p className="mt-4 text-sm font-normal text-red-600">{notificationError}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
