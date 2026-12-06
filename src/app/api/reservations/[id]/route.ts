import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAuth, handleApiError } from '@/lib/api-utils'
import { updateMonthlyTitles, updateAllTitles, usesCumulativeCount, getPersonalSessionNotificationLabel } from '@/lib/title-utils'
import {
  sendClientCancellationNotification,
  sendTrainerCancellationNotification,
  sendClientUpdateNotification,
  sendTrainerUpdateNotification
} from '@/lib/email'
import { sendPushNotificationToUser } from '@/lib/push'
import { runBackgroundTask } from '@/lib/background-task'
import { findBookingStore, findTrainerBookingConflict } from '@/lib/booking-store'
import { getReservationStoreName } from '@/lib/reservation-store'
import {
  enqueueCalendarDeleteJob,
  markCalendarUpdatePending,
  processCalendarDeleteJob,
  updateReservationCalendarEvent
} from '@/lib/reservation-calendar-sync'

export const dynamic = 'force-dynamic'

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    console.log('🗑️ DELETE request received for reservation:', params.id)

    // Check authentication (Session or Token)
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token')

    let user = null
    let isUserAdmin = false
    let isTrainer = false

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
        storeId: trainer.store_id,
        calendarId: store?.calendar_id
      }
      isTrainer = true
    } else {
      // Session authentication
      const authResult = await requireAuth()
      if (authResult instanceof NextResponse) {
        console.log('❌ Authentication failed')
        return authResult
      }
      user = authResult.user
      isUserAdmin = authResult.isAdmin
    }

    const reservationId = params.id

    console.log('✅ User authenticated:', user.email, 'Admin:', isUserAdmin, 'Trainer:', isTrainer)

    // Get the reservation first to check ownership
    const { data: reservation, error: fetchError } = await supabaseAdmin
      .from('reservations')
      .select(`
        id,
        client_id,
        start_time,
        end_time,
        notes,
        external_event_id,
        trainer_external_event_id,
        calendar_id,
        title,
        trainer_id,
        users!client_id (
          id,
          full_name,
          email,
          google_calendar_email,
          plan,
          access_token
        )
      `)
      .eq('id', reservationId)
      .single()

    console.log('📋 Reservation fetch result:', {
      found: !!reservation,
      error: fetchError?.message,
      title: reservation?.title,
      external_event_id: reservation?.external_event_id
    })

    if (fetchError || !reservation) {
      console.log('❌ Reservation not found')
      return NextResponse.json(
        { error: '予約が見つかりません' },
        { status: 404 }
      )
    }

    // Check if user can delete this reservation
    const canDelete = isUserAdmin ||
      (reservation.users as any)?.email === user.email ||
      (isTrainer && (reservation.trainer_id === user.id || !!(await findBookingStore(reservation.calendar_id))))

    console.log('🔐 Permission check:', { canDelete, isAdmin: isUserAdmin, isTrainer })

    if (!canDelete) {
      console.log('❌ Permission denied')
      return NextResponse.json(
        { error: 'この予約を削除する権限がありません' },
        { status: 403 }
      )
    }

    const isTrainingDeletion = reservation.title === '研修' && !reservation.client_id
    const trainingCalendarDeletes: Array<{ eventId: string; calendarId: string }> = []

    if (isTrainingDeletion) {
      // 研修予約: 同じ時刻の全兄弟レコードを取得して一括削除
      console.log('🗑️ Training reservation: fetching all sibling records for bulk deletion')
      const { data: siblings, error: siblingFetchError } = await supabaseAdmin
        .from('reservations')
        .select('id, external_event_id, calendar_id')
        .eq('title', '研修')
        .eq('start_time', reservation.start_time)
        .eq('end_time', reservation.end_time)
        .is('client_id', null)

      if (siblingFetchError) {
        console.error('Failed to fetch sibling training reservations:', siblingFetchError)
      } else if (siblings && siblings.length > 0) {
        // ユニークなevent_idのみカレンダー削除（同じIDを複数回削除しない）
        const deletedEventIds = new Set<string>()
        for (const sibling of siblings) {
          if (!sibling.external_event_id) continue
          if (deletedEventIds.has(sibling.external_event_id)) continue
          deletedEventIds.add(sibling.external_event_id)
          trainingCalendarDeletes.push({
            eventId: sibling.external_event_id,
            calendarId: sibling.calendar_id,
          })
        }

        // 全兄弟レコードをDBから削除
        const siblingIds = siblings.map(s => s.id)
        const { error: bulkDeleteError } = await supabaseAdmin
          .from('reservations')
          .delete()
          .in('id', siblingIds)

        if (bulkDeleteError) {
          console.error('❌ Bulk training reservation deletion error:', bulkDeleteError)
          return NextResponse.json(
            { error: '研修予約の一括削除に失敗しました: ' + bulkDeleteError.message },
            { status: 500 }
          )
        }
        console.log(`✅ Deleted ${siblingIds.length} training reservation record(s) from DB`)

        if (trainingCalendarDeletes.length > 0) {
          runBackgroundTask('training-calendar-delete', async () => {
            for (const item of trainingCalendarDeletes) {
              const jobId = await enqueueCalendarDeleteJob(item)
              if (jobId) {
                await processCalendarDeleteJob(jobId, item)
              }
            }
          })
        }
      }
    } else {
      // 通常予約: 1件のみ
      let trainerName = '不明'
      let trainerNotifyEmail: string | null = null
      let trainerCalendarId: string | null = null

      if (reservation.trainer_id) {
        const { data: trainer } = await supabaseAdmin
          .from('trainers')
          .select('full_name, email, google_calendar_id')
          .eq('id', reservation.trainer_id)
          .single()

        if (trainer) {
          trainerName = trainer.full_name
          trainerNotifyEmail = trainer.google_calendar_id || trainer.email || null
          trainerCalendarId = trainer.google_calendar_id || null
        }
      }

      const calendarDeletePayload = reservation.external_event_id
        ? {
            eventId: reservation.external_event_id,
            calendarId: reservation.calendar_id,
            memberCalendarEmail: (reservation.users as any)?.google_calendar_email,
            trainerExternalEventId: (reservation as any).trainer_external_event_id || null,
            trainerCalendarEmail: trainerCalendarId,
          }
        : null

      if (reservation.external_event_id) {
        console.log('📅 Attempting to delete from Google Calendar:', reservation.external_event_id)
      } else {
        console.log('ℹ️ No external_event_id, skipping Google Calendar deletion')
      }

      // Delete the reservation (1件)
      console.log('🗄️ Deleting from database...')
      const { error: deleteError } = await supabaseAdmin.rpc('cancel_reservation_recoverably', {
        p_id: reservationId,
        p_actor: user.email || user.id,
      })

      if (deleteError) {
        console.error('❌ Reservation deletion error:', deleteError)
        return NextResponse.json(
          { error: '予約の削除に失敗しました: ' + deleteError.message },
          { status: 500 }
        )
      }
      console.log('✅ Database deletion successful')

      if (calendarDeletePayload) {
        runBackgroundTask('reservation-calendar-delete', async () => {
          const jobId = await enqueueCalendarDeleteJob(calendarDeletePayload)
          if (jobId) {
            await processCalendarDeleteJob(jobId, calendarDeletePayload)
          }
        })
      }

      // Notify client and trainer
      const clientUser = reservation.users as any
      const cancelEmailPromises: Promise<any>[] = []

      if (clientUser?.email && reservation.client_id) {
        const clientName = clientUser.full_name || '不明'
        const storeName = reservation.calendar_id === 'tandjgym@gmail.com' ? 'T&J GYM 1号店' : 'T&J GYM 2号店'
        
        cancelEmailPromises.push(
          sendClientCancellationNotification({
            clientEmail: clientUser.email,
            clientName,
            trainerName,
            title: reservation.title,
            startTime: reservation.start_time,
            endTime: reservation.end_time,
            storeName,
            notes: reservation.notes || undefined,
          }).catch(err => console.error('Client cancellation email error:', err))
        )
      }

      if (trainerNotifyEmail && trainerName !== '不明') {
        const clientName = clientUser?.full_name || '不明'
        const storeName = reservation.calendar_id === 'tandjgym@gmail.com' ? 'T&J GYM 1号店' : 'T&J GYM 2号店'

        cancelEmailPromises.push(
          sendTrainerCancellationNotification({
            trainerEmail: trainerNotifyEmail,
            trainerName,
            clientName,
            title: reservation.title,
            startTime: reservation.start_time,
            endTime: reservation.end_time,
            storeName,
            notes: reservation.notes || undefined,
          }).catch(err => console.error('Trainer cancellation email error:', err))
        )
      }

      // 会員へプッシュ通知（メール送信廃止に伴い、会員側のキャンセル通知はプッシュのみ）
      if (clientUser?.id && clientUser?.access_token && reservation.client_id) {
        const startDate = new Date(reservation.start_time)
        const dateStr = startDate.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short' })
        const timeStr = startDate.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' })

        try {
          const sessionLabel = getPersonalSessionNotificationLabel(reservation.title)
          await sendPushNotificationToUser(clientUser.id, {
            title: sessionLabel ? `${dateStr} ${timeStr}の${sessionLabel}のご予約がキャンセルされました` : 'ご予約がキャンセルされました',
            body: `${getReservationStoreName(reservation.calendar_id)}：${dateStr} ${timeStr}〜のご予約をキャンセルしました。`,
            url: `/client/${clientUser.access_token}`,
            category: 'reservation',
          })
        } catch (err) {
          console.error('Client cancellation push error:', err)
        }
      }

      if (cancelEmailPromises.length > 0) {
        runBackgroundTask('reservation-cancel-notifications', async () => {
          await Promise.allSettled(cancelEmailPromises)
        })
      }
    }

    // After deletion, renumber titles for this client
    if (reservation.client_id && reservation.start_time) {
      console.log('🔄 Updating titles for client:', reservation.client_id)
      try {
        const userRel: any = Array.isArray((reservation as any).users)
          ? (reservation as any).users[0]
          : (reservation as any).users
        const plan = userRel?.plan || ''

        if (usesCumulativeCount(plan)) {
          await updateAllTitles(reservation.client_id as string)
          console.log('✅ Cumulative titles updated')
        } else {
          const d = new Date((reservation as any).start_time)
          await updateMonthlyTitles((reservation as any).client_id as string, d.getFullYear(), d.getMonth())
          console.log('✅ Monthly titles updated')
        }
      } catch (e) {
        console.error('❌ Failed to update titles after deletion:', e)
      }
    }

    console.log('✅ DELETE completed successfully')
    return NextResponse.json({
      message: '予約が正常にキャンセルされました'
    })

  } catch (error) {
    console.error('💥 DELETE route error:', error)
    return handleApiError(error, 'Reservation deletion DELETE')
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    // Check authentication (Session or Token)
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token')

    let user = null
    let isUserAdmin = false
    let isTrainer = false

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
        storeId: trainer.store_id,
        calendarId: store?.calendar_id
      }
      isTrainer = true
    } else {
      // Session authentication
      const authResult = await requireAuth()
      if (authResult instanceof NextResponse) {
        return authResult
      }
      user = authResult.user
      isUserAdmin = authResult.isAdmin
    }

    const reservationId = params.id

    // Parse request body
    const body = await request.json()
    const { title, startTime, endTime, notes, trainerId } = body

    if (!title || !startTime || !endTime) {
      return NextResponse.json(
        { error: 'タイトル、開始時間、終了時間は必須です' },
        { status: 400 }
      )
    }

    // Get the reservation first to check ownership
    const { data: reservation, error: fetchError } = await supabaseAdmin
      .from('reservations')
      .select(`
        id,
        client_id,
        title,
        start_time,
        end_time,
        external_event_id,
        trainer_external_event_id,
        calendar_id,
        trainer_id,
        users!client_id (
          id,
          email,
          full_name,
          google_calendar_email,
          plan,
          access_token
        )
      `)
      .eq('id', reservationId)
      .single()

    if (fetchError || !reservation) {
      return NextResponse.json(
        { error: '予約が見つかりません' },
        { status: 404 }
      )
    }

    // Check if user can update this reservation
    const canUpdate = isUserAdmin ||
      (reservation.users as any)?.email === user.email ||
      (isTrainer && (reservation.trainer_id === user.id || !!(await findBookingStore(reservation.calendar_id))))

    if (!canUpdate) {
      return NextResponse.json(
        { error: 'この予約を変更する権限がありません' },
        { status: 403 }
      )
    }

    // Validate time format
    const startDateTime = new Date(startTime)
    const endDateTime = new Date(endTime)

    if (isNaN(startDateTime.getTime()) || isNaN(endDateTime.getTime())) {
      return NextResponse.json(
        { error: '無効な日時形式です' },
        { status: 400 }
      )
    }

    if (startDateTime >= endDateTime) {
      return NextResponse.json(
        { error: '開始時間は終了時間より前である必要があります' },
        { status: 400 }
      )
    }

    // Check for time conflicts with other reservations (same store only)
    // Skip conflict check for BLOCKED reservations (予約不可 can overlap with other reservations)
    const isBlocked = !reservation.client_id
    if (!isBlocked && reservation.calendar_id !== 'tandjgym2goutenn@gmail.com') {
      const { data: conflicts, error: conflictError } = await supabaseAdmin
        .from('reservations')
        .select('id')
        .eq('calendar_id', reservation.calendar_id)
        .neq('id', reservationId)
        .lt('start_time', endDateTime.toISOString())
        .gt('end_time', startDateTime.toISOString())

      if (conflictError) {
        console.error('Conflict check error:', conflictError)
        return NextResponse.json(
          { error: '時間の重複チェックに失敗しました' },
          { status: 500 }
        )
      }

      if (conflicts && conflicts.length > 0) {
        return NextResponse.json(
          { error: '指定された時間は他の予約と重複しています' },
          { status: 409 }
        )
      }
    }

    // Check if this is a training reservation
    const isTrainingReservation = reservation.title === '研修' && !reservation.client_id
    const isAvailabilityBlock = !reservation.client_id && !isTrainingReservation
      && !reservation.title?.includes('体験') && !reservation.title?.includes('ゲスト')
    const targetTrainerId = trainerId !== undefined ? (trainerId || null) : reservation.trainer_id
    let targetTrainerCalendar: string | null = null
    if (!isTrainingReservation && targetTrainerId) {
      const { data: trainer, error } = await supabaseAdmin
        .from('trainers')
        .select('id, google_calendar_id')
        .eq('id', targetTrainerId)
        .eq('status', 'active')
        .single()
      if (error || !trainer) {
        return NextResponse.json({ error: '選択したトレーナーは現在予約を受け付けていません' }, { status: 409 })
      }
      targetTrainerCalendar = trainer.google_calendar_id || null
      const conflict = isAvailabilityBlock ? null : await findTrainerBookingConflict(targetTrainerId, startDateTime.toISOString(), endDateTime.toISOString(), reservationId)
      if (conflict) {
        return NextResponse.json({ error: `${getReservationStoreName(conflict.calendar_id)}で、このトレーナーの予約が重なっています。別の時間または担当者を選んでください。` }, { status: 409 })
      }
    }
    const trainerChanged = !isTrainingReservation && targetTrainerId !== reservation.trainer_id
    let retainedTrainerEventId = reservation.trainer_external_event_id || null
    let oldTrainerCalendarDelete: { eventId: string; calendarId: string } | null = null
    if (trainerChanged && reservation.trainer_id && reservation.trainer_external_event_id) {
      const { data: oldTrainer, error } = await supabaseAdmin
        .from('trainers')
        .select('google_calendar_id')
        .eq('id', reservation.trainer_id)
        .single()
      if (error) throw error
      if (oldTrainer?.google_calendar_id !== targetTrainerCalendar) retainedTrainerEventId = null
      if (oldTrainer?.google_calendar_id && oldTrainer.google_calendar_id !== reservation.calendar_id && oldTrainer.google_calendar_id !== targetTrainerCalendar) {
        oldTrainerCalendarDelete = { eventId: reservation.trainer_external_event_id, calendarId: oldTrainer.google_calendar_id }
      }
    }

    const calendarUpdateJobs: Array<{
      reservationId: string
      eventId: string
      title: string
      startTime: string
      endTime: string
      clientName: string
      clientEmail: string
      notes?: string
      calendarId: string
      memberCalendarEmail?: string | null
      trainerCalendarEmail?: string | null
      trainerExternalEventId?: string | null
    }> = []

    if (isTrainingReservation) {
      // 研修予約: 兄弟レコードを取得し、ユニークなevent_idのみカレンダー更新（重複排除）
      const { data: siblingReservations, error: siblingError } = await supabaseAdmin
        .from('reservations')
        .select('id, external_event_id, calendar_id')
        .eq('title', '研修')
        .eq('start_time', reservation.start_time)
        .eq('end_time', reservation.end_time)
        .is('client_id', null)

      if (siblingError) {
        console.error('Failed to fetch sibling training reservations:', siblingError)
      } else if (siblingReservations && siblingReservations.length > 0) {
        const updatedEventIds = new Set<string>()
        for (const sibling of siblingReservations) {
          if (!sibling.external_event_id) continue
          if (updatedEventIds.has(sibling.external_event_id)) continue
          updatedEventIds.add(sibling.external_event_id)
          calendarUpdateJobs.push({
            reservationId: sibling.id,
            eventId: sibling.external_event_id,
            title,
            startTime: startDateTime.toISOString(),
            endTime: endDateTime.toISOString(),
            clientName: '研修',
            clientEmail: 'training@system',
            notes: notes || undefined,
            calendarId: sibling.calendar_id,
          })
        }
      }
    } else if (reservation.external_event_id) {
      const userRel: any = reservation.users

      calendarUpdateJobs.push({
        reservationId,
        eventId: reservation.external_event_id,
        title,
        startTime: startDateTime.toISOString(),
        endTime: endDateTime.toISOString(),
        clientName: userRel?.full_name || '予約不可時間',
        clientEmail: userRel?.email || 'blocked@system',
        notes: notes || undefined,
        calendarId: reservation.calendar_id,
        memberCalendarEmail: userRel?.google_calendar_email || null,
        trainerCalendarEmail: targetTrainerCalendar,
        trainerExternalEventId: retainedTrainerEventId,
      })
    }

    // Update the reservation in DB
    const updateData: any = {
      title: title,
      start_time: startDateTime.toISOString(),
      end_time: endDateTime.toISOString(),
      notes: notes || null
    }

    // Only update trainer_id if it's provided in the request (not for training)
    if (trainerId !== undefined && !isTrainingReservation) {
      updateData.trainer_id = trainerId || null
      if (trainerChanged) updateData.trainer_external_event_id = retainedTrainerEventId
    }

    // For training reservations: update ALL sibling records (same title, same original time)
    if (isTrainingReservation) {
      const trainingUpdateData = {
        start_time: startDateTime.toISOString(),
        end_time: endDateTime.toISOString(),
        notes: notes || null,
      }

      const { error: trainingUpdateError } = await supabaseAdmin
        .from('reservations')
        .update(trainingUpdateData)
        .eq('title', '研修')
        .eq('start_time', reservation.start_time)
        .eq('end_time', reservation.end_time)
        .is('client_id', null)

      if (trainingUpdateError) {
        console.error('Training reservation group update error:', trainingUpdateError)
        return NextResponse.json(
          { error: '研修予約の一括更新に失敗しました' },
          { status: 500 }
        )
      }

      console.log(`✅ Updated all training reservation records (original time: ${reservation.start_time} - ${reservation.end_time})`)
    } else {
      const { error: updateError } = await supabaseAdmin
        .from('reservations')
        .update(updateData)
        .eq('id', reservationId)

      if (updateError) {
        console.error('Reservation update error:', updateError)
        return NextResponse.json(
          { error: '予約の更新に失敗しました' },
          { status: 500 }
        )
      }
    }

    if (oldTrainerCalendarDelete) {
      const payload = oldTrainerCalendarDelete
      const jobId = await enqueueCalendarDeleteJob(payload)
      if (jobId) runBackgroundTask('previous-trainer-calendar-delete', () => processCalendarDeleteJob(jobId, payload))
    }

    if (calendarUpdateJobs.length > 0) {
      await Promise.allSettled(
        calendarUpdateJobs.map(job => markCalendarUpdatePending(job.reservationId))
      )
      runBackgroundTask('reservation-calendar-update', async () => {
        await Promise.allSettled(
          calendarUpdateJobs.map(job => updateReservationCalendarEvent(job))
        )
      })
    }

    // Send email notifications for updates (fire-and-forget)
    try {
      if (!isTrainingReservation) {
        let clientUser = reservation.users as any
        const targetClientId = body.clientId !== undefined ? body.clientId : reservation.client_id

        if (targetClientId && targetClientId !== reservation.client_id) {
          if (targetClientId !== 'BLOCKED' && targetClientId !== 'TRIAL' && targetClientId !== 'GUEST' && targetClientId !== 'TRAINING') {
            const { data: newClient } = await supabaseAdmin
              .from('users')
              .select('id, full_name, email, plan, access_token')
              .eq('id', targetClientId)
              .single()
            if (newClient) {
              clientUser = newClient
            }
          } else {
            clientUser = null
          }
        }

        const targetTrainerId = trainerId !== undefined ? trainerId : reservation.trainer_id
        let trainerName = '不明'
        let trainerNotifyEmail: string | null = null

        if (targetTrainerId) {
          const { data: trainer } = await supabaseAdmin
            .from('trainers')
            .select('full_name, email, google_calendar_id')
            .eq('id', targetTrainerId)
            .single()

          if (trainer) {
            trainerName = trainer.full_name
            trainerNotifyEmail = trainer.google_calendar_id || trainer.email || null
          }
        }

        const updateEmailPromises: Promise<any>[] = []

        if (clientUser?.email && targetClientId !== 'BLOCKED' && targetClientId !== 'TRIAL' && targetClientId !== 'GUEST' && targetClientId !== 'TRAINING') {
          const clientName = clientUser.full_name || '不明'
          const storeName = reservation.calendar_id === 'tandjgym@gmail.com' ? 'T&J GYM 1号店' : 'T&J GYM 2号店'

          updateEmailPromises.push(
            sendClientUpdateNotification({
              clientEmail: clientUser.email,
              clientName,
              trainerName: trainerName || '不明',
              title: title || reservation.title,
              startTime: startDateTime.toISOString(),
              endTime: endDateTime.toISOString(),
              storeName,
              notes: notes || undefined,
            }).catch(err => console.error('Client update email notification error:', err))
          )
        }

        if (trainerNotifyEmail && trainerName !== '不明') {
          const clientName = clientUser?.full_name || '不明'
          const storeName = reservation.calendar_id === 'tandjgym@gmail.com' ? 'T&J GYM 1号店' : 'T&J GYM 2号店'

          updateEmailPromises.push(
            sendTrainerUpdateNotification({
              trainerEmail: trainerNotifyEmail,
              trainerName,
              clientName,
              title: title || reservation.title,
              startTime: startDateTime.toISOString(),
              endTime: endDateTime.toISOString(),
              storeName,
              notes: notes || undefined,
            }).catch(err => console.error('Trainer update email notification error:', err))
          )
        }

        // 会員へプッシュ通知（メール送信廃止に伴い、会員側の変更通知はプッシュのみ）
        if (clientUser?.id && clientUser?.access_token && targetClientId !== 'BLOCKED' && targetClientId !== 'TRIAL' && targetClientId !== 'GUEST' && targetClientId !== 'TRAINING') {
          const dateStr = startDateTime.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short' })
          const timeStr = startDateTime.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' })

          try {
            const sessionLabel = getPersonalSessionNotificationLabel(title || reservation.title)
            await sendPushNotificationToUser(clientUser.id, {
              title: sessionLabel ? `${dateStr} ${timeStr}の${sessionLabel}のご予約が変更されました` : 'ご予約が変更されました',
              body: `${getReservationStoreName(reservation.calendar_id)}：${dateStr} ${timeStr}〜に変更されました。`,
              url: `/client/${clientUser.access_token}`,
              category: 'reservation',
            })
          } catch (err) {
            console.error('Client update push error:', err)
          }
        }

        if (updateEmailPromises.length > 0) {
          runBackgroundTask('reservation-update-notifications', async () => {
            await Promise.allSettled(updateEmailPromises)
          })
        }
      }
    } catch (emailErr) {
      console.error('Failed to trigger update email notifications:', emailErr)
    }

    // After update, renumber titles for this client and update Google Calendar as needed
    try {
      const clientId = (reservation as any).client_id as string | null
      const targetClientId = body.clientId !== undefined ? body.clientId : clientId
      
      const oldStartTime = reservation.start_time
      const newStartTime = startDateTime.toISOString()
      
      // Helper function to re-number titles for a client at a specific time
      const refreshTitles = async (cid: string, time: string) => {
        const d = new Date(time)
        // Check current plan for that client (TODO: ideally check historical plan)
        const { data: userData } = await supabaseAdmin.from('users').select('plan').eq('id', cid).single()
        const plan = userData?.plan || ''
        
        if (usesCumulativeCount(plan)) {
          await updateAllTitles(cid)
        } else {
          await updateMonthlyTitles(cid, d.getFullYear(), d.getMonth())
        }
      }

      // 1. Refresh titles for the NEW client/time
      if (targetClientId) {
        await refreshTitles(targetClientId, newStartTime)
        console.log('✅ New period/client titles refreshed')
      }

      // 2. Refresh titles for the OLD client/time if it changed
      const timeChanged = new Date(oldStartTime).toISOString().slice(0, 7) !== new Date(newStartTime).toISOString().slice(0, 7)
      const clientChanged = targetClientId !== clientId

      if (clientId && (timeChanged || clientChanged)) {
        await refreshTitles(clientId, oldStartTime)
        console.log('✅ Old period/client titles refreshed')
      }

    } catch (e) {
      console.error('❌ Failed to update titles after PUT:', e)
    }

    return NextResponse.json({
      message: '予約が正常に更新されました'
    })

  } catch (error) {
    return handleApiError(error, 'Reservation update PUT')
  }
}
