'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import Icon from '@/components/ui/icons'
import { useMemberSave } from './useMemberSave'
import Button from '@/components/ui/Button'
import Link from 'next/link'
import TrialDateField, { useTrial } from './TrialDateField'

type Choice = { label: string; value: string }
type CounselingData = Record<string, string | string[]>
type TrialReceipt = { receipt: string; name: string; date: string }

const sourceLabels: Record<string, string> = {
  ads: 'Google広告', maps: 'Googleマップ', googleOrganic: 'Google（経路不明）', search: '検索',
  direct: '直接', referral: '紹介', other: 'その他', unknown: '不明',
}

const tabs = [
  '基本情報',
  '目的・悩み・目標',
  '生活・食事・運動',
  '過去経験・ダイエット詳細',
  '健康確認・提案メモ',
  '会話メモ',
]

const choices: Record<string, Choice[]> = {
  gender: [
    { label: '男性', value: 'male' },
    { label: '女性', value: 'female' },
    { label: 'その他', value: 'other' },
    { label: '回答しない', value: 'no_answer' },
  ],
  route: ['Google検索', 'Googleマップ', 'Instagram', '紹介', 'チラシ', '通りがかり', 'ホームページ', 'その他'].map(v => ({ label: v, value: v })),
  gymReason: ['通いやすさ', '料金', '口コミ・評判', '紹介', '予約の取りやすさ', '初心者でも安心', 'その他'].map(v => ({ label: v, value: v })),
  purposes: ['ダイエット', '体を引き締めたい', '筋力アップ', '体力をつけたい', '姿勢改善', '肩こり・腰痛改善', '健康診断の数値改善', '運動習慣をつけたい', '産後の体型戻し', 'その他'].map(v => ({ label: v, value: v })),
  mainPurpose: ['ダイエット', '引き締め', '筋力アップ', '体力向上', '姿勢改善', '痛み・不調改善', '健康改善', '運動習慣', 'その他'].map(v => ({ label: v, value: v })),
  bodyParts: ['お腹', '二の腕', '背中', 'お尻', '太もも', 'ふくらはぎ', '顔まわり', '全体的に', '特になし'].map(v => ({ label: v, value: v })),
  dailyActivity: [
    { label: 'ほとんど座っている', value: '1.2' },
    { label: '座り仕事が多いが、多少歩く', value: '1.375' },
    { label: '立ち仕事・歩くことが多い', value: '1.55' },
    { label: '体をよく動かす仕事をしている', value: '1.725' },
  ],
  exerciseHabit: ['ほとんど運動していない', '月に数回程度', '週1回程度', '週2〜3回', '週4回以上'].map(v => ({ label: v, value: v })),
  eatingPatterns: ['朝食を抜くことが多い', '昼食が不規則', '夕食が遅い', '間食が多い', '甘いものが多い', '外食が多い', 'コンビニ・惣菜が多い', 'お酒が多い', '炭水化物を抜きがち', '食事量にムラがある', '早食い', '夜に食べすぎる', '特に問題は感じていない'].map(v => ({ label: v, value: v })),
  sleep: ['5時間未満', '5〜6時間', '6〜7時間', '7時間以上'].map(v => ({ label: v, value: v })),
  water: ['500ml未満', '500ml〜1L', '1〜1.5L', '1.5L以上'].map(v => ({ label: v, value: v })),
  alcohol: ['飲まない', '月に数回', '週1〜2回', '週3〜4回', 'ほぼ毎日'].map(v => ({ label: v, value: v })),
  smoking: ['なし', 'あり', '過去に吸っていた'].map(v => ({ label: v, value: v })),
  stress: ['少ない', '普通', '多い', 'かなり多い'].map(v => ({ label: v, value: v })),
  exerciseExperience: ['学生時代の部活', 'スポーツ経験あり', 'ジム経験あり', 'パーソナルジム経験あり', '自宅トレーニング', 'ランニング・ウォーキング', 'ほとんどなし', 'その他'].map(v => ({ label: v, value: v })),
  dietExperience: ['糖質制限', 'カロリー制限', 'ファスティング', '置き換え', 'ランニング', 'ジム通い', 'パーソナルジム', '食事記録', '自己流', '特になし'].map(v => ({ label: v, value: v })),
  failedReasons: ['食事制限がきつかった', '運動がきつかった', '時間がなかった', '効果を感じなかった', '一人だと続かなかった', '仕事が忙しかった', '体調を崩した', 'リバウンドした', 'モチベーションが続かなかった', 'その他'].map(v => ({ label: v, value: v })),
  dietMotivation: ['まずは無理なく始めたい', 'できる範囲で頑張りたい', 'しっかり変えたい', '短期間で結果を出したい'].map(v => ({ label: v, value: v })),
  weightGainTriggers: ['運動量が減った', '食事量が増えた', '外食が増えた', '仕事が忙しくなった', 'ストレス', '睡眠不足', '出産', '年齢とともに', '在宅勤務', 'お酒が増えた', '特に思い当たらない'].map(v => ({ label: v, value: v })),
  overeatingTiming: ['朝', '昼', '夜', '仕事後', '休日', 'ストレス時', '疲れている時', '飲酒時', '生理前', '特になし'].map(v => ({ label: v, value: v })),
  hardToReduce: ['ご飯・パン・麺', '甘いもの', 'お菓子', 'お酒', '揚げ物', '外食', '夜食', 'ジュース・カフェラテ', '特になし'].map(v => ({ label: v, value: v })),
  foodSupport: ['しっかり管理してほしい', '無理のない範囲でアドバイスがほしい', '厳しい制限は不安', '食事制限はできるだけしたくない', 'まずは簡単なことから始めたい'].map(v => ({ label: v, value: v })),
  weighIn: ['毎日できる', '週に数回ならできる', 'あまり測りたくない', '相談して決めたい'].map(v => ({ label: v, value: v })),
  symptoms: ['首こり', '肩こり', '腰痛', '膝痛', '股関節痛', '足首痛', '頭痛', '疲れやすい', 'むくみ', '冷え', '睡眠の悩み', 'しびれ', 'めまい', '動悸', '特になし'].map(v => ({ label: v, value: v })),
  cautions: ['医療機関に通院中', '常用薬あり', '医師から運動制限あり', '大きな怪我・手術歴あり', '妊娠中・産後', '高血圧', '糖尿病', '脂質異常症', '腰椎・頸椎の問題', '膝・股関節の問題', 'その他', '特になし'].map(v => ({ label: v, value: v })),
  checkupFlags: ['血圧', '血糖値', 'HbA1c', '中性脂肪', 'LDLコレステロール', 'HDLコレステロール', '肝機能', '腎機能', '尿酸値', '貧血', '特になし', 'わからない'].map(v => ({ label: v, value: v })),
  improvementPriorities: ['運動習慣', '食事リズム', 'たんぱく質不足', '間食', '飲酒', '睡眠', '活動量', '姿勢・痛み', '筋力不足', 'ストレス', 'その他'].map(v => ({ label: v, value: v })),
  suggestedPlan: ['週1回プラン', '週2回プラン', 'ダイエットコース', 'メンテナンスコース', 'まず体験のみ', '要検討', 'その他'].map(v => ({ label: v, value: v })),
  contractChance: ['高い', '普通', '低い', '保留', '失注'].map(v => ({ label: v, value: v })),
  nextActions: ['入会手続き', '体験トレーニング', 'プラン説明', '料金案内', '後日連絡', '医師確認後', 'その他'].map(v => ({ label: v, value: v })),
}

const emptyCounseling: CounselingData = {
  furigana: '',
  weightKg: '',
  job: '',
  route: '',
  gymReason: '',
  basicMemo: '',
  purposes: [],
  mainPurpose: '',
  startReason: '',
  changeGoal: '',
  currentConcern: '',
  goalDeadline: '',
  expectation: '',
  bodyParts: [],
  goalMemo: '',
  dailyActivity: '',
  exerciseHabit: '',
  eatingPatterns: [],
  sleep: '',
  water: '',
  alcohol: '',
  smoking: '',
  stress: '',
  lifestyleMemo: '',
  exerciseExperience: [],
  dietExperience: [],
  failedReasons: [],
  dislikedMethods: '',
  dietMotivation: '',
  targetLossKg: '',
  targetDeadline: '',
  weightGainTriggers: [],
  overeatingTiming: [],
  hardToReduce: [],
  foodSupport: '',
  weighIn: '',
  dietDetailMemo: '',
  symptoms: [],
  cautions: [],
  checkupFlags: [],
  medicalMemo: '',
  trainerFinding: '',
  improvementPriorities: [],
  suggestedPlan: '',
  contractChance: '',
  nextActions: [],
  nextActionMemo: '',
}

function calculateAge(birthDate: string) {
  if (!birthDate) return null
  const birth = new Date(`${birthDate}T00:00:00`)
  if (Number.isNaN(birth.getTime())) return null
  const today = new Date()
  let age = today.getFullYear() - birth.getFullYear()
  if (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age -= 1
  return age >= 0 ? age : null
}

export default function EditMemberPage() {
  const params = useParams()
  const memberId = params.id as string
  return <MemberEditor key={memberId} memberId={memberId} />
}

function MemberEditor({ memberId }: { memberId: string }) {
  const { data: session, status } = useSession()
  const router = useRouter()
  const isAdmin = status === 'authenticated' && session?.user?.role === 'ADMIN'
  const [activeTab, setActiveTab] = useState(-1)
  const [fetchLoading, setFetchLoading] = useState(true)
  const [error, setError] = useState('')
  const [planRegistered, setPlanRegistered] = useState(false)
  const [dateSaving, setDateSaving] = useState(false)
  const [receiptSaving, setReceiptSaving] = useState(false)
  const pageTopRef = useRef<HTMLDivElement>(null)
  const [stores, setStores] = useState<{ id: string, name: string }[]>([])

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    storeId: '',
    sharedCalendarStoreIds: [] as string[],
    plan: '',
    monthlyFee: '',
    registrationDate: '',
    memo: '',
    onlineReminderEnabled: false,
    pushNotificationEnabled: false,
    birthDate: '',
    age: '',
    gender: '',
    heightCm: '',
    activityLevel: '',
  })

  const [settings, setSettings] = useState({
    visible_items: { steps: false, sleep: false, water: false, alcohol: false, workout: false },
    visible_tabs: { input: false, analyze: false, progress: false },
    quit_goals: [] as unknown[],
    habit_targets: {} as Record<string, unknown>,
  })
  const trial = useTrial(session?.user?.role === 'ADMIN' ? formData.storeId : '', memberId)
  const [counseling, setCounseling] = useState<CounselingData>(emptyCounseling)

  useEffect(() => {
    if (status === 'loading') return
    if (status === 'unauthenticated') {
      router.push('/login')
      return
    }
    if (status === 'authenticated' && session?.user?.role !== 'ADMIN') {
      router.push('/dashboard')
    }
  }, [status, session, router])

  useEffect(() => {
    if (!isAdmin) return
    // A superseded initial read must not trigger an automatic profile save.
    const controller = new AbortController()
    const { signal } = controller
    const fetchMember = async () => {
      try {
        const [memberRes, settingsRes] = await Promise.all([
          fetch(`/api/admin/members/${memberId}`, { signal }),
          fetch(`/api/lifestyle/settings?userId=${memberId}`, { signal }),
        ])

        if (!memberRes.ok || !settingsRes.ok) throw new Error('Member profile unavailable')
        const [result, { data }] = await Promise.all([memberRes.json(), settingsRes.json()])
        if (signal.aborted) return
        const member = result.data || result
        if (member.id !== memberId || !member.store_id || !data) throw new Error('Incomplete member profile')
        setPlanRegistered(!!member.nextPlanStart || !!member.planUnavailable)
        setFormData({
          fullName: member.full_name || '',
          email: member.email || '',
          storeId: member.store_id || '',
          sharedCalendarStoreIds: Array.isArray(member.shared_calendar_store_ids) ? member.shared_calendar_store_ids : [],
          plan: member.plan || '',
          monthlyFee: member.monthly_fee ? member.monthly_fee.toString() : '',
          registrationDate: member.created_at ? member.created_at.split('T')[0] : '',
          memo: member.memo || '',
          onlineReminderEnabled: member.online_reminder_enabled || false,
          pushNotificationEnabled: member.push_notification_enabled || false,
          birthDate: member.birth_date || '',
          age: member.age !== null && member.age !== undefined ? member.age.toString() : '',
          gender: member.gender || '',
          heightCm: member.height_cm ? member.height_cm.toString() : '',
          activityLevel: member.activity_level ? member.activity_level.toString() : '',
        })
        setSettings({
          visible_items: data.visible_items || { steps: false, sleep: false, water: false, alcohol: false, workout: false },
          visible_tabs: data.visible_tabs || { input: false, analyze: false, progress: false },
          quit_goals: data.quit_goals || [],
          habit_targets: data.habit_targets || {},
        })
        setCounseling({ ...emptyCounseling, ...data.habit_targets?.counseling_profile })
      } catch (error) {
        if (signal.aborted) return
        console.error('Failed to fetch:', error)
        setError('情報を取得できませんでした。画面を再読み込みしてください。')
      } finally {
        if (!signal.aborted) setFetchLoading(false)
      }
    }

    fetchMember()
    return () => controller.abort()
  }, [isAdmin, memberId])

  useEffect(() => {
    if (!isAdmin) return
    const fetchStores = async () => {
      try {
        const response = await fetch('/api/admin/stores')
        if (response.ok) {
          const result = await response.json()
          const data = result.data || result
          setStores(data.stores || [])
        }
      } catch (error) {
        console.error('Failed to fetch stores:', error)
      }
    }
    fetchStores()
  }, [isAdmin])

  const draft = useMemo(() => {
    if (!isAdmin || fetchLoading || error) return null
    const { plan, monthlyFee, ...profile } = formData
    return {
      member: { memberId, ...profile },
      settings: JSON.stringify({
        userId: memberId,
        visibleItems: settings.visible_items,
        visibleTabs: settings.visible_tabs,
        quit_goals: settings.quit_goals,
        habit_targets: { ...settings.habit_targets, counseling_profile: counseling },
      }),
    }
  }, [counseling, error, fetchLoading, formData, isAdmin, memberId, settings])
  const { status: saveStatus, save } = useMemberSave(draft, dateSaving || receiptSaving)
  const isUncontracted = !planRegistered && (!formData.plan || formData.plan === '未契約')
  const isTrialVisit = isUncontracted && !!trial.data
  const firstTab = isTrialVisit ? 1 : 0

  const isDietSelected = Array.isArray(counseling.purposes) && counseling.purposes.includes('ダイエット')

  const summaryText = useMemo(() => {
    const name = formData.fullName || 'お客様'
    const mainPurpose = counseling.mainPurpose || '目的未設定'
    const lifestyle = listText(counseling.eatingPatterns) || '生活課題は未入力'
    const failed = listText(counseling.failedReasons) || '過去の挫折理由は未入力'
    const cautions = listText(counseling.cautions) || '健康上の注意点は未入力'
    const priority = listText(counseling.improvementPriorities) || '優先改善ポイントは未入力'
    const plan = counseling.suggestedPlan || '提案プラン未設定'
    return `${name}様は、${mainPurpose}を主目的として来店。現在は${lifestyle}が課題。過去の継続課題は${failed}。健康面では${cautions}に注意。まずは${plan}を軸に、${priority}から改善する方針。`
  }, [formData.fullName, counseling])

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target
    const val = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value
    setFormData(prev => {
      const newData = { ...prev, [name]: val }
      if (name === 'birthDate' && value) {
        const age = calculateAge(value)
        if (age !== null) newData.age = String(age)
      }
      return newData
    })
  }

  const updateCounseling = (name: string, value: string | string[]) => {
    setCounseling(prev => ({ ...prev, [name]: value }))
  }

  const toggleCounseling = (name: string, value: string) => {
    setCounseling(prev => {
      const current = Array.isArray(prev[name]) ? prev[name] as string[] : []
      const next = current.includes(value) ? current.filter(item => item !== value) : [...current, value]
      return { ...prev, [name]: next }
    })
  }

  const selectTab = (next: number) => {
    setActiveTab(next)
    window.requestAnimationFrame(() => pageTopRef.current?.scrollIntoView({ block: 'start' }))
  }

  if (fetchLoading || !isAdmin) return <p className="p-6 text-center text-sm">会員情報を読み込み中…</p>
  if (error) return <p role="alert" className="p-6 text-center text-sm text-red-700">{error}</p>

  const group = 'overflow-hidden rounded-2xl border border-border-subtle bg-surface-raised px-4 divide-y divide-border-subtle'
  const row = `flex w-full ${isTrialVisit ? 'min-h-11' : 'min-h-12'} items-center justify-between gap-2 py-2 text-left text-base text-text-primary`
  const label = 'mb-1.5 ml-2 text-sm font-semibold text-text-secondary'
  const arrow = <Icon name="chevronRight" size={17} className="shrink-0 text-text-muted" />
  return (
    <div ref={pageTopRef} className={`mx-auto max-w-2xl scroll-mt-16 px-4 pb-10 text-text-primary ${isTrialVisit ? '' : 'pt-3'}`}>
      <div className={`flex min-h-10 items-center justify-between gap-2 ${isTrialVisit ? 'mb-2' : 'mb-3'}`}>
        {activeTab >= 0 && (
          <button type="button" className="flex min-h-11 items-center gap-1 text-base text-brand-600" onClick={() => selectTab(-1)}>
            <Icon name="chevronLeft" size={18} />一覧へ
          </button>
        )}
        <h2 className="min-w-0 break-words text-lg font-semibold">
          {isTrialVisit && activeTab === -1 ? (
            <button type="button" className="flex min-h-11 items-center gap-2 text-left" onClick={() => selectTab(0)}
              aria-label={`${formData.fullName}の基本情報`}>
              {formData.fullName}<Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />
            </button>
          ) : formData.fullName}
        </h2>
        <span role="status" className="shrink-0 text-xs text-text-secondary">
          {saveStatus === 'saving' ? '保存中…' : saveStatus === 'saved' ? '自動保存済み' : ''}
        </span>
      </div>
      {saveStatus === 'error' && (
        <div role="alert" className="sticky top-14 z-10 mb-3 flex items-center justify-between gap-2 rounded-xl bg-red-50 px-3 text-sm text-red-700">
          保存できませんでした
          <button type="button" className="min-h-11 font-semibold" onClick={() => void save()}>再試行</button>
        </div>
      )}
      <form onSubmit={e => e.preventDefault()}>
        <div hidden={activeTab !== -1} className={isTrialVisit ? 'space-y-3' : 'space-y-4'}>
            <TrialDateField key={`${memberId}:${formData.storeId}`} memberId={memberId} storeId={formData.storeId}
              details={trial} onSaving={setDateSaving} />
            <section>
              <h3 className={label}>カウンセリング</h3>
              <div role="group" aria-label="カウンセリング" className={group}>
                {tabs.slice(firstTab).map((tab, index) => (
                  <button key={tab} type="button" aria-label={tab} className={row} onClick={() => selectTab(index + firstTab)}>
                    <span className="min-w-0 whitespace-normal break-words [word-break:normal]">
                      <span aria-hidden="true" className="mr-3 tabular-nums text-text-secondary">{index + 1}</span>{tab}
                    </span>
                    {arrow}
                  </button>
                ))}
              </div>
            </section>
            <section>
              <h3 className={label}>マーケティング</h3>
              <div role="group" aria-label="マーケティング" className={group}>
                <div className="flex min-h-12 items-center justify-between gap-2 text-base">
                  <span>申込経路</span>
                  <span className="text-text-secondary">{trial.data?.source ? sourceLabels[trial.data.source] ?? '不明' : '—'}</span>
                </div>
                {([['route', '何で知りましたか？'], ['gymReason', 'うちを選んだ理由は？']] as const).map(([name, question]) => {
                  const answer = valueOf(counseling[name])
                  return (
                    <div key={name} className="py-2">
                      <label className="flex min-h-9 flex-wrap items-center justify-between gap-x-2 text-base">
                        <span>{question}</span>
                        <select name={name} value={answer} onChange={e => updateCounseling(name, e.target.value)}
                          className="ml-auto min-h-9 max-w-full truncate border-0 bg-transparent pl-0 text-right text-base text-brand-600">
                          <option value="">未回答</option>
                          {answer && !choices[name].some(option => option.value === answer) && <option value={answer}>{answer}</option>}
                          {choices[name].map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      </label>
                      {answer === 'その他' && <TextField name={name + 'Other'} label="その他の内容"
                        value={valueOf(counseling[name + 'Other'])} onValue={updateCounseling} />}
                    </div>
                  )
                })}
              </div>
            </section>
        </div>
        {activeTab >= 0 && (
          <div className="rounded-2xl border border-border-subtle bg-surface-raised p-4">
          {activeTab === 0 && (
            <Section title="基本情報">
              <TextField label="氏名" name="fullName" value={formData.fullName} onChange={handleChange} required placeholder="山田 太郎" />
              <TextField label="フリガナ" name="furigana" value={valueOf(counseling.furigana)} onValue={updateCounseling} placeholder="ヤマダ タロウ" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <TextField label="生年月日" type="date" name="birthDate" value={formData.birthDate} onChange={handleChange} />
                <TextField label="年齢" type="number" name="age" value={formData.age} onChange={handleChange} unit="歳" placeholder="例：26" />
              </div>
              <ChoiceGroup label="性別" name="gender" value={formData.gender} options={choices.gender} onValue={(name, value) => setFormData(prev => ({ ...prev, [name]: value }))} />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <TextField label="身長" type="number" name="heightCm" value={formData.heightCm} onChange={handleChange} required unit="cm" placeholder="160" />
                <TextField label="体重" type="number" name="weightKg" value={valueOf(counseling.weightKg)} onValue={updateCounseling} required unit="kg" placeholder="55" />
              </div>
              <TextField label="職業" name="job" value={valueOf(counseling.job)} onValue={updateCounseling} placeholder="会社員" />
              {isTrialVisit && (
                <button type="button" onClick={() => selectTab(6)} className={row}>入会情報{arrow}</button>
              )}
            </Section>
          )}

          {activeTab === 1 && (
            <Section title="目的・悩み・目標">
              <TextArea label="始めるきっかけ" name="startReason" value={valueOf(counseling.startReason)} onValue={updateCounseling} />
              <TextArea label="目標・変えたいこと" name="changeGoal" value={valueOf(counseling.changeGoal)} onValue={updateCounseling} required placeholder="例：昔履いていたパンツを履けるようになりたい" />
              <TextArea label="目的・目標メモ" name="goalMemo" value={valueOf(counseling.goalMemo)} onValue={updateCounseling} placeholder="会話で出た本音や背景を記録" />
              <CheckGroup label="パーソナルジムに通う目的" name="purposes" values={arrayOf(counseling.purposes)} options={choices.purposes} onToggle={toggleCounseling} required />
              <ChoiceGroup label="一番の目的" name="mainPurpose" value={valueOf(counseling.mainPurpose)} options={choices.mainPurpose} onValue={updateCounseling} required />
              <TextArea label="現在、一番悩んでいること" name="currentConcern" value={valueOf(counseling.currentConcern)} onValue={updateCounseling} placeholder="例：お腹周りが気になる、疲れやすい、運動が続かない" />
              <TextArea label="いつまでにどうなりたいか" name="goalDeadline" value={valueOf(counseling.goalDeadline)} onValue={updateCounseling} placeholder="例：3ヶ月後までに-5kg、健康診断までに体重を落としたい" />
              <TextArea label="期待していること" name="expectation" value={valueOf(counseling.expectation)} onValue={updateCounseling} placeholder="例：食事も含めて自分に合った方法を知りたい" />
              <CheckGroup label="特に引き締めたい部位" name="bodyParts" values={arrayOf(counseling.bodyParts)} options={choices.bodyParts} onToggle={toggleCounseling} />
            </Section>
          )}

          {activeTab === 2 && (
            <Section title="生活・食事・運動">
              <TextArea label="生活・食事・運動メモ" name="lifestyleMemo" value={valueOf(counseling.lifestyleMemo)} onValue={updateCounseling} placeholder="例：平日は帰宅が遅く、夕食が22時以降になりやすい。" />
              <ChoiceGroup label="日頃の活動量" name="dailyActivity" value={valueOf(counseling.dailyActivity || formData.activityLevel)} options={choices.dailyActivity} onValue={(name, value) => {
                updateCounseling(name, value)
                setFormData(prev => ({ ...prev, activityLevel: value }))
              }} required />
              <ChoiceGroup label="日頃の運動習慣" name="exerciseHabit" value={valueOf(counseling.exerciseHabit)} options={choices.exerciseHabit} onValue={updateCounseling} required />
              <CheckGroup label="食生活の傾向" name="eatingPatterns" values={arrayOf(counseling.eatingPatterns)} options={choices.eatingPatterns} onToggle={toggleCounseling} required />
              <ChoiceGroup label="睡眠時間" name="sleep" value={valueOf(counseling.sleep)} options={choices.sleep} onValue={updateCounseling} />
              <ChoiceGroup label="水分摂取量" name="water" value={valueOf(counseling.water)} options={choices.water} onValue={updateCounseling} />
              <ChoiceGroup label="飲酒" name="alcohol" value={valueOf(counseling.alcohol)} options={choices.alcohol} onValue={updateCounseling} />
              <ChoiceGroup label="喫煙" name="smoking" value={valueOf(counseling.smoking)} options={choices.smoking} onValue={updateCounseling} />
              <ChoiceGroup label="日々のストレス" name="stress" value={valueOf(counseling.stress)} options={choices.stress} onValue={updateCounseling} />
            </Section>
          )}

          {activeTab === 3 && (
            <Section title="過去経験・ダイエット詳細">
              <CheckGroup label="過去の運動経験" name="exerciseExperience" values={arrayOf(counseling.exerciseExperience)} options={choices.exerciseExperience} onToggle={toggleCounseling} />
              <CheckGroup label="過去のダイエット経験" name="dietExperience" values={arrayOf(counseling.dietExperience)} options={choices.dietExperience} onToggle={toggleCounseling} />
              <CheckGroup label="続かなかった理由" name="failedReasons" values={arrayOf(counseling.failedReasons)} options={choices.failedReasons} onToggle={toggleCounseling} />
              <TextArea label="合わなかった方法・もうやりたくない方法" name="dislikedMethods" value={valueOf(counseling.dislikedMethods)} onValue={updateCounseling} placeholder="例：糖質制限は一時的に痩せたが、続かずリバウンドした" />

              {isDietSelected && (
                <div className="mt-6 pt-6 border-t border-border-subtle space-y-5">
                  <h3 className="text-sm font-semibold text-text-primary">ダイエット詳細</h3>
                  <TextArea label="ダイエット詳細メモ" name="dietDetailMemo" value={valueOf(counseling.dietDetailMemo)} onValue={updateCounseling} placeholder="例：お酒と夜の食事が課題。厳しい糖質制限は過去に続かなかった。" />
                  <ChoiceGroup label="ダイエット意欲" name="dietMotivation" value={valueOf(counseling.dietMotivation)} options={choices.dietMotivation} onValue={updateCounseling} />
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <TextField label="目標減量" type="number" name="targetLossKg" value={valueOf(counseling.targetLossKg)} onValue={updateCounseling} unit="kg" placeholder="5" />
                    <TextField label="目標期限" name="targetDeadline" value={valueOf(counseling.targetDeadline)} onValue={updateCounseling} placeholder="3ヶ月後、健康診断まで" />
                  </div>
                  <CheckGroup label="体重が増えたきっかけ" name="weightGainTriggers" values={arrayOf(counseling.weightGainTriggers)} options={choices.weightGainTriggers} onToggle={toggleCounseling} />
                  <CheckGroup label="食べすぎやすいタイミング" name="overeatingTiming" values={arrayOf(counseling.overeatingTiming)} options={choices.overeatingTiming} onToggle={toggleCounseling} />
                  <CheckGroup label="減らすのが難しそうなもの" name="hardToReduce" values={arrayOf(counseling.hardToReduce)} options={choices.hardToReduce} onToggle={toggleCounseling} />
                  <ChoiceGroup label="食事管理の希望" name="foodSupport" value={valueOf(counseling.foodSupport)} options={choices.foodSupport} onValue={updateCounseling} />
                  <ChoiceGroup label="体重測定" name="weighIn" value={valueOf(counseling.weighIn)} options={choices.weighIn} onValue={updateCounseling} />
                </div>
              )}
            </Section>
          )}

          {activeTab === 4 && (
            <Section title="健康確認・提案メモ">
              <TextArea label="医療・服薬・怪我メモ" name="medicalMemo" value={valueOf(counseling.medicalMemo)} onValue={updateCounseling} placeholder="例：右膝に違和感あり。階段の下りで痛みが出ることがある。" />
              <TextArea label="次回アクションメモ" name="nextActionMemo" value={valueOf(counseling.nextActionMemo)} onValue={updateCounseling} placeholder="例：料金案内後、家族に相談してLINEで連絡予定" />
              <CheckGroup label="気になる不調" name="symptoms" values={arrayOf(counseling.symptoms)} options={choices.symptoms} onToggle={toggleCounseling} />
              <CheckGroup label="注意が必要な項目" name="cautions" values={arrayOf(counseling.cautions)} options={choices.cautions} onToggle={toggleCounseling} />
              <CheckGroup label="健康診断で指摘された項目" name="checkupFlags" values={arrayOf(counseling.checkupFlags)} options={choices.checkupFlags} onToggle={toggleCounseling} />
              <TextArea label="トレーナー所見" name="trainerFinding" value={valueOf(counseling.trainerFinding)} onValue={updateCounseling} required placeholder="例：運動習慣がなく、夕食が遅い。まずは週1〜2回の筋トレと食事リズムの改善から開始。" />
              <CheckGroup label="優先改善ポイント" name="improvementPriorities" values={arrayOf(counseling.improvementPriorities)} options={choices.improvementPriorities} onToggle={toggleCounseling} />
              <ChoiceGroup label="提案プラン" name="suggestedPlan" value={valueOf(counseling.suggestedPlan)} options={choices.suggestedPlan} onValue={updateCounseling} />
              <ChoiceGroup label="成約見込み" name="contractChance" value={valueOf(counseling.contractChance)} options={choices.contractChance} onValue={updateCounseling} />
              <CheckGroup label="次回アクション" name="nextActions" values={arrayOf(counseling.nextActions)} options={choices.nextActions} onToggle={toggleCounseling} />
              {saveStatus === 'saved' && <SummaryBox summaryText={summaryText} formData={formData} counseling={counseling} />}
            </Section>
          )}

          {activeTab === 5 && (
            <TextArea label="会話メモ" name="basicMemo" value={valueOf(counseling.basicMemo)} onValue={updateCounseling} />
          )}
          {activeTab === 6 && (
            <Section title="入会情報">
              <TextArea label="管理メモ" name="memo" value={formData.memo} onChange={handleChange} placeholder="入会・支払い・連絡事項など" />
              <TextField label="メールアドレス" type="email" name="email" value={formData.email} onChange={handleChange} required placeholder="example@email.com" />
              <SelectField label="店舗" name="storeId" value={formData.storeId} onChange={handleChange} required>
                <option value="">店舗を選択してください</option>
                {stores.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}
              </SelectField>
              {stores.filter(store => store.id !== formData.storeId).length > 0 && (
                <div className="rounded-lg border border-border-subtle bg-surface-base p-4">
                  <div className="text-sm font-semibold text-text-primary">他店舗のカレンダー表示</div>
                  <p className="mt-1 text-xs text-text-secondary">
                    チェックした店舗の予約画面にも、この会員を表示します。所属店舗は常に表示されます。
                  </p>
                  <div className="mt-3 space-y-2">
                    {stores.filter(store => store.id !== formData.storeId).map(store => {
                      const checked = formData.sharedCalendarStoreIds.includes(store.id)
                      return (
                        <label key={store.id} className="flex items-center gap-3 cursor-pointer text-sm text-text-primary">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setFormData(prev => ({
                              ...prev,
                              sharedCalendarStoreIds: checked
                                ? prev.sharedCalendarStoreIds.filter(id => id !== store.id)
                                : [...prev.sharedCalendarStoreIds, store.id],
                            }))}
                            className="h-4 w-4 rounded border-border-strong text-brand-600 focus:ring-brand-500"
                          />
                          {store.name}のカレンダーにも表示する
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}
              <Link href={`/admin/members/${memberId}/history`} className="flex items-center justify-between border-y border-border-subtle py-3 text-sm text-text-secondary">
                <span>月額プラン・休会・復帰</span>
                <span>{formData.plan || '未設定'} / {formData.monthlyFee ? `${Number(formData.monthlyFee).toLocaleString()}円` : '0円'} &gt;</span>
              </Link>
              <TextField label="登録日" type="date" name="registrationDate" value={formData.registrationDate} onChange={handleChange} />

              <div className="pt-4 border-t border-border-subtle">
                <h3 className="text-sm font-semibold text-text-primary mb-4">機能表示設定</h3>
                <label className="flex items-center gap-4 p-4 bg-brand-500/10 border border-brand-500/25 rounded-lg cursor-pointer hover:bg-brand-500/15">
                  <input
                    type="checkbox"
                    checked={settings.visible_tabs.input && settings.visible_tabs.analyze && settings.visible_tabs.progress}
                    onChange={(e) => {
                      const isChecked = e.target.checked
                      setSettings(prev => ({
                        ...prev,
                        visible_tabs: { input: isChecked, analyze: isChecked, progress: isChecked },
                        visible_items: { steps: isChecked, sleep: isChecked, water: isChecked, alcohol: isChecked, workout: isChecked },
                      }))
                    }}
                    className="w-6 h-6 text-brand-600 border-border-strong rounded-lg focus:ring-brand-500"
                  />
                  <div>
                    <div className="font-normal text-text-primary">食事管理機能を表示する</div>
                    <div className="text-xs text-text-secondary mt-1">ダイエット会員向けの入力・分析・進捗タブを有効にします。</div>
                  </div>
                </label>
              </div>

              <div className="pt-4 border-t border-border-subtle">
                <h3 className="text-sm font-semibold text-text-primary mb-4">通知設定</h3>
                <div className="space-y-4">
                  <SwitchCard name="pushNotificationEnabled" checked={formData.pushNotificationEnabled} onChange={handleChange} title="アプリ通知を送信する" description="予約確定・変更・キャンセル・リマインダーの通知対象にします。受信には会員側の端末許可が必要です。" color="brand" />
                </div>
              </div>

            </Section>
          )}
          </div>
        )}
        {activeTab >= 0 && (
          <div className="mt-3 flex justify-between gap-2">
            <button type="button" className="min-h-11 px-2 text-base text-brand-600" onClick={() => selectTab(-1)}>一覧へ</button>
            {activeTab < tabs.length - 1 && <Button type="button" onClick={() => selectTab(activeTab + 1)}>次の項目へ</Button>}
          </div>
        )}
        <div hidden={activeTab !== -1} className={isTrialVisit ? 'mt-3 space-y-3' : 'mt-4 space-y-4'}>
          <TrialReceiptLink key={`${memberId}:${formData.storeId}`} memberId={memberId} storeId={formData.storeId}
            details={trial} saveProfile={save} onSaving={setReceiptSaving} isUncontracted={isUncontracted} />
          {!isTrialVisit && !trial.isLoading && (
            <div className={group}>
              <Link prefetch={false} href={`/admin/members/${memberId}`} className={row}>会員情報{arrow}</Link>
              <button type="button" onClick={() => selectTab(6)} className={row}>入会情報{arrow}</button>
              <Link prefetch={false} href="/admin/marketing" className={row}>集客表を見る{arrow}</Link>
            </div>
          )}
        </div>
      </form>
    </div>
  )
}

function TrialReceiptLink({ memberId, storeId, details, saveProfile, onSaving, isUncontracted }: {
  saveProfile: () => Promise<boolean>; onSaving: (saving: boolean) => void; isUncontracted: boolean
  memberId: string; storeId: string; details: ReturnType<typeof useTrial>
}) {
  const [receipts, setReceipts] = useState<TrialReceipt[]>([])
  const [receipt, setReceipt] = useState('')
  const [linked, setLinked] = useState(false)
  const [receiptOutcome, setReceiptOutcome] = useState<string | null>(null)
  const outcome = details.data?.outcome === undefined ? receiptOutcome : details.data.outcome
  const [linking, setLinking] = useState(false)
  const [deciding, setDeciding] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ storeId, memberId })
    const fetchReceipts = async () => {
      try {
        const response = await fetch(`/api/admin/marketing/receipts?${query}`, {
          cache: 'no-store', signal: controller.signal,
        })
        if (response.status === 403) return
        if (!response.ok) throw new Error()
        const result = await response.json()
        if (!Array.isArray(result.receipts)) throw new Error()
        if (controller.signal.aborted) return
        setLinked(result.linked === true)
        setReceiptOutcome(result.outcome ?? null)
        if (!result.linked) setReceipts(result.receipts)
      } catch {
        if (!controller.signal.aborted) setError('体験申込みを取得できませんでした。')
      }
    }
    fetchReceipts()
    return () => controller.abort()
  }, [memberId, storeId])

  const linkReceipt = async () => {
    if (!receipt || linking) return
    setLinking(true)
    onSaving(true)
    setError('')
    try {
      if (!await saveProfile()) return
      const response = await fetch('/api/admin/marketing/receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receipt, memberId, storeId }),
      })
      if (!response.ok) throw new Error()
      setReceipts([])
      setLinked(true)
      await details.mutate()
    } catch {
      setError('紐づけできませんでした。再読み込みしてください。')
    } finally {
      onSaving(false)
      setLinking(false)
    }
  }

  const decide = async (next: string) => {
    if (linking || deciding || next === outcome) return
    setDeciding(true)
    onSaving(true)
    setError('')
    try {
      if (!await saveProfile()) return
      const response = await fetch('/api/admin/marketing/receipts', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberId, storeId, outcome: next, previous: outcome }),
      })
      if (!response.ok || (await response.json()).outcome !== next) throw new Error()
      setReceiptOutcome(next)
      await details.mutate(current => current ? { ...current, outcome: next } : current, { revalidate: false })
    } catch {
      setError('結果を保存できませんでした。再読み込みして入会状況をご確認ください。')
    } finally {
      onSaving(false)
      setDeciding(false)
    }
  }
  if (!linked && !details.data && !receipts.length && !error) return null
  return (
    <div className="space-y-3">
      {(linked || details.data) && (
        <fieldset className="min-w-0" disabled={linking || deciding}>
          <legend className="mb-1.5 ml-2 text-sm font-semibold text-text-secondary">体験結果</legend>
          <div className="grid grid-cols-3 gap-2">
            {[['enrolled','入会'], ['considering','検討中'], ['declined','見送り']].map(([key, label]) => (
              <button key={key} type="button" aria-pressed={outcome === key} onClick={() => decide(key)}
                className={`min-h-11 rounded-xl border text-base font-medium ${outcome === key
                  ? 'border-brand-600 bg-brand-600 text-white' : 'border-border-subtle bg-surface-raised text-text-primary'}`}>
                {outcome === key && <span aria-hidden="true">✓ </span>}{label}
              </button>
            ))}
          </div>
          {deciding && <p role="status" className="mt-2 text-sm text-text-secondary">保存中…</p>}
          {outcome === 'enrolled' && !deciding && (
            <Link prefetch={false} href={`/admin/members/${memberId}/history${isUncontracted ? '?register=1' : ''}`}
              className="mt-3 flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 text-base font-semibold text-white">
              {isUncontracted ? '月額プランを登録' : '月額プラン'}
              <Icon name="chevronRight" size={18} />
            </Link>
          )}
        </fieldset>
      )}
      {receipts.length > 0 && (
        <label className="block">
          <FieldLabel label="体験申込み" />
          <select
            name="receipt"
            value={receipt}
            onChange={e => { setReceipt(e.target.value); setError('') }}
            disabled={linking || deciding}
            className="h-12 w-full min-w-0 truncate rounded-lg border border-border-strong bg-surface-base px-3 text-base text-text-primary focus:border-brand-500"
          >
            <option value="">選択してください</option>
            {receipts.map(item => (
              <option key={item.receipt} value={item.receipt}>{item.date}　{item.name}　{item.receipt}</option>
            ))}
          </select>
        </label>
      )}
      {receipt && receipts.length > 0 && (
        <Button type="button" onClick={linkReceipt} disabled={linking || deciding} className="min-h-11 w-full">
          {linking ? '紐づけ中…' : '紐づける'}
        </Button>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-5">
      <h3 className="text-base font-semibold text-text-primary">{title}</h3>
      {children}
    </div>
  )
}

function FieldLabel({ label, required, unit }: { label: string; required?: boolean; unit?: string }) {
  return (
    <span className="block text-base text-text-primary mb-1.5">
      {label}{unit ? `（${unit}）` : ''}{required && <span className="text-red-500"> *</span>}
    </span>
  )
}

function TextField({
  label,
  name,
  value,
  onChange,
  onValue,
  type = 'text',
  required,
  unit,
  placeholder,
}: {
  label: string
  name: string
  value: string
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
  onValue?: (name: string, value: string) => void
  type?: string
  required?: boolean
  unit?: string
  placeholder?: string
}) {
  return (
    <label className="block">
      <FieldLabel label={label} required={required} unit={unit} />
      <input
        type={type}
        name={name}
        value={value}
        onChange={onChange || ((e) => onValue?.(name, e.target.value))}
        required={required}
        min={type === 'number' ? '0' : undefined}
        step={type === 'number' ? '0.1' : undefined}
        className="w-full min-h-11 px-3 py-2 text-base border border-border-subtle rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
        placeholder={placeholder}
      />
    </label>
  )
}

function TextArea({
  label,
  name,
  value,
  onChange,
  onValue,
  required,
  placeholder,
}: {
  label: string
  name: string
  value: string
  onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void
  onValue?: (name: string, value: string) => void
  required?: boolean
  placeholder?: string
}) {
  return (
    <label className="block">
      <FieldLabel label={label} required={required} />
      <textarea
        name={name}
        value={value}
        onChange={onChange || ((e) => onValue?.(name, e.target.value))}
        required={required}
        rows={name === 'basicMemo' ? 9 : 2}
        className="w-full min-h-11 px-3 py-2 text-base border border-border-subtle rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
        placeholder={placeholder}
      />
    </label>
  )
}

function SelectField({
  label,
  name,
  value,
  onChange,
  required,
  children,
}: {
  label: string
  name: string
  value: string
  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void
  required?: boolean
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <FieldLabel label={label} required={required} />
      <select
        name={name}
        value={value}
        onChange={onChange}
        required={required}
        className="w-full min-h-11 px-3 py-2 text-base border border-border-subtle rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
      >
        {children}
      </select>
    </label>
  )
}

function ChoiceGroup({ label, name, value, options, onValue, required }: { label: string; name: string; value: string; options: Choice[]; onValue: (name: string, value: string) => void; required?: boolean }) {
  return (
    <div>
      <FieldLabel label={label} required={required} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {options.map(option => (
          <label key={option.value} className={`flex items-center gap-3 px-3 py-3 border rounded-lg cursor-pointer ${value === option.value ? 'border-brand-500 bg-brand-500/10' : 'border-border-strong hover:bg-surface-base'}`}>
            <input
              type="radio"
              name={name}
              checked={value === option.value}
              onChange={() => onValue(name, option.value)}
              className="shrink-0 w-5 h-5 text-brand-600 border-border-strong focus:ring-brand-500"
            />
            <span className="text-base text-text-primary">{option.label}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

function CheckGroup({ label, name, values, options, onToggle, required }: { label: string; name: string; values: string[]; options: Choice[]; onToggle: (name: string, value: string) => void; required?: boolean }) {
  return (
    <div>
      <FieldLabel label={label} required={required} />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {options.map(option => (
          <label key={option.value} className={`flex items-center gap-3 px-3 py-3 border rounded-lg cursor-pointer ${values.includes(option.value) ? 'border-brand-500 bg-brand-500/10' : 'border-border-strong hover:bg-surface-base'}`}>
            <input
              type="checkbox"
              checked={values.includes(option.value)}
              onChange={() => onToggle(name, option.value)}
              className="shrink-0 w-5 h-5 text-brand-600 border-border-strong rounded-lg focus:ring-brand-500"
            />
            <span className="text-base text-text-primary">{option.label}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

function SwitchCard({ name, checked, onChange, title, description, color = 'blue' }: { name: string; checked: boolean; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; title: string; description: string; color?: 'blue' | 'brand' }) {
  const colorClass = color === 'brand' ? 'text-brand-600 focus:ring-brand-500 bg-brand-500/10 border-brand-500/25 hover:bg-brand-500/15' : 'text-brand-600 focus:ring-brand-500 bg-brand-500/10 border-brand-500/25 hover:bg-brand-500/15'
  return (
    <label className={`flex items-center gap-4 p-4 border rounded-lg cursor-pointer ${colorClass}`}>
      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={onChange}
        className={`w-6 h-6 border-border-strong rounded-lg ${color === 'brand' ? 'text-brand-600 focus:ring-brand-500' : 'text-brand-600 focus:ring-brand-500'}`}
      />
      <span>
        <span className="block font-normal text-text-primary">{title}</span>
        <span className="block text-xs text-text-secondary mt-1">{description}</span>
      </span>
    </label>
  )
}

function SummaryBox({ summaryText, formData, counseling }: { summaryText: string; formData: { fullName: string; gender: string; heightCm: string }; counseling: CounselingData }) {
  return (
    <div className="mt-6 rounded-lg border border-brand-500/30 bg-brand-500/15 p-4">
      <h3 className="text-sm font-semibold text-brand-600 mb-3">保存後のカウンセリング要約</h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-brand-600">
        <SummaryItem label="氏名" value={formData.fullName} />
        <SummaryItem label="性別" value={genderLabel(formData.gender)} />
        <SummaryItem label="身長" value={formData.heightCm ? `${formData.heightCm}cm` : ''} />
        <SummaryItem label="体重" value={valueOf(counseling.weightKg) ? `${valueOf(counseling.weightKg)}kg` : ''} />
        <SummaryItem label="主目的" value={valueOf(counseling.mainPurpose)} />
        <SummaryItem label="一番の悩み" value={valueOf(counseling.currentConcern)} />
        <SummaryItem label="目標" value={valueOf(counseling.changeGoal)} />
        <SummaryItem label="生活上の課題" value={listText(counseling.eatingPatterns)} />
        <SummaryItem label="過去の挫折理由" value={listText(counseling.failedReasons)} />
        <SummaryItem label="健康上の注意点" value={listText(counseling.cautions)} />
        <SummaryItem label="優先改善ポイント" value={listText(counseling.improvementPriorities)} />
        <SummaryItem label="提案プラン" value={valueOf(counseling.suggestedPlan)} />
      </div>
      <p className="mt-4 text-sm leading-6 text-brand-900">{summaryText}</p>
    </div>
  )
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface-raised/70 px-3 py-2">
      <span className="text-xs text-brand-600">{label}</span>
      <div className="text-sm text-text-primary">{value || '-'}</div>
    </div>
  )
}

function valueOf(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : ''
}

function arrayOf(value: string | string[] | undefined) {
  return Array.isArray(value) ? value : []
}

function listText(value: string | string[] | undefined) {
  return arrayOf(value).join('、')
}

function genderLabel(value: string) {
  return choices.gender.find(option => option.value === value)?.label || ''
}
