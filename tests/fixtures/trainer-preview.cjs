const stores = [
  { id: '77439c86-679a-409a-8000-2e5297e5c0e8', name: '1号店', calendarId: 'tandjgym@gmail.com' },
  { id: '43296d78-13f3-4061-8d75-d38dfe907a5d', name: '2号店', calendarId: 'tandjgym2goutenn@gmail.com' },
]
const localDate = value => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
const addDays = (day, offset) => localDate(Date.parse(`${day}T00:00:00+09:00`) + offset * 86400000)
const instant = (date, time) => new Date(`${date}T${time}:00+09:00`).toISOString()

function createTrainerPreview(now = new Date()) {
  const today = localDate(now)
  const yesterday = addDays(today, -1)
  const weekday = new Date(`${today}T12:00:00+09:00`).getUTCDay()
  const actor = { id: 'preview-trainer', name: '確認担当', storeId: stores[1].id, stores }
  const shifts = [0, 2, 4].map((offset, index) => ({ id: `shift-${index}`, trainer_id: actor.id, start_time: instant(addDays(today, offset), '09:00'), end_time: instant(addDays(today, offset), '18:00') }))
  let templates = [{ id: 'template-one', trainer_id: actor.id, day_of_week: (weekday + 1) % 7, start_time: '10:00:00', end_time: '16:00:00' }]
  const exceptions = []
  const attendance = [{ id: 'attendance-past', date: yesterday, attended: true, checkedInAt: instant(yesterday, '08:58'), checkedOutAt: instant(yesterday, '18:03'), scheduledStart: instant(yesterday, '09:00'), scheduledEnd: instant(yesterday, '18:00') }]
  const bookings = [
    { id: 'booking-other', trainerId: 'other-trainer', calendarId: stores[1].calendarId, title: '非表示会員の情報1/4', startTime: instant(today, '10:00'), endTime: instant(today, '11:00'), client: { id: 'private-member', fullName: '非表示会員の情報', email: 'private@example.test', plan: '月4回' }, notes: '表示しないメモ' },
    ...[0, 1, 3].map((offset, index) => ({ id: `booking-mine-${index}`, trainerId: actor.id, calendarId: stores[index % 2].calendarId, title: `確認会員${index + 1}/4`, startTime: instant(addDays(today, offset), '14:00'), endTime: instant(addDays(today, offset), '15:00'), client: { id: `member-${index}`, fullName: '確認会員', plan: '月4回' } })),
  ]
  const writes = []
  let sequence = 0
  const ok = body => ({ status: 200, body })
  const fail = (status, error) => ({ status, body: { error } })
  const handle = async (method, input, body = {}) => {
    const url = new URL(input, 'http://localhost')
    const path = url.pathname
    const p = url.searchParams
    if (method !== 'GET' && !path.startsWith('/api/auth/')) writes.push({ path, method, body })
    if (path === '/api/auth/session') return ok(null)
    if (path === '/api/auth/_log') return ok({})
    if (path === '/api/auth/trainer-token') return ok({ trainer: actor })
    if (path === '/api/admin/stores/options') return ok({ stores })
    if (path === '/api/admin/diet-updates') return ok({ unreadCount: 0, unreadMemberIds: [] })
    if (path === '/api/calendar') {
      const store = stores.find(item => item.id === p.get('storeId')) || stores[1]
      const personal = p.get('view') === 'mine'
      const rows = bookings.filter(item => personal ? item.trainerId === actor.id : item.calendarId === store.calendarId)
        .filter(item => (!p.get('start') || Date.parse(item.startTime) >= Date.parse(p.get('start'))) && (!p.get('end') || Date.parse(item.startTime) <= Date.parse(p.get('end'))))
      return ok({ data: { calendarId: personal ? null : store.calendarId, personalTrainerId: personal ? actor.id : null, weekStartsOn: 1,
        reservations: personal ? rows : rows.map(item => ({ id: item.id, calendarId: item.calendarId, trainerId: item.trainerId, startTime: item.startTime, endTime: item.endTime, title: item.title, client: { id: item.client.id, fullName: item.client.fullName, plan: item.client.plan } })),
        trainers: [{ id: actor.id, name: actor.name }], shifts: shifts.map(item => ({ id: item.id, trainerId: actor.id, trainerName: actor.name, startTime: item.start_time, endTime: item.end_time })), templates: [],
      } })
    }
    if (path === '/api/trainer/booking-slots') {
      const date = p.get('date') || today
      const store = stores.find(item => item.id === p.get('storeId')) || stores[1]
      const duration = Number(p.get('duration') || 60)
      const busy = bookings.filter(item => item.trainerId === actor.id || (store.id === stores[0].id && item.calendarId === store.calendarId))
      const slots = []
      for (let minutes = 9 * 60; minutes + duration <= 21 * 60; minutes += 30) {
        const clock = value => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
        const start = instant(date, clock(minutes)); const end = instant(date, clock(minutes + duration))
        if (busy.some(item => Date.parse(item.startTime) < Date.parse(end) && Date.parse(item.endTime) > Date.parse(start))) continue
        slots.push({ startTime: start, endTime: end, localStart: `${date}T${clock(minutes)}`, label: `${clock(minutes)}〜${clock(minutes + duration)}` })
      }
      return ok({ slots, date, duration, trainerId: actor.id, storeId: store.id })
    }
    if (path === '/api/admin/trainers') return ok({ trainers: [{ id: actor.id, full_name: actor.name, store_id: stores[1].id, status: 'active' }, { id: 'other-trainer', full_name: '別の担当', store_id: stores[0].id, status: 'active' }] })
    if (path === '/api/admin/members') return ok({ data: { members: [{ id: 'preview-member', full_name: p.get('storeId') === stores[0].id ? '確認会員A' : '確認会員B', status: 'active', plan: '月4回' }] } })
    if (path === '/api/shifts') return ok({ data: { shifts: shifts.map(item => ({ id: item.id, trainerId: actor.id, trainerName: actor.name, startTime: item.start_time, endTime: item.end_time })), templates: [] } })
    if (path === '/api/admin/reservations' && method === 'POST') {
      const store = stores.find(item => item.id === body.calendarId || item.calendarId === body.calendarId) || stores[1]
      const reservation = { id: `booking-created-${++sequence}`, trainerId: body.trainerId || actor.id, calendarId: store.calendarId, title: '確認会員1/4', startTime: body.startTime, endTime: new Date(Date.parse(body.startTime) + Number(body.duration || 60) * 60000).toISOString(), client: { id: 'preview-member', fullName: '確認会員', plan: '月4回' } }
      bookings.push(reservation)
      return ok({ reservation, success: true })
    }
    if (path === '/api/trainer/shifts/templates') {
      if (method === 'POST') templates = body.templates.map((item, index) => ({ id: `template-saved-${index}`, trainer_id: actor.id, day_of_week: item.dayOfWeek, start_time: item.startTime, end_time: item.endTime }))
      return ok({ templates })
    }
    if (path === '/api/trainer/shifts') {
      if (method === 'GET') return ok({ shifts: shifts.filter(item => (!p.get('start') || Date.parse(item.end_time) >= Date.parse(p.get('start'))) && (!p.get('end') || Date.parse(item.start_time) <= Date.parse(p.get('end')))), exceptions })
      if (method === 'POST') {
        const shift = { id: `shift-created-${++sequence}`, trainer_id: actor.id, start_time: body.startTime, end_time: body.endTime }
        shifts.push(shift)
        if (body.templateId) {
          const template = templates.find(item => item.id === body.templateId)
          if (template) exceptions.push({ trainer_id: actor.id, template_id: template.id, work_date: body.workDate, start_time: template.start_time, end_time: template.end_time })
        }
        return ok({ shift })
      }
      if (method === 'PUT') {
        const shift = shifts.find(item => item.id === body.id)
        if (!shift) return fail(404, 'シフトが見つかりません')
        Object.assign(shift, { start_time: body.startTime, end_time: body.endTime })
        return ok({ shift })
      }
      if (method === 'DELETE') {
        const index = shifts.findIndex(item => item.id === p.get('id'))
        if (index >= 0) shifts.splice(index, 1)
        if (p.get('templateId')) {
          const template = templates.find(item => item.id === p.get('templateId'))
          if (template) exceptions.push({ trainer_id: actor.id, template_id: template.id, work_date: p.get('workDate'), start_time: template.start_time, end_time: template.end_time })
        }
        return ok({ success: true })
      }
    }
    if (path === '/api/trainer/shifts/batch') {
      if (body.action === 'bulk_delete') {
        let count = 0
        for (let index = shifts.length - 1; index >= 0; index--) if ((body.shiftIds || []).includes(shifts[index].id)) { shifts.splice(index, 1); count++ }
        return ok({ count })
      }
      const start = localDate(body.startDate)
      const created = []
      if (body.action === 'copy_previous_week') {
        const source = Date.parse(body.sourceStartDate)
        for (const shift of shifts.filter(item => Date.parse(item.start_time) >= source && Date.parse(item.start_time) < source + 7 * 86400000)) {
          created.push({ ...shift, id: `shift-copy-${++sequence}`, start_time: new Date(Date.parse(shift.start_time) + 7 * 86400000).toISOString(), end_time: new Date(Date.parse(shift.end_time) + 7 * 86400000).toISOString() })
        }
      } else if (body.action === 'generate_from_templates') {
        for (let index = shifts.length - 1; index >= 0; index--) if (localDate(shifts[index].start_time) >= start && localDate(shifts[index].start_time) < addDays(start, 7)) shifts.splice(index, 1)
        for (let offset = 0; offset < 7; offset++) {
          const date = addDays(start, offset)
          for (const template of templates.filter(item => item.day_of_week === new Date(`${date}T12:00:00+09:00`).getUTCDay())) {
            created.push({ id: `shift-fixed-${++sequence}`, trainer_id: actor.id, start_time: instant(date, template.start_time.slice(0, 5)), end_time: instant(date, template.end_time.slice(0, 5)) })
          }
        }
      }
      shifts.push(...created)
      return ok({ count: created.length })
    }
    if (path === '/api/trainer/attendance') {
      if (method === 'POST') {
        if (body.action === 'check_in') {
          const shift = shifts.find(item => item.id === body.shiftId)
          if (!shift) return fail(404, 'シフトが見つかりません')
          let record = attendance.find(item => item.shiftId === shift.id)
          if (!record) { record = { id: `attendance-created-${++sequence}`, shiftId: shift.id, date: localDate(shift.start_time), attended: true, checkedInAt: now.toISOString(), checkedOutAt: null, scheduledStart: shift.start_time, scheduledEnd: shift.end_time }; attendance.push(record) }
          return ok({ success: true, attendance: record })
        }
        const record = attendance.find(item => item.id === body.attendanceId)
        if (!record?.checkedInAt) return fail(409, '出勤を先に記録してください')
        record.checkedOutAt = record.checkedOutAt || new Date(now.getTime() + 60000).toISOString()
        return ok({ success: true, attendance: record })
      }
      const month = p.get('month') || today.slice(0, 7)
      return ok({ trainer: actor, date: today, punchesAvailable: true, nextShift: null,
        shifts: shifts.filter(item => localDate(item.start_time) === today).map(item => {
          const record = attendance.find(entry => entry.shiftId === item.id)
          return { id: item.id, startTime: item.start_time, endTime: item.end_time, attendanceId: record?.id || null, attended: !!record, checkedInAt: record?.checkedInAt || null, checkedOutAt: record?.checkedOutAt || null }
        }), history: { month, items: attendance.filter(item => item.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date)) },
      })
    }
    if (path === '/api/trainer/materials') return ok({ materials: [] })
    return fail(404, '確認用データの対象外です')
  }
  return { handle, today, actor, stores, shifts, bookings, attendance, writes, get templates() { return templates }, exceptions }
}

module.exports = { createTrainerPreview, stores }
