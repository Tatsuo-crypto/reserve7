import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

export const trialStoreSchema = z.enum(['sekimae', 'musashisakai'])
export type TrialStore = z.infer<typeof trialStoreSchema>

export const trialApplicationSchema = z.object({
  store: trialStoreSchema,
  requestKey: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const timestamp = Date.parse(`${value}T00:00:00+09:00`)
    return Number.isFinite(timestamp) && new Date(timestamp + 9 * 3600000).toISOString().slice(0, 10) === value
  }),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  applicant: z.object({
    name: z.string().trim().min(1).max(100).refine(value => !/[\r\n\x00-\x1f]/.test(value)),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().max(40).default(''),
    course: z.string().trim().max(100).default(''),
    concern: z.string().trim().max(3000).default(''),
  }).strict(),
}).strict()
export type TrialApplication = z.infer<typeof trialApplicationSchema>

export type TrialAvailability = {
  store: TrialStore
  timeZone: 'Asia/Tokyo'
  durationMinutes: 60
  startDate: string
  endDate: string
  days: { date: string; otherTimeAvailable?: boolean; slots: { time: string; startTime: string; endTime: string }[] }[]
}
export type TrialClaimResult = {
  success: true; reservationId: string; requestId: string; replayed: boolean
} | {
  success: false; code: 'SLOT_UNAVAILABLE' | 'REQUEST_KEY_REUSED'; error: string; availability?: TrialAvailability
}

const loopback = (host: string) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host.toLowerCase())

export function assertLocalTrialRequest(request: Request) {
  if (process.env.TRIAL_LOCAL_MODE !== '1') return
  if (process.env.NODE_ENV === 'production' || !loopback(new URL(request.url).hostname)) {
    throw new Error('Local trial mode is not available on this host')
  }
  for (const header of ['host', 'x-forwarded-host']) {
    const value = request.headers.get(header)
    if (value && !loopback(new URL(`http://${value}`).hostname)) {
      throw new Error('Local trial mode requires a loopback host')
    }
  }
}

export function validWebsiteTrialAuthorization(header: string | null) {
  const expected = process.env.WEBSITE_TRIAL_API_KEY
  if (!expected || expected.length < 32 || !header?.startsWith('Bearer ')) return false
  const actualHash = createHash('sha256').update(header.slice(7)).digest()
  const expectedHash = createHash('sha256').update(expected).digest()
  return timingSafeEqual(actualHash, expectedHash)
}

async function rpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
  if (process.env.TRIAL_LOCAL_MODE === '1') {
    if (process.env.NODE_ENV === 'production') throw new Error('Local trial mode is disabled in production')
    const { getLocalTrialDatabase } = await import('./public-trial-local')
    const { db, now } = await getLocalTrialDatabase(name !== 'website_trial_availability')
    if (name === 'website_trial_availability') {
      const result = await db.query<{ result: T }>(`SELECT public.website_trial_availability($1,COALESCE($2::timestamptz,clock_timestamp())) AS result`, [params.p_store, now])
      return result.rows[0].result
    }
    const result = await db.query<{ result: T }>(`SELECT public.website_trial_claim($1,$2::uuid,$3,$4,$5::jsonb,$6,COALESCE($7::timestamptz,clock_timestamp())) AS result`, [params.p_store, params.p_request_key, params.p_date, params.p_time, JSON.stringify(params.p_applicant), params.p_payload_hash, now])
    return result.rows[0].result
  }
  // Import lazily: local validation never initialises a production DB client.
  const { supabaseAdmin } = await import('./supabase')
  const result = await supabaseAdmin.rpc(name, params)
  if (result.error || !result.data) throw new Error('Trial booking database is unavailable')
  return result.data as T
}

export function getTrialAvailability(store: TrialStore) {
  return rpc<TrialAvailability>('website_trial_availability', { p_store: store })
}

export async function claimTrialApplication(application: TrialApplication) {
  // Stable field order makes a legitimate email retry reuse its accepted hold.
  const canonical = {
    store: application.store, date: application.date, time: application.time,
    name: application.applicant.name, email: application.applicant.email,
    phone: application.applicant.phone, course: application.applicant.course,
    concern: application.applicant.concern,
  }
  return rpc<TrialClaimResult>('website_trial_claim', {
    p_store: application.store, p_request_key: application.requestKey,
    p_date: application.date, p_time: application.time, p_applicant: application.applicant,
    p_payload_hash: createHash('sha256').update(JSON.stringify(canonical)).digest('hex'),
  })
}
