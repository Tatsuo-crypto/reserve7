import { NextRequest, NextResponse } from 'next/server'
import { assertLocalTrialRequest, claimTrialApplication, trialApplicationSchema, validWebsiteTrialAuthorization } from '@/lib/public-trial'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'no-store, max-age=0', 'Pragma': 'no-cache' }

export async function POST(request: NextRequest) {
  if (!validWebsiteTrialAuthorization(request.headers.get('authorization'))) {
    return NextResponse.json({ success: false, error: '認証を確認してください。' }, { status: 401, headers })
  }
  let body: unknown
  try {
    if (Number(request.headers.get('content-length') || 0) > 20000) throw new Error('too large')
    const raw = await request.text()
    if (Buffer.byteLength(raw, 'utf8') > 20000) throw new Error('too large')
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ success: false, error: '申込内容を確認してください。' }, { status: 400, headers })
  }
  const parsed = trialApplicationSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ success: false, error: '申込内容を確認してください。' }, { status: 400, headers })
  try {
    assertLocalTrialRequest(request)
    const result = await claimTrialApplication(parsed.data)
    const status = result.success ? (result.replayed ? 200 : 201) : result.code === 'SLOT_UNAVAILABLE' ? 409 : 400
    return NextResponse.json(result, { status, headers })
  } catch {
    return NextResponse.json({ success: false, error: '受付を確認できません。時間をおいて同じ内容でお試しください。' }, { status: 503, headers })
  }
}
