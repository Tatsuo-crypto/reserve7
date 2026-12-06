import { google } from 'googleapis'
import { env } from './env'
import { getReservationCalendarColor } from './reservation-calendar-color'
import { getReservationStore } from './reservation-store'

export class GoogleCalendarService {
  private calendar: any

  constructor() {
    try {
      if (!env.GOOGLE_SERVICE_ACCOUNT_KEY) {
        console.warn('Google Calendar credentials not configured')
        this.calendar = null
        return
      }
      
      const credentials = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_KEY)
      
      const auth = new google.auth.JWT(
        credentials.client_email,
        undefined,
        credentials.private_key,
        ['https://www.googleapis.com/auth/calendar']
      )

      this.calendar = google.calendar({ version: 'v3', auth })
      console.log('Google Calendar service initialized successfully')
    } catch (error) {
      console.error('Failed to initialize Google Calendar service:', error)
      this.calendar = null
    }
  }

  private async findMatchingEvent(calendarId: string, event: any, legacySummary?: string): Promise<string | null> {
    if (!this.calendar) return null

    try {
      let pageToken: string | undefined
      do {
        const response = await this.calendar.events.list({
          calendarId,
          timeMin: event.start.dateTime,
          timeMax: event.end.dateTime,
          singleEvents: true,
          showDeleted: false,
          maxResults: 250,
          pageToken,
        })

        const match = (response.data.items || []).find((item: any) => {
          return item.status !== 'cancelled'
            && (item.summary === event.summary || (legacySummary !== undefined && item.summary === legacySummary))
            && Date.parse(item.start?.dateTime) === Date.parse(event.start.dateTime)
            && Date.parse(item.end?.dateTime) === Date.parse(event.end.dateTime)
        })

        if (match?.id) return match.id
        pageToken = response.data.nextPageToken || undefined
      } while (pageToken)
      return null
    } catch (error) {
      console.error('Failed to check duplicate Google Calendar event:', error instanceof Error ? error.message : error)
      throw error
    }
  }

  private async syncTrainerEvent(reservation: {
    reservationId?: string
    title: string
    calendarId: string
    trainerCalendarEmail?: string | null
    trainerExternalEventId?: string | null
  }, event: any): Promise<string | undefined> {
    const calendarId = reservation.trainerCalendarEmail?.trim()
    if (!calendarId || calendarId.toLowerCase() === reservation.calendarId.toLowerCase()) return undefined

    const store = getReservationStore(reservation.calendarId)
    const { colorId: _sharedColor, ...baseEvent } = event
    const trainerEvent = {
      ...baseEvent,
      status: 'confirmed',
      summary: store ? `【${store.name}】${reservation.title.replace(/^【[12]号店】/, '')}` : reservation.title,
      ...(store ? { colorId: store.googleColorId } : {}),
    }
    let eventId = reservation.trainerExternalEventId
    if (eventId) {
      try {
        await this.calendar.events.update({ calendarId, eventId, requestBody: trainerEvent, sendUpdates: 'none' })
        return eventId
      } catch (error: any) {
        if (error?.code !== 404 && error?.response?.status !== 404 && error?.code !== 410 && error?.response?.status !== 410) throw error
      }
    }
    // Older events did not have a store prefix. Reuse them rather than adding a second copy.
    eventId = await this.findMatchingEvent(calendarId, trainerEvent, reservation.title)
    if (eventId) {
      await this.calendar.events.patch({ calendarId, eventId, requestBody: trainerEvent, sendUpdates: 'none' })
      return eventId
    }
    return this.insertEvent(calendarId, trainerEvent, this.buildEventId('t', reservation.reservationId), true)
  }

  /** Create the shared event and a store-colored copy on the assigned trainer's calendar. */
  async createEvent(reservation: {
    reservationId?: string
    title: string
    startTime: string
    endTime: string
    clientName: string
    clientEmail: string
    notes?: string
    calendarId: string
    memberCalendarEmail?: string | null
    trainerCalendarEmail?: string | null
    trainerNotifyEmail?: string | null
  }): Promise<{ eventId: string; trainerEventId?: string }> {
    if (!this.calendar) {
      throw new Error('Google Calendar service not initialized')
    }

    const store = getReservationStore(reservation.calendarId)
    const event: any = {
      summary: reservation.title,
      description: [
        store ? `店舗：${store.fullName}` : '',
        `会員: ${reservation.clientName} (${reservation.clientEmail})`,
        reservation.notes ? `メモ: ${reservation.notes}` : '',
      ].filter(Boolean).join('\n'),
      ...(store ? { location: store.fullName } : {}),
      start: {
        dateTime: reservation.startTime,
        timeZone: 'Asia/Tokyo',
      },
      end: {
        dateTime: reservation.endTime,
        timeZone: 'Asia/Tokyo',
      },
    }

    try {
      const colorId = await getReservationCalendarColor(reservation.calendarId, reservation.reservationId)
      if (colorId !== undefined) event.colorId = colorId
      const eventIdForInsert = this.buildEventId('r', reservation.reservationId)
      const existingEventId = await this.findMatchingEvent(reservation.calendarId, event)
      if (existingEventId) {
        console.log(`ℹ️ Reusing existing Google Calendar event: ${existingEventId}`)
      }

      // ジムのカレンダーにイベント作成（attendeesなしで確実に作成）
      let eventId = existingEventId
      let trainerEventId: string | undefined
      if (!eventId) {
        eventId = await this.insertEvent(reservation.calendarId, event, eventIdForInsert)
        console.log(`✅ Google Calendar event created: ${eventId}`)
      } else if (colorId !== undefined) {
        await this.calendar.events.patch({
          calendarId: reservation.calendarId,
          eventId,
          requestBody: { colorId },
          sendUpdates: 'none',
        })
      }

      try {
        trainerEventId = await this.syncTrainerEvent(reservation, event)
      } catch (error) {
        throw Object.assign(new Error(`Trainer calendar sync failed: ${error instanceof Error ? error.message : String(error)}`), { sharedEventId: eventId })
      }

      return { eventId: eventId!, trainerEventId }
    } catch (error) {
      console.error('Google Calendar event creation error:', error)
      throw error
    }
  }

  private buildEventId(prefix: string, reservationId?: string): string | undefined {
    if (!reservationId) return undefined

    const safeId = reservationId.toLowerCase().replace(/[^a-v0-9]/g, '')
    return safeId ? `${prefix}${safeId}` : undefined
  }

  private async insertEvent(calendarId: string, event: any, eventId?: string, personalEvent = false): Promise<string> {
    const requestBody = eventId ? { ...event, id: eventId } : event

    try {
      const response = await this.calendar.events.insert({
        calendarId,
        requestBody,
        sendUpdates: 'none',
      })

      if (!response.data.id) {
        throw new Error('Event creation failed - no event ID returned')
      }

      return response.data.id
    } catch (error: any) {
      if (eventId && (error?.code === 409 || error?.response?.status === 409)) {
        const existing = await this.calendar.events.get({ calendarId, eventId })
        if (personalEvent) {
          await this.calendar.events.patch({ calendarId, eventId, requestBody: event, sendUpdates: 'none' })
          return eventId
        }
        if (existing.data.status === 'cancelled'
          || existing.data.summary !== event.summary
          || Date.parse(existing.data.start?.dateTime) !== Date.parse(event.start.dateTime)
          || Date.parse(existing.data.end?.dateTime) !== Date.parse(event.end.dateTime)) {
          throw new Error('Existing Google Calendar event differs from the reservation; manual review required')
        }
        if (event.colorId !== undefined) {
          await this.calendar.events.patch({ calendarId, eventId, requestBody: { colorId: event.colorId }, sendUpdates: 'none' })
        }
        return eventId
      }

      throw error
    }
  }

  /**
   * Create an event on the service account's primary calendar with attendees
   * This sends a Google Calendar invitation to the attendee
   */
  async createEventWithAttendees(params: {
    title: string
    startTime: string
    endTime: string
    clientName: string
    clientEmail: string
    notes?: string
    attendeeEmails: string[]
    calendarId: string
  }): Promise<string> {
    if (!this.calendar) {
      throw new Error('Google Calendar service not initialized')
    }

    const event: any = {
      summary: params.title,
      description: [
        `会員: ${params.clientName} (${params.clientEmail})`,
        params.notes ? `メモ: ${params.notes}` : '',
      ].filter(Boolean).join('\n'),
      start: {
        dateTime: params.startTime,
        timeZone: 'Asia/Tokyo',
      },
      end: {
        dateTime: params.endTime,
        timeZone: 'Asia/Tokyo',
      },
      attendees: params.attendeeEmails.map(email => ({ email })),
    }

    try {
      const response = await this.calendar.events.insert({
        calendarId: params.calendarId,
        requestBody: event,
        sendUpdates: 'all',
      })

      if (!response.data.id) {
        throw new Error('Event creation failed - no event ID returned')
      }

      console.log(`✅ Invitation event created for ${params.attendeeEmails.join(', ')}: ${response.data.id}`)
      return response.data.id
    } catch (error) {
      console.error(`Google Calendar invitation error for ${params.attendeeEmails.join(', ')}:`, error instanceof Error ? error.message : error)
      throw error
    }
  }

  /**
   * Update a calendar event
   */
  async updateEvent(eventId: string, reservation: {
    reservationId?: string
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
  }): Promise<{ trainerEventId?: string }> {
    if (!this.calendar) {
      throw new Error('Google Calendar service not initialized')
    }

    const store = getReservationStore(reservation.calendarId)
    const event: any = {
      summary: reservation.title,
      description: [
        store ? `店舗：${store.fullName}` : '',
        `会員: ${reservation.clientName} (${reservation.clientEmail})`,
        reservation.notes ? `メモ: ${reservation.notes}` : '',
      ].filter(Boolean).join('\n'),
      ...(store ? { location: store.fullName } : {}),
      start: {
        dateTime: reservation.startTime,
        timeZone: 'Asia/Tokyo',
      },
      end: {
        dateTime: reservation.endTime,
        timeZone: 'Asia/Tokyo',
      },
    }

    try {
      const colorId = await getReservationCalendarColor(reservation.calendarId, reservation.reservationId)
      if (colorId !== undefined) event.colorId = colorId
      await this.calendar.events.update({
        calendarId: reservation.calendarId,
        eventId: eventId,
        requestBody: event,
        sendUpdates: 'none',
      })
      
      console.log(`✅ Google Calendar event updated: ${eventId}`)
      const trainerEventId = await this.syncTrainerEvent(reservation, event)
      return { trainerEventId }

    } catch (error) {
      console.error('Google Calendar event update error:', error)
      throw error
    }
  }

  /**
   * Delete a calendar event
   */
  async deleteEvent(eventId: string, calendarId: string, options?: {
    memberCalendarEmail?: string | null,
    trainerCalendarEmail?: string | null,
    trainerExternalEventId?: string | null,
  }): Promise<void> {
    try {
      // Delete from main calendar - this automatically cancels for all attendees
      await this.calendar.events.delete({
        calendarId: calendarId,
        eventId: eventId,
        sendUpdates: 'none',
      })

      console.log(`✅ Google Calendar event deleted: ${eventId}`)
    } catch (error) {
      console.error('Google Calendar event deletion error:', error)
      throw error
    }

    // Delete from trainer's personal calendar if we have the event ID
    if (options?.trainerExternalEventId && options?.trainerCalendarEmail) {
      try {
        await this.calendar.events.delete({
          calendarId: options.trainerCalendarEmail,
          eventId: options.trainerExternalEventId,
          sendUpdates: 'none',
        })
        console.log(`✅ Trainer calendar event deleted: ${options.trainerExternalEventId} from ${options.trainerCalendarEmail}`)
      } catch (trainerError: any) {
        // 404 is ok - event may already be deleted
        if (trainerError?.code !== 404 && trainerError?.response?.status !== 404) {
          console.error(`⚠️ Failed to delete trainer calendar event:`, trainerError instanceof Error ? trainerError.message : trainerError)
        }
      }
    }
  }

  /**
   * Check if a calendar event exists (returns true if exists, false if deleted/not found)
   */
  async eventExists(eventId: string, calendarId: string): Promise<boolean> {
    if (!this.calendar) return true // Assume exists if service not available
    try {
      const response = await this.calendar.events.get({
        calendarId: calendarId,
        eventId: eventId,
      })
      // Event exists but may be cancelled
      return response.data.status !== 'cancelled'
    } catch (error: any) {
      if (error?.code === 404 || error?.response?.status === 404) {
        return false
      }
      // For other errors (network, auth), assume event exists to avoid accidental deletion
      console.error('Error checking event existence:', error?.message || error)
      return true
    }
  }

  /**
   * Check if Google Calendar is properly configured
   */
  static isConfigured(): boolean {
    return !!(env.GOOGLE_SERVICE_ACCOUNT_KEY)
  }
}

/**
 * Create a Google Calendar service instance
 * Returns null if not configured
 */
export function createGoogleCalendarService(): GoogleCalendarService | null {
  try {
    if (!GoogleCalendarService.isConfigured()) {
      console.warn('⚠️ Google Calendar not configured - calendar sync disabled')
      console.warn('Missing environment variables:')
      if (!env.GOOGLE_SERVICE_ACCOUNT_KEY) console.warn('  - GOOGLE_SERVICE_ACCOUNT_KEY')
      if (!env.GOOGLE_CALENDAR_ID_1) console.warn('  - GOOGLE_CALENDAR_ID_1')
      if (!env.GOOGLE_CALENDAR_ID_2) console.warn('  - GOOGLE_CALENDAR_ID_2')
      return null
    }
    console.log('✅ Creating Google Calendar service...')
    return new GoogleCalendarService()
  } catch (error) {
    console.error('❌ Failed to create Google Calendar service:', error)
    return null
  }
}
