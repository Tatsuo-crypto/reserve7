export type WorkShift = { id: string; start_time: string; end_time: string }
export type WorkTemplate = { id: string; trainer_id: string; day_of_week: number; start_time: string; end_time: string }
export type WorkException = { trainer_id: string; template_id?: string | null; work_date: string; start_time: string; end_time: string }

export function tokyoWorkDate(value: string | Date = new Date()) {
  return new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
}

export function validWorkDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T00:00:00+09:00`))
    && tokyoWorkDate(`${date}T00:00:00+09:00`) === date
}

export function addWorkDays(date: string, days: number) {
  return tokyoWorkDate(new Date(Date.parse(`${date}T00:00:00+09:00`) + days * 86400000))
}

export function workDayOfWeek(date: string) {
  return new Date(`${date}T12:00:00+09:00`).getUTCDay()
}

export function workDayRange(date: string) {
  return { startIso: new Date(`${date}T00:00:00+09:00`).toISOString(), endIso: new Date(`${addWorkDays(date, 1)}T00:00:00+09:00`).toISOString() }
}

export function templateShiftsForDate(trainerId: string, date: string, templates: WorkTemplate[], exceptions: WorkException[], shifts: WorkShift[]): WorkShift[] {
  return templates.filter(template => template.trainer_id === trainerId && template.day_of_week === workDayOfWeek(date)).flatMap(template => {
    const startTime = template.start_time.slice(0, 8)
    const endTime = template.end_time.slice(0, 8)
    if (exceptions.some(exception => exception.trainer_id === trainerId && exception.work_date === date
      && (!exception.template_id || exception.template_id === template.id)
      && exception.start_time.slice(0, 8) === startTime && exception.end_time.slice(0, 8) === endTime)) return []
    const start = new Date(`${date}T${startTime}+09:00`)
    const end = new Date(`${date}T${endTime}+09:00`)
    if (shifts.some(shift => start.getTime() < Date.parse(shift.end_time) && end.getTime() > Date.parse(shift.start_time))) return []
    return [{ id: `template:${template.id}:${date}`, start_time: start.toISOString(), end_time: end.toISOString() }]
  })
}
