'use client'

import { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import Icon from '@/components/ui/icons'
import { conversionStores, summarizeConversions } from '@/lib/marketing-conversion.cjs'
import type { TrialRow } from '@/app/api/admin/marketing/conversion/route'

type TrialSummary = { through: string; rows: TrialRow[] }

const lastEmailDay = '2026-12-25'
const trialStatuses = [
  ['pending', '申込み'], ['considering', '検討中'], ['scheduled', '入会予定'], ['enrolled', '入会'], ['declined', '見送り'],
] as const

const sourceLabels: Record<string, string> = {
  ads: 'Google広告', maps: 'Googleマップ', googleOrganic: 'Google（経路不明）', search: '検索',
  direct: '直接', referral: '紹介', other: 'その他', unknown: '不明',
}
const breakdowns = [
  ['source', '流入元別'], ['discovery', '知ったきっかけ'], ['reason', '選んだ理由'],
] as const

function TrialBreakdown({ rows }: { rows: TrialRow[] }) {
  if (!rows.length) return null
  return <details className="mt-5 border-t border-border-subtle">
    <summary className="cursor-pointer py-3">体験のきっかけ・決め手</summary>
    {breakdowns.map(([field, heading]) => {
      const groups = new Map<string, { applicants: number; enrolled: number }>()
      for (const row of rows) {
        const label = field === 'source' ? sourceLabels[row.source] : row[field]
        if (!label) continue
        const group = groups.get(label) ?? { applicants: 0, enrolled: 0 }
        group.applicants += row.count
        if (row.status === 'enrolled') group.enrolled += row.count
        groups.set(label, group)
      }
      if (!groups.size) return null
      const entries = Array.from(groups).sort((a, b) => b[1].applicants - a[1].applicants)
      return <table key={field} aria-label={heading} className="mb-3 w-full table-fixed text-right text-xs sm:text-sm">
        <thead className="border-b border-border-subtle text-text-secondary"><tr>
          <th className="w-1/2 py-2 text-left font-normal">{heading}</th>
          <th className="font-normal">申込</th><th className="font-normal">入会</th>
        </tr></thead>
        <tbody>{entries.map(([label, group]) => <tr key={label} className="border-b border-border-subtle">
          <th scope="row" className="py-2 text-left font-normal">{label}</th>
          <td>{group.applicants}人</td><td>{group.enrolled}人</td>
        </tr>)}</tbody>
      </table>
    })}
  </details>
}

export default function MarketingPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const allowed = status === 'authenticated' && session?.user.role === 'ADMIN'
  const [year, setYear] = useState('all')
  const [store, setStore] = useState('all')
  const [lastSummary, setLastSummary] = useState<TrialSummary>()
  const pullStart = useRef<{ x: number; y: number } | null>(null)
  const { data, error, isValidating, mutate } = useSWR(allowed ? '/api/admin/marketing/conversion' : null, async url => {
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) throw new Error('集計を取得できませんでした')
    return response.json()
  }, { revalidateOnMount: true, revalidateOnFocus: true, dedupingInterval: 0, focusThrottleInterval: 0 })
  useEffect(() => {
    // ブラウザの引き下げによるページ全体の再読み込みを抑え、店舗・期間の選択を保ちます。
    const style = document.documentElement.style
    const previous = style.overscrollBehaviorY
    style.overscrollBehaviorY = 'contain'
    return () => { style.overscrollBehaviorY = previous }
  }, [])
  useEffect(() => {
    if (data?.trialSummary) setLastSummary(data.trialSummary)
  }, [data?.trialSummary])
  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
    else if (status === 'authenticated' && !allowed) router.replace('/dashboard')
  }, [status, allowed, router])
  if (!allowed) return null
  const trials: TrialSummary | undefined = data?.trialSummary ?? (data?.trialSummaryUnavailable ? lastSummary : undefined)
  // 12月26日以降はアプリの全受付分を使い、同日のメール集計とは重ねません。
  const emailThrough = trials && trials.through > lastEmailDay && data.through > lastEmailDay ? lastEmailDay : data?.through
  const view = trials && trials.through > emailThrough
    ? { through: trials.through, rows: [
      ...data.rows.filter((row: { date: string }) => row.date <= emailThrough),
      ...trials.rows.filter(row => row.date > emailThrough),
    ] }
    : data
  const result = view ? summarizeConversions(view, year, store) : null
  const breakdown = trials?.rows.filter(row => (store === 'all' || row.store === store)
    && (year === 'all' || row.date.startsWith(year + '-'))) ?? []
  const rate = (value: number | null) => value == null ? '―' : `${value.toFixed(1)}%`
  return <main className="mx-auto max-w-3xl px-3 pb-28 pt-3 text-sm sm:px-6"
    onTouchStart={event => {
      const touch = event.touches[0]
      pullStart.current = window.scrollY <= 0 && event.touches.length === 1 && !isValidating
        ? { x: touch.clientX, y: touch.clientY } : null
    }}
    onTouchCancel={() => { pullStart.current = null }}
    onTouchEnd={event => {
      const start = pullStart.current
      pullStart.current = null
      if (!start || window.scrollY > 0 || isValidating) return
      const touch = event.changedTouches[0]
      const distance = touch.clientY - start.y
      if (distance >= 64 && distance > Math.abs(touch.clientX - start.x)) void mutate()
    }}
  >
    <div className="mb-4 flex items-center gap-2">
      <select aria-label="集計期間" value={year} onChange={event => setYear(event.target.value)} className="min-h-11 rounded-lg border border-border-subtle bg-surface-raised px-3 text-sm">
        <option value="all">全期間</option>{result?.years.map((value: string) => <option key={value} value={value}>{value}年</option>)}
      </select>
      <select aria-label="集計店舗" value={store} onChange={event => setStore(event.target.value)} className="min-h-11 min-w-0 rounded-lg border border-border-subtle bg-surface-raised px-3 text-sm">
        {conversionStores.map((shop: { id: string; name: string }) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
      </select>
      <button type="button" title="再読み込み" aria-label="再読み込み" aria-busy={isValidating} disabled={isValidating} onClick={() => mutate()} className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-text-secondary">
        <Icon name="refresh" size={18} className={isValidating ? 'motion-safe:animate-spin' : ''} />
      </button>
    </div>
    {error && <p role="alert" className="mb-4 text-sm">集計を更新できませんでした。</p>}
    {!error && data?.trialSummaryUnavailable && <p role="status" className="mb-4 text-sm">
      体験受付を更新できませんでした。{trials ? '前回の受付分を表示しています。' : '確定分のみ表示しています。'}
    </p>}
    {!result ? <p role="status">読み込み中...</p> : <>
      <dl className="mb-5 grid grid-cols-3 divide-x divide-border-subtle border-y border-border-subtle py-4 text-center">
        <div><dt className="text-xs text-text-secondary">体験申込</dt><dd className="mt-1 text-2xl font-medium" data-conversion-total="applicants">{result.applicants}<span className="ml-1 text-xs font-normal">人</span></dd></div>
        <div><dt className="text-xs text-text-secondary">入会</dt><dd className="mt-1 text-2xl font-medium" data-conversion-total="enrolled">{result.enrolled}<span className="ml-1 text-xs font-normal">人</span></dd></div>
        <div><dt className="text-xs text-text-secondary">入会率</dt><dd className="mt-1 text-2xl font-medium text-brand-600" data-conversion-total="rate">{rate(result.rate)}</dd></div>
      </dl>
      <section className="mb-5" aria-label="店舗別集計">
        <table className="w-full table-fixed text-right text-xs sm:text-sm"><thead className="border-b border-border-subtle text-text-secondary"><tr><th className="w-[31%] py-2 text-left font-normal">店舗</th><th className="py-2 font-normal">申込</th><th className="py-2 font-normal">入会</th><th className="py-2 font-normal">入会率</th></tr></thead>
          <tbody>{result.stores.filter((shop: any) => shop.id !== 'unknown' || shop.applicants > 0).map((shop: any) => <tr key={shop.id} className="border-b border-border-subtle" data-conversion-store={shop.id}><th className="py-3 text-left font-normal">{conversionStores.find((item: any) => item.id === shop.id)?.name}</th><td>{shop.applicants}人</td><td>{shop.enrolled}人</td><td>{rate(shop.rate)}</td></tr>)}</tbody>
        </table>
      </section>
      <section aria-label="期間別集計"><table className="w-full table-fixed text-right text-xs sm:text-sm"><thead className="border-b border-border-subtle text-text-secondary"><tr><th className="w-[31%] py-2 text-left font-normal">{year === 'all' ? '年' : '月'}</th><th className="font-normal">申込</th><th className="font-normal">入会</th><th className="font-normal">入会率</th></tr></thead>
        <tbody>{result.periods.map((row: any) => <tr key={row.period} className="border-b border-border-subtle" data-conversion-period={row.period}><th className="py-3 text-left font-normal">{year === 'all' ? `${row.period}年` : `${Number(row.period.slice(5))}月`}</th><td>{row.applicants}人</td><td>{row.enrolled}人</td><td>{rate(row.rate)}</td></tr>)}</tbody></table></section>
      {!!breakdown.length && <details className="mt-5 border-t border-border-subtle">
        <summary className="cursor-pointer py-3">アプリ受付分の入会状況</summary>
        <dl className="grid grid-cols-5 divide-x divide-border-subtle text-center">
          {trialStatuses.map(([key, label]) => <div key={key}>
            <dt className="text-xs text-text-secondary">{label}</dt>
            <dd className="mt-1">{breakdown.reduce((sum, row) => row.status === key ? sum + row.count : sum, 0)}人</dd>
          </div>)}
        </dl>
      </details>}
      <TrialBreakdown rows={breakdown} />
      <details className="mt-5 border-t border-border-subtle py-3 text-xs text-text-secondary">
        <summary className="cursor-pointer">集計基準・確認日</summary>
        <div className="mt-3 space-y-2">
          <p>申込メールの確定分　{data.from}〜{emailThrough}（重複・テストを除外）</p>
          {trials && trials.through > emailThrough && <p>アプリ受付分　確定日の翌日から{trials.through}まで</p>}
          {!!breakdown.length && <p>流入元はアプリ受付分、きっかけ・理由は回答がある分を集計します。</p>}
          <p>入会は開始済みの通常プラン履歴（過去の移行分・退会済みを含む）と、アプリで「入会」と記録した分です。</p>
          <p>入会は申込月・申込店舗に集計します。入会予定は{result.scheduled}人です。</p>
        </div>
      </details>
    </>}
  </main>
}
