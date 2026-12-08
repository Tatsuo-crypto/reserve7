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
  const allowed = new Set(['/api/calendar', '/api/trainer/booking-slots', '/api/trainer/shifts', '/api/trainer/shifts/templates', '/api/shifts', '/api/trainer/materials', '/api/admin/members', '/api/admin/trainers'])
  const handle = async (method, input) => {
    const url = new URL(input, 'http://localhost')
    if (url.pathname === '/api/auth/_log') return ok({})
    if (method !== 'GET') return fail(403, '実データの閲覧用です。予約・シフト・打刻の変更は保存しません。')
    if (url.pathname === '/api/auth/session') return ok(null)
    const { trainer, stores } = await context
    if (url.pathname === '/api/auth/trainer-token') return ok({ trainer: { id: trainer.id, name: trainer.full_name, storeId: trainer.store_id, stores: stores.map(store => ({ id: store.id, name: store.name, calendarId: store.calendar_id })) } })
    if (url.pathname === '/api/admin/stores/options') return ok({ stores: stores.map(store => ({ id: store.id, name: store.name })) })
    if (url.pathname === '/api/admin/diet-updates') return ok({ unreadCount: 0, unreadMemberIds: [] })
    if (url.pathname === '/api/trainer/attendance') {
      const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
      const month = url.searchParams.get('month') || date.slice(0, 7)
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail(400, '月を確認してください')
      const [year, number] = month.split('-').map(Number)
      const nextMonth = `${number === 12 ? year + 1 : year}-${String(number === 12 ? 1 : number + 1).padStart(2, '0')}-01`
      const base = 'id, shift_id, work_date, scheduled_start, scheduled_end, clock_in, clock_out, attended'
      const read = fields => db.from('trainer_attendance_records').select(fields).eq('trainer_id', trainer.id).gte('work_date', `${month}-01`).lt('work_date', nextMonth).order('work_date', { ascending: false })
      let records = await read(`${base}, checked_in_at, checked_out_at`)
      if (records.error?.message?.includes('checked_')) records = await read(`${base}, checked_in_at`)
      if (records.error?.message?.includes('checked_in_at')) records = await read(base)
      if (records.error) return fail(502, '出勤履歴を確認できませんでした')
      const shifts = await db.from('trainer_shifts').select('id, start_time, end_time').eq('trainer_id', trainer.id).gte('start_time', `${date}T00:00:00+09:00`).lt('start_time', `${date}T23:59:59+09:00`)
      if (shifts.error) return fail(502, 'シフトを確認できませんでした')
      return ok({ trainer: { id: trainer.id, name: trainer.full_name, storeId: trainer.store_id }, date, punchesAvailable: false, nextShift: null,
        shifts: (shifts.data || []).map(shift => {
          const record = (records.data || []).find(row => row.shift_id === shift.id)
          return { id: shift.id, startTime: shift.start_time, endTime: shift.end_time, attendanceId: record?.id || null, attended: record?.attended || false, checkedInAt: record?.checked_in_at || null, checkedOutAt: record?.checked_out_at || null }
        }),
        history: { month, items: (records.data || []).filter(record => record.attended || record.checked_in_at).map(record => ({ id: record.id, date: record.work_date, attended: record.attended, checkedInAt: record.checked_in_at || null, checkedOutAt: record.checked_out_at || null, scheduledStart: record.scheduled_start || record.clock_in, scheduledEnd: record.scheduled_end || record.clock_out })) },
      })
    }
    if (!allowed.has(url.pathname)) return fail(404, '閲覧用の画面では利用できません')
    const target = new URL(url.pathname, 'https://reserve7.vercel.app')
    target.search = url.search
    target.searchParams.set('token', trainer.access_token)
    const response = await fetch(target, { method: 'GET', redirect: 'error', headers: { 'Cache-Control': 'no-cache' } })
    if (!response.ok) return fail(response.status, '本番の情報を読み込めませんでした')
    const body = await response.json()
    if (url.pathname === '/api/calendar') {
      const data = body.data || body
      data.reservations = (data.reservations || []).map(row => ({ id: row.id, title: row.title, startTime: row.startTime, endTime: row.endTime, calendarId: row.calendarId, trainerId: row.trainerId, client: { id: row.client?.id, fullName: row.client?.fullName, plan: row.client?.plan } }))
      data.trainers = (data.trainers || []).map(row => ({ id: row.id, name: row.name }))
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
