import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/api-utils'
import { supabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }

export type TrialRow = {
  date: string
  store: 'sekimae' | 'musashisakai'
  source: string
  discovery: string | null
  reason: string | null
  status: 'enrolled' | 'scheduled' | 'pending'
  count: number
}

const sources = ['ads', 'maps', 'googleOrganic', 'search', 'direct', 'referral', 'other', 'unknown']
const discoveries = ['Google検索', 'Googleマップ', 'Instagram', '知人の紹介', '通りがかり', 'チラシ', 'その他']
const reasons = ['通いやすさ', '料金', '口コミ・評判', '紹介', '予約の取りやすさ', '初心者でも安心', 'その他']

function validDate(value: string) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value
}

async function readTrialSummary() {
  const { data, error } = await supabaseAdmin.rpc('marketing_trial_summary')
  if (error || !validDate(data?.through) || !Array.isArray(data.rows)) return null
  // Return only fixed categories and anonymous counts, even if the RPC gains other fields.
  const rows = data.rows.map(({ date, store, source, discovery, reason, status, count }: TrialRow) => {
    if (!validDate(date) || date > data.through || !['sekimae', 'musashisakai'].includes(store)
      || !sources.includes(source) || (discovery !== null && !discoveries.includes(discovery))
      || (reason !== null && !reasons.includes(reason)) || !['enrolled', 'scheduled', 'pending'].includes(status)
      || !Number.isSafeInteger(count) || count < 1) throw new Error('体験受付の集計が不正です')
    return { date, store, source, discovery, reason, status, count }
  })
  return { through: data.through, rows }
}

export async function GET() {
  const user = await getAuthenticatedUser()
  if (!user?.isAdmin) return NextResponse.json({ error: '管理者権限が必要です' }, { status: 403, headers })
  const { data, error } = await supabaseAdmin.rpc('marketing_email_conversion')
  if (error || !data?.through) return NextResponse.json({ error: '集計を取得できませんでした' }, { status: 503, headers })
  // The email snapshot keeps its own verification date and must remain usable independently.
  const trialSummary = await readTrialSummary().catch(() => null)
  return NextResponse.json(trialSummary ? { ...data, trialSummary } : { ...data, trialSummaryUnavailable: true }, { headers })
}
