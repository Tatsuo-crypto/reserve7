const fs = require('node:fs')
const dotenv = require('dotenv')
const { createClient } = require('@supabase/supabase-js')

function createReadOnlyTrainerPreview() {
  const config = dotenv.parse(fs.readFileSync(process.env.PREVIEW_REAL_ENV_FILE, 'utf8'))
  const db = createClient(config.NEXT_PUBLIC_SUPABASE_URL || config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const context = (async () => {
    const { data: trainer, error } = await db.from('trainers').select('id, full_name, store_id, access_token').eq('id', process.env.PREVIEW_REAL_TRAINER_ID).eq('status', 'active').single()
    if (error || !trainer?.access_token) throw new Error('トレーナーの情報を確認できませんでした')
    const { data: stores, error: storeError } = await db.from('stores').select('id, name, calendar_id').eq('status', 'active').order('name')
    if (storeError) throw new Error('店舗を確認できませんでした')
    return { trainer, stores }
  })()
  const ok = body => ({ status: 200, body })
  const fail = (status, error) => ({ status, body: { error } })
  const allowed = new Set(['/api/calendar', '/api/trainer/booking-slots', '/api/trainer/shifts', '/api/trainer/shifts/templates', '/api/shifts', '/api/trainer/materials', '/api/trainer/attendance', '/api/admin/members', '/api/admin/trainers'])
  const handle = async (method, input) => {
    const url = new URL(input, 'http://localhost')
    if (url.pathname === '/api/auth/_log') return ok({})
    if (method !== 'GET') return fail(403, '実データの閲覧用です。予約・シフト・打刻の変更は保存しません。')
    if (url.pathname === '/api/auth/session') return ok(null)
    const { trainer, stores } = await context
    if (url.pathname === '/api/auth/trainer-token') return ok({ trainer: { id: trainer.id, name: trainer.full_name, storeId: trainer.store_id, stores: stores.map(store => ({ id: store.id, name: store.name, calendarId: store.calendar_id })) } })
    if (url.pathname === '/api/admin/stores/options') return ok({ stores: stores.map(store => ({ id: store.id, name: store.name })) })
    if (url.pathname === '/api/admin/diet-updates') return ok({ unreadCount: 0, unreadMemberIds: [] })
    const materialOpen = /^\/api\/materials\/[a-f0-9-]{36}\/open$/.test(url.pathname)
    if (!allowed.has(url.pathname) && !materialOpen) return fail(404, '閲覧用の画面では利用できません')
    const target = new URL(url.pathname, 'https://reserve7.vercel.app')
    target.search = url.search
    target.searchParams.set('token', trainer.access_token)
    const response = await fetch(target, { method: 'GET', redirect: materialOpen ? 'manual' : 'error', headers: { 'Cache-Control': 'no-cache' } })
    if (materialOpen && [301, 302, 303, 307, 308].includes(response.status)) {
      const destination = new URL(response.headers.get('location'), target)
      if (!['http:', 'https:'].includes(destination.protocol) || destination.href.includes(trainer.access_token)) return fail(502, '資料を開けませんでした')
      return { status: 302, redirect: destination.href }
    }
    if (!response.ok) return fail(response.status, '本番の情報を読み込めませんでした')
    const body = await response.json()
    if (url.pathname === '/api/trainer/attendance') body.readOnly = true
    if (url.pathname === '/api/trainer/materials') body.materials = (body.materials || []).map(item => ({
      id: item.id, title: item.title, description: item.description, materialType: item.materialType,
      openUrl: `/api/materials/${encodeURIComponent(item.id)}/open?${new URLSearchParams({ audience: 'trainer', token: url.searchParams.get('token') || 'morishita' })}`,
    }))
    if (url.pathname === '/api/calendar') {
      const data = body.data || body
      data.reservations = (data.reservations || []).map(row => ({ id: row.id, title: row.title, startTime: row.startTime, endTime: row.endTime, calendarId: row.calendarId, trainerId: row.trainerId, client: { id: row.client?.id, fullName: row.client?.fullName, plan: row.client?.plan } }))
      data.trainers = (data.trainers || []).map(row => ({ id: row.id, name: row.name, storeId: row.storeId }))
    }
    if (url.pathname === '/api/admin/trainers') body.trainers = (body.trainers || []).map(row => ({ id: row.id, full_name: row.full_name, store_id: row.store_id, status: row.status }))
    if (url.pathname === '/api/admin/members') {
      const data = body.data || body
      data.members = (data.members || []).map(row => ({ id: row.id, full_name: row.full_name, status: row.status, plan: row.plan }))
    }
    return ok(body)
  }
  return { handle }
}

module.exports = { createReadOnlyTrainerPreview }
