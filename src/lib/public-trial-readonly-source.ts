import { readFile as readTextFile } from 'node:fs/promises'
import { z } from 'zod'

const STORE_IDS = [
  '77439c86-679a-409a-8000-2e5297e5c0e8',
  '43296d78-13f3-4061-8d75-d38dfe907a5d',
] as const
const PAGE_SIZE = 1000
const PAGE_LIMIT = 100
const DAY_MS = 86400000
const JST_OFFSET_MS = 9 * 3600000
const SOURCE_ERROR = '実際の体験スケジュールを参照できませんでした。確認用データには切り替えていません。'

const uuid = z.string().uuid()
const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)))
const time = z.string().regex(/^\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/)
const calendar = z.string().min(1).refine(value => !/[\x00-\x1f]/.test(value))
const storeSchema = z.object({ id: uuid, name: z.string(), calendar_id: calendar, status: z.literal('active') })
const trainerSchema = z.object({ id: uuid, full_name: z.string().min(1), store_id: uuid, status: z.literal('active') })
const shiftSchema = z.object({ id: uuid, trainer_id: uuid, start_time: timestamp, end_time: timestamp })
const templateSchema = z.object({ id: uuid, trainer_id: uuid, day_of_week: z.number().int().min(0).max(6), start_time: time, end_time: time })
const exceptionSchema = z.object({ id: uuid, trainer_id: uuid, template_id: uuid.nullable(), work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), start_time: time, end_time: time })
const reservationSchema = z.object({ id: uuid, trainer_id: uuid.nullable(), calendar_id: calendar, start_time: timestamp, end_time: timestamp })
const blockSchema = z.object({ id: uuid, calendar_id: calendar, start_time: timestamp, end_time: timestamp, recurrence_type: z.enum(['none', 'daily', 'weekly']).nullable(), recurrence_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() })

export type ReadonlyTrialStore = z.infer<typeof storeSchema>
export type ReadonlyTrialTrainer = z.infer<typeof trainerSchema>
export type ReadonlyTrialShift = z.infer<typeof shiftSchema>
export type ReadonlyTrialTemplate = z.infer<typeof templateSchema>
export type ReadonlyTrialException = z.infer<typeof exceptionSchema>
export type ReadonlyTrialReservation = z.infer<typeof reservationSchema>
export type ReadonlyTrialBlockedTime = z.infer<typeof blockSchema>
export type ReadonlyTrialSchedule = {
  fetchedAt: string
  rangeStart: string
  rangeEnd: string
  stores: ReadonlyTrialStore[]
  trainers: ReadonlyTrialTrainer[]
  trainer_shifts: ReadonlyTrialShift[]
  trainer_shift_templates: ReadonlyTrialTemplate[]
  trainer_shift_template_exceptions: ReadonlyTrialException[]
  reservations: ReadonlyTrialReservation[]
  blocked_times: ReadonlyTrialBlockedTime[]
}
export type ReadonlyTrialSourceOptions = {
  readFile?: (path: string) => Promise<string>
  fetch?: typeof globalThis.fetch
  /** May lower the hard limit for isolated tests; reaching it always fails. */
  maxPages?: number
}

function sourceCredentials(text: string) {
  const values: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?(SUPABASE_URL|NEXT_PUBLIC_SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)\s*=\s*(.*?)\s*$/.exec(line)
    if (!match) continue
    let value = match[2]
    if (value.startsWith('"')) {
      const quoted = /^("(?:\\.|[^"\\])*")\s*(?:#.*)?$/.exec(value)
      if (!quoted) throw new Error(SOURCE_ERROR)
      value = JSON.parse(quoted[1]) as string
    } else if (value.startsWith("'")) {
      const quoted = /^'([^']*)'\s*(?:#.*)?$/.exec(value)
      if (!quoted) throw new Error(SOURCE_ERROR)
      value = quoted[1]
    } else {
      value = value.replace(/#.*$/, '').trim()
    }
    values[match[1]] = value.trim()
  }
  const base = new URL(values.SUPABASE_URL || values.NEXT_PUBLIC_SUPABASE_URL || '')
  if (base.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(base.hostname)
    || base.username || base.password || base.port || base.pathname !== '/' || base.search || base.hash) {
    throw new Error(SOURCE_ERROR)
  }
  const key = values.SUPABASE_SERVICE_ROLE_KEY
  if (!key || /[\x00-\x1f\x7f]/.test(key)) throw new Error(SOURCE_ERROR)
  return { origin: base.origin, key }
}

const quotedFilterValue = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const inFilter = (values: readonly string[]) => `in.(${values.map(quotedFilterValue).join(',')})`
type Filters = [string, string][]

/** Read minimal source rows into RAM only. This function cannot write to Reserve7. */
export async function readReadonlyTrialSchedule(
  envFile: string,
  now: Date = new Date(),
  options: ReadonlyTrialSourceOptions = {},
): Promise<ReadonlyTrialSchedule> {
  if (process.env.TRIAL_LOCAL_MODE !== '1' || process.env.NODE_ENV === 'production') {
    throw new Error('実スケジュールの参照はローカル確認時だけ利用できます。')
  }
  try {
    const maxPages = options.maxPages ?? PAGE_LIMIT
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > PAGE_LIMIT || !Number.isFinite(now.getTime())) throw new Error(SOURCE_ERROR)
    const { origin, key } = sourceCredentials(await (options.readFile ?? (file => readTextFile(file, 'utf8')))(envFile))
    const fetchRows = options.fetch ?? globalThis.fetch
    const jstDate = new Date(now.getTime() + JST_OFFSET_MS)
    const midnight = Date.UTC(jstDate.getUTCFullYear(), jstDate.getUTCMonth(), jstDate.getUTCDate()) - JST_OFFSET_MS
    const rangeStart = new Date(midnight + DAY_MS).toISOString()
    const rangeEnd = new Date(midnight + 15 * DAY_MS).toISOString()
    const firstDate = new Date(midnight + DAY_MS + JST_OFFSET_MS).toISOString().slice(0, 10)
    const lastDate = new Date(midnight + 14 * DAY_MS + JST_OFFSET_MS).toISOString().slice(0, 10)

    const table = async <T extends z.ZodTypeAny>(name: string, columns: string, schema: T, filters: Filters): Promise<z.infer<T>[]> => {
      const rows: z.infer<T>[] = []
      const identifiers = new Set<string>()
      let offset = 0
      let expectedTotal: number | undefined
      for (let page = 0; page < maxPages; page++) {
        const url = new URL(`/rest/v1/${name}`, origin)
        url.searchParams.set('select', columns)
        for (const [column, condition] of filters) url.searchParams.append(column, condition)
        url.searchParams.set('order', 'id.asc')
        url.searchParams.set('limit', String(PAGE_SIZE))
        url.searchParams.set('offset', String(offset))
        const response = await fetchRows(url, {
          method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000),
          headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json', Prefer: 'count=exact' },
        })
        const rangeHeader = response.headers.get('content-range')
        const emptyRange = rangeHeader && /^\*\/(\d+)$/.exec(rangeHeader)
        if (response.status === 416 && emptyRange && Number(emptyRange[1]) === offset
          && (expectedTotal === undefined || expectedTotal === offset)) return rows
        if (!response.ok) throw new Error(SOURCE_ERROR)
        const data: unknown = await response.json()
        if (!Array.isArray(data) || data.length > PAGE_SIZE) throw new Error(SOURCE_ERROR)
        const pageRows = data.map(value => schema.parse(value) as z.infer<T>)
        // A repeated or overlapping page must never look like a complete snapshot.
        for (const row of pageRows) {
          if (identifiers.has(row.id)) throw new Error(SOURCE_ERROR)
          identifiers.add(row.id)
        }
        rows.push(...pageRows)
        if (rangeHeader) {
          const range = /^(\d+)-(\d+)\/(\d+|\*)$/.exec(rangeHeader)
          if (range) {
            if (Number(range[1]) !== offset || Number(range[2]) !== offset + data.length - 1) throw new Error(SOURCE_ERROR)
            if (range[3] !== '*') {
              const total = Number(range[3])
              if (!Number.isSafeInteger(total) || total < offset + data.length
                || (expectedTotal !== undefined && expectedTotal !== total)) throw new Error(SOURCE_ERROR)
              expectedTotal = total
              if (offset + data.length === total) return rows
            }
          } else if (emptyRange && data.length === 0 && Number(emptyRange[1]) === offset) {
            if (expectedTotal !== undefined && expectedTotal !== offset) throw new Error(SOURCE_ERROR)
            return rows
          } else {
            throw new Error(SOURCE_ERROR)
          }
        }
        if (data.length === 0) {
          if (expectedTotal !== undefined && expectedTotal !== offset) throw new Error(SOURCE_ERROR)
          return rows
        }
        // Do not assume a short page is final: the server may cap rows below 1000.
        offset += data.length
      }
      throw new Error(SOURCE_ERROR)
    }

    const stores = await table('stores', 'id,name,calendar_id,status', storeSchema, [
      ['id', inFilter(STORE_IDS)], ['status', 'eq.active'],
    ])
    if (stores.length !== 2 || STORE_IDS.some(id => !stores.some(store => store.id === id))
      || new Set(stores.map(store => store.calendar_id)).size !== 2) throw new Error(SOURCE_ERROR)
    const candidateTrainers = await table('trainers', 'id,full_name,store_id,status', trainerSchema, [
      ['store_id', inFilter(STORE_IDS)], ['status', 'eq.active'],
      ['or', '(full_name.like.*三*井*,full_name.like.*榎*本*,full_name.like.*森*下*)'],
    ])
    const trainers = [
      { storeId: STORE_IDS[0], surname: '三井' },
      { storeId: STORE_IDS[1], surname: '榎本' },
      { storeId: STORE_IDS[1], surname: '森下' },
    ].map(target => {
      const matches = candidateTrainers.filter(trainer => trainer.store_id === target.storeId
        && trainer.full_name.replace(/[\s\u3000]/g, '').startsWith(target.surname))
      if (matches.length !== 1) throw new Error(SOURCE_ERROR)
      return matches[0]
    })
    if (new Set(trainers.map(trainer => trainer.id)).size !== 3) throw new Error(SOURCE_ERROR)
    const trainerFilter = inFilter(trainers.map(trainer => trainer.id))
    const calendarFilter = inFilter(stores.map(store => store.calendar_id))
    const [trainer_shifts, trainer_shift_templates, trainer_shift_template_exceptions, reservations, blocked_times] = await Promise.all([
      table('trainer_shifts', 'id,trainer_id,start_time,end_time', shiftSchema, [
        ['trainer_id', trainerFilter], ['start_time', `lt.${rangeEnd}`], ['end_time', `gt.${rangeStart}`],
      ]),
      table('trainer_shift_templates', 'id,trainer_id,day_of_week,start_time,end_time', templateSchema, [['trainer_id', trainerFilter]]),
      table('trainer_shift_template_exceptions', 'id,trainer_id,template_id,work_date,start_time,end_time', exceptionSchema, [
        ['trainer_id', trainerFilter], ['work_date', `gte.${firstDate}`], ['work_date', `lte.${lastDate}`],
      ]),
      table('reservations', 'id,trainer_id,calendar_id,start_time,end_time', reservationSchema, [
        ['start_time', `lt.${rangeEnd}`], ['end_time', `gt.${rangeStart}`],
        ['or', `(calendar_id.${calendarFilter},trainer_id.${trainerFilter})`],
      ]),
      table('blocked_times', 'id,calendar_id,start_time,end_time,recurrence_type,recurrence_end', blockSchema, [
        ['calendar_id', calendarFilter], ['start_time', `lt.${rangeEnd}`],
        ['or', `(end_time.gt.${rangeStart},recurrence_type.in.(daily,weekly))`],
      ]),
    ])
    return { fetchedAt: now.toISOString(), rangeStart, rangeEnd, stores, trainers, trainer_shifts,
      trainer_shift_templates, trainer_shift_template_exceptions, reservations, blocked_times }
  } catch {
    // Never propagate transport/env/schema errors that may contain an endpoint or key.
    throw new Error(SOURCE_ERROR)
  }
}
