import { NextRequest, NextResponse } from 'next/server'
export const dynamic = 'force-dynamic'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdminAuth, handleApiError } from '@/lib/api-utils'
import { createGoogleCalendarService } from '@/lib/google-calendar'
import { generateReservationTitle, updateMonthlyTitles, updateAllTitles, usesCumulativeCount, getPersonalSessionNotificationLabel } from '@/lib/title-utils'
import { sendTrainerNotification, sendClientNotification } from '@/lib/email'
import { sendPushNotificationToUser } from '@/lib/push'
import { runBackgroundTask } from '@/lib/background-task'
import { createReservationCalendarEvent, markCalendarCreatePending } from '@/lib/reservation-calendar-sync'
import { findBookingStore, findTrainerBookingConflict } from '@/lib/booking-store'
import { resolveTrialBooking } from '@/lib/booking-trial'
import { getReservationStoreName } from '@/lib/reservation-store'

export async function POST(request: NextRequest) {
  try {
    let user = null
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token')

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

      // Get store calendar_id
      const { data: store, error: storeError } = await supabaseAdmin
        .from('stores')
        .select('calendar_id')
        .eq('id', trainer.store_id)
        .single()

      if (storeError) {
        console.error('Store lookup error:', storeError)
      }

      user = {
        id: trainer.id,
        email: trainer.email,
        name: trainer.full_name,
        isAdmin: false,
        isTrainer: true,
        storeId: trainer.store_id,
        calendarId: store?.calendar_id // Use calendar_id from stores table (email format)
      }
    } else {
      // Admin session authentication
      const authResult = await requireAdminAuth()
      if (authResult instanceof NextResponse) {
        return authResult
      }
      user = authResult.user
    }

    const body = await request.json()

    // Validate input
    const { clientId, startTime, duration, notes } = body
    let trainerId = body.trainerId || null

    const selectedStore = await findBookingStore((user as any).isTrainer
      ? (body.storeId || body.calendarId || user.storeId)
      : user.storeId)
    if (!selectedStore) {
      return NextResponse.json({ error: '予約先の店舗が見つかりません' }, { status: 400 })
    }
    if (!(user as any).isTrainer && (body.storeId || body.calendarId)) {
      const submittedStore = await findBookingStore(body.storeId || body.calendarId)
      if (submittedStore?.id !== selectedStore.id) {
        return NextResponse.json({ error: '店舗が切り替わっています。画面を再読み込みして予約してください。' }, { status: 409 })
      }
    }
    const calendarId = selectedStore.calendar_id

    if (!clientId || !startTime || !duration) {
      return NextResponse.json(
        { error: '会員ID、開始時間、セッション時間は必須です' },
        { status: 400 }
      )
    }

    // Calculate end time from duration
    const startDateTime = new Date(startTime)
    const endDateTime = new Date(startDateTime.getTime() + duration * 60 * 1000)
    if (!Number.isFinite(Number(duration)) || Number(duration) <= 0 || isNaN(startDateTime.getTime()) || isNaN(endDateTime.getTime())) {
      return NextResponse.json({ error: '予約日時と時間を確認してください' }, { status: 400 })
    }

    // Handle blocked time vs trial vs regular reservation
    let clientUser = null
    let generatedTitle = ''
    let trialLink: { trial_user_id: string | null; public_trial_receipt: string | null } | undefined
    let mergedNotes = notes || null

    if (body.trialUserId !== undefined || body.trialReceipt !== undefined) {
      if (token || !user.isAdmin || request.headers.get('sec-fetch-site') === 'cross-site') {
        return NextResponse.json({ error: '管理者権限が必要です' }, { status: 403 })
      }
      if (clientId !== 'TRIAL' || !request.headers.get('content-type')?.startsWith('application/json') ||
          ![selectedStore.id, calendarId].includes(body.calendarId) || (notes != null && typeof notes !== 'string')) {
        return NextResponse.json({ error: '体験予約の内容を確認してください' }, { status: 400 })
      }
      try {
        const person = await resolveTrialBooking(selectedStore.id, body)
        if (!person) {
          return NextResponse.json({ error: '体験者を選び直してください' }, { status: 409 })
        }
        trialLink = { trial_user_id: person.trial_user_id, public_trial_receipt: person.public_trial_receipt }
        generatedTitle = `体験 - ${person.name}`
        mergedNotes = `[体験] ${person.name}${notes ? ` - ${notes}` : ''}`
      } catch {
        return NextResponse.json({ error: '体験者を確認できません。再度お試しください' }, { status: 503 })
      }
    }

    let trainerName: string | null = null
    let trainerCalendarEmail: string | null = null
    let trainerNotifyEmail: string | null = null

    if (clientId === 'BLOCKED') {
      // For blocked time, use special values
      generatedTitle = body.title || '予約不可'
      // If trainerId specified, fetch trainer name to display under the blocked label
      if (trainerId) {
        const { data: trainer, error: trainerErr } = await supabaseAdmin
          .from('trainers')
          .select('id, full_name')
          .eq('id', trainerId)
          .single()
        if (!trainerErr && trainer) {
          trainerName = trainer.full_name
        }
      }
    } else if (clientId === 'TRIAL') {
      if (!trialLink) generatedTitle = body.title || '体験予約'
    } else if (clientId === 'GUEST') {
      // For guest reservation, use provided title from request
      generatedTitle = body.title || 'ゲスト予約'
    } else if (clientId === 'TRAINING') {
      // For training reservation
      generatedTitle = body.title || '研修'
    } else {
      // Get client user by ID for regular reservations
      const { data: fetchedUser, error: clientError } = await supabaseAdmin
        .from('users')
        .select('id, full_name, email, google_calendar_email, store_id, plan, access_token')
        .eq('id', clientId)
        .single()

      if (clientError || !fetchedUser) {
        return NextResponse.json(
          { error: '会員が見つかりません' },
          { status: 404 }
        )
      }

      clientUser = fetchedUser
      if (fetchedUser.store_id !== selectedStore.id && fetchedUser.store_id !== calendarId) {
        const { data: sharedMember, error: sharedError } = await supabaseAdmin
          .from('users')
          .select('id')
          .eq('id', clientId)
          .contains('shared_calendar_store_ids', [selectedStore.id])
          .maybeSingle()
        if (sharedError || !sharedMember) {
          return NextResponse.json({ error: '選択中の店舗の会員を選んでください' }, { status: 400 })
        }
      }
      // Generate title based on chronological order
      generatedTitle = await generateReservationTitle(
        clientUser.id,
        clientUser.full_name,
        startDateTime
      )
    }


    // Check for overlapping reservations in the same calendar (excluding adjacent times)
    // Skip overlap check for 2nd store, BLOCKED, and TRAINING types
    if (calendarId !== 'tandjgym2goutenn@gmail.com' && clientId !== 'BLOCKED' && clientId !== 'TRAINING') {
      const { data: existingReservations, error: overlapError } = await supabaseAdmin
        .from('reservations')
        .select('id')
        .eq('calendar_id', calendarId)
        .gt('end_time', startDateTime.toISOString())
        .lt('start_time', endDateTime.toISOString())

      if (overlapError) {
        console.error('Overlap check error:', overlapError)
        return NextResponse.json(
          { error: '予約の重複チェックに失敗しました' },
          { status: 500 }
        )
      }

      if (existingReservations && existingReservations.length > 0) {
        return NextResponse.json(
          { error: 'この時間帯は既に予約されています' },
          { status: 409 }
        )
      }
    }

    // Check for blocked times that overlap with the reservation (skip if table doesn't exist)
    try {
      const { data: blockedTimes, error: blockedTimeError } = await supabaseAdmin
        .from('blocked_times')
        .select('id, reason, start_time, end_time')
        .eq('calendar_id', calendarId)
        .gt('end_time', startDateTime.toISOString())
        .lt('start_time', endDateTime.toISOString())

      if (blockedTimeError) {
        // If table doesn't exist, just log and continue
        if (blockedTimeError.code === 'PGRST116' || blockedTimeError.message.includes('does not exist')) {
          console.log('blocked_times table does not exist, skipping blocked time check')
        } else {
          console.error('Blocked time check error:', blockedTimeError)
          return NextResponse.json(
            { error: 'ブロック時間のチェックに失敗しました' },
            { status: 500 }
          )
        }
      } else if (blockedTimes && blockedTimes.length > 0) {
        const blockedTime = blockedTimes[0]
        return NextResponse.json(
          {
            error: `この時間帯は予約不可です（${blockedTime.reason}）`,
            blockedTime: {
              reason: blockedTime.reason,
              startTime: blockedTime.start_time,
              endTime: blockedTime.end_time
            }
          },
          { status: 409 }
        )
      }
    } catch (error) {
      console.log('Error checking blocked times, continuing with reservation creation:', error)
    }

    // Check for trainer shift availability
    // Skip this check for BLOCKED type (we want to be able to block off-hours)
    // Also skip for GUEST/TRIAL if we want to be flexible, but usually they should respect shifts too.
    // Let's enforce for all "active" reservation types (Client, Trial, Guest)
    if (clientId !== 'BLOCKED' && clientId !== 'TRAINING') {
      try {
        // 1. Get all active trainers for this store (use UUID storeId, not email calendarId)
        const storeUUID = selectedStore.id
        console.log('🔍 Shift check - storeUUID:', storeUUID)
        let trainerQuery = supabaseAdmin
          .from('trainers')
          .select('id')
          .eq('status', 'active')
        trainerQuery = trainerId ? trainerQuery.eq('id', trainerId) : trainerQuery.eq('store_id', storeUUID)
        const { data: trainers, error: trainersError } = await trainerQuery

        if (trainersError) {
          console.error('Error fetching trainers for shift check:', trainersError)
          return NextResponse.json(
            { error: 'トレーナーのシフトを確認できないため、予約を作成できません。時間を置いて再度お試しください。' },
            { status: 503 }
          )
        } else if (trainers && trainers.length > 0) {
          const trainerIds = trainers.map(t => t.id)

          // 指定されたトレーナーがいる場合は、そのトレーナー本人のシフトだけを確認する。
          // 指定がない場合は、店舗のいずれかのトレーナーが対応可能である必要がある。
          const candidateTrainerIds = trainerId ? [trainerId] : trainerIds
          const hasActiveCandidate = candidateTrainerIds.every(id => trainerIds.includes(id))
          if (!hasActiveCandidate) {
            return NextResponse.json(
              { error: '指定されたトレーナーは現在予約を受け付けていません。' },
              { status: 409 }
            )
          }

          // --- Compute JST-based day of week and time strings for template comparison ---
          const jstOffset = 9 * 60 * 60 * 1000
          const startJst = new Date(startDateTime.getTime() + jstOffset)
          const endJst = new Date(endDateTime.getTime() + jstOffset)
          const dayOfWeekJst = startJst.getUTCDay() // 0=Sun, 1=Mon, ...6=Sat
          const startHHMM = `${String(startJst.getUTCHours()).padStart(2, '0')}:${String(startJst.getUTCMinutes()).padStart(2, '0')}`
          const endHHMM = `${String(endJst.getUTCHours()).padStart(2, '0')}:${String(endJst.getUTCMinutes()).padStart(2, '0')}`

          console.log(`🔍 Shift check - JST day: ${dayOfWeekJst}, time: ${startHHMM}-${endHHMM}`)

          // Check 1: Actual trainer_shifts record - auto-assign trainer if found
          const { data: shifts, error: shiftsError } = await supabaseAdmin
            .from('trainer_shifts')
            .select('id, trainer_id')
            .in('trainer_id', candidateTrainerIds)
            .lte('start_time', startDateTime.toISOString())
            .gte('end_time', endDateTime.toISOString())
            .limit(1)

          if (shiftsError) {
            console.error('Error checking trainer shifts:', shiftsError)
            return NextResponse.json(
              { error: 'トレーナーのシフトを確認できないため、予約を作成できません。時間を置いて再度お試しください。' },
              { status: 503 }
            )
          }

          if (shifts && shifts.length > 0) {
            if (!trainerId) {
              trainerId = shifts[0].trainer_id
              console.log('Auto-assigned trainerId from shift:', trainerId)
            }
          } else {
            // Check 2: trainer_shift_templates for auto-assignment
            const { data: templates } = await supabaseAdmin
              .from('trainer_shift_templates')
              .select('id, trainer_id, day_of_week, start_time, end_time')
              .in('trainer_id', candidateTrainerIds)
              .eq('day_of_week', dayOfWeekJst)

            const matchingTemplate = templates && templates.find(t => {
              // DBのtime型は「09:00:00」、予約側は「09:00」になるため、分までにそろえて比較する。
              const templateStart = String(t.start_time).slice(0, 5)
              const templateEnd = String(t.end_time).slice(0, 5)
              return templateStart <= startHHMM && templateEnd >= endHHMM
            })

            if (matchingTemplate) {
              console.log('Template shift covers this time. Template:', matchingTemplate)
              if (!trainerId) {
                trainerId = matchingTemplate.trainer_id
                console.log('Auto-assigned trainerId from template:', trainerId)
              }
            } else {
              console.log('No shift/template found for this time - rejecting reservation')
              return NextResponse.json(
                { error: 'この時間帯はトレーナーのシフト外のため予約できません。シフト内の時間を選択してください。' },
                { status: 409 }
              )
            }
          }
        } else {
          return NextResponse.json(
            { error: 'この店舗に予約可能なトレーナーのシフトがありません。' },
            { status: 409 }
          )
        }
      } catch (error) {
        console.error('Shift availability check failed:', error)
        return NextResponse.json(
          { error: 'トレーナーのシフト確認に失敗したため、予約を作成できません。' },
          { status: 503 }
        )
      }
    }

    // Fetch trainer info after shift auto-assignment
    if (trainerId) {
      const { data: trainerInfo, error: trainerErr } = await supabaseAdmin
        .from('trainers')
        .select('id, full_name, email, google_calendar_id')
        .eq('id', trainerId)
        .eq('status', 'active')
        .single()

      if (trainerErr || !trainerInfo) {
        return NextResponse.json({ error: '選択したトレーナーは現在予約を受け付けていません' }, { status: 409 })
      }
      const conflict = clientId === 'BLOCKED' ? null : await findTrainerBookingConflict(trainerId, startDateTime.toISOString(), endDateTime.toISOString())
      if (conflict) {
        return NextResponse.json({ error: `${getReservationStoreName(conflict.calendar_id)}で、このトレーナーの予約が重なっています。別の時間または担当者を選んでください。` }, { status: 409 })
      }
      if (trainerInfo) {
        trainerName = trainerInfo.full_name
        trainerCalendarEmail = trainerInfo.google_calendar_id || null
        // 招待メール送信先: google_calendar_id（Gmail）を優先、なければemailを使用
        trainerNotifyEmail = trainerInfo.google_calendar_id || trainerInfo.email || null
        console.log('Trainer info resolved:', { trainerName, trainerCalendarEmail, trainerNotifyEmail })
      }
    }

    const calendarDebug = 'queued after DB save'

    // For TRAINING type: create one reservation per trainer on their store's calendar
    if (clientId === 'TRAINING' && body.trainingTrainerIds && body.trainingTrainerIds.length > 0) {
      const { data: trainingTrainers } = await supabaseAdmin
        .from('trainers')
        .select('id, full_name, store_id')
        .in('id', body.trainingTrainerIds)

      // Build a map from store UUID to calendar_id
      const trainerStoreIds = Array.from(new Set((trainingTrainers || []).map(t => t.store_id).filter(Boolean)))
      const { data: allStores } = await supabaseAdmin
        .from('stores')
        .select('id, calendar_id')
        .in('id', trainerStoreIds)

      const storeCalendarMap = new Map<string, string>()
      if (allStores) {
        for (const s of allStores) {
          if (s.calendar_id) storeCalendarMap.set(s.id, s.calendar_id)
        }
      }

      // Create one DB record per trainer. Calendar events are queued after DB save.
      const reservationRows: any[] = []
      for (const t of (trainingTrainers || [])) {
        const trainerCalId = storeCalendarMap.get(t.store_id) || calendarId

        reservationRows.push({
          client_id: null,
          title: generatedTitle,
          start_time: startDateTime.toISOString(),
          end_time: endDateTime.toISOString(),
          notes: mergedNotes,
          calendar_id: trainerCalId,
          external_event_id: null,
          trainer_id: t.id,
        })
      }

      const { data: reservations, error } = await supabaseAdmin
        .from('reservations')
        .insert(reservationRows)
        .select('id, title, start_time, end_time, notes, created_at, trainer_id, calendar_id')

      if (error) {
        console.error('Training reservation creation error:', error)
        return NextResponse.json(
          { error: '研修予約の作成に失敗しました', details: (error as any)?.message },
          { status: 500 }
        )
      }

      console.log(`✅ Created ${reservations?.length} training reservation records (1 per trainer)`)

      const reservationsByCalendar = new Map<string, string[]>()
      for (const reservation of reservations || []) {
        const ids = reservationsByCalendar.get((reservation as any).calendar_id) || []
        ids.push(reservation.id)
        reservationsByCalendar.set((reservation as any).calendar_id, ids)
      }

      if (reservationsByCalendar.size > 0) {
        const allReservationIds = Array.from(reservationsByCalendar.values()).flat()
        await supabaseAdmin
          .from('reservations')
          .update({
            calendar_sync_status: 'pending',
            calendar_sync_action: 'create',
            calendar_sync_error: null,
            calendar_sync_attempted_at: new Date().toISOString(),
          })
          .in('id', allReservationIds)
          .then(({ error }) => {
            if (error) console.error('Failed to mark training calendar sync pending:', error.message)
          })

        runBackgroundTask('training-calendar-create', async () => {
          const calendarService = createGoogleCalendarService()
          if (!calendarService) {
            await supabaseAdmin
              .from('reservations')
              .update({
                calendar_sync_status: 'skipped',
                calendar_sync_action: 'create',
                calendar_sync_error: 'Google Calendar service is not configured',
                calendar_sync_attempted_at: new Date().toISOString(),
              })
              .in('id', allReservationIds)
            return
          }

          for (const [trainerCalId, reservationIds] of Array.from(reservationsByCalendar.entries())) {
            try {
              const calResult = await calendarService.createEvent({
                reservationId: reservationIds[0],
                title: generatedTitle,
                startTime: startDateTime.toISOString(),
                endTime: endDateTime.toISOString(),
                clientName: generatedTitle,
                clientEmail: 'training@system',
                notes: notes || undefined,
                calendarId: trainerCalId,
              })

              await supabaseAdmin
                .from('reservations')
                .update({
                  external_event_id: calResult.eventId,
                  calendar_sync_status: 'synced',
                  calendar_sync_action: 'create',
                  calendar_sync_error: null,
                  calendar_sync_attempted_at: new Date().toISOString(),
                  calendar_synced_at: new Date().toISOString(),
                })
                .in('id', reservationIds)
            } catch (calErr) {
              await supabaseAdmin
                .from('reservations')
                .update({
                  calendar_sync_status: 'failed',
                  calendar_sync_action: 'create',
                  calendar_sync_error: calErr instanceof Error ? calErr.message : String(calErr),
                  calendar_sync_attempted_at: new Date().toISOString(),
                })
                .in('id', reservationIds)
            }
          }
        })
      }

      return NextResponse.json({
        reservation: reservations?.[0],
        totalRecords: reservations?.length,
        calendarDebug,
      }, { status: 201 })
    }

    const reservationData = {
      client_id: (clientId === 'BLOCKED' || clientId === 'TRIAL' || clientId === 'GUEST') ? null : clientUser!.id,
      ...trialLink,
      title: generatedTitle,
      start_time: startDateTime.toISOString(),
      end_time: endDateTime.toISOString(),
      notes: mergedNotes,
      calendar_id: calendarId,
      external_event_id: null,
      trainer_external_event_id: null,
      trainer_id: trainerId || null,
    }

    const { data: reservation, error } = await supabaseAdmin
      .from('reservations')
      .insert(reservationData)
      .select(`
        id,
        title,
        start_time,
        end_time,
        notes,
        created_at,
        external_event_id,
        users!client_id (
          id,
          full_name,
          email
        )
      `)
      .single()

    if (error) {
      console.error('Reservation creation error:', error)

      return NextResponse.json(
        { error: '予約の作成に失敗しました', details: (error as any)?.message || (error as any)?.hint || (error as any)?.code || null },
        { status: 500 }
      )
    }

    // Update all titles for this client to maintain correct numbering
    // For diet/counseling: use cumulative count (all time)
    // For personal training: use monthly count
    // Update all titles for this client to maintain correct numbering
    // For diet/counseling: use cumulative count (all time)
    // For personal training: use monthly count
    if (clientId !== 'BLOCKED' && clientId !== 'TRIAL' && clientId !== 'GUEST' && clientUser) {
      const plan = clientUser.plan || ''
      const isCumulative = usesCumulativeCount(plan)

      console.log('[Reservation API] Title update decision:', {
        clientName: clientUser.full_name,
        plan,
        isCumulative,
        willUse: isCumulative ? 'updateAllTitles (cumulative)' : 'updateMonthlyTitles (monthly)'
      })

      if (isCumulative) {
        // Diet/Counseling: cumulative count across all months
        await updateAllTitles(clientUser.id)
      } else {
        // Personal training: monthly reset
        const startJst = new Date(startDateTime.getTime() + 9 * 60 * 60 * 1000)
        const startMonth = startJst.getUTCMonth()
        const startYear = startJst.getUTCFullYear()
        await updateMonthlyTitles(clientUser.id, startYear, startMonth)
      }
    }

    const { data: updatedReservationTitle } = await supabaseAdmin
      .from('reservations')
      .select('title')
      .eq('id', reservation.id)
      .maybeSingle()
    const finalReservationTitle = updatedReservationTitle?.title || generatedTitle || reservation.title

    console.log('=== RESERVATION CREATED ===', JSON.stringify({
      trainerId,
      trainerName,
      trainerCalendarEmail,
      calendarId,
      calendarDebug,
      title: finalReservationTitle,
    }))

    const clientNameForCalendar = clientId === 'BLOCKED'
      ? '予約不可時間'
      : clientId === 'TRIAL'
        ? generatedTitle
        : clientId === 'GUEST'
          ? generatedTitle
          : clientUser?.full_name || generatedTitle
    const clientEmailForCalendar = clientId === 'BLOCKED'
      ? 'blocked@system'
      : clientId === 'TRIAL'
        ? 'trial@system'
        : clientId === 'GUEST'
          ? 'guest@system'
          : clientUser?.email || 'system@reservation'

    await markCalendarCreatePending(reservation.id)
    runBackgroundTask('reservation-calendar-create', async () => {
      await createReservationCalendarEvent({
        reservationId: reservation.id,
        title: finalReservationTitle,
        startTime: startDateTime.toISOString(),
        endTime: endDateTime.toISOString(),
        clientName: clientNameForCalendar,
        clientEmail: clientEmailForCalendar,
        notes: mergedNotes || undefined,
        calendarId,
        memberCalendarEmail: clientUser?.google_calendar_email || null,
        trainerCalendarEmail,
        trainerNotifyEmail,
      })
    })

    const emailPromises: Promise<any>[] = []

    // トレーナーにメール通知を送信
    if (trainerNotifyEmail && trainerName && clientId !== 'BLOCKED' && clientId !== 'TRAINING') {
      const clientName = clientId === 'TRIAL'
        ? generatedTitle
        : clientId === 'GUEST'
          ? generatedTitle
          : clientUser?.full_name || '不明'

      const storeName = calendarId === 'tandjgym@gmail.com' ? 'T&J GYM 1号店' : 'T&J GYM 2号店'

      emailPromises.push(
        sendTrainerNotification({
          trainerEmail: trainerNotifyEmail,
          trainerName,
          clientName,
          title: finalReservationTitle,
          startTime: reservation.start_time,
          endTime: reservation.end_time,
          storeName,
          notes: reservation.notes || undefined,
        }).catch(err => console.error('Email notification error:', err))
      )
    }

    // Send email notification to client
    if (clientUser?.email && clientId !== 'BLOCKED' && clientId !== 'TRIAL' && clientId !== 'GUEST' && clientId !== 'TRAINING') {
      const clientName = clientUser?.full_name || '不明'
      const storeName = calendarId === 'tandjgym@gmail.com' ? 'T&J GYM 1号店' : 'T&J GYM 2号店'
      emailPromises.push(
        sendClientNotification({
          clientEmail: clientUser.email,
          clientName,
          trainerName: trainerName || '不明',
          title: finalReservationTitle,
          startTime: reservation.start_time,
          endTime: reservation.end_time,
          storeName,
          notes: reservation.notes || undefined,
        }).catch(err => console.error('Client email notification error:', err))
      )
    }

    // Send push notification to client (メール送信廃止に伴い、会員へはプッシュ通知のみで知らせる)
    if (clientUser?.access_token && clientId !== 'BLOCKED' && clientId !== 'TRIAL' && clientId !== 'GUEST' && clientId !== 'TRAINING') {
      const startDate = new Date(reservation.start_time)
      const dateStr = startDate.toLocaleDateString('ja-JP', {
        timeZone: 'Asia/Tokyo',
        month: 'long',
        day: 'numeric',
        weekday: 'short',
      })
      const timeStr = startDate.toLocaleTimeString('ja-JP', {
        timeZone: 'Asia/Tokyo',
        hour: '2-digit',
        minute: '2-digit',
      })
      try {
        const sessionLabel = getPersonalSessionNotificationLabel(finalReservationTitle)
        await sendPushNotificationToUser(clientUser.id, {
          title: sessionLabel ? `${sessionLabel}のご予約が確定しました` : 'ご予約が確定しました',
          body: `${getReservationStoreName(calendarId)}：${dateStr} ${timeStr}〜のご予約を承りました。`,
          url: `/client/${clientUser.access_token}`,
          category: 'reservation',
        })
      } catch (err) {
        console.error('Client push notification error:', err)
      }
    }

    if (emailPromises.length > 0) {
      runBackgroundTask('reservation-notifications', async () => {
        await Promise.allSettled(emailPromises)
      })
    }

    return NextResponse.json({
      message: '予約が作成されました',
      reservation: {
        id: reservation.id,
        title: finalReservationTitle,
        startTime: reservation.start_time,
        endTime: reservation.end_time,
        notes: reservation.notes,
        createdAt: reservation.created_at,
        client: clientId === 'BLOCKED' ? {
          id: 'blocked',
          fullName: '予約不可時間',
          email: 'blocked@system',
        } : clientId === 'TRIAL' ? {
          id: 'trial',
          fullName: '体験予約',
          email: 'trial@system',
        } : clientId === 'GUEST' ? {
          id: 'guest',
          fullName: 'ゲスト予約',
          email: 'guest@system',
        } : !reservation.users ? {
          id: 'unknown',
          fullName: '不明',
          email: 'unknown@system',
        } : {
          id: (reservation.users as any).id,
          fullName: (reservation.users as any).full_name,
          email: (reservation.users as any).email,
        }
      }
    })

  } catch (error) {
    console.error('Admin reservation API error:', error)

    return handleApiError(error, 'Admin reservations POST')
  }
}
