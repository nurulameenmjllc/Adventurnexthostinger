import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { leaderRoutes } from './leader'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { run } from './trips-test-helpers'

/**
 * The Hike Leader Dashboard guards. A leader sees only their own hikes, the API
 * refuses everyone else, and no screen can grant what the backend withholds.
 */

const ENV = { APP_ORIGIN: 'http://localhost', MASTER_ADMIN_EMAIL: 'master@example.com', ADMIN_EMAILS: 'admin@example.com' } as never
const TRAIL = 'trail-leader'

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  const masters = [
    ['organiser', 'Layla Organiser', 'layla@example.com'],
    ['leader', 'Omar Leader', 'omar@example.com'],
    ['other-leader', 'Sara Other', 'sara@example.com'],
    ['member', 'Amina Member', 'amina@example.com'],
    ['admin', 'Ordinary Admin', 'admin@example.com'],
    ['master', 'Master Admin', 'master@example.com'],
  ] as const
  for (const [sub, name, email] of masters) {
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, 1, ?, ?)`, sub, name, email, now, now)
  }
  run(db, `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, 'organiser', 'Wadi Shah', 'RAK', 9.5, 640, 240, 'moderate', ?, ?)`, TRAIL, now, now)
  for (const id of ['hike-a', 'hike-b']) {
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, required_gear, status, created_at, updated_at)
       VALUES (?, ?, 'organiser', ?, 'hike', ?, ?, 12, '["headlamp","water-3l"]', 'open', ?, ?)`,
      id,
      TRAIL,
      `Hike ${id}`,
      now + DAY_MS,
      now + DAY_MS + 4 * 3_600_000,
      now,
      now,
    )
  }
  run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, need_ride, created_at) VALUES ('r1', 'hike-a', 'member', 'accepted', 1, ?)`, now)
})

function app(user: { sub: string; email: string }) {
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/leader', leaderRoutes)
  return hono
}

const as = (sub: string) => ({ sub, email: `${sub}@example.com` })

const request = (sub: string, path: string, method = 'GET', body?: unknown) =>
  app(as(sub)).request(`/api/leader${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, ENV)

describe('leader dashboard access', () => {
  it('refuses an ordinary member, and a leader assigned to another hike', async () => {
    expect((await request('member', '/hikes/hike-a')).status).toBe(403)
    expect((await request('other-leader', '/hikes/hike-a')).status).toBe(403)
    const list = await (await request('member', '/hikes')).json() as { hikes: unknown[] }
    expect(list.hikes).toEqual([])
  })

  it('lists every hike for an ordinary admin and opens it with the admin role', async () => {
    const response = await request('admin', '/hikes')
    expect(response.status).toBe(200)
    const list = await response.json() as { hikes: { id: string; role: string }[] }
    expect(list.hikes.map((hike) => hike.id).sort()).toEqual(['hike-a', 'hike-b'])
    expect(list.hikes.every((hike) => hike.role === 'admin')).toBe(true)
    expect((await request('admin', '/hikes/hike-b')).status).toBe(200)
    // Master-only leader controls stay closed to an ordinary admin.
    expect((await request('admin', '/admin/leaders?tripId=hike-a')).status).toBe(403)
  })

  it('opens the organiser hike for the leader the master admin assigns, and closes it on revoke', async () => {
    expect((await request('leader', '/hikes/hike-a')).status).toBe(403)

    const grant = await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })
    expect(grant.status).toBe(200)

    const open = await request('leader', '/hikes/hike-a')
    expect(open.status).toBe(200)
    const dashboard = await open.json() as {
      hike: { role: string; title: string }
      participants: { name: string; membershipNumber: string | null }[]
      emergency: { name: string; emergencyPhone: string | null }[]
      carpool: { unassigned: { name: string }[] }
      permissions: { canVerifyCompletion: boolean; canApproveException: boolean }
    }
    expect(dashboard.hike.role).toBe('leader')
    expect(dashboard.participants.map((p) => p.name)).toEqual(['Amina Member'])
    expect(dashboard.carpool.unassigned.map((p) => p.name)).toEqual(['Amina Member'])
    // A plain leader never verifies a completion or grants an exception.
    expect(dashboard.permissions.canVerifyCompletion).toBe(false)
    expect(dashboard.permissions.canApproveException).toBe(false)

    // Another hike stays closed.
    expect((await request('leader', '/hikes/hike-b')).status).toBe(403)

    expect((await request('master', '/admin/leaders', 'DELETE', { tripId: 'hike-a', hikerSub: 'leader' })).status).toBe(200)
    expect((await request('leader', '/hikes/hike-a')).status).toBe(403)
  })

  it('lets only the master admin grant access', async () => {
    expect((await request('organiser', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })).status).toBe(403)
    expect((await request('leader', '/admin/leaders?tripId=hike-a')).status).toBe(403)
  })

  it('shows emergency details only inside the guarded dashboard, never to a member', async () => {
    run(db, `UPDATE hikers SET emergency_name = 'Anita Member', emergency_phone = '+971500000123', blood_type = 'O+' WHERE sub = 'member'`)
    const own = await (await request('organiser', '/hikes/hike-a')).json() as { emergency: { name: string; emergencyPhone: string | null; bloodType: string | null }[] }
    expect(own.emergency[0]).toMatchObject({ name: 'Amina Member', emergencyPhone: '+971500000123', bloodType: 'O+' })

    const refused = await request('member', '/hikes/hike-a')
    expect(refused.status).toBe(403)
    expect(await refused.text()).not.toContain('+971500000123')
  })
})

describe('equipment checks', () => {
  it('records one result per item, replaces it, and refuses an item the hike does not require', async () => {
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })

    expect((await request('leader', '/hikes/hike-a/equipment', 'POST', { hikerSub: 'member', item: 'headlamp', status: 'missing' })).status).toBe(200)
    expect((await request('leader', '/hikes/hike-a/equipment', 'POST', { hikerSub: 'member', item: 'headlamp', status: 'checked' })).status).toBe(200)
    const rows = db.prepare(`SELECT item, status FROM trip_equipment_checks WHERE trip_id = 'hike-a' AND hiker_sub = 'member'`).all() as { item: string; status: string }[]
    expect(rows).toEqual([{ item: 'headlamp', status: 'checked' }])

    const notRequired = await request('leader', '/hikes/hike-a/equipment', 'POST', { hikerSub: 'member', item: 'ice-axe', status: 'checked' })
    expect(notRequired.status).toBe(400)

    // An exception note is the organiser's to give.
    const exception = await request('leader', '/hikes/hike-a/equipment', 'POST', { hikerSub: 'member', item: 'headlamp', status: 'missing', note: 'Borrowed one' })
    expect(exception.status).toBe(403)
    expect((await request('organiser', '/hikes/hike-a/equipment', 'POST', { hikerSub: 'member', item: 'headlamp', status: 'missing', note: 'Spare given by leader' })).status).toBe(200)
  })
})

describe('briefing, operations and the hike report', () => {
  it('stores briefing ticks once per item and reads them back', async () => {
    await request('organiser', '/hikes/hike-a/briefing', 'POST', { item: 'attendance_checked', done: true })
    await request('organiser', '/hikes/hike-a/briefing', 'POST', { item: 'attendance_checked', done: true })
    const dashboard = await (await request('organiser', '/hikes/hike-a')).json() as { briefing: { key: string; done: boolean }[] }
    expect(dashboard.briefing.find((entry) => entry.key === 'attendance_checked')?.done).toBe(true)
    expect(dashboard.briefing).toHaveLength(9)

    expect((await request('organiser', '/hikes/hike-a/briefing', 'POST', { item: 'not_real', done: true })).status).toBe(400)
  })

  it('records a timestamped operation and refuses an update that needs a note without one', async () => {
    expect((await request('organiser', '/hikes/hike-a/operations', 'POST', { kind: 'departed' })).status).toBe(200)
    expect((await request('organiser', '/hikes/hike-a/operations', 'POST', { kind: 'route_change' })).status).toBe(400)
    expect((await request('organiser', '/hikes/hike-a/operations', 'POST', { kind: 'route_change', note: 'Wadi flooded' })).status).toBe(200)
    const rows = db.prepare(`SELECT kind, note, created_at FROM trip_operations WHERE trip_id = 'hike-a' ORDER BY created_at`).all() as { kind: string; note: string | null; created_at: number }[]
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.created_at > 0)).toBe(true)
  })

  it('accepts a report from a leader but keeps verification with the organiser', async () => {
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })
    const submitted = await request('leader', '/hikes/hike-a/report', 'PUT', { headcount: 1, withdrawn: 0, observations: 'Dry trail' })
    expect(submitted.status).toBe(200)

    const verify = await request('leader', '/hikes/hike-a/report', 'PUT', { headcount: 1, status: 'verified' })
    expect(verify.status).toBe(403)

    const organiserVerify = await request('organiser', '/hikes/hike-a/report', 'PUT', { headcount: 1, status: 'verified' })
    expect(organiserVerify.status).toBe(200)
    const stored = db.prepare(`SELECT status, headcount, incidents FROM trip_reports WHERE trip_id = 'hike-a'`).get() as { status: string; headcount: number; incidents: number }
    expect(stored).toMatchObject({ status: 'verified', headcount: 1, incidents: 0 })

    // Submitting a report never completes the hike: completion keeps its rule.
    const tripRow = db.prepare(`SELECT completed_at FROM trips WHERE id = 'hike-a'`).get() as { completed_at: number | null }
    expect(tripRow.completed_at).toBeNull()
  })

  it('keeps one report row per hike', async () => {
    await request('organiser', '/hikes/hike-a/report', 'PUT', { headcount: 2, observations: 'First' })
    await request('organiser', '/hikes/hike-a/report', 'PUT', { headcount: 3, observations: 'Second' })
    const rows = db.prepare(`SELECT headcount FROM trip_reports WHERE trip_id = 'hike-a'`).all() as { headcount: number }[]
    expect(rows).toEqual([{ headcount: 3 }])
  })
})


describe('attendance, check-in codes and corrections', () => {
  it('records present in the existing attendance table, and a correction needs a reason', async () => {
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })

    const present = await request('leader', '/hikes/hike-a/attendance', 'POST', { hikerSub: 'member', status: 'present' })
    expect(present.status).toBe(200)
    const attendance = db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'hike-a' AND hiker_sub = 'member'`).get() as { n: number }
    expect(Number(attendance.n)).toBe(1)
    const rsvp = db.prepare(`SELECT status FROM rsvps WHERE trip_id = 'hike-a' AND hiker_sub = 'member'`).get() as { status: string }
    expect(rsvp.status).toBe('checked_in')

    // A correction without a reason is refused, and nothing changes.
    const noReason = await request('leader', '/hikes/hike-a/attendance', 'POST', { hikerSub: 'member', status: 'not_arrived' })
    expect(noReason.status).toBe(400)
    expect((db.prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = 'hike-a' AND hiker_sub = 'member'`).get() as { status: string }).status).toBe('present')

    // With a reason it is accepted, the attendance row goes, and the change is kept.
    const corrected = await request('leader', '/hikes/hike-a/attendance', 'POST', {
      hikerSub: 'member',
      status: 'not_arrived',
      reason: 'Did not arrive at the meeting point',
    })
    expect(corrected.status).toBe(200)
    const after = db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'hike-a' AND hiker_sub = 'member'`).get() as { n: number }
    expect(Number(after.n)).toBe(0)
    const changes = db.prepare(`SELECT from_status, to_status, reason FROM trip_attendance_changes WHERE trip_id = 'hike-a' ORDER BY rowid`).all() as { from_status: string | null; to_status: string; reason: string | null }[]
    expect(changes.map((row) => row.to_status)).toEqual(['present', 'not_arrived'])
    expect(changes[1].reason).toBe('Did not arrive at the meeting point')

    // Late keeps the attendance row and is counted as present.
    expect((await request('leader', '/hikes/hike-a/attendance', 'POST', { hikerSub: 'member', status: 'late', reason: 'Arrived late' })).status).toBe(200)
    const late = db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'hike-a' AND hiker_sub = 'member'`).get() as { n: number }
    expect(Number(late.n)).toBe(1)

    const dashboard = await (await request('leader', '/hikes/hike-a')).json() as {
      attendanceSummary: { present: number; late: number; notArrived: number; pending: number }
      participants: { sub: string; attendance: { status: string | null } }[]
      readiness: { sub: string; tone: string; issues: { label: string }[] }[]
    }
    expect(dashboard.attendanceSummary.late).toBe(1)
    expect(dashboard.participants.find((entry) => entry.sub === 'member')?.attendance.status).toBe('late')
    expect(dashboard.readiness.find((entry) => entry.sub === 'member')).toBeTruthy()

    // An ordinary member cannot record attendance.
    expect((await request('other-leader', '/hikes/hike-a/attendance', 'POST', { hikerSub: 'member', status: 'present' })).status).toBe(403)
  })

  it('checks a participant in with their own single-use code', async () => {
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })

    const codeResponse = await request('member', '/my-checkin-code/hike-a')
    expect(codeResponse.status).toBe(200)
    const { code } = (await codeResponse.json()) as { code: string }
    expect(code.length).toBeGreaterThanOrEqual(6)

    // Only a hash is stored.
    const stored = db.prepare(`SELECT code_hash FROM trip_checkin_codes WHERE trip_id = 'hike-a' AND hiker_sub = 'member'`).get() as { code_hash: string }
    expect(stored.code_hash).not.toBe(code)

    expect((await request('leader', '/hikes/hike-a/checkin', 'POST', { code: 'WRONG123' })).status).toBe(404)
    const used = await request('leader', '/hikes/hike-a/checkin', 'POST', { code })
    expect(used.status).toBe(200)
    expect((await used.json() as { name: string }).name).toBe('Amina Member')
    expect((await request('leader', '/hikes/hike-a/checkin', 'POST', { code })).status).toBe(409)

    // A member without a place on the hike gets no code.
    expect((await request('other-leader', '/my-checkin-code/hike-a')).status).toBe(403)
  })
})

describe('junior supervision and equipment', () => {
  it('refuses to confirm supervision or check in a junior whose consent is missing', async () => {
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })
    const at = Date.now()
    run(db, `INSERT INTO hikers (sub, name, hue, email, date_of_birth, junior_status, parent_sub, registration_complete, created_at, updated_at) VALUES ('junior', 'Yusuf Junior', 140, 'yusuf@example.com', '2012-05-01', 'pending', 'parent', 1, ?, ?)`, at, at)
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES ('parent', 'Huda Parent', 140, 'huda@example.com', 1, ?, ?)`, at, at)
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, need_ride, created_at) VALUES ('r-junior', 'hike-a', 'junior', 'accepted', 0, ?)`, at)

    expect((await request('leader', '/hikes/hike-a/attendance', 'POST', { hikerSub: 'junior', status: 'present' })).status).toBe(409)

    // Consent plus the accompanying parent clears the rule for this hike.
    run(db, `UPDATE hikers SET junior_status = 'approved' WHERE sub = 'junior'`)
    run(db, `INSERT INTO junior_consents (id, hiker_sub, guardian_name, guardian_email, relationship, signature, document_version, consented_at) VALUES ('c1', 'junior', 'Huda Parent', 'huda@example.com', 'parent', 'Huda Parent', 'v1', ?)`, at)
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, need_ride, created_at) VALUES ('r-parent', 'hike-a', 'parent', 'accepted', 0, ?)`, at)

    expect((await request('leader', '/hikes/hike-a/attendance', 'POST', { hikerSub: 'junior', status: 'present' })).status).toBe(200)
    const dashboard = await (await request('leader', '/hikes/hike-a')).json() as { juniors: { sub: string; tone: string }[] }
    expect(dashboard.juniors.find((entry) => entry.sub === 'junior')?.tone).toBe('ok')
  })

  it('accepts the new equipment results, keeps remarks for the leader and exceptions for the organiser', async () => {
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })
    expect((await request('leader', '/hikes/hike-a/equipment', 'POST', { hikerSub: 'member', item: 'headlamp', status: 'not_suitable', remarks: 'Dim light' })).status).toBe(200)
    expect((await request('leader', '/hikes/hike-a/equipment', 'POST', { hikerSub: 'member', item: 'headlamp', status: 'pending', remarks: 'Dim light' })).status).toBe(200)
    // "Not applicable" is an exception to the hike's own list.
    expect((await request('leader', '/hikes/hike-a/equipment', 'POST', { hikerSub: 'member', item: 'headlamp', status: 'not_applicable' })).status).toBe(403)
    const row = db.prepare(`SELECT status, remarks FROM trip_equipment_checks WHERE trip_id = 'hike-a' AND hiker_sub = 'member' AND item = 'headlamp'`).get() as { status: string; remarks: string | null }
    expect(row.status).toBe('pending')
    expect(row.remarks).toBe('Dim light')
  })
})

describe('incidents, notes and the summary export', () => {
  it('records an incident, tells the organiser, and keeps it away from members', async () => {
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })
    const created = await request('leader', '/hikes/hike-a/incidents', 'POST', {
      category: 'Injury or illness',
      description: 'Twisted ankle near the ridge',
      people: 'Amina Member',
      immediateAction: 'Rested, strapped the ankle',
      escalation: 'None',
    })
    expect(created.status).toBe(201)
    const notes = db.prepare(`SELECT recipient_sub, type FROM notifications WHERE type = 'leader_incident'`).all() as { recipient_sub: string; type: string }[]
    expect(notes.map((row) => row.recipient_sub)).toContain('organiser')
    expect(notes.map((row) => row.recipient_sub)).not.toContain('leader')

    expect((await request('leader', '/hikes/hike-a/incidents', 'POST', { category: 'Not a category', description: 'x' })).status).toBe(400)
    expect((await request('leader', '/hikes/hike-a/incidents', 'POST', { category: 'Near miss' })).status).toBe(400)

    const dashboard = await (await request('organiser', '/hikes/hike-a')).json() as { incidents: { category: string }[] }
    expect(dashboard.incidents[0].category).toBe('Injury or illness')
    expect((await request('member', '/hikes/hike-a')).status).toBe(403)
  })

  it('stores private notes and keeps them off the member view', async () => {
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })
    expect((await request('leader', '/hikes/hike-a/notes', 'POST', { kind: 'handover', body: 'Sweep is Omar. Radio on channel 3.' })).status).toBe(200)
    expect((await request('leader', '/hikes/hike-a/notes', 'POST', { kind: 'not_a_kind', body: 'x' })).status).toBe(400)
    expect((await request('leader', '/hikes/hike-a/notes', 'POST', { kind: 'handover', body: '' })).status).toBe(400)
    const dashboard = await (await request('leader', '/hikes/hike-a')).json() as { notes: { kind: string; body: string }[] }
    expect(dashboard.notes[0]).toMatchObject({ kind: 'handover' })
    expect((await request('member', '/hikes/hike-a')).status).toBe(403)
  })

  it('exports a summary for the organiser only, without emergency details', async () => {
    run(db, `UPDATE hikers SET emergency_name = 'Anita Member', emergency_phone = '+971500000123' WHERE sub = 'member'`)
    await request('master', '/admin/leaders', 'POST', { tripId: 'hike-a', hikerSub: 'leader' })
    expect((await request('leader', '/hikes/hike-a/summary.csv')).status).toBe(403)
    const csv = await request('organiser', '/hikes/hike-a/summary.csv')
    expect(csv.status).toBe(200)
    expect(csv.headers.get('content-type')).toContain('text/csv')
    const body = await csv.text()
    expect(body).toContain('Registered')
    expect(body).toMatch(/"Date","\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}"/)
    expect(body).not.toContain('+971500000123')
    expect(body).not.toContain('Anita Member')
  })

  it('records an operational update about one participant', async () => {
    await request('organiser', '/hikes/hike-a/operations', 'POST', { kind: 'separated', note: 'Stopped at the junction', subjectSub: 'member' })
    const row = db.prepare(`SELECT subject_sub FROM trip_operations WHERE trip_id = 'hike-a' ORDER BY created_at DESC LIMIT 1`).get() as { subject_sub: string | null }
    expect(row.subject_sub).toBe('member')
    expect((await request('organiser', '/hikes/hike-a/operations', 'POST', { kind: 'separated', note: 'x', subjectSub: 'not-on-hike' })).status).toBe(400)
  })
})
