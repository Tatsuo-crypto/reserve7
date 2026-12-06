import { NextRequest, NextResponse } from 'next/server'
export const dynamic = 'force-dynamic'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdminAuth, handleApiError } from '@/lib/api-utils'
import { isGoogleEventColorId } from '@/lib/google-calendar-colors'

// GET /api/admin/trainers?storeId=...&status=active|inactive&query=...
export async function GET(request: NextRequest) {
  try {
    // Check authentication (Session or Token)
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token')
    
    let user = null

    if (token) {
      // Trainer token authentication
      const { data: trainer, error } = await supabaseAdmin
        .from('trainers')
        .select('id, full_name, email, store_id')
        .eq('access_token', token)
        .eq('status', 'active')
        .single()

      if (error || !trainer) {
        return NextResponse.json({ error: '無効なトークンです' }, { status: 401 })
      }
      
      // Valid trainer
    } else {
      // Admin session authentication
      const auth = await requireAdminAuth()
      if (auth instanceof NextResponse) return auth
    }

    const storeId = searchParams.get('storeId')
    if (searchParams.get('booking') === 'true') {
      const { data, error } = await supabaseAdmin
        .from('trainers')
        .select('id, full_name, store_id, status')
        .eq('status', 'active')
        .order('full_name', { ascending: true })
      if (error) throw error
      return NextResponse.json({ trainers: data || [] })
    }
    const status = searchParams.get('status') // active | inactive | all
    const query = searchParams.get('query') // name or email partial

    let q = supabaseAdmin
      .from('trainers')
      .select('id, full_name, email, store_id, status, phone, notes, created_at, updated_at, access_token, google_calendar_id, google_calendar_color_id, payroll_enabled, daily_transportation_cost, trainer_pay_rates(id, hourly_wage, effective_from, effective_to)')
      .order('full_name', { ascending: true })

    if (storeId) {
      // storeId could be a UUID or a calendar email - resolve to UUID if needed
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storeId)
      if (isUUID) {
        q = q.eq('store_id', storeId)
      } else {
        // Assume it's a calendar_id (email), resolve to store UUID
        const { data: store } = await supabaseAdmin
          .from('stores')
          .select('id')
          .eq('calendar_id', storeId)
          .single()
        if (store) {
          q = q.eq('store_id', store.id)
        } else {
          q = q.eq('store_id', storeId) // fallback
        }
      }
    }
    if (status && status !== 'all') q = q.eq('status', status)
    if (query && query.trim()) {
      // simple ilike on name OR email
      q = q.or(`full_name.ilike.%${query}%,email.ilike.%${query}%`)
    }

    const { data, error } = await q
    if (error?.code === '42703' && error.message.includes('google_calendar_color_id')) {
      const fallback = await q.select('id, full_name, email, store_id, status, phone, notes, created_at, updated_at, access_token, google_calendar_id, payroll_enabled, daily_transportation_cost, trainer_pay_rates(id, hourly_wage, effective_from, effective_to)')
      if (fallback.error) throw fallback.error
      return NextResponse.json({ trainers: fallback.data ?? [], calendarColorsAvailable: false })
    }
    if (error) throw error

    return NextResponse.json({ trainers: data ?? [], calendarColorsAvailable: true })
  } catch (error) {
    return handleApiError(error, 'Admin trainers GET')
  }
}

// POST /api/admin/trainers
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAdminAuth()
    if (auth instanceof NextResponse) return auth

    const body = await request.json()
    const rawFullName = body?.fullName
    const rawEmail = body?.email
    const rawStoreId = body?.storeId
    const status = body?.status ?? 'active'
    const phone = body?.phone
    const notes = body?.notes
    const googleCalendarId = body?.googleCalendarId
    const googleCalendarColorId = body?.googleCalendarColorId
    if (googleCalendarColorId != null && !isGoogleEventColorId(googleCalendarColorId)) {
      return NextResponse.json({ error: 'Googleカレンダーの色を選択してください' }, { status: 400 })
    }
    const payrollEnabled = body?.payrollEnabled === true
    const dailyTransportationCost = Number.isFinite(Number(body?.dailyTransportationCost)) ? Math.max(0, Math.floor(Number(body?.dailyTransportationCost))) : 0
    const hourlyWage = Number.isFinite(Number(body?.hourlyWage)) ? Math.max(0, Math.floor(Number(body?.hourlyWage))) : null
    const hourlyWageEffectiveFrom = typeof body?.hourlyWageEffectiveFrom === 'string' ? body.hourlyWageEffectiveFrom : null

    const fullName = typeof rawFullName === 'string' ? rawFullName.trim() : ''
    const emailStr = typeof rawEmail === 'string' ? rawEmail.trim() : ''
    const email = emailStr === '' ? null : emailStr
    const storeId = typeof rawStoreId === 'string' ? rawStoreId.trim() : ''

    const missing: string[] = []
    if (!fullName) missing.push('氏名')
    // if (!email) missing.push('メール') // Email is now optional
    if (!storeId) missing.push('担当店舗')
    if (missing.length > 0) {
      console.warn('Admin trainers POST missing fields:', { body, parsed: { fullName, email, storeId } })
      return NextResponse.json({ error: `${missing.join('、')} は必須です` }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('trainers')
      .insert({ 
        full_name: fullName, 
        email, 
        store_id: storeId, 
        status, 
        phone, 
        notes,
        google_calendar_id: googleCalendarId || null,
        ...(isGoogleEventColorId(googleCalendarColorId) ? { google_calendar_color_id: googleCalendarColorId } : {}),
        payroll_enabled: payrollEnabled,
        daily_transportation_cost: dailyTransportationCost
      })
      .select('id, full_name, email, store_id, status, phone, notes, created_at, updated_at, access_token, google_calendar_id, payroll_enabled, daily_transportation_cost')
      .single()

    if (error) throw error

    if (data?.id && hourlyWage !== null && hourlyWageEffectiveFrom) {
      const { error: rateError } = await supabaseAdmin
        .from('trainer_pay_rates')
        .insert({
          trainer_id: data.id,
          hourly_wage: hourlyWage,
          effective_from: hourlyWageEffectiveFrom
        })
      if (rateError) throw rateError
    }

    return NextResponse.json({ trainer: data })
  } catch (error) {
    return handleApiError(error, 'Admin trainers POST')
  }
}
