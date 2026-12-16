import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import type { AppContext } from '../env'
import { hikers } from './hikers'
import { trips } from './trips'

/**
 * A member's phone number, emergency contact, medical notes and fitness notes
 * are the most sensitive rows in the database. This pins where they may
 * surface: the owner's own profile, the master admin's view, and the hike-day
 * manifest of the leader who would need to call someone. They must not appear
 * in a member list, in another member's profile, or in a hike page.
 */

const OWNER = 'sub-owner'
const OTHER = 'sub-other'
const LEADER = 'sub-leader'
const MASTER_EMAIL = 'master@example.com'

const PHONE = '+971500000111'
const EMERGENCY_NAME = 'Salma Owner'
const EMERGENCY_PHONE = '+971500000222'
const MEDICAL = 'Asthma, carries an inhaler'
const FITNESS = 'Knee injury recovering, no steep descents for a month'
const MEMBERSHIP = 'AN-2019-0142'
const EMAIL = 'owner@example.com'

const ENV = {
  ADMIN_EMAILS: 'admin@example.com',
  MASTER_ADMIN_EMAIL: MASTER_EMAIL,
  APP_ORIGIN: 'http://localhost',
  RESEND_API_KEY: 'test-key',
} as never

const db = new DatabaseSync(':memory:')

const executionCtx = {
  waitUntil: (promise: Promise<unknown>) => {
    void promise.catch(() => {})
  },
  passThroughOnException: () => {},
} as unknown as ExecutionContext

function appFor(sub: string, email = `${sub}@example.com`) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub, email } as never)
    await next()
  })
  app.route('/api/hikers', hikers)
  app.route('/api/trips', trips)
  return app
}

const get = (sub: string, path: string, email?: string) =>
  appFor(sub, email).request(path, { headers: { Origin: 'http://localhost' } }, ENV, executionCtx)

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
  db.exec(`
    INSERT INTO hikers (sub, name, hue, email, phone, emergency_name, emergency_phone, emergency_relation,
                        medical_notes, fitness_notes, membership_number, registration_complete,
                        created_at, updated_at) VALUES
      ('${OWNER}', 'Nurul Owner', 140, '${EMAIL}', '${PHONE}', '${EMERGENCY_NAME}', '${EMERGENCY_PHONE}',
       'Spouse', '${MEDICAL}', '${FITNESS}', '${MEMBERSHIP}', 1, 1, 1),
      ('${OTHER}', 'Ravi Other', 30, 'other@example.com', '+971500000333', 'Anita Other', '+971500000444',
       'Sister', 'None', 'None', NULL, 1, 1, 1),
      ('${LEADER}', 'Layla Leader', 200, 'leader@example.com', '+971500000555', 'Omar Leader', '+971500000666',
       'Brother', 'None', 'None', NULL, 1, 1, 1);
    INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, hue, created_at, updated_at)
      VALUES ('trail-1', '${LEADER}', 'Wadi Shawka', 'RAK', 8, 320, 180, 'moderate', 140, 1, 1);
    INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, capacity, pace, status, timezone, created_at, updated_at)
      VALUES ('trip-1', 'trail-1', '${LEADER}', 'Wadi Shawka loop', 'hike', ${Date.now() + 86_400_000}, 10, 'steady', 'open', 'Asia/Dubai', 1, 1);
    INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES
      ('rsvp-1', 'trip-1', '${OWNER}', 'accepted', 1),
      ('rsvp-2', 'trip-1', '${OTHER}', 'accepted', 2);
  `)
})

describe('contact, emergency and medical details', () => {
  it('never appear in the member directory', async () => {
    const response = await get(OTHER, '/api/hikers')
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).not.toContain(PHONE)
    expect(body).not.toContain(EMERGENCY_NAME)
    expect(body).not.toContain(EMERGENCY_PHONE)
    expect(body).not.toContain(MEDICAL)
    expect(body).not.toContain(FITNESS)
    expect(body).not.toContain(MEMBERSHIP)

    const items = JSON.parse(body).items as Record<string, unknown>[]
    expect(items.length).toBeGreaterThan(0)
    for (const item of items) {
      expect(item).toMatchObject({
        phone: null,
        emergencyName: null,
        emergencyPhone: null,
        medicalNotes: null,
        fitnessNotes: null,
        membershipNumber: null,
      })
    }
  })

  it('never appear on another member\'s profile payload', async () => {
    const response = await get(OTHER, `/api/hikers/${OWNER}`)
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).not.toContain(PHONE)
    expect(body).not.toContain(EMERGENCY_PHONE)
    expect(body).not.toContain(MEDICAL)
    expect(body).not.toContain(FITNESS)
    expect(body).not.toContain(MEMBERSHIP)
    expect(body).not.toContain(EMAIL)

    const hiker = JSON.parse(body).hiker as Record<string, unknown>
    expect(hiker).toMatchObject({
      phone: null,
      emergencyName: null,
      emergencyPhone: null,
      emergencyRelation: null,
      medicalNotes: null,
      fitnessNotes: null,
      membershipNumber: null,
      email: null,
    })
  })

  it('are returned on the owner\'s own profile', async () => {
    const hiker = ((await (await get(OWNER, `/api/hikers/${OWNER}`)).json()) as { hiker: Record<string, unknown> }).hiker
    expect(hiker).toMatchObject({
      phone: PHONE,
      emergencyName: EMERGENCY_NAME,
      emergencyPhone: EMERGENCY_PHONE,
      medicalNotes: MEDICAL,
      fitnessNotes: FITNESS,
      membershipNumber: MEMBERSHIP,
      email: EMAIL,
    })
  })

  it('are returned to the master admin', async () => {
    const hiker = ((await (await get('master-sub', `/api/hikers/${OWNER}`, MASTER_EMAIL)).json()) as {
      hiker: Record<string, unknown>
    }).hiker
    expect(hiker).toMatchObject({
      phone: PHONE,
      emergencyPhone: EMERGENCY_PHONE,
      medicalNotes: MEDICAL,
      fitnessNotes: FITNESS,
      membershipNumber: MEMBERSHIP,
    })
  })

  it('never appear on a hike page', async () => {
    const response = await get(OTHER, '/api/trips/trip-1')
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).not.toContain(PHONE)
    expect(body).not.toContain(EMERGENCY_PHONE)
    expect(body).not.toContain(MEDICAL)
    // Attendees are name-and-avatar references only.
    const trip = JSON.parse(body) as { attendees: Record<string, unknown>[] }
    for (const attendee of trip.attendees) {
      expect(attendee).not.toHaveProperty('phone')
      expect(attendee).not.toHaveProperty('emergencyPhone')
      expect(attendee).not.toHaveProperty('medicalNotes')
    }
  })

  it('are refused to a member who is not leading the hike', async () => {
    const response = await get(OTHER, '/api/trips/trip-1/manifest')
    expect(response.status).toBe(403)
    expect(await response.text()).not.toContain(PHONE)
  })

  it('are readable by the hike leader for their own roster', async () => {
    const response = await get(LEADER, '/api/trips/trip-1/manifest')
    expect(response.status).toBe(200)
    const people = ((await response.json()) as { people: Record<string, unknown>[] }).people
    const owner = people.find((person) => person.name === 'Nurul Owner')
    expect(owner).toMatchObject({ phone: PHONE, emergencyPhone: EMERGENCY_PHONE, medicalNotes: MEDICAL })
  })
})
