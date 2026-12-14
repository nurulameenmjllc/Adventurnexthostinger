import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key' } as never
const TRAIL_ID = 'trail-gate'

let db: DatabaseSync

function dobYearsAgo(years: number): string {
  const d = new Date()
  d.setFullYear(d.getFullYear() - years)
  return d.toISOString().slice(0, 10)
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  for (const [sub, name] of [
    ['organizer', 'Organizer'],
    ['amina', 'Amina'],
    ['bilal', 'Bilal'],
  ] as const) {
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, 1, ?, ?)`, sub, name, `${sub}@example.com`, now, now)
  }
  run(db, `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, 'organizer', 'Gate Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`, TRAIL_ID, now, now)
})

function hike(id: string, status = 'open') {
  const now = Date.now()
  const meetAt = now + 60 * 60_000
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, created_at, updated_at) VALUES (?, ?, 'organizer', ?, 'hike', ?, ?, 10, ?, ?, ?)`,
    id,
    TRAIL_ID,
    `Hike ${id}`,
    meetAt,
    meetAt + 3 * 3_600_000,
    status,
    now,
    now,
  )
}

function rsvp(tripId: string, sub: string, status = 'accepted') {
  run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, ?, ?)`, `${tripId}-${sub}`, tripId, sub, status, Date.now())
}

const asUser = (sub: string) => ({ sub, email: `${sub}@example.com` })

async function mark(tripId: string, target: string, gate: string, actor = 'organizer') {
  const response = await tripsApp(db, asUser(actor)).request(
    `/api/trips/${tripId}/attendees/${target}`,
    { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ gate }) },
    ENV,
    background().executionCtx,
  )
  return response
}

const rowFor = (tripId: string, sub: string) =>
  db.prepare(`SELECT status, gate_status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`).get(tripId, sub) as
    | { status: string; gate_status: string | null }
    | undefined

type AuditRow = {
  action: string
  actor_sub: string | null
  actor_email: string
  created_at: number
  target_id: string
  target_label: string | null
  details: string | null
}

const auditRows = (tripId: string, actions?: string[]): AuditRow[] => {
  const all = db
    .prepare(`SELECT action, actor_sub, actor_email, created_at, target_id, target_label, details FROM audit_log WHERE target_id = ? ORDER BY created_at ASC, rowid ASC`)
    .all(tripId) as AuditRow[]
  return actions ? all.filter((row) => actions.includes(row.action)) : all
}

const detailsOf = (row: AuditRow) => JSON.parse(row.details ?? '{}') as Record<string, unknown>

describe('meeting point check', () => {
  it('records present and cleared as checked in', async () => {
    hike('clear')
    rsvp('clear', 'amina')
    const response = await mark('clear', 'amina', 'cleared')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, status: 'checked_in', gateStatus: 'cleared' })
    expect(rowFor('clear', 'amina')).toMatchObject({ status: 'checked_in', gate_status: 'cleared' })
  })

  it('keeps an equipment issue present but flags it', async () => {
    hike('gear')
    rsvp('gear', 'amina')
    expect((await mark('gear', 'amina', 'equipment_issue')).status).toBe(200)
    expect(rowFor('gear', 'amina')).toMatchObject({ status: 'checked_in', gate_status: 'equipment_issue' })
  })

  it('records not present as a no-show with no gate result', async () => {
    hike('absent')
    rsvp('absent', 'amina')
    expect((await mark('absent', 'amina', 'absent')).status).toBe(200)
    expect(rowFor('absent', 'amina')).toMatchObject({ status: 'no_show', gate_status: null })
  })

  it('removes the place when participation is refused for safety', async () => {
    hike('refuse')
    rsvp('refuse', 'amina')
    expect((await mark('refuse', 'amina', 'refused')).status).toBe(200)
    expect(rowFor('refuse', 'amina')).toMatchObject({ status: 'rejected', gate_status: 'refused' })
  })

  it('answers only the organiser or an admin', async () => {
    hike('who')
    rsvp('who', 'amina')
    expect((await mark('who', 'amina', 'cleared', 'bilal')).status).toBe(403)
    expect(rowFor('who', 'amina')?.status).toBe('accepted')
  })

  it('refuses an unknown gate, unknown hiker and a closed hike', async () => {
    hike('edge')
    hike('closed', 'cancelled')
    rsvp('edge', 'amina')
    rsvp('closed', 'amina')
    expect((await mark('edge', 'amina', 'maybe')).status).toBe(400)
    expect((await mark('edge', 'nobody', 'cleared')).status).toBe(404)
    expect((await mark('closed', 'amina', 'cleared')).status).toBe(409)
  })

  it('does not let a Junior Hiker be marked present without the supervision rule met', async () => {
    const now = Date.now()
    run(
      db,
      `INSERT INTO hikers (sub, name, date_of_birth, email, registration_complete, junior_status, parent_sub, created_at, updated_at)
       VALUES ('junior', 'Arjun Nair', ?, 'junior@example.com', 1, 'approved', 'amina', ?, ?)`,
      dobYearsAgo(15),
      now,
      now,
    )
    run(
      db,
      `INSERT INTO junior_consents (id, hiker_sub, parent_sub, guardian_name, guardian_email, relationship, signature, document_version, consented_at)
       VALUES ('consent-1', 'junior', 'amina', 'Amina', 'amina@example.com', 'Mother', 'Amina', '1.1', ?)`,
      now,
    )
    const meetAt = now + 60 * 60_000
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, under_18, supervision, created_at, updated_at)
       VALUES ('junior-trip', ?, 'organizer', 'Junior hike', 'hike', ?, ?, 10, 'open', 'parent_accompanying', 'parent_mandatory', ?, ?)`,
      TRAIL_ID,
      meetAt,
      meetAt + 3_600_000,
      now,
      now,
    )
    rsvp('junior-trip', 'junior')
    const blocked = await mark('junior-trip', 'junior', 'cleared')
    expect(blocked.status).toBe(403)
    expect(((await blocked.json()) as { error: string }).error).toBe('guardian_not_accompanying')
    expect(rowFor('junior-trip', 'junior')?.status).toBe('accepted')
  })
})

describe('meeting point audit log', () => {
  it('records who, when and the previous value for every result', async () => {
    hike('audit-all')
    rsvp('audit-all', 'amina')
    const before = Date.now()
    expect((await mark('audit-all', 'amina', 'cleared')).status).toBe(200)
    expect((await mark('audit-all', 'amina', 'equipment_issue')).status).toBe(200)
    expect((await mark('audit-all', 'amina', 'absent')).status).toBe(200)

    const rows = auditRows('audit-all', ['trip.gate_marked'])
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(row.actor_sub).toBe('organizer')
      expect(row.actor_email).toBe('organizer@example.com')
      expect(row.created_at).toBeGreaterThanOrEqual(before)
      expect(row.target_label).toBe('Hike audit-all')
    }
    expect(detailsOf(rows[0])).toMatchObject({
      hikerSub: 'amina', gate: 'cleared', from: 'accepted', to: 'checked_in', gateFrom: null, gateTo: 'cleared',
    })
    expect(detailsOf(rows[1])).toMatchObject({
      hikerSub: 'amina', gate: 'equipment_issue', from: 'checked_in', to: 'checked_in', gateFrom: 'cleared', gateTo: 'equipment_issue',
    })
    expect(detailsOf(rows[2])).toMatchObject({
      hikerSub: 'amina', gate: 'absent', from: 'checked_in', to: 'no_show', gateFrom: 'equipment_issue', gateTo: null,
    })
  })

  it('records a safety refusal with the previous value, so it stays traceable', async () => {
    hike('audit-refuse')
    rsvp('audit-refuse', 'amina')
    expect((await mark('audit-refuse', 'amina', 'cleared')).status).toBe(200)
    expect((await mark('audit-refuse', 'amina', 'refused', 'bilal')).status).toBe(403)
    expect((await mark('audit-refuse', 'amina', 'refused')).status).toBe(200)

    const rows = auditRows('audit-refuse', ['trip.gate_marked'])
    expect(rows).toHaveLength(2)
    const refusal = rows[rows.length - 1]
    expect(refusal.actor_sub).toBe('organizer')
    expect(refusal.actor_email).toBe('organizer@example.com')
    expect(detailsOf(refusal)).toMatchObject({
      hikerSub: 'amina', gate: 'refused', from: 'checked_in', to: 'rejected', gateFrom: 'cleared', gateTo: 'refused',
    })
    // The refused attempt by a non-organiser left no audit row.
    expect(rows.some((row) => row.actor_sub === 'bilal')).toBe(false)
  })

  it('writes no audit row for a refused or blocked mark', async () => {
    hike('audit-blocked')
    rsvp('audit-blocked', 'amina')
    expect((await mark('audit-blocked', 'amina', 'cleared', 'bilal')).status).toBe(403)
    expect((await mark('audit-blocked', 'amina', 'maybe')).status).toBe(400)
    expect((await mark('audit-blocked', 'nobody', 'cleared')).status).toBe(404)
    expect(auditRows('audit-blocked', ['trip.gate_marked'])).toHaveLength(0)
    expect(rowFor('audit-blocked', 'amina')?.status).toBe('accepted')
  })

  it('keeps a safety refusal when the place is decided, and refuses bare attendance statuses', async () => {
    hike('audit-place')
    rsvp('audit-place', 'amina')
    expect((await mark('audit-place', 'amina', 'refused')).status).toBe(200)
    expect(rowFor('audit-place', 'amina')).toMatchObject({ status: 'rejected', gate_status: 'refused' })

    const patchPlace = async (status: string) =>
      tripsApp(db, asUser('organizer')).request(
        `/api/trips/audit-place/attendees/amina`,
        { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) },
        ENV,
        background().executionCtx,
      )

    // The bare attendance statuses are no longer a place decision. The list
    // cannot set them; the meeting-point result can.
    for (const status of ['checked_in', 'no_show']) {
      const refused = await patchPlace(status)
      expect(refused.status).toBe(400)
      expect(rowFor('audit-place', 'amina')).toMatchObject({ status: 'rejected', gate_status: 'refused' })
    }

    // A plain rejected place decision keeps the safety refusal. It does not
    // silently turn "refused for safety" into a simple decline.
    run(db, `UPDATE rsvps SET status = 'accepted' WHERE trip_id = ? AND hiker_sub = ?`, 'audit-place', 'amina')
    const rejected = await patchPlace('rejected')
    expect(rejected.status).toBe(200)
    expect(rowFor('audit-place', 'amina')).toMatchObject({ status: 'rejected', gate_status: 'refused' })

    const rows = auditRows('audit-place', ['trip.attendee_status'])
    expect(rows).toHaveLength(1)
    expect(rows[0].actor_sub).toBe('organizer')
    expect(detailsOf(rows[0])).toMatchObject({
      hikerSub: 'amina', from: 'accepted', to: 'rejected', gateFrom: 'refused', gateTo: 'refused',
    })
  })

  it('keeps a checked-in result when the roster changes only the place', async () => {
    hike('audit-present')
    rsvp('audit-present', 'amina')
    expect((await mark('audit-present', 'amina', 'cleared')).status).toBe(200)

    const response = await tripsApp(db, asUser('organizer')).request(
      `/api/trips/audit-present/attendees/amina`,
      { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) },
      ENV,
      background().executionCtx,
    )
    expect(response.status).toBe(200)
    // The place decision applied, and the meeting-point result is untouched.
    expect(rowFor('audit-present', 'amina')).toMatchObject({ status: 'cancelled', gate_status: 'cleared' })

    const rows = auditRows('audit-present', ['trip.attendee_status'])
    expect(rows).toHaveLength(1)
    expect(detailsOf(rows[0])).toMatchObject({
      hikerSub: 'amina', from: 'checked_in', to: 'cancelled', gateFrom: 'cleared', gateTo: 'cleared',
    })
    expect(auditRows('audit-present', ['trip.gate_marked'])).toHaveLength(1)
  })
})
