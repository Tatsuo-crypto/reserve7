'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import Icon from '@/components/ui/icons'
import { conversionStores, summarizeConversions } from '@/lib/marketing-conversion.cjs'

export default function MarketingPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const allowed = status === 'authenticated' && session?.user.role === 'ADMIN'
  const [year, setYear] = useState('all')
  const [store, setStore] = useState('all')
  const { data, error, isValidating, mutate } = useSWR(allowed ? '/api/admin/marketing/conversion' : null, async url => {
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) throw new Error('集計を取得できませんでした')
    return response.json()
  }, { refreshInterval: 60_000, revalidateOnFocus: true })
  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
    else if (status === 'authenticated' && !allowed) router.replace('/dashboard')
  }, [status, allowed, router])
  if (!allowed) return null
  const result = data ? summarizeConversions(data, year, store) : null
  const rate = (value: number | null) => value == null ? '―' : `${value.toFixed(1)}%`
  return <main className="mx-auto max-w-3xl px-3 pb-28 pt-3 text-sm sm:px-6">
    <div className="mb-4 flex items-center gap-2">
      <select aria-label="集計期間" value={year} onChange={event => setYear(event.target.value)} className="min-h-11 rounded-lg border border-border-subtle bg-surface-raised px-3 text-sm">
        <option value="all">全期間</option>{result?.years.map((value: string) => <option key={value} value={value}>{value}年</option>)}
      </select>
      <select aria-label="集計店舗" value={store} onChange={event => setStore(event.target.value)} className="min-h-11 min-w-0 rounded-lg border border-border-subtle bg-surface-raised px-3 text-sm">
        {conversionStores.map((shop: { id: string; name: string }) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
      </select>
      <button type="button" title="再読み込み" aria-label="再読み込み" disabled={isValidating} onClick={() => mutate()} className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-text-secondary"><Icon name="refresh" size={18} /></button>
    </div>
    {error && <p role="alert" className="mb-4 text-sm">集計を更新できませんでした。</p>}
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
      <details className="mt-5 border-t border-border-subtle py-3 text-xs text-text-secondary"><summary className="cursor-pointer">集計基準・確認日</summary><div className="mt-3 space-y-2"><p>{data.from}〜{data.through}</p><p>体験申込は申込メールの人数。重複・テストは除外。</p><p>入会は開始済みの通常プラン履歴。過去の移行分・退会済みも含みます。</p><p>入会は申込月・申込店舗に集計します。入会予定は{result.scheduled}人です。</p></div></details>
    </>}
  </main>
}
