import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DISCLAIMER_VERSION } from '../../shared/disclaimer'
import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key' } as never
const TRAIL_ID = 'trail-my-checklist'

let db: DatabaseSync

type HikerSeed = {
  sub: string
  name: string
  emergencyName?: string | null
  emergencyPhone?: string | null
  medicalNotes?: string | null
  mobile?: string | null
  undertaking?: string | null
  gear?: string | null
  dob?: string | null
}

function seedHiker(h: HikerSeed) {
  const now = Date.now()
  run(
    db,
    `INSERT INTO hikers (sub, name, hue, email, registration_complete, emergency_name, emergency_phone, medical_notes, mobile_number, phone, whatsapp_number, undertaking_version, gear, date_of_birth, created_at, updated_at)
     VALUES (?, ?, 140, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    h.sub,
    h.name,
    `${h.sub}@example.com`,
    h.emergencyName ?? 'Emergency Person',
    h.emergencyPhone ?? '+971500000099',
    h.medicalNotes ?? 'None',
    h.mobile === undefined ? '+971500000001' : h.mobile,
    h.mobile === undefined ? '+971500000001' : h.mobile,
    h.mobile === undefined ? '+971500000001' : h.mobile,
    h.undertaking ?? DISCLAIMER_VERSION,
    h.gear ?? JSON.stringify(['shoes', 'headlamp']),
    h.dob ?? '1990-01-01',
    now,
    now,
  )
}

function seedTrip(id: string, requiredGear: string[] = ['shoes', 'headlamp']) {
  const now = Date.now()
  const meetAt = now + 7 * 86_400_000
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, required_gear, supervision, status, created_at, updated_at)
     VALUES (?, ?, 'organizer', ?, 'hike', ?, ?, 10, ?, 'parent_mandatory', 'open', ?, ?)`,
    id,
    TRAIL_ID,
    `Hike ${id}`,
    meetAt,
    meetAt + 3 * 3_600_000,
    JSON.stringify(requiredGear),
    now,
    now,
  )
}

function join(tripId: string, sub: string, status = 'accepted') {
  run(
    db,
    `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, ?, ?)`,
    `${tripId}-${sub}`,
    tripId,
    sub,
    status,
    Date.now(),
  )
}

const asUser = (sub: string) => ({ sub, email: `${sub}@example.com` })

async function getTrip(tripId: string, viewer: string) {
  const response = await tripsApp(db, asUser(viewer)).request(
    `/api/trips/${tripId}`,
    {},
    ENV,
    background().executionCtx,
  )
  const body = (await response.json()) as {
    myChecklist: { missing: string[] } | null
    checklist: { gaps: { sub: string; missing: string[] }[] } | null
  }
  return { status: response.status, body }
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  run(db, `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, 'organizer', 'My Checklist Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`, TRAIL_ID, now, now)
  seedHiker({ sub: 'organizer', name: 'Organizer' })
  seedHiker({
    sub: 'member-open',
    name: 'Open Member',
    emergencyPhone: '', // missing phone
    medicalNotes: '',
    mobile: null,
    undertaking: '0.9',
    gear: JSON.stringify(['shoes']), // missing headlamp
  })
  seedHiker({ sub: 'member-ready', name: 'Ready Member' })
  seedHiker({ sub: 'member-other', name: 'Other Member', medicalNotes: '' })
  seedHiker({ sub: 'stranger', name: 'Stranger' })
})

describe('my pre-hike checklist for a joined member', () => {
  it('shows a joined member only their own open items, with no organiser checklist', async () => {
    seedTrip('t-open')
    join('t-open', 'member-open')
    join('t-open', 'member-other')

    const { status, body } = await getTrip('t-open', 'member-open')
    expect(status).toBe(200)
    expect(body.checklist).toBeNull()
    expect(body.myChecklist).not.toBeNull()
    expect(body.myChecklist?.missing).toContain('Emergency contact phone number')
    expect(body.myChecklist?.missing).toContain('Medical notes')
    expect(body.myChecklist?.missing).toContain('Contact number')
    expect(body.myChecklist?.missing).toContain('Safety acknowledgement (participant undertaking)')
    expect(body.myChecklist?.missing).toContain('Gear: Head Lamp')
    // No item belongs to another member, and no contact detail is sent.
    const raw = JSON.stringify(body.myChecklist)
    expect(raw).not.toContain('Other Member')
    expect(raw).not.toContain('Emergency Person')
  })

  it('shows an empty list when the joined member has nothing open', async () => {
    seedTrip('t-ready')
    join('t-ready', 'member-ready')

    const { status, body } = await getTrip('t-ready', 'member-ready')
    expect(status).toBe(200)
    expect(body.myChecklist).toEqual({ missing: [] })
    expect(body.checklist).toBeNull()
  })

  it('gives nothing to a member who has not joined', async () => {
    seedTrip('t-stranger')
    join('t-stranger', 'member-open')

    const { status, body } = await getTrip('t-stranger', 'stranger')
    expect(status).toBe(200)
    expect(body.myChecklist).toBeNull()
    expect(body.checklist).toBeNull()
  })

  it('gives nothing to a pending or waiting member', async () => {
    seedTrip('t-pending')
    join('t-pending', 'member-open', 'pending')

    const pending = await getTrip('t-pending', 'member-open')
    expect(pending.body.myChecklist).toBeNull()

    seedTrip('t-waiting')
    join('t-waiting', 'member-open', 'waiting')
    // With auto-confirmation, a non-full hike confirms the waiting hiker.
    // Use a full hike to keep them waiting.
    run(db, `UPDATE trips SET capacity = 1 WHERE id = 't-waiting'`)
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('t-waiting-extra', 't-waiting', 'member-ready', 'accepted', ?)`, Date.now())
    const waiting = await getTrip('t-waiting', 'member-open')
    expect(waiting.body.myChecklist).toBeNull()
  })

  it('keeps the organiser view unchanged and gives the organiser no myChecklist', async () => {
    seedTrip('t-organizer')
    join('t-organizer', 'member-open')

    const { status, body } = await getTrip('t-organizer', 'organizer')
    expect(status).toBe(200)
    expect(body.myChecklist).toBeNull()
    expect(body.checklist).not.toBeNull()
    expect(body.checklist?.gaps.map((g) => g.sub)).toContain('member-open')
  })

  it('includes a blocked junior supervision item for that junior only', async () => {
    seedHiker({
      sub: 'junior-blocked',
      name: 'Junior Blocked',
      dob: '2014-01-01',
    })
    seedTrip('t-junior')
    // Junior holds a place directly (seeded); no parent joined, so supervision blocks.
    join('t-junior', 'junior-blocked')

    const { status, body } = await getTrip('t-junior', 'junior-blocked')
    expect(status).toBe(200)
    expect(body.myChecklist?.missing.some((m) => m.startsWith('Junior supervision:'))).toBe(true)
    expect(body.checklist).toBeNull()
  })
})
