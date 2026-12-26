import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AppContext, Env } from '../env'
import { trips } from './trips'

const TRIP_ID = 'trip-whatsapp'
const MEET_AT = Date.now() + 7 * 86_400_000
const ORGANIZER = { sub: 'organizer-1', email: 'organizer@example.com' }
const OTHER = { sub: 'other-1', email: 'other@example.com' }
const ADMIN = { sub: 'admin-1', email: 'admin@example.com' }
const MASTER = { sub: 'master-1', email: 'master@example.com' }

const env = () =>
  ({
    RESEND_API_KEY: 'test-key',
    APP_ORIGIN: 'https://hikes.example',
    ADMIN_EMAILS: 'admin@example.com',
    MASTER_ADMIN_EMAIL: 'master@example.com',
  }) as unknown as Env

function background() {
  const pending: Promise<unknown>[] = []
  return {
    pending,
    executionCtx: {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext,
  }
}

function dbFor(overrides: Record<string, unknown> = {}) {
  const updates: { sql: string; bind: unknown[] }[] = []
  const existing: Record<string, unknown> = {
    id: TRIP_ID,
    trail_id: 'trail-1',
    organizer_sub: ORGANIZER.sub,
    title: 'Wadi Shawka loop',
    category: 'hike',
    meet_at: MEET_AT,
    ends_at: MEET_AT + 3_600_000,
    whatsapp_url: null,
    meeting_point: 'Wadi Shawka car park',
    pace: 'steady',
    capacity: 10,
    under_18: null,
    supervision: null,
    supervision_version: 0,
    min_age: null,
    max_age: null,
    approval_required: 0,
    is_sunrise_hike: 0,
    required_gear: '[]',
    details: null,
    status: 'open',
    timezone: 'Asia/Dubai',
    series_id: null,
    recurrence: 'none',
    provenance: 'member',
    host_sub: null,
    lead_sub: null,
    safe_at: null,
    overdue_alerted_at: null,
    completed_at: null,
    created_at: 1,
    updated_at: 1,
    ...overrides,
  }
  const selected = {
    ...existing,
    trail_name: 'Wadi Shawka',
    trail_region: 'RAK',
    trail_difficulty: 'moderate',
    trail_distance: 8,
    trail_elevation: 320,
    trail_duration: 180,
    trail_hue: 140,
    organizer_name: 'Layla Haddad',
    organizer_hue: 200,
    organizer_avatar: null,
    organizer_picture: null,
    going_count: 0,
    is_going: 0,
    is_organizer: 1,
  }
  const db = {
    prepare(sql: string) {
      const statement: Record<string, unknown> = { sql, _bind: [] as unknown[] }
      statement.bind = (...args: unknown[]) => {
        statement._bind = args
        return statement
      }
      statement.first = async () => {
        if (sql.includes('FROM trips WHERE id = ?')) return existing
        if (sql.includes('FROM trips p')) return selected
        if (sql.includes('SELECT id FROM trails WHERE id = ?')) return { id: 'trail-1' }
        return null
      }
      statement.all = async () => ({ results: [] })
      statement.run = async () => {
        updates.push({ sql, bind: statement._bind as unknown[] })
        return { meta: { changes: 1 } }
      }
      return statement
    },
    batch: async (statements: { sql: string }[]) => statements.map(() => ({ results: [] })),
  } as unknown as D1Database
  return { db, updates }
}

function appFor(db: D1Database, user: { sub: string; email: string }) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', user as never)
    await next()
  })
  app.route('/api/trips', trips)
  return app
}

async function patch(
  db: D1Database,
  user: { sub: string; email: string },
  body: Record<string, unknown>,
) {
  const bg = background()
  const response = await appFor(db, user).request(
    `/api/trips/${TRIP_ID}`,
    { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    env(),
    bg.executionCtx,
  )
  await Promise.all(bg.pending)
  return response
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WhatsApp group invitation link', () => {
  it('lets the organiser save a valid invitation link and normalises it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"email-1"}', { status: 200 })))
    const { db, updates } = dbFor()
    const response = await patch(db, ORGANIZER, { whatsappUrl: 'chat.whatsapp.com/AbC123' })
    expect(response.status).toBe(200)
    const update = updates.find((entry) => entry.sql.includes('UPDATE trips SET'))
    expect(update).toBeDefined()
    expect(update!.bind[5]).toBe('https://chat.whatsapp.com/AbC123')
  })

  it('refuses a link that is not a WhatsApp invitation', async () => {
    const { db, updates } = dbFor()
    const response = await patch(db, ORGANIZER, { whatsappUrl: 'https://example.com/fake' })
    expect(response.status).toBe(400)
    expect(updates.some((entry) => entry.sql.includes('UPDATE trips SET'))).toBe(false)
  })

  it('keeps an existing invitation link when another field is edited', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"email-1"}', { status: 200 })))
    const { db, updates } = dbFor({ whatsapp_url: 'https://chat.whatsapp.com/KeepMe' })
    const response = await patch(db, ORGANIZER, { title: 'Wadi Shawka loop — new title' })
    expect(response.status).toBe(200)
    const update = updates.find((entry) => entry.sql.includes('UPDATE trips SET'))
    expect(update!.bind[5]).toBe('https://chat.whatsapp.com/KeepMe')
  })

  it('does not let another member update the link', async () => {
    const { db, updates } = dbFor()
    const response = await patch(db, OTHER, { whatsappUrl: 'https://chat.whatsapp.com/AbC123' })
    expect(response.status).toBe(403)
    expect(updates.some((entry) => entry.sql.includes('UPDATE trips SET'))).toBe(false)
  })

  it('lets an Admin update the link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"email-1"}', { status: 200 })))
    const { db, updates } = dbFor()
    const response = await patch(db, ADMIN, { whatsappUrl: 'https://chat.whatsapp.com/AdminLink' })
    expect(response.status).toBe(200)
    const update = updates.find((entry) => entry.sql.includes('UPDATE trips SET'))
    expect(update!.bind[5]).toBe('https://chat.whatsapp.com/AdminLink')
  })

  it('lets the Master Admin remove the link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"email-1"}', { status: 200 })))
    const { db, updates } = dbFor({ whatsapp_url: 'https://chat.whatsapp.com/OldLink' })
    const response = await patch(db, MASTER, { whatsappUrl: null })
    expect(response.status).toBe(200)
    const update = updates.find((entry) => entry.sql.includes('UPDATE trips SET'))
    expect(update!.bind[5]).toBeNull()
  })
})
