import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import vm from 'node:vm'

function fixture() {
  const calls: any[] = []
  const actor = { id: 'trainer-real', full_name: '森下', store_id: 'store-two', access_token: 'private-real-token' }
  const stores = [{ id: 'store-two', name: '2号店', calendar_id: 'store-calendar' }]
  const db = { from(table: string) {
    const query: any = { select() { return query }, eq() { return query }, async single() { return { data: actor, error: null } }, async order() { return { data: table === 'stores' ? stores : [], error: null } } }
    return query
  } }
  const module = { exports: {} as any }
  vm.runInNewContext(fs.readFileSync('scripts/trainer-real-preview-data.cjs', 'utf8'), {
    module, exports: module.exports, URL, Set, Date, process: { env: { PREVIEW_REAL_ENV_FILE: 'mock.env', PREVIEW_REAL_TRAINER_ID: actor.id } },
    require(name: string) {
      if (name === 'node:fs') return { readFileSync: () => '' }
      if (name === 'dotenv') return { parse: () => ({ SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_ROLE_KEY: 'server-only' }) }
      if (name === '@supabase/supabase-js') return { createClient: () => db }
      throw new Error(name)
    },
    async fetch(url: URL, options: any) {
      calls.push({ url: String(url), ...options })
      return { ok: true, async json() { return { data: { reservations: [{ id: 'reservation', title: '山田1/4', startTime: 'start', endTime: 'end', calendarId: 'store-calendar', trainerId: 'someone', notes: 'private memo', client: { id: 'member', fullName: '山田 太郎', plan: '月4回', email: 'private@example.test' } }], trainers: [{ id: actor.id, name: actor.full_name, email: 'trainer@example.test' }] } } } }
    },
  })
  return { preview: module.exports.createReadOnlyTrainerPreview(), calls }
}

test('real trainer preview blocks every mutation before forwarding any request', async () => {
  const f = fixture()
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const result = await f.preview.handle(method, '/api/admin/reservations')
    expect(result.status).toBe(403)
  }
  expect(f.calls).toEqual([])
})

test('real trainer preview keeps names but does not reveal its token, emails or private notes', async () => {
  const f = fixture()
  const identity = await f.preview.handle('GET', '/api/auth/trainer-token?token=preview')
  expect(identity.body.trainer.name).toBe('森下')
  expect(JSON.stringify(identity.body)).not.toContain('private-real-token')
  const result = await f.preview.handle('GET', '/api/calendar?token=preview&view=store')
  expect(result.body.data.reservations[0].client.fullName).toBe('山田 太郎')
  expect(JSON.stringify(result.body)).not.toMatch(/private@example|private memo|private-real-token/)
  expect(f.calls).toHaveLength(1)
  expect(f.calls[0].method).toBe('GET')
  expect(new URL(f.calls[0].url).searchParams.get('token')).toBe('private-real-token')
})
