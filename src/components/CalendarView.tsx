'use client'

import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react'
import TimelineView from './TimelineView'
import TrainerStoreDayView from './trainer/TrainerStoreDayView'
import { useStoreChange } from '@/hooks/useStoreChange'
import Icon from '@/components/ui/icons'
import Button from '@/components/ui/Button'
import { getReservationStore, RESERVATION_STORES } from '@/lib/reservation-store'
import { reservationChipClass, RESERVATION_LEGEND_ORDER, RESERVATION_LEGEND_CLASSES, RESERVATION_LEGEND_LABELS } from '@/lib/reservation-colors'
import { calendarLabelLayout, CALENDAR_LABEL_FONT_SIZE, CALENDAR_LABEL_MIN_HEIGHT, type CalendarLabelLayout } from '@/lib/calendar-label-layout'
import { calendarDayHeight, calendarWeekHeights, calendarVisibleBookings } from '@/lib/calendar-month-height'

// Show up to five bookings without stretching the month beyond the viewport.
const CELL_PADDING_Y = 4   // p-[2px] の上下
const DAY_NUMBER_H = 16
const CHIP_H = CALENDAR_LABEL_MIN_HEIGHT
const CHIP_GAP = 1
const MAX_VISIBLE_CHIPS = 5
const OVERFLOW_LABEL_H = 13

const rowHeightForChips = (chips: number, chipHeight = CHIP_H) =>
  CELL_PADDING_Y + DAY_NUMBER_H + chips * chipHeight + (chips - 1) * CHIP_GAP

interface Reservation {
  id: string
  title: string
  startTime: string
  endTime: string
  notes?: string
  memo?: string
  trainerId?: string
  calendarId?: string
  client: {
    id: string
    fullName: string
    email: string
    plan?: string
    storeId?: string
  }
}

interface Shift {
  id: string
  trainerId: string
  trainerName: string
  startTime: string
  endTime: string
}

interface ShiftTemplate {
  id: string
  trainerId: string
  trainerName: string
  dayOfWeek: number
  startTime: string
  endTime: string
}

interface CalendarEvent {
  id: string
  title: string
  date: string
  time: string
  type: 'reservation' | 'blocked' | 'guest' | 'training'
  clientName?: string
  clientFullName?: string
  plan?: string
  notes?: string
  trainerId?: string
  calendarId?: string
}

interface CalendarViewProps {
  onViewModeChange?: (mode: 'month' | 'timeline') => void
  onBackToMonth?: () => void
  trainerToken?: string | null
  calendarStoreId?: string | null
  personalTrainerId?: string | null
  storeBookingView?: boolean
  bookingTrainerId?: string
}

interface Trainer {
  id: string
  name: string
  email: string
  storeId?: string
}

type CalendarApiData = {
  calendarId?: string
  reservations: Reservation[]
  shifts: Shift[]
  templates: ShiftTemplate[]
  trainers: Trainer[]
  weekStartsOn?: 0 | 1
}

const CALENDAR_CACHE_MS = 30 * 1000
const calendarDataCache = new Map<string, { timestamp: number, data: CalendarApiData }>()
const calendarDataPromises = new Map<string, Promise<CalendarApiData>>()

function getCalendarMonthRange(date: Date) {
  const start = new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0)
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999)
  const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`

  return {
    start: start.toISOString(),
    end: end.toISOString(),
    key,
  }
}

async function fetchCalendarPayload(url: string, cacheKey: string, force = false): Promise<CalendarApiData> {
  if (!force) {
    const cached = calendarDataCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < CALENDAR_CACHE_MS) {
      return cached.data
    }

    const inflight = calendarDataPromises.get(cacheKey)
    if (inflight) return inflight
  }

  const promise = fetch(url, { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Calendar API error: ${response.status} ${errorText}`)
      }

      const result = await response.json()
      const data = result.data || result
      return {
        calendarId: data.calendarId,
        weekStartsOn: data.weekStartsOn,
        reservations: data.reservations || [],
        shifts: data.shifts || [],
        templates: data.templates || [],
        trainers: data.trainers || [],
      }
    })
    .then((data) => {
      calendarDataCache.set(cacheKey, {
        timestamp: Date.now(),
        data,
      })
      return data
    })
    .finally(() => {
      calendarDataPromises.delete(cacheKey)
    })

  calendarDataPromises.set(cacheKey, promise)
  return promise
}

export default function CalendarView({ onViewModeChange, onBackToMonth, trainerToken, calendarStoreId, personalTrainerId, storeBookingView = false, bookingTrainerId }: CalendarViewProps = {}) {
  const [currentDate, setCurrentDate] = useState(new Date())
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [shifts, setShifts] = useState<Shift[]>([])
  const [templates, setTemplates] = useState<ShiftTemplate[]>([])
  const [trainers, setTrainers] = useState<Trainer[]>([])
  const [loading, setLoading] = useState(true)
  const [availabilityLoading, setAvailabilityLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [debugInfo, setDebugInfo] = useState<string>('')
  const [viewMode, setViewMode] = useState<'month' | 'timeline'>('month')
  const [selectedDate, setSelectedDate] = useState<string>('')
  const [weekStartsOn, setWeekStartsOn] = useState<0 | 1>(1)
  const [loadedCalendarId, setLoadedCalendarId] = useState<string>('')
  const [reservationError, setReservationError] = useState<string | null>(null)
  const { count: storeChangeCount, currentStoreId } = useStoreChange()
  const effectiveStoreId = personalTrainerId ? `mine:${personalTrainerId}` : trainerToken ? (calendarStoreId || 'default') : currentStoreId
  // Allocate the viewport to the whole month, not the busiest day repeated for every week.
  const gridRef = useRef<HTMLDivElement>(null)
  const legendRef = useRef<HTMLDivElement>(null)
  const [gridHeight, setGridHeight] = useState<number | null>(null)
  const [rowHeights, setRowHeights] = useState<number[] | null>(null)
  const [labelLayouts, setLabelLayouts] = useState<Record<string, CalendarLabelLayout>>({})
  const [minimumRowHeight, setMinimumRowHeight] = useState(rowHeightForChips(MAX_VISIBLE_CHIPS) + CHIP_GAP + OVERFLOW_LABEL_H)

  const lastFetchRef = useRef<{ key: string, at: number } | null>(null)
  const lastAvailabilityFetchRef = useRef<string | null>(null)

  // Note: タイトルの採番はサーバ側で行うため、フロントでは変更しない

  // 苗字のみを抽出（スペース区切りの最初の部分）
  const extractLastName = useCallback((fullName: string) => {
    if (!fullName) return ''
    // 半角スペースまたは全角スペースで分割
    const nameParts = fullName.split(/\s|　/)
    return nameParts[0] || fullName
  }, [])

  // タイトルから苗字と回数を抽出（例：「東條成美1/6」→「東條1/6」）
  const formatReservationTitle = useCallback((title: string, plan?: string) => {
    if (!title) return ''
    const guestName = title.replace(/^ゲスト[\s\-－ー:：]*/, '').trim()
    if (guestName !== title && guestName) return guestName.replace(/\s+/g, ' ')

    // 「予約不可」などの特殊なタイトルはそのまま返す
    if (!title.match(/\d+\/\d+/)) return title

    // 「名前X/Y」の形式から「苗字X/Y」を抽出
    const match = title.match(/^(.+?)(\d+\/\d+)$/)
    if (match) {
      const fullName = match[1].trim()
      const count = match[2]
      const lastName = extractLastName(fullName)

      // 都度会員の場合は回数を表示しない
      if (plan === '都度') {
        return lastName
      }

      return `${lastName}${count}`
    }

    return title
  }, [extractLastName])

  // Reset to month view when component mounts (e.g., after creating a reservation)
  useEffect(() => {
    setViewMode('month')
    setSelectedDate('')
  }, [])

  const buildCalendarParams = useCallback((scope: 'reservations' | 'availability' | 'all') => {
    const range = getCalendarMonthRange(currentDate)
    const params = new URLSearchParams({
      start: range.start,
      end: range.end,
      scope,
    })
    if (trainerToken) {
      params.append('token', trainerToken)
      if (personalTrainerId) params.append('view', 'mine')
      else {
        if (calendarStoreId) params.append('storeId', calendarStoreId)
        if (storeBookingView) params.append('view', 'store')
      }
    }
    return params
  }, [calendarStoreId, currentDate, trainerToken, personalTrainerId, storeBookingView])

  const applyReservations = useCallback((reservations: Reservation[]) => {
    setDebugInfo(`API Status: Calendar=200, ResCount=${reservations.length}`)

    if (reservations.length > 0) {
      // Transform reservations to calendar events (タイトルはサーバの値をそのまま使用)
      const calendarEvents: CalendarEvent[] = reservations.map(reservation => {
        const startDate = new Date(reservation.startTime)
        const endDate = new Date(reservation.endTime)

        // Use JST timezone for consistent display
        const startTime = startDate.toLocaleTimeString('ja-JP', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'Asia/Tokyo'
        })
        const endTime = endDate.toLocaleTimeString('ja-JP', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'Asia/Tokyo'
        })

        // Use JST for date as well
        const dateInJST = startDate.toLocaleDateString('ja-JP', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          timeZone: 'Asia/Tokyo'
        }).split('/').map(part => part.padStart(2, '0')).join('-')

        // Determine type based on title and client ID
        const isBlocked = reservation.client.id === 'blocked' || (reservation.title && reservation.title.includes('予約不可'))
        const isTrial = reservation.title && reservation.title.includes('体験')
        const isGuest = reservation.client.id === 'guest' || (reservation.title && reservation.title.includes('ゲスト')) || reservation.client.email === 'guest@system'
        const isTraining = reservation.client.id === 'training' || reservation.title === '研修'

        return {
          id: reservation.id,
          title: reservation.title,
          date: dateInJST,
          time: `${startTime} - ${endTime}`,
          type: isTraining ? 'training' : isBlocked ? 'blocked' : (isGuest ? 'guest' : 'reservation'),
          clientName: isTraining ? '研修' : isBlocked ? '予約不可' : isTrial ? '体験' : (isGuest ? 'Guest' : extractLastName(reservation.client.fullName)),
          clientFullName: reservation.client.fullName,
          plan: reservation.client.plan,
          notes: reservation.memo || reservation.notes || '',
          trainerId: reservation.trainerId,
          calendarId: reservation.calendarId,
        }
      })

      setEvents(calendarEvents)
    } else {
      setEvents([])
    }
  }, [extractLastName])

  const fetchReservationsData = useCallback(async (force = false) => {
    try {
      setLoading(true)
      setReservationError(null)
      if (personalTrainerId || storeBookingView) setEvents([])

      const params = buildCalendarParams(personalTrainerId ? 'all' : 'reservations')
      const queryString = params.toString()
      const cacheKey = `${queryString}:store=${effectiveStoreId || 'default'}:storeChange=${storeChangeCount}`
      const data = await fetchCalendarPayload(`/api/calendar?${queryString}`, cacheKey, force)
      if (data.calendarId) setLoadedCalendarId(data.calendarId)
      if (data.weekStartsOn !== undefined) setWeekStartsOn(data.weekStartsOn)
      applyReservations(data.reservations)
      if (personalTrainerId) {
        setTrainers(data.trainers)
        setShifts(data.shifts)
        setTemplates(data.templates)
      }

    } catch (error) {
      console.error('Failed to fetch calendar reservations:', error)
      setDebugInfo(`Fetch Error: ${error}`)
      if (personalTrainerId || storeBookingView) setReservationError('予約を取得できませんでした')
    } finally {
      setLoading(false)
    }
  }, [applyReservations, buildCalendarParams, effectiveStoreId, storeChangeCount, personalTrainerId, storeBookingView])

  const fetchAvailabilityData = useCallback(async (force = false) => {
    try {
      setAvailabilityLoading(true)

      const params = buildCalendarParams('availability')
      const queryString = params.toString()
      const cacheKey = `${queryString}:store=${effectiveStoreId || 'default'}:storeChange=${storeChangeCount}`
      const data = await fetchCalendarPayload(`/api/calendar?${queryString}`, cacheKey, force)
      if (data.weekStartsOn !== undefined) setWeekStartsOn(data.weekStartsOn)
      setShifts(data.shifts)
      setTemplates(data.templates)
      setTrainers(data.trainers)
      setDebugInfo(prev => `${prev}, ShiftsCount=${data.shifts.length}, TemplatesCount=${data.templates.length}`)

    } catch (error) {
      console.error('Failed to fetch calendar availability:', error)
      lastAvailabilityFetchRef.current = null
      setDebugInfo(`Fetch Error: ${error}`)
    } finally {
      setAvailabilityLoading(false)
    }
  }, [buildCalendarParams, effectiveStoreId, storeChangeCount])

  const fetchCalendarData = useCallback(async (force = false) => {
    if (personalTrainerId) {
      await fetchReservationsData(force)
      return
    }
    await Promise.all([
      fetchReservationsData(force),
      fetchAvailabilityData(force),
    ])
  }, [fetchAvailabilityData, fetchReservationsData, personalTrainerId])

  // Get calendar data
  useEffect(() => {
    const range = getCalendarMonthRange(currentDate)
    const fetchKey = `${trainerToken || 'admin'}:${effectiveStoreId || 'default'}:${storeChangeCount}:${range.key}`
    const lastFetch = lastFetchRef.current
    if (lastFetch?.key === fetchKey && Date.now() - lastFetch.at < 2000) {
      return
    }
    lastFetchRef.current = { key: fetchKey, at: Date.now() }

    fetchReservationsData(!!personalTrainerId || storeBookingView)
  }, [currentDate, effectiveStoreId, fetchReservationsData, storeChangeCount, trainerToken, personalTrainerId, storeBookingView])

  useEffect(() => {
    if (!personalTrainerId && !storeBookingView && viewMode === 'timeline' && selectedDate && !availabilityLoading) {
      const range = getCalendarMonthRange(currentDate)
      const fetchKey = `${trainerToken || 'admin'}:${effectiveStoreId || 'default'}:${storeChangeCount}:${range.key}`
      if (lastAvailabilityFetchRef.current === fetchKey) return
      lastAvailabilityFetchRef.current = fetchKey
      void fetchAvailabilityData()
    }
  }, [availabilityLoading, currentDate, effectiveStoreId, fetchAvailabilityData, selectedDate, storeChangeCount, trainerToken, viewMode, personalTrainerId, storeBookingView])

  const handleCalendarSync = useCallback(async () => {
    if (syncing) return
    try {
      setSyncing(true)
      if (personalTrainerId || storeBookingView) {
        await fetchReservationsData(true)
        return
      }
      const syncUrl = trainerToken
        ? `/api/reservations/sync?token=${trainerToken}`
        : `/api/reservations/sync`
      const response = await fetch(syncUrl, { method: 'POST', cache: 'no-store' })
      if (!response.ok) {
        console.error('Calendar sync error:', response.status)
        return
      }
      const result = await response.json()
      if (result?.deleted > 0) {
        console.log(`Sync: ${result.deleted} reservations removed`)
      }
      await fetchCalendarData(true)
    } catch (error) {
      console.error('Calendar sync failed:', error)
    } finally {
      setSyncing(false)
    }
  }, [fetchCalendarData, fetchReservationsData, syncing, trainerToken, personalTrainerId, storeBookingView])

  // Helper functions (memoized)
  const formatMonth = useCallback((date: Date) => {
    return date.toLocaleDateString('ja-JP', {
      year: 'numeric',
      month: 'long',
      timeZone: 'Asia/Tokyo'
    })
  }, [])

  const getDaysInMonth = useCallback((date: Date) => {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  }, [])

  const getFirstDayOfMonth = useCallback((date: Date) => {
    const day = new Date(date.getFullYear(), date.getMonth(), 1).getDay()
    return (day - weekStartsOn + 7) % 7
  }, [weekStartsOn])

  const weekdayLabels = weekStartsOn === 0
    ? ['日', '月', '火', '水', '木', '金', '土']
    : ['月', '火', '水', '木', '金', '土', '日']

  // BF-1: 月グリッドの行数(月によって5行/6行が変わる)。高さ計算と行定義の両方で使う。
  const gridRowCount = useMemo(() => {
    return Math.ceil((getFirstDayOfMonth(currentDate) + getDaysInMonth(currentDate)) / 7)
  }, [currentDate, getFirstDayOfMonth, getDaysInMonth])

  /**
   * BF-1: グリッドの高さと、1マスに入るチップ数を実測して決める。
   *
   * 「ビューポートの高さ - グリッド上端の位置 - 凡例の高さ - 下部ナビの高さ」が使える高さ。
   * 下部ナビは fixed のためレイアウト上の高さを持たず、放っておくと凡例がナビの裏に隠れる
   * (オーナー指摘: 凡例が予約ボタンに被る)。data-bottom-nav を実測して必ず避ける。
   */
  useLayoutEffect(() => {
    const BREATHING = 6
    let cancelled = false
    let previousWidth = 0

    const measure = () => {
      const grid = gridRef.current
      if (!grid) return

      const gridStyle = getComputedStyle(grid)
      const gridWidth = grid.getBoundingClientRect().width
      previousWidth = gridWidth
      const cellWidth = (gridWidth - parseFloat(gridStyle.borderLeftWidth)) / 7
      // Keep identical type sizes while retaining a small gap inside each label.
      const labelWidth = cellWidth - 1 - 4
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      const layouts: Record<string, CalendarLabelLayout> = {}
      const heightsByDate = new Map<string, number[]>()
      if (context) {
        context.font = `400 ${CALENDAR_LABEL_FONT_SIZE}px ${gridStyle.fontFamily}`
        for (const event of events) {
          const title = formatReservationTitle(event.title, event.plan)
          const layout = calendarLabelLayout(title, labelWidth, value => context.measureText(value).width, event.type === 'guest' || title === '予約不可')
          layouts[event.id] = layout
          const heights = heightsByDate.get(event.date) || []
          heights.push(layout.height)
          heightsByDate.set(event.date, heights)
        }
      }
      setLabelLayouts(layouts)
      const minimums = Array.from({ length: gridRowCount }, () => rowHeightForChips(1))
      const monthKey = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`
      for (const [date, heights] of Array.from(heightsByDate.entries())) {
        if (!date.startsWith(monthKey)) continue
        const week = Math.floor((getFirstDayOfMonth(currentDate) + Number(date.slice(8)) - 1) / 7)
        if (week >= 0 && week < minimums.length) minimums[week] = Math.max(minimums[week], calendarDayHeight(heights))
      }

      const viewportHeight = window.visualViewport?.height ?? window.innerHeight
      const gridTop = grid.getBoundingClientRect().top + window.scrollY
      const nav = document.querySelector('[data-bottom-nav]')
      const navH = nav ? Math.max(0, viewportHeight - nav.getBoundingClientRect().top) : 0
      const legendH = legendRef.current?.getBoundingClientRect().height ?? 0
      const legendGap = legendRef.current
        ? legendRef.current.getBoundingClientRect().top - grid.getBoundingClientRect().bottom
        : 0

      const available = viewportHeight - gridTop - legendGap - legendH - navH - BREATHING
      const sizes = calendarWeekHeights(minimums, available)
      setMinimumRowHeight(Math.min(...sizes))
      setRowHeights(sizes)
      setGridHeight(sizes.reduce((sum, height) => sum + height, 0))
    }

    measure()
    void document.fonts.ready.then(() => { if (!cancelled) measure() })
    const observer = new ResizeObserver(entries => {
      if (entries.some(entry => entry.target !== gridRef.current)
        || (gridRef.current && gridRef.current.getBoundingClientRect().width !== previousWidth)) measure()
    })
    if (gridRef.current) observer.observe(gridRef.current)
    if (legendRef.current) observer.observe(legendRef.current)
    let observedNav = document.querySelector('[data-bottom-nav]')
    if (observedNav) observer.observe(observedNav)
    // The shared navigation can mount after the calendar's first measurement.
    const navigationObserver = new MutationObserver(() => {
      const nextNav = document.querySelector('[data-bottom-nav]')
      if (nextNav === observedNav) return
      if (observedNav) observer.unobserve(observedNav)
      observedNav = nextNav
      if (observedNav) observer.observe(observedNav)
      measure()
    })
    navigationObserver.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', measure)
    window.addEventListener('orientationchange', measure)
    window.visualViewport?.addEventListener('resize', measure)
    const afterAnimation = (event: AnimationEvent) => {
      if (event.target instanceof HTMLElement && event.target.contains(gridRef.current)) measure()
    }
    document.addEventListener('animationend', afterAnimation)
    return () => {
      cancelled = true
      observer.disconnect()
      navigationObserver.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('orientationchange', measure)
      window.visualViewport?.removeEventListener('resize', measure)
      document.removeEventListener('animationend', afterAnimation)
    }
  }, [events, formatReservationTitle, gridRowCount, viewMode, loading, currentDate, getFirstDayOfMonth])

  const eventsByDate = useMemo(() => {
    const grouped = new Map<string, CalendarEvent[]>()

    for (const event of events) {
      const current = grouped.get(event.date) || []
      current.push(event)
      grouped.set(event.date, current)
    }

    return grouped
  }, [events])

  const getEventsForDate = useCallback((dateStr: string) => {
    const dayEvents = eventsByDate.get(dateStr) || []
    // Deduplicate training events: show only one per time slot
    const seen = new Set<string>()
    return dayEvents.filter(event => {
      if (event.type === 'training') {
        const key = `training-${event.time}`
        if (seen.has(key)) return false
        seen.add(key)
      }
      return true
    })
  }, [eventsByDate])

  const navigateMonth = useCallback((direction: 'prev' | 'next') => {
    setCurrentDate(prev => {
      const newDate = new Date(prev)
      if (direction === 'prev') {
        newDate.setMonth(newDate.getMonth() - 1)
      } else {
        newDate.setMonth(newDate.getMonth() + 1)
      }
      return newDate
    })
  }, [])

  const handleDateClick = useCallback((dateStr: string) => {
    setSelectedDate(dateStr)
    setViewMode('timeline')
    if (onViewModeChange) {
      onViewModeChange('timeline')
    }
  }, [onViewModeChange])

  const handleBackToMonth = useCallback(() => {
    setViewMode('month')
    setSelectedDate('')
    if (onViewModeChange) {
      onViewModeChange('month')
    }
    if (onBackToMonth) {
      onBackToMonth()
    }
  }, [onViewModeChange, onBackToMonth])

  const renderCalendarDays = () => {
    const daysInMonth = getDaysInMonth(currentDate)
    const firstDay = getFirstDayOfMonth(currentDate)
    const days = []

    // BF-1: 枠線は各セルの右・下だけに引く。全辺に引くと隣同士で線が重なって
    // 2pxの太い罫線になり、Googleカレンダーのような細い方眼にならない。
    // グリッド側で上端・左端の線を引いて閉じる。
    const cellBorder = 'border-r border-b border-border-subtle'

    // Empty cells for days before the first day of the month
    for (let i = 0; i < firstDay; i++) {
      days.push(
        <div key={`empty-${i}`} className={`bg-surface-base ${cellBorder}`}></div>
      )
    }

    // Days of the month
    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const dayEvents = getEventsForDate(dateStr)
      const today = new Date()
      const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
      const isToday = dateStr === todayStr
      const week = Math.floor((firstDay + day - 1) / 7)
      const capacity = rowHeights?.length === gridRowCount
        ? calendarVisibleBookings(dayEvents.map(event => labelLayouts[event.id]?.height ?? CHIP_H), rowHeights[week])
        : MAX_VISIBLE_CHIPS
      const visibleEvents = dayEvents.slice(0, capacity)
      const hiddenEventCount = dayEvents.length - visibleEvents.length

      days.push(
        <div
          key={day}
          data-calendar-date={dateStr}
          className={`min-h-0 py-[2px] overflow-hidden cursor-pointer flex flex-col bg-surface-raised hover:bg-surface-base ${cellBorder}`}
          onClick={() => handleDateClick(dateStr)}
        >
          <div className="h-4 px-[2px] text-cell font-normal flex-shrink-0 flex justify-start">
            {isToday ? (
              <div className="w-4 h-4 bg-brand-500 text-white rounded-full flex items-center justify-center text-cell font-normal">
                {day}
              </div>
            ) : (
              <div className="w-4 h-4 flex items-center justify-center text-text-primary font-normal">
                {day}
              </div>
            )}
          </div>
          <div className="flex-1 min-h-0 overflow-hidden space-y-px">
            {visibleEvents.map(event => {
              // BD-1: 配色は src/lib/reservation-colors.ts に集約(タイムラインと凡例で共通)
              const colorClass = reservationChipClass(event)
              const label = labelLayouts[event.id] || { fontSize: CALENDAR_LABEL_FONT_SIZE, lines: [formatReservationTitle(event.title, event.plan)], height: CHIP_H }

              return (
                <div
                  key={event.id}
                  data-calendar-reservation
                  className={`mx-px min-w-0 text-reservation px-px !border-0 flex items-center justify-center overflow-hidden rounded-[3px] font-normal ${colorClass}`}
                  style={{ fontSize: label.fontSize, height: label.height }}
                  title={`${getReservationStore(event.calendarId)?.name || ''} ${event.title} (${event.time})`}
                >
                  <span className={`block max-w-full overflow-hidden text-center leading-[11px] ${event.title === '予約不可' ? 'tracking-tight' : ''}`}>
                    {label.lines.map((line, index) => <span key={index} data-calendar-label-line className="block truncate">{line}</span>)}
                  </span>
                </div>
              )
            })}
            {hiddenEventCount > 0 && (
              <div data-calendar-overflow className="h-[13px] min-w-0 text-cell px-[3px] flex items-center rounded-[3px] text-text-secondary font-normal">
                +{hiddenEventCount}
              </div>
            )}
          </div>
        </div>
      )
    }

    // BF-1: 最終行の余りを空セルで埋めて、グリッドを常に長方形にする。
    // 埋めないと最終週だけ罫線が途切れて方眼が崩れる(8/31の行が該当していた)。
    const trailing = (7 - ((firstDay + daysInMonth) % 7)) % 7
    for (let i = 0; i < trailing; i++) {
      days.push(
        <div key={`trailing-${i}`} className={`bg-surface-base ${cellBorder}`}></div>
      )
    }

    return days
  }

  const trainerDayNavigation = trainerToken && <div className="mx-auto flex max-w-3xl px-3">
    <Button unstyled type="button" onClick={handleBackToMonth} className="flex min-h-11 items-center gap-1.5 rounded-full text-xs text-text-secondary"><Icon name="calendar" size={14} />月表示</Button>
  </div>

  // Show timeline view if selected
  if ((personalTrainerId || storeBookingView) && reservationError) {
    return <div role="alert" className="flex min-h-48 items-center justify-center gap-3 p-4 text-sm text-text-secondary">
      <span>{reservationError}</span>
      <Button type="button" variant="ghost" aria-label="担当予定を再取得" title="担当予定を再取得" onClick={() => void fetchReservationsData(true)} className="h-11 w-11 shrink-0 p-0"><Icon name="refresh" size={20} /></Button>
    </div>
  }
  if (viewMode === 'timeline' && selectedDate) {
    if (storeBookingView && trainerToken && calendarStoreId && bookingTrainerId) {
      return <>{trainerDayNavigation}<TrainerStoreDayView date={selectedDate} events={events} token={trainerToken} storeId={calendarStoreId} trainerId={bookingTrainerId}
        onDateChange={date => { setCurrentDate(new Date(`${date}T12:00:00`)); setSelectedDate(date) }} /></>
    }
    if ((personalTrainerId && loading) || (availabilityLoading && trainers.length === 0)) {
      return (
        <div className="flex h-[520px] items-center justify-center bg-surface-raised">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-brand-500" />
        </div>
      )
    }

    return (
      <>{trainerDayNavigation}<TimelineView
        selectedDate={selectedDate}
        events={events}
        shifts={shifts}
        templates={templates}
        trainers={trainers}
        onBack={handleBackToMonth}
        trainerToken={trainerToken}
        calendarStoreId={calendarStoreId || currentStoreId || loadedCalendarId}
        personalTrainerId={personalTrainerId}
        onDateChange={(newDate) => {
          const nextDate = new Date(`${newDate}T00:00:00`)
          if (
            nextDate.getFullYear() !== currentDate.getFullYear() ||
            nextDate.getMonth() !== currentDate.getMonth()
          ) {
            setCurrentDate(nextDate)
          }
          setSelectedDate(newDate)
        }}
        onEventsUpdate={() => fetchCalendarData(!!personalTrainerId)}
      /></>
    )
  }

  return (
    // 店舗カレンダーのみ管理者画面の左右余白を打ち消す。トレーナー画面には余白がない。
    <div className={personalTrainerId || storeBookingView ? 'min-w-0' : '-mx-2 sm:mx-0'} data-personal-schedule={!!personalTrainerId} data-store-booking-calendar={storeBookingView}>
      <div className="bg-surface-raised">
        {/* Month Navigation */}
        <div className="py-1 px-2">
          <div className="relative flex h-11 items-center justify-center">
            <Button
              type="button"
              unstyled
              onClick={() => navigateMonth('prev')}
              className="absolute left-0 flex h-11 w-11 items-center justify-center rounded-full text-text-secondary hover:bg-surface-base"
              aria-label="前の月"
            >
              <Icon name="chevronLeft" size={16} />
            </Button>
            <h3 className="text-sm font-normal text-text-primary text-center">
              {formatMonth(currentDate)}
            </h3>
            <Button
              type="button"
              unstyled
              onClick={handleCalendarSync}
              disabled={syncing}
              className="absolute right-10 flex h-11 w-11 items-center justify-center rounded-full text-text-secondary hover:bg-surface-base disabled:opacity-50"
              aria-label={personalTrainerId ? '担当予定を更新' : storeBookingView ? '予約状況を更新' : 'Googleカレンダーと同期'}
              title={personalTrainerId ? '担当予定を更新' : storeBookingView ? '予約状況を更新' : 'Googleカレンダーと同期'}
            >
              <Icon name="refresh" size={16} className={syncing ? 'animate-spin' : ''} />
            </Button>
            <Button
              type="button"
              unstyled
              onClick={() => navigateMonth('next')}
              className="absolute right-0 flex h-11 w-11 items-center justify-center rounded-full text-text-secondary hover:bg-surface-base"
              aria-label="次の月"
            >
              <Icon name="chevronRight" size={16} />
            </Button>
          </div>
        </div>
        {/* Calendar Body */}
        <div className="px-0 pb-1">
          {loading ? (
            <div className="flex items-center justify-center h-64">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-600"></div>
              <span className="ml-2 text-text-secondary">読み込み中...</span>
            </div>
          ) : (
            <div className="">
              {/* Days of week header (no divider line) */}
              <div className="grid grid-cols-7">
                {weekdayLabels.map((day, index) => (
                  <div key={day} className={`py-1 text-center text-[10px] font-normal ${index === 5 ? 'text-brand-500' : index === 6 ? 'text-brand-500' : 'text-text-secondary'
                    }`}>
                    {day}
                  </div>
                ))}
              </div>

              {/* Calendar grid: 高さは実測(BF-1)。上端・左端の罫線はここで引く。 */}
              <div
                ref={gridRef}
                data-calendar-grid
                className="grid grid-cols-7 gap-0 border-t border-l border-border-subtle"
                style={{
                  // minHeightは実測前の初回描画用。これが無いと行が中身の高さまで潰れ、
                  // 計測後に一瞬で伸びるちらつきになる。
                  minHeight: gridRowCount * minimumRowHeight,
                  height: gridHeight ?? undefined,
                  gridTemplateRows: rowHeights?.length === gridRowCount ? rowHeights.map(height => `${height}px`).join(' ') : `repeat(${gridRowCount}, minmax(0, 1fr))`,
                }}
              >
                {renderCalendarDays()}
              </div>
            </div>
          )}
        </div>

        {/* Legend: 高さを実測してグリッドの取り分から差し引く(BF-1)。下部ナビの裏に隠れない。 */}
        <div ref={legendRef} data-calendar-legend className="px-3 py-1.5">
          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 font-normal" style={{ fontSize: CALENDAR_LABEL_FONT_SIZE }}>
            {RESERVATION_STORES.map(store => (
              <div key={store.id} className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                <div className={`h-2 w-2 shrink-0 rounded-full ${store.dotClass}`}></div>
                <span className="text-text-secondary">{store.name}</span>
              </div>
            ))}
            {RESERVATION_LEGEND_ORDER.filter(key => key !== 'reservation').map(key => (
              <div key={key} className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                <div className={`h-2 w-2 shrink-0 rounded-full ${RESERVATION_LEGEND_CLASSES[key]}`}></div>
                <span className="text-text-secondary">{RESERVATION_LEGEND_LABELS[key]}</span>
              </div>
            ))}
          </div>
        </div>

      </div>
    </div>
  )
}
