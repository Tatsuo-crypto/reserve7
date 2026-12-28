import { NextRequest, NextResponse } from 'next/server'
export const dynamic = 'force-dynamic'
import { supabaseAdmin } from '@/lib/supabase'
import { getAuthenticatedUser, createErrorResponse, createSuccessResponse } from '@/lib/api-utils'
import { countsAsMember, japanDate } from '@/lib/membership-ledger'
import { applyCurrentMembership } from '@/lib/membership-utils'

type MembershipHistoryStatus = {
  status: 'active' | 'suspended' | 'withdrawn'
  start_date: string
  end_date: string | null
  plan?: string | null
  monthly_fee?: number | null
}

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await getAuthenticatedUser()
    
    if (!user) {
      return createErrorResponse('認証が必要です', 401)
    }

    if (!user.isAdmin) {
      return createErrorResponse('管理者権限が必要です', 403)
    }

    const { id } = params

    // Get member by ID
    const { data: member, error } = await supabaseAdmin
      .from('users')
      .select(`
        id,
        full_name,
        email,
        google_calendar_email,
        plan,
        status,
        store_id,
        shared_calendar_store_ids,
        monthly_fee,
        billing_start_month,
        created_at,
        memo,
        access_token,
        online_reminder_enabled,
        push_notification_enabled,
        birth_date,
        age,
        gender,
        height_cm,
        activity_level,
        target_weight_kg
      `)
      .eq('id', id)
      .single()

    if (error || !member) {
      console.error('Database error:', error)
      return createErrorResponse('会員が見つかりません', 404)
    }

    const { data: histories, error: historyError } = await supabaseAdmin
      .from('membership_history')
      .select('status, start_date, end_date, plan, monthly_fee')
      .eq('user_id', id)
      .order('start_date', { ascending: true })

    if (historyError) {
      console.error('Membership history fetch error:', historyError)
    }

    const nowISO = new Date().toISOString()
    const [settingsResult, reservationResult, trainingResult] = await Promise.all([
      supabaseAdmin
        .from('lifestyle_settings')
        .select('visible_items, visible_tabs, quit_goals, habit_targets')
        .eq('user_id', id)
        .maybeSingle(),
      supabaseAdmin
        .from('reservations')
        .select('id, title, start_time, end_time, notes')
        .eq('client_id', id)
        .gte('start_time', nowISO)
        .order('start_time', { ascending: true })
        .limit(1),
      supabaseAdmin
        .from('training_sessions')
        .select('id, session_date, session_type, trainer_id, trainers:trainer_id(full_name), training_exercises(id)')
        .eq('user_id', id)
        .order('session_date', { ascending: false })
        .limit(3),
    ])

    if (settingsResult.error) {
      console.error('Lifestyle settings fetch error:', settingsResult.error)
    }
    if (reservationResult.error) {
      console.error('Next reservation fetch error:', reservationResult.error)
    }
    if (trainingResult.error) {
      console.error('Training sessions fetch error:', trainingResult.error)
    }

    let pushSubscriptionCount = 0
    try {
      const { count, error: subscriptionError } = await supabaseAdmin
        .from('push_subscriptions')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', id)

      if (subscriptionError) {
        console.warn('Push subscription count fetch error:', subscriptionError.message)
      } else {
        pushSubscriptionCount = count || 0
      }
    } catch (subscriptionError) {
      console.warn('push_subscriptions table is not ready yet.')
    }

    const lifestyleSettings = settingsResult.data || null
    const visibleTabs = lifestyleSettings?.visible_tabs || {}
    const dietSupportEnabled = Boolean(visibleTabs.input || visibleTabs.analyze || visibleTabs.progress)
    const recentTrainingSessions = (trainingResult.data || []).map((session: any) => ({
      id: session.id,
      sessionDate: session.session_date,
      sessionType: session.session_type,
      trainerName: (Array.isArray(session.trainers) ? session.trainers[0]?.full_name : session.trainers?.full_name) || null,
      exerciseCount: (session.training_exercises || []).length,
    }))

    const today = japanDate()
    const history = (histories || []) as MembershipHistoryStatus[]
    return createSuccessResponse({
      ...applyCurrentMembership(member, history, today),
      nextPlanStart: history.find(row => row.start_date > today && countsAsMember(row, today))?.start_date ?? null,
      ...(historyError ? { planUnavailable: true } : {}),
      lifestyle_settings: lifestyleSettings,
      diet_support_enabled: dietSupportEnabled,
      push_subscription_count: pushSubscriptionCount,
      next_reservation: reservationResult.data?.[0] || null,
      recent_training_sessions: recentTrainingSessions,
    })
  } catch (error) {
    console.error('Member API error:', error)
    return createErrorResponse('Internal server error', 500)
  }
}
