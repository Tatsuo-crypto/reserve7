import { NextRequest, NextResponse } from 'next/server'
export const dynamic = 'force-dynamic'
import { supabaseAdmin } from '@/lib/supabase'
import { tokyoWorkDate, validWorkDate, workDayOfWeek } from '@/lib/trainer-workdays'

function validTimes(start: string, end: string) {
  return Number.isFinite(Date.parse(start)) && Number.isFinite(Date.parse(end)) && Date.parse(end) > Date.parse(start) && Date.parse(end) - Date.parse(start) <= 86400000
}

async function templateException(trainerId: string, templateId: string, date: string) {
  if (!validWorkDate(date)) return null
  const { data, error } = await supabaseAdmin.from('trainer_shift_templates').select('id, trainer_id, day_of_week, start_time, end_time').eq('id', templateId).eq('trainer_id', trainerId).single()
  if (error || !data || data.day_of_week !== workDayOfWeek(date)) return null
  return { trainer_id: trainerId, template_id: data.id, work_date: date, start_time: data.start_time, end_time: data.end_time }
}

// Helper to verify trainer token
async function verifyTrainerToken(token: string | null) {
  if (!token) return null
  
  const { data: trainer, error } = await supabaseAdmin
    .from('trainers')
    .select('id, full_name, store_id')
    .eq('access_token', token)
    .eq('status', 'active')
    .single()
    
  if (error || !trainer) return null
  return trainer
}

// GET /api/trainer/shifts
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token')
    const start = searchParams.get('start')
    const end = searchParams.get('end')

    if (!token || !start || !end) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 })
    }
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(end) <= Date.parse(start) || Date.parse(end) - Date.parse(start) > 32 * 86400000) {
      return NextResponse.json({ error: '表示する期間を確認してください' }, { status: 400 })
    }

    const trainer = await verifyTrainerToken(token)
    if (!trainer) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: shifts, error } = await supabaseAdmin
      .from('trainer_shifts')
      .select('*')
      .eq('trainer_id', trainer.id)
      .gte('end_time', start)
      .lte('start_time', end)
      .order('start_time')

    if (error) throw error

    const exceptionResult = await supabaseAdmin.from('trainer_shift_template_exceptions').select('trainer_id, template_id, work_date, start_time, end_time')
      .eq('trainer_id', trainer.id).gte('work_date', tokyoWorkDate(start)).lte('work_date', tokyoWorkDate(end))
    if (exceptionResult.error && !['42P01', 'PGRST205'].includes(exceptionResult.error.code)) throw exceptionResult.error
    return NextResponse.json({ shifts, exceptions: exceptionResult.data || [] }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Trainer shifts GET error:', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}

// POST /api/trainer/shifts
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { token, startTime, endTime } = body

    if (!token || !startTime || !endTime) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 })
    }

    const trainer = await verifyTrainerToken(token)
    if (!trainer) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!validTimes(startTime, endTime)) return NextResponse.json({ error: '開始と終了の日時を確認してください' }, { status: 400 })
    if (body.templateId && tokyoWorkDate(startTime) !== body.workDate) return NextResponse.json({ error: '固定シフトの日付を確認してください' }, { status: 400 })
    const exception = body.templateId ? await templateException(trainer.id, body.templateId, body.workDate || '') : null
    if (body.templateId && !exception) return NextResponse.json({ error: '固定シフトが見つかりません' }, { status: 404 })

    const { data: shift, error } = await supabaseAdmin
      .from('trainer_shifts')
      .insert({
        trainer_id: trainer.id,
        start_time: startTime,
        end_time: endTime
      })
      .select()
      .single()

    if (error) throw error

    if (exception) {
      const savedException = await supabaseAdmin.from('trainer_shift_template_exceptions').upsert(exception, { onConflict: 'trainer_id,work_date,template_id,start_time,end_time' })
      if (savedException.error) {
        await supabaseAdmin.from('trainer_shifts').delete().eq('id', shift.id).eq('trainer_id', trainer.id)
        throw savedException.error
      }
    }

    return NextResponse.json({ shift })
  } catch (error) {
    console.error('Trainer shifts POST error:', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}

// PUT /api/trainer/shifts
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json()
    const { token, id, startTime, endTime } = body

    if (!token || !id || !startTime || !endTime) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 })
    }

    const trainer = await verifyTrainerToken(token)
    if (!trainer) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!validTimes(startTime, endTime)) return NextResponse.json({ error: '開始と終了の日時を確認してください' }, { status: 400 })

    // Verify ownership
    const { data: existing } = await supabaseAdmin
      .from('trainer_shifts')
      .select('trainer_id')
      .eq('id', id)
      .single()

    if (!existing || existing.trainer_id !== trainer.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
    }

    const { data: shift, error } = await supabaseAdmin
      .from('trainer_shifts')
      .update({
        start_time: startTime,
        end_time: endTime
      })
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    return NextResponse.json({ shift })
  } catch (error) {
    console.error('Trainer shifts PUT error:', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}

// DELETE /api/trainer/shifts
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token')
    const id = searchParams.get('id')
    const templateId = searchParams.get('templateId')

    if (!token || (!id && !templateId)) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 })
    }

    const trainer = await verifyTrainerToken(token)
    if (!trainer) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (templateId) {
      const exception = await templateException(trainer.id, templateId, searchParams.get('workDate') || '')
      if (!exception) return NextResponse.json({ error: '固定シフトが見つかりません' }, { status: 404 })
      const result = await supabaseAdmin.from('trainer_shift_template_exceptions').upsert(exception, { onConflict: 'trainer_id,work_date,template_id,start_time,end_time' })
      if (result.error) throw result.error
      return NextResponse.json({ success: true })
    }

    // Verify ownership
    const { data: existing } = await supabaseAdmin
      .from('trainer_shifts')
      .select('trainer_id')
      .eq('id', id)
      .single()

    if (!existing || existing.trainer_id !== trainer.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
    }

    const { error } = await supabaseAdmin
      .from('trainer_shifts')
      .delete()
      .eq('id', id)

    if (error) throw error

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Trainer shifts DELETE error:', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}
