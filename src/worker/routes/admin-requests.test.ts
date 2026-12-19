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

async function postClaim(user: { sub: string; email: string }, tripId: string) {
  return request(user, `/api/trips/${tripId}/claim`, {
    method: 'POST',
    headers: ORIGIN,
    body: '{}',
  })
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

  it('creates one request and one notification, prevents duplicates, and stays pending after reading', async () => {
    const first = await postClaim(member, 'past-1')
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ ok: true, status: 'pending' })

    const duplicate = await postClaim(member, 'past-1')
    expect(duplicate.status).toBe(409)

    const centre = await getCentre(admin)
    expect(centre.status).toBe(200)
    const item = centre.body.items.find((entry: any) => entry.type === 'hike_credit')
    expect(item).toMatchObject({
      status: 'pending',
      member: { name: 'Amina Hiker', membershipNumber: 'AN001' },
      record: { title: 'Past Hike past-1' },
    })
    expect(centre.body.counts.pending).toBe(1)
    expect(centre.body.notifications).toHaveLength(1)
    expect(centre.body.notifications[0]).toMatchObject({
      requestType: 'hike_credit',
      requestId: item.id,
      requestStatus: 'pending',
    })
    expect(centre.body.notifications[0].link).toContain('/admin/requests?request=')
    expect(db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE request_type = 'hike_credit'`).get()).toEqual({ n: 1 })

    const summary = await (await request(admin, '/api/admin/requests/summary')).json() as { pendingCount: number }
    expect(summary.pendingCount).toBe(1)

    // Reading the notification must not resolve the request or drop the bell count.
    const notificationId = centre.body.notifications[0].id as string
    const read = await request(admin, `/api/admin/requests/notifications/${notificationId}/read`, { method: 'PATCH', headers: ORIGIN })
    expect(read.status).toBe(200)
    const afterRead = await (await request(admin, '/api/admin/requests/summary')).json() as { pendingCount: number }
    expect(afterRead.pendingCount).toBe(1)
    const resolvePending = await request(admin, `/api/admin/requests/notifications/${notificationId}/resolve`, {
      method: 'PATCH',
      headers: ORIGIN,
    })
    expect(resolvePending.status).toBe(409)
    expect(await resolvePending.json()).toMatchObject({ error: 'request_pending' })
  })

  it('lets an ordinary admin approve, credits the logbook, updates the notification, and notifies the member', async () => {
    await postClaim(member, 'past-1')
    const centre = await getCentre(admin)
    const item = centre.body.items[0]
    const notification = centre.body.notifications[0]

    const response = await request(admin, `/api/admin/requests/hike_credit/${item.id}`, {
      method: 'PATCH',
      headers: ORIGIN,
      body: JSON.stringify({ action: 'approve' }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, status: 'approved', reviewedBy: 'admin@example.com' })

    const claim = db.prepare(`SELECT status, reviewed_by, reviewed_at FROM ascent_claims WHERE id = ?`).get(item.id) as any
    expect(claim.status).toBe('accepted')
    expect(claim.reviewed_by).toBe('admin@example.com')
    expect(claim.reviewed_at).toBeGreaterThan(0)
    expect(db.prepare(`SELECT COUNT(*) AS n FROM logs WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get()).toEqual({ n: 1 })

    const updatedNotification = db.prepare(`SELECT request_status FROM notifications WHERE id = ?`).get(notification.id) as any
    expect(updatedNotification.request_status).toBe('approved')
    expect(db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE request_type = 'hike_credit'`).get()).toEqual({ n: 1 })

    const memberNotice = db.prepare(`SELECT type, title FROM notifications WHERE recipient_sub = 'amina' ORDER BY created_at DESC LIMIT 1`).get() as any
    expect(memberNotice.type).toBe('hike_credit_approved')
    expect(memberNotice.title).toContain('approved')

    const summary = await (await request(admin, '/api/admin/requests/summary')).json() as { pendingCount: number }
    expect(summary.pendingCount).toBe(0)
    const history = await getCentre(admin, '?status=approved')
    expect(history.body.items.map((entry: any) => entry.id)).toContain(item.id)
    expect(history.body.notifications.some((entry: any) => entry.requestStatus === 'approved')).toBe(true)

    // A second admin cannot process the request again or add a second log.
    const second = await request(master, `/api/admin/requests/hike_credit/${item.id}`, {
      method: 'PATCH',
      headers: ORIGIN,
      body: JSON.stringify({ action: 'reject' }),
    })
    expect(second.status).toBe(409)
    expect(await second.json()).toMatchObject({ error: 'already_reviewed' })
    expect(db.prepare(`SELECT COUNT(*) AS n FROM logs WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get()).toEqual({ n: 1 })
  })

  it('lets a master admin reject, keeps the rejected status, and allows one fresh request later', async () => {
    await postClaim({ sub: 'bilal', email: 'bilal@example.com' }, 'past-2')
    let centre = await getCentre(master)
    const item = centre.body.items[0]
    const notification = centre.body.notifications[0]

    const rejected = await request(master, `/api/admin/requests/hike_credit/${item.id}`, {
      method: 'PATCH',
      headers: ORIGIN,
      body: JSON.stringify({ action: 'reject' }),
    })
    expect(rejected.status).toBe(200)
    expect(await rejected.json()).toMatchObject({ ok: true, status: 'rejected', reviewedBy: 'master@example.com' })
    expect(db.prepare(`SELECT COUNT(*) AS n FROM logs WHERE trip_id = 'past-2' AND hiker_sub = 'bilal'`).get()).toEqual({ n: 0 })
    expect(db.prepare(`SELECT status, reviewed_by FROM ascent_claims WHERE id = ?`).get(item.id)).toEqual({
      status: 'rejected',
      reviewed_by: 'master@example.com',
    })
    expect(db.prepare(`SELECT request_status FROM notifications WHERE id = ?`).get(notification.id)).toEqual({ request_status: 'rejected' })
    expect(db.prepare(`SELECT type FROM notifications WHERE recipient_sub = 'bilal' ORDER BY created_at DESC LIMIT 1`).get()).toEqual({
      type: 'hike_credit_rejected',
    })

    // Re-requesting reuses the same row and the same notification (no duplicate).
    const again = await postClaim({ sub: 'bilal', email: 'bilal@example.com' }, 'past-2')
    expect(again.status).toBe(200)
    expect(db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE trip_id = 'past-2' AND hiker_sub = 'bilal'`).get()).toEqual({ n: 1 })
    expect(db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE request_type = 'hike_credit'`).get()).toEqual({ n: 1 })
    expect(db.prepare(`SELECT request_status FROM notifications WHERE id = ?`).get(notification.id)).toEqual({ request_status: 'pending' })

    centre = await getCentre(master)
    expect(centre.body.items.find((entry: any) => entry.id === item.id).status).toBe('pending')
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
