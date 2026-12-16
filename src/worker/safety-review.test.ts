import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { adminManager } from './admin'
import { ensureSchema } from './db'
import type { AppContext } from './env'
import { sqliteD1 } from './test-d1'
import type { SafetyReviewData } from '../shared/safety-review'

const MASTER = 'master@example.com'
const ENV = { MASTER_ADMIN_EMAIL: MASTER, ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost' } as never

function app(db: DatabaseSync, user: { sub: string; email: string }) {
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    c.set('user', user as never)
    await next()
  })
  hono.route('/admin', adminManager)
  return hono
}

const run = (db: DatabaseSync, sql: string, ...binds: unknown[]) =>
  (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

async function fixture() {
  const db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  for (const [sub, name] of [
    ['organizer', 'Organizer'],
    ['master-sub', 'Master'],
    ['admin-sub', 'Admin'],
    ['amina', 'Amina'],
  ] as const) {
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, 1, ?, ?)`, sub, name, `${sub}@example.com`, now, now)
  }
  run(db, `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES ('trail-1', 'organizer', 'Wadi Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`, now, now)
  return { db, now }
}

function hike(db: DatabaseSync, id: string, meetAt: number, status = 'open', provenance = 'member') {
  const now = Date.now()
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, provenance, created_at, updated_at) VALUES (?, 'trail-1', 'organizer', ?, 'hike', ?, ?, 10, ?, ?, ?, ?)`,
    id,
    `Hike ${id}`,
    meetAt,
    meetAt + 3_600_000,
    status,
    provenance,
    now,
    now,
  )
}

function closing(
  db: DatabaseSync,
  tripId: string,
  overrides: Record<string, unknown> = {},
) {
  const now = Date.now()
  const row = {
    all_accounted: 1,
    accounted_note: null,
    outcome: 'completed',
    incidents: 0,
    incident_notes: null,
    follow_up: 0,
    follow_up_notes: null,
    ...overrides,
  }
  run(
    db,
    `INSERT INTO hike_closings (trip_id, leader_sub, all_accounted, accounted_note, outcome, incidents, incident_notes, follow_up, follow_up_notes, closed_at, updated_at) VALUES (?, 'organizer', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    tripId,
    row.all_accounted,
    row.accounted_note,
    row.outcome,
    row.incidents,
    row.incident_notes,
    row.follow_up,
    row.follow_up_notes,
    now,
    now,
  )
}

function incident(db: DatabaseSync, id: string, tripId: string, followUp: string | null) {
  const now = Date.now()
  run(
    db,
    `INSERT INTO trip_incidents (id, trip_id, category, description, people, immediate_action, escalation, follow_up, occurred_at, created_by, created_at, updated_at) VALUES (?, ?, 'Injury or illness', 'Twisted ankle on the descent', 'Amina', 'Escorted down', 'Organiser told', ?, ?, 'organizer', ?, ?)`,
    id,
    tripId,
    followUp,
    now,
    now,
    now,
  )
}

async function review(db: DatabaseSync, user = { sub: 'master-sub', email: MASTER }) {
  const response = await app(db, user).request('/admin/safety-review', {}, ENV)
  return response
}

describe('master safety review', () => {
  it('lists a past hike with no closing checklist, a not-accounted closing, incidents and follow-ups', async () => {
    const { db, now } = await fixture()
    const past = now - 2 * 3_600_000

    hike(db, 'missing-closing', past)
    hike(db, 'not-accounted', past)
    closing(db, 'not-accounted', { all_accounted: 0, accounted_note: 'Rina left from the car park; called and confirmed safe.' })

    hike(db, 'incident-follow-up', past)
    closing(db, 'incident-follow-up', {
      incidents: 1,
      incident_notes: 'Twisted ankle; escorted down by two leaders.',
      follow_up: 1,
      follow_up_notes: 'Check in with the member tomorrow and file the report.',
    })
    incident(db, 'inc-1', 'incident-follow-up', 'Call the member tomorrow.')

    hike(db, 'incident-only', past)
    incident(db, 'inc-2', 'incident-only', null)

    // Clean and closed: must not be listed.
    hike(db, 'clean', past)
    closing(db, 'clean')

    // Not started yet, cancelled, and archive placeholders: must not be listed.
    hike(db, 'future', now + 86_400_000)
    hike(db, 'cancelled', past, 'cancelled')
    hike(db, 'generated', past, 'open', 'generated')

    const response = await review(db)
    expect(response.status).toBe(200)
    const body = (await response.json()) as SafetyReviewData
    const ids = body.items.map((item) => item.tripId)
    expect(ids).toEqual(expect.arrayContaining(['missing-closing', 'not-accounted', 'incident-follow-up', 'incident-only']))
    expect(ids).not.toContain('clean')
    expect(ids).not.toContain('future')
    expect(ids).not.toContain('cancelled')
    expect(ids).not.toContain('generated')

    const byId = new Map(body.items.map((item) => [item.tripId, item]))
    expect(byId.get('missing-closing')).toMatchObject({ closingMissing: true, closing: null, hasIncidents: false })
    expect(byId.get('not-accounted')).toMatchObject({ notAccounted: true, closingMissing: false })
    expect(byId.get('not-accounted')?.closing?.accountedNote).toContain('car park')
    expect(byId.get('incident-follow-up')).toMatchObject({ hasIncidents: true, hasFollowUp: true })
    expect(byId.get('incident-follow-up')?.incidents).toHaveLength(1)
    expect(byId.get('incident-follow-up')?.incidents[0].followUp).toBe('Call the member tomorrow.')
    expect(byId.get('incident-only')).toMatchObject({ hasIncidents: true, hasFollowUp: false, closingMissing: true })

    expect(body.counts).toMatchObject({
      hikes: 4,
      missingClosing: 2,
      notAccounted: 1,
      withIncidents: 2,
      incidents: 2,
      withFollowUp: 1,
    })
  })

  it('refuses everyone except the master admin', async () => {
    const { db } = await fixture()
    const admin = await review(db, { sub: 'admin-sub', email: 'admin@example.com' })
    expect(admin.status).toBe(403)

    const member = await review(db, { sub: 'amina', email: 'amina@example.com' })
    expect(member.status).toBe(403)
  })
})
