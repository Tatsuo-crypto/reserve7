import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/api-utils'
import { supabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET() {
  const user = await getAuthenticatedUser()
  if (!user?.isAdmin) return NextResponse.json({ error: '管理者権限が必要です' }, { status: 403, headers })
  const { data, error } = await supabaseAdmin.rpc('marketing_email_conversion')
  if (error || !data?.through) return NextResponse.json({ error: '集計を取得できませんでした' }, { status: 503, headers })
  return NextResponse.json(data, { headers })
}
