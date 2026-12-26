import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { adminRequests } from './admin-requests'
import { trips } from './trips'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = {
  APP_ORIGIN: 'http://localhost',
  ADMIN_EMAILS: 'admin@example.com',
  MASTER_ADMIN_EMAIL: 'master@example.com',
} as never
const ORIGIN = { Origin: 'http://localhost', 'content-type': 'application/json' }
const TRAIL_ID = 'trail-requests'

let db: DatabaseSync

function run(sql: string, ...binds: unknown[]) {
  ;(db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)
}

function app(user: { sub: string; email: string }) {
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/admin/requests', adminRequests)
  hono.route('/api/trips', trips)
  return hono
}

const admin = { sub: 'admin-sub', email: 'admin@example.com' }
const master = { sub: 'master-sub', email: 'master@example.com' }
const member = { sub: 'amina', email: 'amina@example.com' }

async function request(user: { sub: string; email: string }, path: string, init: RequestInit = {}) {
  return app(user).request(path, init, ENV)
}

async function getCentre(user: { sub: string; email: string }, query = '') {
  const response = await request(user, `/api/admin/requests${query}`)
  return { status: response.status, body: (await response.json()) as any }
}

function pastHike(id: string) {
  const meetAt = Date.now() - DAY_MS
  run(
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, approval_required, created_at, updated_at)
     VALUES (?, ?, 'organizer', ?, 'hike', ?, ?, 10, 'open', 0, ?, ?)`,
    id,
    TRAIL_ID,
    `Past Hike ${id}`,
    meetAt,
    meetAt + 3_600_000,
    meetAt,
    meetAt,
  )
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const at = Date.now()
  for (const [sub, name, membership] of [
    ['organizer', 'Organizer', null],
    ['amina', 'Amina Hiker', 'AN001'],
    ['bilal', 'Bilal Hiker', 'AN002'],
  ] as const) {
    run(
      `INSERT INTO hikers (sub, name, hue, email, membership_number, registration_complete, created_at, updated_at)
       VALUES (?, ?, 140, ?, ?, 1, ?, ?)`,
      sub,
      name,
      `${sub}@example.com`,
      membership,
      at,
      at,
    )
  }
  run(
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES (?, 'organizer', 'Request Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
    TRAIL_ID,
    at,
    at,
  )
  pastHike('past-1')
  pastHike('past-2')
})

describe('Admin Requests & Notifications Centre', () => {
  it('lets only admins and master admins read the centre', async () => {
    expect((await getCentre(member)).status).toBe(403)
    expect((await getCentre(admin)).status).toBe(200)
    expect((await getCentre(master)).status).toBe(200)
  })

  it('shows join requests and pending stories in the same centre and keeps counts aligned with the bell', async () => {
    const meetAt = Date.now() + DAY_MS
    run(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, approval_required, created_at, updated_at)
       VALUES ('future-approval', ?, 'organizer', 'Approval Hike', 'hike', ?, ?, 10, 'open', 1, ?, ?)`,
      TRAIL_ID,
      meetAt,
      meetAt + 3_600_000,
      meetAt,
      meetAt,
    )
    run(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at)
       VALUES ('rsvp-pending', 'future-approval', 'amina', 'pending', ?)`,
      Date.now(),
    )
    run(
      `INSERT INTO achievements (id, author_sub, title, category, status, created_at, updated_at)
       VALUES ('story-pending', 'amina', 'My Story', 'hiking_memories', 'pending', ?, ?)`,
      Date.now(),
      Date.now(),
    )

    const centre = await getCentre(admin)
    const types = new Set(centre.body.items.map((entry: any) => entry.type))
    expect(types.has('join_request')).toBe(true)
    expect(types.has('achievement')).toBe(true)
    expect(centre.body.counts.pending).toBe(2)
    const summary = await (await request(admin, '/api/admin/requests/summary')).json() as { pendingCount: number }
    expect(summary.pendingCount).toBe(centre.body.counts.pending)

    const filtered = await getCentre(admin, '?type=join_request')
    expect(filtered.body.items).toHaveLength(1)
    expect(filtered.body.items[0].type).toBe('join_request')
  })

  it('shows a member past-hike claim in the admin request centre', async () => {
    const claim = await request(member, '/api/trips/past-1/claim', {
      method: 'POST',
      headers: ORIGIN,
      body: '{}',
    })
    expect(claim.status).toBe(200)
    expect(((await claim.json()) as { status: string }).status).toBe('pending')

    const centre = await getCentre(admin)
    const item = centre.body.items.find(
      (entry: any) => entry.type === 'hike_credit' && entry.record.id === 'past-1',
    )
    expect(item).toBeTruthy()
    expect(item.member.name).toBe('Amina Hiker')
    expect(item.status).toBe('pending')

    const pendingOnly = await getCentre(admin, '?status=rejected')
    expect(
      pendingOnly.body.items.some((entry: any) => entry.type === 'hike_credit' && entry.record.id === 'past-1'),
    ).toBe(true)
  })

  it('lets an admin resolve a general notification and keeps it in history', async () => {
    run(
      `INSERT INTO notifications (id, recipient_sub, recipient_role, type, title, body, link, created_at)
       VALUES ('general-1', 'admin@example.com', 'admin', 'notice', 'Community notice', 'Please check this.', '', ?)`,
      Date.now(),
    )
    const before = await getCentre(admin)
    expect(before.body.notifications.some((entry: any) => entry.id === 'general-1')).toBe(true)

    const resolved = await request(admin, '/api/admin/requests/notifications/general-1/resolve', {
      method: 'PATCH',
      headers: ORIGIN,
    })
    expect(resolved.status).toBe(200)
    const current = db.prepare(`SELECT resolved_at, read_at FROM notifications WHERE id = 'general-1'`).get() as any
    expect(current.resolved_at).toBeGreaterThan(0)
    expect(current.read_at).toBeGreaterThan(0)

    const resolvedList = await getCentre(admin, '?status=resolved')
    expect(resolvedList.body.notifications.some((entry: any) => entry.id === 'general-1')).toBe(true)
  })
})
