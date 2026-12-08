import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { autoBreakMinutes, getPayrollMonthRange } from '@/lib/payroll'
import { addWorkDays, templateShiftsForDate, tokyoWorkDate, validWorkDate, workDayRange, type WorkException, type WorkShift, type WorkTemplate } from '@/lib/trainer-workdays'

export const dynamic = 'force-dynamic'
type Trainer = { id: string; full_name: string; store_id: string; break_rule_threshold_minutes?: number; break_rule_minutes?: number }
type Attendance = { id: string; trainer_id: string; shift_id: string | null; work_date: string; scheduled_start: string | null; scheduled_end: string | null; clock_in: string; clock_out: string; attended?: boolean; checked_in_at?: string | null; checked_out_at?: string | null }
const baseColumns = 'id, trainer_id, shift_id, work_date, scheduled_start, scheduled_end, clock_in, clock_out, attended'
const iso = (value: string) => new Date(value).toISOString()
const response = (body: object) => NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } })

async function verifyTrainer(token: string | null): Promise<Trainer | null> {
  if (!token) return null
  let result = await supabaseAdmin.from('trainers').select('id, full_name, store_id, break_rule_threshold_minutes, break_rule_minutes').eq('access_token', token).eq('status', 'active').single()
  if (result.error?.message?.includes('break_rule')) result = await supabaseAdmin.from('trainers').select('id, full_name, store_id').eq('access_token', token).eq('status', 'active').single() as any
  return result.error ? null : result.data as Trainer | null
}

async function readAttendance(trainerId: string, start: string, end: string) {
  const read = (columns: string) => supabaseAdmin.from('trainer_attendance_records').select(columns).eq('trainer_id', trainerId).gte('work_date', start).lt('work_date', end).order('work_date', { ascending: false })
  let result = await read(`${baseColumns}, checked_in_at, checked_out_at`)
  const punchesAvailable = !result.error
  if (result.error && /checked_(in|out)_at/.test(result.error.message)) {
    result = await read(`${baseColumns}, checked_in_at`)
    if (result.error?.message?.includes('checked_in_at')) result = await read(baseColumns)
  }
  if (result.error) throw result.error
  return { records: (result.data || []) as unknown as Attendance[], punchesAvailable }
}

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams
    const trainer = await verifyTrainer(params.get('token'))
    if (!trainer) return NextResponse.json({ error: '認証できませんでした' }, { status: 401 })
    const date = params.get('date') || tokyoWorkDate()
    const month = params.get('month') || date.slice(0, 7)
    if (!validWorkDate(date) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: '日付を確認してください' }, { status: 400 })
    const monthRange = getPayrollMonthRange(month)
    const rangeEnd = addWorkDays(date, 31)
    const [shiftResult, templateResult, exceptionResult, monthlyAttendance, currentAttendance] = await Promise.all([
      supabaseAdmin.from('trainer_shifts').select('id, start_time, end_time').eq('trainer_id', trainer.id).gte('start_time', workDayRange(date).startIso).lt('start_time', workDayRange(rangeEnd).startIso).order('start_time'),
      supabaseAdmin.from('trainer_shift_templates').select('id, trainer_id, day_of_week, start_time, end_time').eq('trainer_id', trainer.id),
      supabaseAdmin.from('trainer_shift_template_exceptions').select('trainer_id, template_id, work_date, start_time, end_time').eq('trainer_id', trainer.id).gte('work_date', date).lt('work_date', rangeEnd),
      readAttendance(trainer.id, monthRange.monthStartDate, monthRange.nextMonthStartDate),
      date.startsWith(month) ? Promise.resolve(null) : readAttendance(trainer.id, date, addWorkDays(date, 1)),
    ])
    const attendance = { records: [...monthlyAttendance.records, ...(currentAttendance?.records || [])], punchesAvailable: monthlyAttendance.punchesAvailable && (currentAttendance?.punchesAvailable ?? true) }
    if (shiftResult.error) throw shiftResult.error
    if (templateResult.error) throw templateResult.error
    if (exceptionResult.error && !['42P01', 'PGRST205'].includes(exceptionResult.error.code)) throw exceptionResult.error
    const shifts = (shiftResult.data || []) as WorkShift[]
    const templates = (templateResult.data || []) as WorkTemplate[]
    const exceptions = (exceptionResult.data || []) as WorkException[]
    const forDate = (day: string) => {
      const manual = shifts.filter(shift => tokyoWorkDate(shift.start_time) === day)
      return [...manual, ...templateShiftsForDate(trainer.id, day, templates, exceptions, manual)].sort((a, b) => a.start_time.localeCompare(b.start_time))
    }
    const todayRecords = attendance.records.filter(record => record.work_date === date)
    const items = forDate(date).map(shift => {
      const record = todayRecords.find(row => row.shift_id === shift.id || (!row.shift_id && row.scheduled_start && iso(row.scheduled_start) === iso(shift.start_time)))
      return { id: shift.id, startTime: shift.start_time, endTime: shift.end_time, attendanceId: record?.id || null, attended: record?.attended === true || !!record?.checked_in_at, checkedInAt: record?.checked_in_at || null, checkedOutAt: record?.checked_out_at || null }
    })
    // A removed or changed shift must not hide a punch that was already saved.
    for (const record of todayRecords.filter(row => row.attended || row.checked_in_at)) {
      if (!items.some(item => item.attendanceId === record.id)) items.push({ id: `record:${record.id}`, startTime: record.scheduled_start || record.clock_in, endTime: record.scheduled_end || record.clock_out, attendanceId: record.id, attended: true, checkedInAt: record.checked_in_at || null, checkedOutAt: record.checked_out_at || null })
    }
    let nextShift: { date: string; startTime: string; endTime: string } | null = null
    if (items.length === 0) for (let offset = 1; offset <= 30; offset++) {
      const nextDate = addWorkDays(date, offset)
      const shift = forDate(nextDate)[0]
      if (shift) { nextShift = { date: nextDate, startTime: shift.start_time, endTime: shift.end_time }; break }
    }
    return response({ trainer: { id: trainer.id, name: trainer.full_name, storeId: trainer.store_id }, date, shifts: items, nextShift,
      punchesAvailable: attendance.punchesAvailable,
      history: { month, items: attendance.records.filter(record => record.work_date.startsWith(month) && (record.attended || record.checked_in_at)).map(record => ({ id: record.id, date: record.work_date, checkedInAt: record.checked_in_at || null, checkedOutAt: record.checked_out_at || null, attended: record.attended === true, scheduledStart: record.scheduled_start || record.clock_in, scheduledEnd: record.scheduled_end || record.clock_out })) },
    })
  } catch (error) {
    console.error('Trainer attendance GET error:', error)
    return NextResponse.json({ error: '出退勤の記録を取得できませんでした' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const trainer = await verifyTrainer(typeof body.token === 'string' ? body.token : null)
    if (!trainer) return NextResponse.json({ error: '認証できませんでした' }, { status: 401 })
    const action = body.action || (body.attended === true ? 'check_in' : '')
    if (!['check_in', 'check_out'].includes(action)) return NextResponse.json({ error: '打刻の種類を確認してください' }, { status: 400 })
    const today = tokyoWorkDate()
    let shift: { id: string | null; start_time: string; end_time: string } | null = null
    let templateId: string | null = null
    if (action === 'check_out') {
      const { data, error } = await supabaseAdmin.from('trainer_attendance_records').select(baseColumns).eq('id', body.attendanceId || '').eq('trainer_id', trainer.id).single()
      if (error || !data) return NextResponse.json({ error: '出勤記録が見つかりません' }, { status: 404 })
      if (data.work_date !== today) return NextResponse.json({ error: '当日の記録のみ打刻できます' }, { status: 403 })
      shift = { id: data.shift_id, start_time: data.scheduled_start || data.clock_in, end_time: data.scheduled_end || data.clock_out }
    } else if (typeof body.shiftId === 'string' && body.shiftId.startsWith('template:')) {
      const parts = body.shiftId.split(':')
      if (parts.length !== 3 || parts[2] !== today) return NextResponse.json({ error: '当日のシフトを選択してください' }, { status: 403 })
      templateId = parts[1]
      const [template, exceptions] = await Promise.all([
        supabaseAdmin.from('trainer_shift_templates').select('id, trainer_id, day_of_week, start_time, end_time').eq('id', templateId).eq('trainer_id', trainer.id).single(),
        supabaseAdmin.from('trainer_shift_template_exceptions').select('trainer_id, template_id, work_date, start_time, end_time').eq('trainer_id', trainer.id).eq('work_date', today),
      ])
      if (template.error || exceptions.error) return NextResponse.json({ error: '固定シフトを確認できませんでした' }, { status: 409 })
      const canonical = templateShiftsForDate(trainer.id, today, [template.data as WorkTemplate], (exceptions.data || []) as WorkException[], [])[0]
      if (canonical) shift = { id: null, start_time: canonical.start_time, end_time: canonical.end_time }
    } else {
      const { data, error } = await supabaseAdmin.from('trainer_shifts').select('id, start_time, end_time').eq('id', body.shiftId || '').eq('trainer_id', trainer.id).single()
      if (!error) shift = data
    }
    if (!shift) return NextResponse.json({ error: 'シフトが見つかりません' }, { status: 404 })
    if (tokyoWorkDate(shift.start_time) !== today) return NextResponse.json({ error: '当日のシフトのみ打刻できます' }, { status: 403 })
    const result = await supabaseAdmin.rpc('record_trainer_attendance_punch', {
      p_trainer_id: trainer.id, p_shift_id: shift.id, p_template_id: templateId, p_work_date: today,
      p_scheduled_start: shift.start_time, p_scheduled_end: shift.end_time,
      p_break_minutes: autoBreakMinutes(shift.start_time, shift.end_time, { thresholdMinutes: trainer.break_rule_threshold_minutes ?? 480, breakMinutes: trainer.break_rule_minutes ?? 120 }),
      p_action: action,
    })
    if (result.error) {
      if (['PGRST202', '42883', '42703'].includes(result.error.code)) return NextResponse.json({ error: '打刻の保存先に接続できません。保存は完了していません。' }, { status: 503 })
      console.error('Attendance punch failed:', result.error)
      return NextResponse.json({ error: '打刻を保存できませんでした。出勤済みか日付を確認してください。' }, { status: 409 })
    }
    return response({ success: true, attendance: result.data })
  } catch (error) {
    console.error('Trainer attendance POST error:', error)
    return NextResponse.json({ error: '打刻を保存できませんでした' }, { status: 500 })
  }
}
