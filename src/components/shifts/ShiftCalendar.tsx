'use client'

import { useState, useRef, useEffect } from 'react'
import { format, addDays, startOfWeek, endOfWeek, eachDayOfInterval, isSameDay, setHours, setMinutes, differenceInMinutes, getDay, isAfter, isBefore, parse } from 'date-fns'
import { ja } from 'date-fns/locale'
import { Shift, ShiftTemplate, ShiftTemplateException } from '@/types'
import Button from '@/components/ui/Button'

interface ShiftCalendarProps {
  currentDate: Date
  shifts: Shift[]
  templates?: ShiftTemplate[]
  templateExceptions?: ShiftTemplateException[]
  trainerName?: string
  onShiftCreate: (start: Date, end: Date) => Promise<void>
  onShiftUpdate: (shiftId: string, start: Date, end: Date) => Promise<void>
  onShiftDelete: (shiftId: string) => Promise<void>
  onTemplateDelete?: (templateId: string | null, date: Date, startTime: string, endTime: string) => Promise<void>
  onTemplateUpdate?: (templateId: string, date: Date, start: Date, end: Date) => Promise<void>
  loading?: boolean
  selectionMode?: boolean
  selectedShiftIds?: string[]
  onShiftSelect?: (shiftId: string) => void
}

export default function ShiftCalendar({
  currentDate,
  shifts,
  templates = [],
  templateExceptions = [],
  trainerName,
  onShiftCreate,
  onShiftUpdate,
  onShiftDelete,
  onTemplateDelete,
  onTemplateUpdate,
  loading,
  selectionMode = false,
  selectedShiftIds = [],
  onShiftSelect
}: ShiftCalendarProps) {
  const [selectedShift, setSelectedShift] = useState<Shift | null>(null)
  const [selectedTemplateShift, setSelectedTemplateShift] = useState<{ templateId: string; start: Date; end: Date; startTime: string; endTime: string } | null>(null)
  const [editModalOpen, setEditModalOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  // Calendar constants
  const START_HOUR = 9
  const END_HOUR = 22
  const HOUR_HEIGHT = 40 // px per hour
  const hours = Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, i) => START_HOUR + i)

  // Generate days for the week view
  const weekStart = startOfWeek(currentDate, { weekStartsOn: 1 })
  const weekDays = eachDayOfInterval({
    start: weekStart,
    end: addDays(weekStart, 6)
  })

  // Helper to calculate position style for a shift
  const getShiftStyle = (start: Date, end: Date) => {
    // Calculate top offset
    const startHour = start.getHours()
    const startMin = start.getMinutes()
    const top = ((startHour - START_HOUR) * 60 + startMin) * (HOUR_HEIGHT / 60)

    // Calculate height
    const durationMins = differenceInMinutes(end, start)
    const height = durationMins * (HOUR_HEIGHT / 60)

    return {
      top: `${Math.max(0, top)}px`,
      height: `${Math.max(20, height)}px`, // Minimum height for visibility
    }
  }

  const handleTimeSlotClick = (day: Date, hour: number) => {
    // Create a default 1-hour shift
    const start = setMinutes(setHours(day, hour), 0)
    const end = setMinutes(setHours(day, hour + 1), 0)
    onShiftCreate(start, end)
  }

  const handleShiftClick = (e: React.MouseEvent, shift: Shift) => {
    e.stopPropagation()
    if (selectionMode) {
      onShiftSelect?.(shift.id)
    } else {
      setSelectedShift(shift)
      setEditModalOpen(true)
    }
  }

  const handleTemplateClick = (e: React.MouseEvent, template: ShiftTemplate, start: Date, end: Date) => {
    e.stopPropagation()
    if (selectionMode) return
    setSelectedTemplateShift({
      templateId: template.id,
      start,
      end,
      startTime: template.start_time,
      endTime: template.end_time
    })
  }

  const isTemplateDeleted = (template: ShiftTemplate, day: Date) => {
    const dateKey = format(day, 'yyyy-MM-dd')
    const templateStart = template.start_time.slice(0, 8)
    const templateEnd = template.end_time.slice(0, 8)

    return templateExceptions.some(exception => (
      exception.trainer_id === template.trainer_id &&
      exception.work_date === dateKey &&
      (exception.template_id ? exception.template_id === template.id : true) &&
      exception.start_time.slice(0, 8) === templateStart &&
      exception.end_time.slice(0, 8) === templateEnd
    ))
  }

  // Helper to extract surname
  const getSurname = (fullName?: string) => {
    if (!fullName) return ''
    const trimmed = fullName.trim()
    if (!trimmed) return ''
    const parts = trimmed.split(/[\s　]+/)
    return parts[0] || trimmed
  }

  return (
    <div className="flex flex-col border border-border-strong rounded-lg bg-surface-raised overflow-hidden">
      {/* Header: Days of week */}
      <div className="grid grid-cols-8 border-b border-border-strong bg-surface-base flex-shrink-0">
        <div className="p-2 border-r border-border-strong text-center text-xs font-normal text-text-secondary sticky left-0 bg-surface-base z-10">
          時間
        </div>
        {weekDays.map(day => (
          <div key={day.toString()} className={`px-0.5 py-2 text-center border-r border-border-strong last:border-r-0 ${isSameDay(day, new Date()) ? 'bg-brand-500/15' : ''}`}>
            <div className="text-xs font-normal text-text-secondary">{format(day, 'E', { locale: ja })}</div>
            <div className={`text-xs font-normal ${isSameDay(day, new Date()) ? 'text-brand-600' : 'text-text-primary'}`}>
              {format(day, 'M/d')}
            </div>
          </div>
        ))}
      </div>

      {/* Body: Scrollable time grid */}
      <div ref={containerRef} className="flex-1 overflow-y-auto touch-pan-y relative" style={{ WebkitOverflowScrolling: 'touch' }}>
        <div className="grid grid-cols-8 relative min-h-full">

          {/* Time axis */}
          <div className="border-r border-border-strong bg-surface-raised sticky left-0 z-10 w-full">
            {hours.map(hour => (
              <div key={hour} className="h-[40px] border-b border-border-subtle text-xs text-text-muted text-center relative">
                <span className="absolute top-1 left-0 right-0">{hour}:00</span>
              </div>
            ))}
          </div>

          {/* Days columns */}
          {weekDays.map(day => {
            const dayShifts = shifts.filter(s => isSameDay(new Date(s.start_time), day))

            // Find templates for this day (0-6, matches date-fns getDay)
            const dayTemplates = templates.filter(t => t.day_of_week === getDay(day) && !isTemplateDeleted(t, day))

            return (
              <div key={day.toString()} className="relative border-r border-border-strong last:border-r-0 bg-surface-raised group">
                {/* Background grid lines */}
                {hours.map(hour => (
                  <div
                    key={`${day}-${hour}`}
                    className="h-[40px] border-b border-border-subtle hover:bg-surface-base cursor-pointer"
                    onClick={() => handleTimeSlotClick(day, hour)}
                  />
                ))}

                {/* Templates (Ghost Shifts) */}
                {dayTemplates.map((tmpl, idx) => {
                  // Parse "HH:MM:SS" to Date objects on the current day
                  const start = parse(tmpl.start_time, 'HH:mm:ss', day)
                  const end = parse(tmpl.end_time, 'HH:mm:ss', day)
                  const surname = getSurname(trainerName)

                  // Check for overlap with actual shifts
                  const hasOverlap = dayShifts.some(shift => {
                    const shiftStart = new Date(shift.start_time)
                    const shiftEnd = new Date(shift.end_time)
                    return (start < shiftEnd && end > shiftStart)
                  })

                  if (hasOverlap) return null

                  return (
                    <div
                      key={`tmpl-${idx}`}
                      className="absolute inset-x-1 z-[5] flex cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-brand-200 bg-brand-50 hover:bg-brand-100"
                      style={getShiftStyle(start, end)}
                      onClick={(e) => handleTemplateClick(e, tmpl, start, end)}
                    >
                      <div className="w-full text-center px-0.5">
                        <div className="text-xs text-brand-700 leading-tight break-words font-normal">
                          {surname}
                        </div>
                        {/* 
                        <div className="text-xs text-indigo-700 font-normal leading-tight">
                          (固定)
                        </div>
                        */}
                      </div>
                    </div>
                  )
                })}

                {/* Shifts */}
                {dayShifts.map(shift => {
                  const surname = getSurname(shift.trainer?.full_name || trainerName)
                  const isSelected = selectedShiftIds.includes(shift.id)

                  return (
                    <div
                      key={shift.id}
                      className={`absolute inset-x-1 rounded-lg border cursor-pointer z-10 shadow-sm transition-colors overflow-hidden flex items-center justify-center
                        ${isSelected
                          ? 'bg-orange-500/20 border-orange-400 hover:bg-orange-500/30 ring-2 ring-orange-400 ring-opacity-50'
                          : 'bg-brand-50 border-brand-200 hover:bg-brand-100'
                        }`}
                      style={getShiftStyle(new Date(shift.start_time), new Date(shift.end_time))}
                      onClick={(e) => handleShiftClick(e, shift)}
                    >
                      <div className="w-full px-0.5 text-center">
                        <span className={`relative z-50 text-xs leading-tight break-words block ${isSelected ? 'text-brand-700 font-normal' : 'text-brand-700'}`}>
                          {surname}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>

      {loading && (
        <div className="absolute inset-0 bg-surface-raised bg-opacity-50 flex items-center justify-center z-50">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-600"></div>
        </div>
      )}

      {/* Edit Modal */}
      {editModalOpen && selectedShift && (
        <ShiftEditModal
          shift={selectedShift}
          isOpen={editModalOpen}
          onClose={() => {
            setEditModalOpen(false)
            setSelectedShift(null)
          }}
          onSave={onShiftUpdate}
          onDelete={onShiftDelete}
        />
      )}

      {selectedTemplateShift && (
        <TemplateShiftEditModal
          start={selectedTemplateShift.start}
          end={selectedTemplateShift.end}
          isOpen={!!selectedTemplateShift}
          onClose={() => setSelectedTemplateShift(null)}
          onSave={async (start, end) => {
            if (onTemplateUpdate) await onTemplateUpdate(selectedTemplateShift.templateId, selectedTemplateShift.start, start, end)
            else await onShiftCreate(start, end)
            setSelectedTemplateShift(null)
          }}
          onDelete={onTemplateDelete ? async () => {
            await onTemplateDelete(
              selectedTemplateShift.templateId,
              selectedTemplateShift.start,
              selectedTemplateShift.startTime,
              selectedTemplateShift.endTime
            )
            setSelectedTemplateShift(null)
          } : undefined}
        />
      )}
    </div>
  )
}

// Helper to generate time options (10 min intervals)
const generateTimeOptions = () => {
  const options = []
  for (let i = 0; i < 24; i++) {
    const hour = i.toString().padStart(2, '0')
    for (let minute = 0; minute < 60; minute += 10) {
      options.push(`${hour}:${minute.toString().padStart(2, '0')}`)
    }
  }
  return options
}

// Sub-component for editing shift
function ShiftEditModal({ shift, isOpen, onClose, onSave, onDelete }: {
  shift: Shift,
  isOpen: boolean,
  onClose: () => void,
  onSave: (id: string, s: Date, e: Date) => Promise<void>,
  onDelete: (id: string) => Promise<void>
}) {
  const [startTime, setStartTime] = useState(format(new Date(shift.start_time), 'HH:mm'))
  const [endTime, setEndTime] = useState(format(new Date(shift.end_time), 'HH:mm'))
  const [loading, setLoading] = useState(false)
  const timeOptions = generateTimeOptions()

  const handleSave = async () => {
    setLoading(true)
    try {
      const baseDate = new Date(shift.start_time)
      const [sh, sm] = startTime.split(':').map(Number)
      const [eh, em] = endTime.split(':').map(Number)

      const newStart = setMinutes(setHours(baseDate, sh), sm)
      const newEnd = setMinutes(setHours(baseDate, eh), em)

      // Validation
      if (isAfter(newStart, newEnd) || newStart.getTime() === newEnd.getTime()) {
        alert('終了時間は開始時間より後に設定してください')
        setLoading(false)
        return
      }

      await onSave(shift.id, newStart, newEnd)
      onClose()
    } catch (e) {
      console.error(e)
      alert('保存できませんでした。もう一度お試しください。')
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async () => {
    if (!confirm('このシフトを削除しますか？')) return
    setLoading(true)
    try {
      await onDelete(shift.id)
      onClose()
    } catch (e) {
      console.error(e)
      alert('削除できませんでした。もう一度お試しください。')
    } finally {
      setLoading(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 bg-black bg-opacity-30 z-50 flex items-center justify-center">
      <div className="bg-surface-raised rounded-lg shadow-xl p-6 w-80">
        <h3 className="text-xl font-semibold mb-4">シフト編集</h3>
        <p className="text-sm text-text-secondary mb-4">{format(new Date(shift.start_time), 'yyyy/MM/dd (E)', { locale: ja })}</p>

        <div className="space-y-4 mb-6">
          <div>
            <label className="block text-xs text-text-secondary mb-1">開始</label>
            <select
              className="w-full border rounded-lg p-2"
              value={startTime}
              onChange={e => setStartTime(e.target.value)}
            >
              {timeOptions.map(t => (
                <option key={`start-${t}`} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">終了</label>
            <select
              className="w-full border rounded-lg p-2"
              value={endTime}
              onChange={e => setEndTime(e.target.value)}
            >
              {timeOptions.map(t => (
                <option key={`end-${t}`} value={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-between">
          <Button
            type="button"
            variant="destructive"
            onClick={handleDelete}
            className="px-3 py-2 text-red-700 text-sm hover:bg-red-500/25 rounded-lg"
            disabled={loading}
          >
            削除
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              className="px-3 py-2 text-text-secondary text-sm hover:bg-surface-overlay rounded-lg"
              disabled={loading}
            >
              キャンセル
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={handleSave}
              className="px-3 py-2 bg-brand-500 text-white text-sm rounded-lg hover:bg-brand-600"
              disabled={loading}
            >
              保存
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function TemplateShiftEditModal({ start, end, isOpen, onClose, onSave, onDelete }: {
  start: Date,
  end: Date,
  isOpen: boolean,
  onClose: () => void,
  onSave: (s: Date, e: Date) => Promise<void>,
  onDelete?: () => Promise<void>
}) {
  const [startTime, setStartTime] = useState(format(start, 'HH:mm'))
  const [endTime, setEndTime] = useState(format(end, 'HH:mm'))
  const [loading, setLoading] = useState(false)
  const timeOptions = generateTimeOptions()

  const handleSave = async () => {
    setLoading(true)
    try {
      const [sh, sm] = startTime.split(':').map(Number)
      const [eh, em] = endTime.split(':').map(Number)
      const newStart = setMinutes(setHours(start, sh), sm)
      const newEnd = setMinutes(setHours(start, eh), em)

      if (isAfter(newStart, newEnd) || newStart.getTime() === newEnd.getTime()) {
        alert('終了時間は開始時間より後に設定してください')
        setLoading(false)
        return
      }

      await onSave(newStart, newEnd)
    } catch (e) {
      console.error(e)
      alert('保存できませんでした。もう一度お試しください。')
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async () => {
    if (!onDelete) return
    if (!confirm('この日のシフトを削除しますか？')) return
    setLoading(true)
    try {
      await onDelete()
    } catch (e) {
      console.error(e)
      alert('削除できませんでした。もう一度お試しください。')
    } finally {
      setLoading(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 bg-black bg-opacity-30 z-50 flex items-center justify-center">
      <div className="bg-surface-raised rounded-lg shadow-xl p-6 w-80">
        <h3 className="text-xl font-semibold mb-4">シフト変更</h3>
        <p className="text-sm text-text-secondary mb-4">{format(start, 'yyyy/MM/dd (E)', { locale: ja })}</p>

        <div className="space-y-4 mb-6">
          <div>
            <label className="block text-xs text-text-secondary mb-1">開始</label>
            <select
              className="w-full border rounded-lg p-2"
              value={startTime}
              onChange={e => setStartTime(e.target.value)}
            >
              {timeOptions.map(t => (
                <option key={`template-start-${t}`} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-text-secondary mb-1">終了</label>
            <select
              className="w-full border rounded-lg p-2"
              value={endTime}
              onChange={e => setEndTime(e.target.value)}
            >
              {timeOptions.map(t => (
                <option key={`template-end-${t}`} value={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex justify-between gap-2">
          {onDelete ? (
            <Button
              type="button"
              variant="destructive"
              onClick={handleDelete}
              className="px-3 py-2 text-red-700 text-sm hover:bg-red-500/25 rounded-lg"
              disabled={loading}
            >
              削除
            </Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              className="px-3 py-2 text-text-secondary text-sm hover:bg-surface-overlay rounded-lg"
              disabled={loading}
            >
              キャンセル
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={handleSave}
              className="px-3 py-2 bg-brand-500 text-white text-sm rounded-lg hover:bg-brand-600"
              disabled={loading}
            >
              保存
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
