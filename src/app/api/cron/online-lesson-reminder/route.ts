import { NextRequest, NextResponse } from 'next/server'
import { getReservationStoreName } from '@/lib/reservation-store'
export const dynamic = 'force-dynamic'
import { supabaseAdmin } from '@/lib/supabase'
import { getMailSettings } from '@/lib/email'
import { sendPushNotificationToUser } from '@/lib/push'
import { getPersonalSessionNotificationLabel } from '@/lib/title-utils'

function formatDateJST(date: Date): string {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

function formatTimeJST(date: Date): string {
    const hour = String(date.getHours()).padStart(2, '0')
    const minute = String(date.getMinutes()).padStart(2, '0')
    return `${hour}:${minute}`
}

function minutesFromTime(time?: string | null): number | null {
    if (!time) return null
    const [hour, minute] = time.substring(0, 5).split(':').map(Number)
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null
    return hour * 60 + minute
}

function addMinutes(date: Date, minutes: number): Date {
    const next = new Date(date)
    next.setMinutes(next.getMinutes() + minutes)
    return next
}

export async function GET(request: NextRequest) {
    try {
        // Simple security check (Vercel Cron uses Authorization header with Bearer token)
        const authHeader = request.headers.get('authorization')
        const { searchParams } = new URL(request.url)
        const secretParam = searchParams.get('secret')
        const cronSecret = process.env.CRON_SECRET

        if (cronSecret) {
            const expectedAuth = `Bearer ${cronSecret}`
            if (authHeader !== expectedAuth && secretParam !== cronSecret) {
                return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
            }
        }

        const settings = await getMailSettings()
        const dryRun = searchParams.get('dryRun') === 'true'
        const force = searchParams.get('force') === 'true'

        // AP-2: Vercel Proに移行したため、このcronは10分おきに実行される(旧: 1日1回21:00 JST)。
        // これにより土日・任意の時刻に開催されるオンラインレッスンでも「開始◯分前」に通知できる。
        const nowParam = searchParams.get('now')
        const jstDateStr = nowParam
            ? new Date(nowParam).toLocaleString("en-US", { timeZone: "Asia/Tokyo" })
            : new Date().toLocaleString("en-US", { timeZone: "Asia/Tokyo" })
        const jstNow = new Date(jstDateStr)

        const personalTargetDate = new Date(jstNow)
        personalTargetDate.setDate(jstNow.getDate() + 1)
        const personalTargetDateStr = formatDateJST(personalTargetDate)
        const personalTargetStart = new Date(`${personalTargetDateStr}T00:00:00+09:00`).toISOString()
        const personalTargetEnd = new Date(`${personalTargetDateStr}T23:59:59+09:00`).toISOString()

        const sentPersonalReminders: { reservationId: string; clientName: string; pushCount: number }[] = []

        // 前日リマインダーは管理画面の設定時刻に1回だけ動かす。
        // (10分おきに全予約を走査しても reservation_reminders の重複チェックで送信自体は防げるが、
        //  無駄なクエリが1日144回走るため、設定時刻以外は最初からスキップする)
        const isPersonalReminderHour = jstNow.getHours() === settings.personal_reminder_hour

        if (settings.personal_reminder_enabled && !dryRun && (force || isPersonalReminderHour)) {
            const { data: reservations, error: fetchError } = await supabaseAdmin
                .from('reservations')
                .select(`
                    id,
                    title,
                    start_time,
                    end_time,
                    notes,
                    client_id,
                    calendar_id,
                    users!client_id (
                        id,
                        full_name,
                        email,
                        access_token,
                        push_notification_enabled
                    )
                `)
                .gte('start_time', personalTargetStart)
                .lte('start_time', personalTargetEnd)
                .not('client_id', 'is', null)

            if (fetchError) {
                console.error('Failed to fetch personal reservations:', fetchError)
            }

            for (const res of reservations || []) {
                const client = res.users as any
                if (!client) {
                    continue
                }

                const { data: existingLog, error: logCheckError } = await supabaseAdmin
                    .from('reservation_reminders')
                    .select('*')
                    .eq('reservation_id', res.id)
                    .eq('sent_date', personalTargetDateStr)
                    .maybeSingle()

                if (logCheckError || existingLog) {
                    if (logCheckError) console.error(`Error checking existing personal reminder for reservation ${res.id}:`, logCheckError)
                    continue
                }

                try {
                    let pushCount = 0

                    if (client.push_notification_enabled && client.access_token) {
                        const startDate = new Date(res.start_time)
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
                        pushCount = await sendPushNotificationToUser(client.id, {
                            title: getPersonalSessionNotificationLabel(res.title) || 'ご予約前日のお知らせ',
                            body: `${getReservationStoreName(res.calendar_id)}：${dateStr} ${timeStr}のセッション予定があります。`,
                            url: `/client/${client.access_token}`,
                            category: 'reservation'
                        })
                    }

                    if (client.push_notification_enabled && client.access_token) {
                        const { error: insertError } = await supabaseAdmin
                            .from('reservation_reminders')
                            .insert({
                                reservation_id: res.id,
                                sent_date: personalTargetDateStr
                            })

                        if (insertError) {
                            console.error(`Failed to insert personal reminder log for reservation ${res.id}:`, insertError)
                        }

                        sentPersonalReminders.push({
                            reservationId: res.id,
                            clientName: client.full_name,
                            pushCount
                        })
                    }
                } catch (err) {
                    console.error(`Failed to send personal reminder for reservation ${res.id}:`, err)
                }
            }
        }

        // AP-2: cronが10分おきに走るので、「今から reminder_before_minutes 分後」に開始するレッスンを毎回探す。
        // 判定の取りこぼしと二重ヒットを防ぐため、許容幅(grace)は実行間隔の半分の5分を既定値にする。
        // (万一二重にヒットしても online_lesson_reminders の当日重複チェックで送信は1回に抑えられる)
        const configuredGraceMinutes = Number(searchParams.get('graceMinutes') || process.env.ONLINE_REMINDER_GRACE_MINUTES || 5)
        const graceMinutes = Number.isFinite(configuredGraceMinutes) ? Math.max(0, configuredGraceMinutes) : 5
        const reminderBeforeMinutes = settings.reminder_before_minutes ?? 30
        const onlineTargetTime = addMinutes(jstNow, reminderBeforeMinutes)
        const onlineWindowStart = addMinutes(onlineTargetTime, -graceMinutes)
        const onlineWindowEnd = addMinutes(onlineTargetTime, graceMinutes)
        const onlineTargetDateStr = formatDateJST(onlineTargetTime)
        const onlineTargetTimeStr = formatTimeJST(onlineTargetTime)
        const onlineWindowStartStr = formatTimeJST(onlineWindowStart)
        const onlineWindowEndStr = formatTimeJST(onlineWindowEnd)
        const onlineTargetDow = onlineTargetTime.getDay() // 0: Sun, 1: Mon, ... 6: Sat
        const onlineWindowStartMinutes = minutesFromTime(onlineWindowStartStr) ?? 0
        const onlineWindowEndMinutes = minutesFromTime(onlineWindowEndStr) ?? 0

        console.log(`[Online Lesson Cron] Running reminder check for ${onlineTargetDateStr} ${onlineTargetTimeStr} JST (DOW: ${onlineTargetDow}, window: ${onlineWindowStartStr}-${onlineWindowEndStr}, dryRun: ${dryRun})`)

        // Fetch active online lessons
        const { data: lessons, error: lessonsError } = await supabaseAdmin
            .from('online_lessons')
            .select('*')
            .eq('is_active', true)

        if (lessonsError) {
            console.error('Failed to fetch online lessons:', lessonsError)
            return NextResponse.json({ error: 'Failed to fetch lessons' }, { status: 500 })
        }

        if (!lessons || lessons.length === 0) {
            return NextResponse.json({ message: 'No active online lessons found' })
        }

        // AP-1/AP-3: 対象日に関係する例外(休講・振替)を取得する。
        // exception_date === 対象日  → その日の通常開催は無し(休講でも振替でも元の日は開催されない)
        // moved_to_date === 対象日   → 振替先として対象日に開催される(曜日が合っていなくても通知する)
        const { data: exceptionsForTargetDate, error: exceptionsError } = await supabaseAdmin
            .from('online_lesson_exceptions')
            .select('online_lesson_id, exception_date, moved_to_date, moved_to_start_time, moved_to_end_time')
            .or(`exception_date.eq.${onlineTargetDateStr},moved_to_date.eq.${onlineTargetDateStr}`)

        if (exceptionsError) {
            console.error('Failed to fetch online lesson exceptions:', exceptionsError)
        }

        const canceledLessonIds = new Set(
            (exceptionsForTargetDate || [])
                .filter((e: any) => e.exception_date === onlineTargetDateStr)
                .map((e: any) => e.online_lesson_id)
        )

        // 振替でこの日に開催されるレッスン → レッスンIDごとの振替後の開始・終了時刻
        const movedInLessons = new Map<string, { startTime: string | null; endTime: string | null }>()
        for (const e of exceptionsForTargetDate || []) {
            if ((e as any).moved_to_date === onlineTargetDateStr) {
                movedInLessons.set((e as any).online_lesson_id, {
                    startTime: (e as any).moved_to_start_time,
                    endTime: (e as any).moved_to_end_time,
                })
            }
        }

        const sentReminders: { lessonId: string; title: string; recipientCount: number }[] = []
        const matchedLessons: { lessonId: string; title: string; startTime: string; recipientCount: number; pushRecipientCount: number; emailRecipientCount: number }[] = []
        const skippedLessons: { lessonId: string; title: string; reason: string; startTime?: string | null; dayOfWeek?: number[] | null }[] = []

        for (const lesson of lessons) {
            const movedIn = movedInLessons.get(lesson.id)

            // 振替でこの日に来ているレッスンは、元の開催曜日に関係なく対象にする。
            // 振替先の時刻が省略されている場合は元のレッスンの時刻をそのまま使う。
            const effectiveStartTime = movedIn ? (movedIn.startTime || lesson.start_time) : lesson.start_time

            if (!movedIn && canceledLessonIds.has(lesson.id)) {
                skippedLessons.push({
                    lessonId: lesson.id,
                    title: lesson.title,
                    reason: 'canceled-on-target-date',
                    startTime: lesson.start_time,
                    dayOfWeek: lesson.day_of_week
                })
                continue
            }

            const isScheduledForTargetDay = movedIn
                || (lesson.day_of_week && Array.isArray(lesson.day_of_week) && lesson.day_of_week.includes(onlineTargetDow))
            if (!isScheduledForTargetDay) {
                skippedLessons.push({
                    lessonId: lesson.id,
                    title: lesson.title,
                    reason: 'target-day-mismatch',
                    startTime: lesson.start_time,
                    dayOfWeek: lesson.day_of_week
                })
                continue
            }

            const lessonStartMinutes = minutesFromTime(effectiveStartTime)
            if (lessonStartMinutes === null || lessonStartMinutes < onlineWindowStartMinutes || lessonStartMinutes > onlineWindowEndMinutes) {
                skippedLessons.push({
                    lessonId: lesson.id,
                    title: lesson.title,
                    reason: 'target-time-window-mismatch',
                    startTime: lesson.start_time,
                    dayOfWeek: lesson.day_of_week
                })
                continue
            }

            const { data: existingReminder, error: reminderCheckError } = await supabaseAdmin
                .from('online_lesson_reminders')
                .select('*')
                .eq('online_lesson_id', lesson.id)
                .eq('sent_date', onlineTargetDateStr)
                .maybeSingle()

            if (reminderCheckError) {
                console.error(`Error checking existing reminder for lesson ${lesson.id}:`, reminderCheckError)
                continue
            }

            if (!force && existingReminder) {
                console.log(`[Online Lesson Cron] Reminder already sent for lesson: ${lesson.title} (${lesson.id}) on ${onlineTargetDateStr}`)
                skippedLessons.push({
                    lessonId: lesson.id,
                    title: lesson.title,
                    reason: 'already-sent',
                    startTime: lesson.start_time,
                    dayOfWeek: lesson.day_of_week
                })
                continue
            }

            const { data: lessonUsers, error: usersError } = await supabaseAdmin
                .from('online_lesson_users')
                .select(`
                    user_id,
                    users (
                        id,
                        full_name,
                        email,
                        access_token,
                        push_notification_enabled
                    )
                `)
                .eq('online_lesson_id', lesson.id)

            if (usersError) {
                console.error(`Failed to fetch users for online lesson ${lesson.id}:`, usersError)
                continue
            }

            const targetUsers = (lessonUsers || [])
                .map((lu: any) => lu.users)
                .filter((u: any) => 
                    u
                )

            const pushUsers = targetUsers.filter((u: any) => u.push_notification_enabled && u.access_token)

            if (pushUsers.length === 0) {
                console.log(`[Online Lesson Cron] No target users found for lesson: ${lesson.title} (${lesson.id})`)
                skippedLessons.push({
                    lessonId: lesson.id,
                    title: lesson.title,
                    reason: 'no-target-users',
                    startTime: lesson.start_time,
                    dayOfWeek: lesson.day_of_week
                })
                continue
            }

            console.log(`[Online Lesson Cron] Sending push reminders for "${lesson.title}" at ${effectiveStartTime}${movedIn ? ' (振替開催)' : ''} to ${pushUsers.length} users`)

            let attemptedCount = 0
            let successCount = 0
            matchedLessons.push({
                lessonId: lesson.id,
                title: lesson.title,
                startTime: effectiveStartTime,
                recipientCount: pushUsers.length,
                pushRecipientCount: pushUsers.length,
                emailRecipientCount: 0
            })

            if (!dryRun) {
                for (const user of pushUsers) {
                    try {
                        attemptedCount++
                        const formattedStartTime = (effectiveStartTime || '').substring(0, 5)
                        const pushCount = await sendPushNotificationToUser(user.id, {
                            title: 'オンラインセッションのお知らせ',
                            body: movedIn
                                ? `【振替】${lesson.title}が本日${formattedStartTime}から始まります。`
                                : `${lesson.title}が${formattedStartTime}から始まります。`,
                            url: `/client/${user.access_token}?tab=online`,
                            category: 'online_lesson'
                        })
                        if (pushCount > 0) successCount++
                    } catch (pushError) {
                        console.error(`Failed to send push notification to user ${user.id}:`, pushError)
                    }
                }
            }

            if (!dryRun && attemptedCount > 0) {
                const { error: insertError } = await supabaseAdmin
                    .from('online_lesson_reminders')
                    .insert({
                        online_lesson_id: lesson.id,
                        sent_date: onlineTargetDateStr
                    })

                if (insertError) {
                    console.error(`Failed to insert online_lesson_reminder log for lesson ${lesson.id}:`, insertError)
                }

                sentReminders.push({
                    lessonId: lesson.id,
                    title: lesson.title,
                    recipientCount: successCount
                })
            }
        }

        return NextResponse.json({
            success: true,
            personal: {
                targetDate: personalTargetDateStr,
                // 設定時刻以外の実行では前日リマインダーは処理しない
                skippedReason: (force || isPersonalReminderHour) ? undefined : 'not-personal-reminder-hour',
                processedCount: sentPersonalReminders.length,
                sentReminders: sentPersonalReminders
            },
            online: {
                targetDate: onlineTargetDateStr,
                targetTime: onlineTargetTimeStr,
                targetWindow: {
                    start: onlineWindowStartStr,
                    end: onlineWindowEndStr,
                    graceMinutes
                },
                dryRun,
                processedCount: sentReminders.length,
                matchedLessons,
                skippedLessons,
                sentReminders
            }
        })
    } catch (error) {
        console.error('[Online Lesson Cron] Error in cron handler:', error)
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
    }
}
