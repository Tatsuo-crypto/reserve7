import { test, expect } from '@playwright/test'
import { NextRequest, NextResponse } from 'next/server'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

function load(file: string, mocks: Record<string, unknown>, errors: unknown[]) {
    const module = { exports: {} as any }
    const code = ts.transpileModule(fs.readFileSync(path.join(process.cwd(), file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText
    vm.runInNewContext(code, {
        module, exports: module.exports, Date, Promise, URL, Set, Array,
        console: { error: (...args: unknown[]) => errors.push(args) },
        require(name: string) {
            if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`)
            return mocks[name]
        },
    })
    return module.exports
}

function fixture() {
    const rows: Record<string, any[]> = {
        users: [
            { id: 'member', full_name: '確認用会員', access_token: 'member-token', store_id: 'store-one' },
            { id: 'admin', email: 'tandjgym@gmail.com', store_id: 'store-one' },
        ],
        diet_logs: [], lifestyle_logs: [], user_notifications: [],
    }
    let session: any = null
    let failure: { table: string; action: string } | null = null
    let beforeWrite: ((table: string, payload: any) => void) | null = null
    const errors: unknown[] = []
    let sequence = 0
    const db = {
        from(table: string) {
            const filters: ((row: any) => boolean)[] = []
            let action = 'select'
            let payload: any
            let limit = Infinity
            const query: any = {
                select() { return query },
                eq(key: string, value: unknown) { filters.push(row => row[key] === value); return query },
                in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return query },
                is(key: string, value: unknown) { filters.push(row => (row[key] ?? null) === value); return query },
                lte(key: string, value: string) { filters.push(row => row[key] <= value); return query },
                order() { return query },
                limit(value: number) { limit = value; return query },
                insert(value: any) { action = 'insert'; payload = value; return query },
                update(value: any) { action = 'update'; payload = value; return query },
                single() { return execute(true) },
                maybeSingle() { return execute(true) },
                then(resolve: any, reject: any) { return execute(false).then(resolve, reject) },
            }
            async function execute(single: boolean) {
                if (failure?.table === table && failure.action === action) {
                    failure = null
                    return { data: null, error: { message: 'expected database failure' } }
                }
                if (action !== 'select') beforeWrite?.(table, payload)
                let selected = rows[table].filter(row => filters.every(filter => filter(row))).slice(0, limit)
                if (action === 'insert') {
                    const row = { id: `row-${++sequence}`, created_at: new Date().toISOString(), read_at: null, ...payload }
                    rows[table].push(row)
                    selected = [row]
                } else if (action === 'update') selected.forEach(row => Object.assign(row, payload))
                return { data: single ? selected[0] || null : selected.map(row => ({ ...row })), error: null }
            }
            return query
        },
    }
    const mocks = {
        'next/server': { NextResponse },
        'next-auth': { getServerSession: async () => session },
        '@/lib/auth-config': { authOptions: {} },
        '@/lib/supabase': { supabase: db, supabaseAdmin: db },
        '@/lib/api-utils': { requireAdminAuth: async () => ({ user: { email: 'tandjgym@gmail.com' } }) },
    }
    const notifier = load('src/lib/diet-admin-notifications.ts', mocks, errors)
    const withNotifier = { ...mocks, '@/lib/diet-admin-notifications': notifier }
    const diet = load('src/app/api/diet/logs/route.ts', withNotifier, errors)
    const lifestyle = load('src/app/api/lifestyle/logs/route.ts', withNotifier, errors)
    const updates = load('src/app/api/admin/diet-updates/route.ts', mocks, errors)
    const save = (kind: 'diet' | 'lifestyle', values: Record<string, unknown>, token = true) => {
        const request = new NextRequest(`http://localhost/api/${kind}/logs`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ date: '2026-11-27', ...(token ? { token: 'member-token' } : {}), ...values }),
        })
        return (kind === 'diet' ? diet : lifestyle).POST(request) as Promise<NextResponse>
    }
    const unread = async () => (await updates.GET()).json()
    const confirm = () => updates.PATCH(new NextRequest('http://localhost/api/admin/diet-updates', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memberId: 'member' }),
    }))
    return { rows, save, unread, confirm, errors,
        setSession: (value: any) => { session = value },
        failNext: (table: string, action: string) => { failure = { table, action } },
        beforeWrite: (callback: (table: string, payload: any) => void) => { beforeWrite = callback },
    }
}

const metrics = [
    ['weight', 65.2], ['water_liters', 1.5], ['steps', 0], ['sleep_hours', 7],
    ['notes', '体調のメモ'], ['habits', { workout: 1 }], ['habits', { workout: 0 }],
    ['habits', { workout_notes: 'スクワット' }], ['habits', { diet_day_type: 'rest' }],
    ['alcohol_units', 0],
] as const

for (const [key, value] of metrics) {
    test(`a single lifestyle field marks the member unread: ${key} ${JSON.stringify(value)}`, async () => {
        const app = fixture()
        expect((await app.save('lifestyle', { [key]: value })).status).toBe(200)
        expect(await app.unread()).toEqual({ unreadMemberIds: ['member'], unreadCount: 1 })
    })
}

for (const [key, value] of [['calories', 1800], ['protein', 90], ['image_url', 'https://example.com/record.png'], ['notes', '食事のメモ']] as const) {
    test(`a single food field marks the member unread: ${key}`, async () => {
        const app = fixture()
        expect((await app.save('diet', { [key]: value })).status).toBe(200)
        expect(await app.unread()).toEqual({ unreadMemberIds: ['member'], unreadCount: 1 })
    })
}

for (const kind of ['lifestyle', 'diet'] as const) {
    test(`session-based member ${kind} input also creates an unread marker`, async () => {
        const app = fixture()
        app.setSession({ user: { id: 'member', role: 'CLIENT' } })
        expect((await app.save(kind, { notes: '1項目だけ' }, false)).status).toBe(200)
        expect((await app.unread()).unreadCount).toBe(1)
    })

    test(`administrator ${kind} edits and empty submissions do not look like member input`, async () => {
        const app = fixture()
        expect((await app.save(kind, {})).status).toBe(200)
        expect((await app.unread()).unreadCount).toBe(0)
        app.setSession({ user: { id: 'admin', role: 'ADMIN' } })
        expect((await app.save(kind, { notes: '管理者の編集' })).status).toBe(200)
        expect((await app.unread()).unreadCount).toBe(0)
    })
}

test('edits remain one unread member and a new input after confirmation restores the marker', async () => {
    const app = fixture()
    await app.save('lifestyle', { weight: 65 })
    await app.save('lifestyle', { notes: '追加のメモ' })
    await app.save('diet', { calories: 1800 })
    expect(app.rows.user_notifications).toHaveLength(1)
    expect((await app.unread()).unreadCount).toBe(1)
    expect((await app.confirm()).status).toBe(200)
    expect((await app.unread()).unreadCount).toBe(0)
    await app.save('lifestyle', { weight: 64.9 })
    expect((await app.unread()).unreadCount).toBe(1)
})

test('an update does not disappear when confirmation overlaps notification delivery', async () => {
    const app = fixture()
    await app.save('lifestyle', { weight: 65 })
    app.beforeWrite((table, payload) => {
        if (table === 'user_notifications' && payload.read_at === null) {
            app.rows.user_notifications[0].read_at = new Date().toISOString()
        }
    })
    await app.save('lifestyle', { notes: '新しい入力' })
    expect((await app.unread()).unreadCount).toBe(1)
    app.rows.user_notifications[0].created_at = new Date(Date.now() + 60_000).toISOString()
    await app.confirm()
    expect((await app.unread()).unreadCount).toBe(1)
})

test('failed record saves do not generate unread markers and notification failures do not lose input', async () => {
    const app = fixture()
    app.failNext('lifestyle_logs', 'insert')
    expect((await app.save('lifestyle', { weight: 65 })).status).toBe(500)
    expect((await app.unread()).unreadCount).toBe(0)
    app.failNext('user_notifications', 'insert')
    expect((await app.save('lifestyle', { weight: 65 })).status).toBe(200)
    expect(app.rows.lifestyle_logs[0].weight).toBe(65)
    expect(app.errors).toHaveLength(2)
})
