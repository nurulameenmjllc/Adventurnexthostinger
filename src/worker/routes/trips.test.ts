import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AppContext, Env } from '../env'
import { trips } from './trips'

/**
 * Route-level check for the safety alert on opening a hike. The lookups a real
 * hike page makes are answered by a small fake database, so the test sees the
 * alert being scheduled by the route itself rather than by calling the helper.
 */

const TRIP_ID = 'trip-1'
const LEADER_SUB = 'leader-1'
const VIEWER = { sub: 'hiker-viewer', email: 'ravi@example.com' }
// A fixed date stops working once that day passes, so the test hike is
// always seven days from today at 05:00 UTC (09:00 in Dubai).
const MEET_AT = (() => {
  const d = new Date(Date.now() + 7 * 86_400_000)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5)
})()

const env = (overrides: Partial<Env> = {}) =>
  ({ RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', ...overrides }) as unknown as Env

const tripRow = {
  id: TRIP_ID,
  trail_id: 'trail-1',
  organizer_sub: LEADER_SUB,
  title: 'Wadi Shawka loop',
  category: 'hike',
  meet_at: MEET_AT,
  ends_at: null,
  whatsapp_url: null,
  meeting_point: 'Wadi Shawka car park',
  pace: 'steady',
  capacity: 10,
  details: null,
  status: 'open',
  timezone: 'Asia/Dubai',
  series_id: null,
  recurrence: 'none',
  created_at: 1,
  updated_at: 1,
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
  going_count: 2,
  is_going: 1,
  is_organizer: 0,
}

// The participant has a contact name but no phone number, so the alert fires.
const participant = { name: 'Ravi Kumar', emergency_name: 'Anita Kumar', emergency_phone: '' }
const leader = {
  sub: LEADER_SUB,
  name: 'Layla Haddad',
  hue: 200,
  avatar_key: null,
  picture: null,
  email: 'layla@example.com',
}

function fakeDb(options: {
  isGoing?: boolean
  isOrganizer?: boolean
  meetAt?: number
  organizer?: Record<string, unknown>
  attendeeRows?: Record<string, unknown>[]
} = {}) {
  const trip = {
    ...tripRow,
    meet_at: options.meetAt ?? MEET_AT,
    is_going: options.isGoing === false ? 0 : 1,
    is_organizer: options.isOrganizer ? 1 : 0,
  }
  const rowsFor = (sql: string) => {
    if (sql.includes('FROM trips p')) return [trip]
    if (sql.includes('FROM rsvps r')) return options.attendeeRows ?? []
    return []
  }
  const db = {
    prepare(sql: string) {
      const statement: Record<string, unknown> = {
        sql,
        bind: () => statement,
        first: async () => {
          if (sql.includes('FROM trips WHERE id = ?')) {
            return { title: trip.title, meet_at: trip.meet_at, organizer_sub: trip.organizer_sub }
          }
          if (sql.includes('emergency_name')) return participant
          if (sql.includes('email')) return leader
          if (sql.includes('FROM hikers WHERE sub = ?')) return options.organizer ?? leader
          return null
        },
        all: async () => ({ results: rowsFor(sql) }),
        run: async () => ({ meta: { changes: 1 } }),
      }
      return statement
    },
    batch: async (statements: { sql: string }[]) => statements.map((statement) => ({ results: rowsFor(statement.sql) })),
  }
  return db as unknown as D1Database
}

/**
 * Enough of the database for dropping out: the RSVP row goes, the hike has no
 * capacity limit (so nobody is promoted), and both people are looked up by sub.
 */
function leaveDb(meetAt = MEET_AT) {
  const trip = {
    title: tripRow.title,
    meet_at: meetAt,
    timezone: 'Asia/Dubai',
    meeting_point: 'Wadi Shawka car park',
    organizer_sub: LEADER_SUB,
  }
  const people: Record<string, { name: string; email: string }> = {
    [VIEWER.sub]: { name: 'Ravi Kumar', email: VIEWER.email },
    [LEADER_SUB]: { name: leader.name, email: leader.email },
  }
  return {
    prepare(sql: string) {
      let bound = ''
      const statement = {
        sql,
        bind: (first: string) => {
          bound = first
          return statement
        },
        first: async () => {
          if (sql.includes('SELECT capacity')) return { capacity: null }
          // The attendees request reads its trip and the current RSVP row.
          if (sql.includes('SELECT id, organizer_sub, title, capacity, status')) {
            return { ...trip, id: TRIP_ID, capacity: null, status: 'open', under_18: null, supervision: null, min_age: null, max_age: null }
          }
          if (sql.includes('SELECT id, status, gate_status FROM rsvps') || sql.includes('SELECT status, gate_status FROM rsvps')) {
            return { status: 'accepted', gate_status: null }
          }
          if (sql.includes('COUNT(*) AS n FROM rsvps')) return { n: 1 }
          if (sql.includes('FROM hikers')) return people[bound] ?? null
          if (sql.includes('FROM trips p')) return tripRow
          if (sql.includes('FROM trips')) return trip
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
      }
      return statement
    },
  } as unknown as D1Database
}

function appFor(db: D1Database, viewer: { sub: string; email: string } = VIEWER) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', viewer as never)
    await next()
  })
  app.route('/api/trips', trips)
  return app
}

/** Collects the promises the route hands to `waitUntil` instead of dropping them. */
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

function stubEmail() {
  const mock = vi.fn(async () => new Response('{"id":"email-1"}', { status: 200 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

function emailBody(mock: ReturnType<typeof stubEmail>) {
  const [, init] = mock.mock.calls[0] as unknown as [string, RequestInit]
  return JSON.parse(String(init.body))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('opening a hike with an incomplete emergency contact', () => {
  it('alerts the leader for a participant who is going', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await appFor(fakeDb()).request(`/api/trips/${TRIP_ID}`, {}, env(), executionCtx)
    expect(response.status).toBe(200)
    expect(pending).toHaveLength(1)

    await Promise.all(pending)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = emailBody(fetchMock)
    expect(body.to).toEqual(['layla@example.com'])
    expect(body.subject).toBe('Safety alert: Ravi Kumar has no complete emergency contact')
    // 05:00 UTC is 09:00 in Dubai, matching the RSVP emails.
    const pad = (n: number) => String(n).padStart(2, '0')
    const m = new Date(MEET_AT + 4 * 3_600_000)
    const when = `${pad(m.getUTCDate())}/${pad(m.getUTCMonth() + 1)}/${m.getUTCFullYear()} ${pad(m.getUTCHours())}:${pad(m.getUTCMinutes())}`
    expect(body.text).toContain(`has joined "Wadi Shawka loop" (${when})`)
    expect(body.text).toContain('missing phone number')
    expect(body.text).toContain('https://hikes.example/schedule/trip-1')
  })

  it('stays quiet when the viewer is the organiser', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await appFor(fakeDb({ isOrganizer: true })).request(`/api/trips/${TRIP_ID}`, {}, env(), executionCtx)
    expect(response.status).toBe(200)
    expect(pending).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stays quiet for a viewer who is not going', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await appFor(fakeDb({ isGoing: false })).request(`/api/trips/${TRIP_ID}`, {}, env(), executionCtx)
    expect(response.status).toBe(200)
    expect(pending).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stays quiet for a hike that has already happened', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await appFor(fakeDb({ meetAt: Date.now() - 86_400_000 })).request(
      `/api/trips/${TRIP_ID}`,
      {},
      env(),
      executionCtx,
    )
    expect(response.status).toBe(200)
    expect(pending).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the organiser readiness badge', () => {
  const readyOrganizer = {
    ...leader,
    emergency_name: 'Omar Haddad',
    emergency_phone: '+971500000009',
    medical_notes: 'None',
  }

  it('counts the organiser on a solo hike', async () => {
    const response = await appFor(
      fakeDb({ isOrganizer: true, organizer: readyOrganizer }),
      { sub: LEADER_SUB, email: leader.email },
    ).request(`/api/trips/${TRIP_ID}`, {}, env())

    expect(response.status).toBe(200)
    const body = (await response.json()) as { readiness: unknown }
    expect(body.readiness).toEqual({ going: 1, ready: 1, missing: 0, missingNames: [] })
  })

  it('counts an organiser who also has an RSVP only once', async () => {
    const response = await appFor(
      fakeDb({
        isOrganizer: true,
        organizer: readyOrganizer,
        attendeeRows: [{ ...readyOrganizer, rsvp_status: 'accepted' }],
      }),
      { sub: LEADER_SUB, email: leader.email },
    ).request(`/api/trips/${TRIP_ID}`, {}, env())

    expect(response.status).toBe(200)
    const body = (await response.json()) as { readiness: unknown }
    expect(body.readiness).toEqual({ going: 1, ready: 1, missing: 0, missingNames: [] })
  })

  it('shows readiness to the master admin even when they are not the organiser', async () => {
    const response = await appFor(
      fakeDb({ isGoing: false, organizer: readyOrganizer }),
      { sub: 'master-1', email: 'master@example.com' },
    ).request(`/api/trips/${TRIP_ID}`, {}, env({ MASTER_ADMIN_EMAIL: 'master@example.com' }))

    expect(response.status).toBe(200)
    const body = (await response.json()) as { readiness: unknown }
    expect(body.readiness).toEqual({ going: 1, ready: 1, missing: 0, missingNames: [] })
  })

  it('hides readiness from another attendee', async () => {
    stubEmail()
    const { pending, executionCtx } = background()
    const response = await appFor(
      fakeDb({
        isGoing: true,
        organizer: readyOrganizer,
        attendeeRows: [{ ...readyOrganizer, sub: VIEWER.sub, name: 'Ravi Kumar', rsvp_status: 'accepted' }],
      }),
    ).request(`/api/trips/${TRIP_ID}`, {}, env(), executionCtx)
    await Promise.all(pending)

    expect(response.status).toBe(200)
    const body = (await response.json()) as { readiness: unknown }
    expect(body.readiness).toBeNull()
  })

  it('hides readiness from a visitor', async () => {
    const response = await appFor(
      fakeDb({ isGoing: false, organizer: readyOrganizer }),
      { sub: 'visitor-1', email: '' },
    ).request(`/api/trips/${TRIP_ID}`, {}, env())

    expect(response.status).toBe(200)
    const body = (await response.json()) as { readiness: unknown }
    expect(body.readiness).toBeNull()
  })
})

describe('joining a hike with mandatory gear', () => {
  const gearDb = () => {
    const trip = {
      ...tripRow,
      meet_at: Date.now() + 86_400_000,
      required_gear: '["boots","headlamp"]',
    }
    const db = {
      prepare(sql: string) {
        const statement: Record<string, unknown> = {
          sql,
          bind: () => statement,
          first: async () => {
            if (sql.includes('FROM trips WHERE id = ?')) return trip
            if (sql.includes('registration_complete')) return { registration_complete: 1 }
            if (sql.includes('date_of_birth, parent_sub')) return { date_of_birth: null, parent_sub: null }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => ({ meta: { changes: 1 } }),
        }
        return statement
      },
      batch: async () => [],
    }
    return db as unknown as D1Database
  }

  it('refuses a place until the joiner confirms the gear list', async () => {
    const response = await appFor(gearDb()).request(
      `/api/trips/${TRIP_ID}/join`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
      env(),
    )
    expect(response.status).toBe(400)
    const body = (await response.json()) as { error: string; message: string; requiredGear: string[] }
    expect(body.error).toBe('gear_confirmation_required')
    expect(body.requiredGear).toEqual(['boots', 'headlamp'])
    // The message names the gear so the hiker knows what to bring.
    expect(body.message).toContain('Hiking shoes with ankle support')
    expect(body.message).toContain('Head Lamp')
  })
})

describe('joining a hike that needs approval', () => {
  function approvalDb(approvalRequired: number) {
    const inserted: unknown[][] = []
    const trip = {
      ...tripRow,
      meet_at: Date.now() + 86_400_000,
      capacity: null,
      required_gear: null,
      approval_required: approvalRequired,
    }
    const db = {
      prepare(sql: string) {
        const statement: Record<string, unknown> & { args?: unknown[] } = {
          sql,
          args: [],
          bind(...args: unknown[]) {
            statement.args = args
            return statement
          },
          first: async () => {
            if (sql.includes('FROM trips p')) return tripRow
            if (sql.includes('FROM trips WHERE id = ?')) return trip
            if (sql.includes('registration_complete')) return { registration_complete: 1, name: 'Ravi Kumar' }
            if (sql.includes('date_of_birth, parent_sub')) return { date_of_birth: null, parent_sub: null }
            if (sql.includes('SELECT status FROM rsvps')) return null
            if (sql.includes('COUNT(*)')) return { n: 0 }
            return null
          },
          all: async () => ({ results: [] }),
          run: async () => {
            if (sql.includes('INSERT INTO rsvps')) inserted.push(statement.args ?? [])
            return { meta: { changes: 1 } }
          },
        }
        return statement
      },
      batch: async () => [],
    }
    return { db: db as unknown as D1Database, inserted }
  }

  it('holds the request as pending instead of accepting the hiker', async () => {
    const { db, inserted } = approvalDb(1)
    const response = await appFor(db).request(
      `/api/trips/${TRIP_ID}/join`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
      env(),
    )
    expect(response.status).toBe(200)
    expect(inserted).toHaveLength(1)
    // id, trip, hiker, note, ride offer, ride need, created_at, status
    expect(inserted[0][7]).toBe('pending')
  })

  it('accepts directly when the hike does not need approval', async () => {
    const { db, inserted } = approvalDb(0)
    const response = await appFor(db).request(
      `/api/trips/${TRIP_ID}/join`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
      env(),
    )
    expect(response.status).toBe(200)
    expect(inserted[0][7]).toBe('accepted')
  })
})

describe('dropping out of a hike', () => {
  it('confirms the cancellation to the hiker and alerts the organiser', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    // Inside the last day before the hike, so the dropout is still news.
    const response = await appFor(leaveDb(Date.now() + 2 * 60 * 60 * 1000)).request(
      `/api/trips/${TRIP_ID}/join`,
      { method: 'DELETE' },
      env(),
      executionCtx,
    )
    expect(response.status).toBe(200)
    await Promise.all(pending)

    const sent = fetchMock.mock.calls.map((call) => {
      const [, init] = call as unknown as [string, RequestInit]
      return JSON.parse(String(init.body)) as { to: string[]; subject: string; text: string }
    })
    const toHiker = sent.find((mail) => mail.to[0] === VIEWER.email)
    expect(toHiker).toBeDefined()
    expect(toHiker!.subject).toBe('Cancellation confirmed: Wadi Shawka loop')
    expect(toHiker!.text).toContain('is cancelled, as you asked')
    expect(toHiker!.text).toContain('Wadi Shawka car park')
    expect(toHiker!.text).toContain(`/schedule/${TRIP_ID}`)
    // The organiser still hears about the dropout, in a separate email.
    expect(sent.some((mail) => mail.to[0] === leader.email && mail.subject.startsWith('Dropout'))).toBe(true)
  })

  it('leaves the organiser alone when the dropout is days before the hike', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await appFor(leaveDb()).request(
      `/api/trips/${TRIP_ID}/join`,
      { method: 'DELETE' },
      env(),
      executionCtx,
    )
    expect(response.status).toBe(200)
    await Promise.all(pending)

    const sent = fetchMock.mock.calls.map((call) => {
      const [, init] = call as unknown as [string, RequestInit]
      return JSON.parse(String(init.body)) as { to: string[]; subject: string }
    })
    // The hiker still gets their confirmation; the organiser hears about it in
    // the pre-hike roster summary instead.
    expect(sent).toHaveLength(1)
    expect(sent[0].to[0]).toBe(VIEWER.email)
  })
})

describe('marking a hiker checked in', () => {
  // The meeting-point result is one form of the attendees request: it proves
  // here that the checked-in notice still reaches the hiker.
  const mark = (gate: string, executionCtx: ExecutionContext) =>
    appFor(leaveDb(), { sub: LEADER_SUB, email: leader.email }).request(
      `/api/trips/${TRIP_ID}/attendees/${VIEWER.sub}`,
      { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ gate }) },
      env(),
      executionCtx,
    )

  it('tells the hiker they are checked in', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await mark('cleared', executionCtx)
    expect(response.status).toBe(200)
    await Promise.all(pending)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = emailBody(fetchMock)
    expect(body.to).toEqual([VIEWER.email])
    expect(body.subject).toBe('You are checked in: Wadi Shawka loop')
    expect(body.text).toContain('Wadi Shawka car park')
  })


  it('stays quiet for the statuses that are not a check-in', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await mark('absent', executionCtx)
    expect(response.status).toBe(200)
    await Promise.all(pending)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a bare checked-in status on the roster endpoint', async () => {
    const { executionCtx } = background()

    const response = await appFor(leaveDb(), { sub: LEADER_SUB, email: leader.email }).request(
      `/api/trips/${TRIP_ID}/attendees/${VIEWER.sub}`,
      { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'checked_in' }) },
      env(),
      executionCtx,
    )
    expect(response.status).toBe(400)
  })
})

describe('editing a hike trail', () => {
  it('saves the new trail and keeps the same hike record', async () => {
    const updates: { sql: string; bind: unknown[] }[] = []
    const existing = {
      ...tripRow,
      trail_id: 'trail-1',
      organizer_sub: VIEWER.sub,
      required_gear: '[]',
      approval_required: 0,
      under_18: null,
      timezone: 'Asia/Dubai',
      whatsapp_url: null,
      meeting_point: 'Wadi Shawka car park',
      details: null,
      ends_at: MEET_AT + 3 * 3_600_000,
      safe_at: null,
      overdue_alerted_at: null,
    }
    const db = {
      prepare(sql: string) {
        const st: any = { sql, _bind: [] as unknown[] }
        st.bind = (...args: unknown[]) => { st._bind = args; return st }
        st.first = async () => {
          if (sql.includes('FROM trips WHERE id = ?')) return existing
          if (sql.includes('SELECT id FROM trails WHERE id = ?')) return { id: 'trail-2' }
          if (sql.includes('FROM trips p')) return { ...existing, trail_id: 'trail-2', trail_name: 'Jebel Jais', trail_region: 'Ras Al Khaimah', is_organizer: 1, is_going: 0 }
          return null
        }
        st.all = async () => ({ results: [] })
        st.run = async () => { updates.push({ sql, bind: st._bind }); return { meta: { changes: 1 } } }
        return st
      },
      batch: async (stmts: any[]) => stmts.map(() => ({ results: [] })),
    } as unknown as D1Database

    const { pending, executionCtx } = background()
    const response = await appFor(db).request(
      `/api/trips/${TRIP_ID}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trailId: 'trail-2', title: 'Wadi Shawka loop', meetAt: MEET_AT, endsAt: MEET_AT + 3 * 3_600_000, timezone: 'Asia/Dubai', pace: 'steady', category: 'hike' }),
      },
      env(),
      executionCtx,
    )

    expect(response.status).toBe(200)
    const body = await response.json() as { trip: { id: string; trailId: string } }
    expect(body.trip.id).toBe(TRIP_ID)
    expect(body.trip.trailId).toBe('trail-2')

    const update = updates.find((u) => u.sql.includes('UPDATE trips SET'))
    expect(update).toBeDefined()
    expect(update!.sql).toContain('trail_id = ?')
    expect(update!.bind[0]).toBe('trail-2')
    expect(update!.bind[update!.bind.length - 1]).toBe(TRIP_ID)
    await Promise.all(pending)
  })

  it('refuses a missing trail', async () => {
    const existing = { ...tripRow, trail_id: 'trail-1', organizer_sub: VIEWER.sub, required_gear: '[]', approval_required: 0, under_18: null, timezone: 'Asia/Dubai', whatsapp_url: null, meeting_point: null, details: null, ends_at: MEET_AT + 3 * 3_600_000 }
    const db = {
      prepare(sql: string) {
        const st: any = { sql, _bind: [] as unknown[] }
        st.bind = (...args: unknown[]) => { st._bind = args; return st }
        st.first = async () => {
          if (sql.includes('FROM trips WHERE id = ?')) return existing
          if (sql.includes('SELECT id FROM trails WHERE id = ?')) return null
          return null
        }
        st.all = async () => ({ results: [] })
        st.run = async () => ({ meta: { changes: 1 } })
        return st
      },
      batch: async () => [],
    } as unknown as D1Database

    const response = await appFor(db).request(
      `/api/trips/${TRIP_ID}`,
      { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trailId: 'missing', title: 'Wadi Shawka loop', meetAt: MEET_AT, endsAt: MEET_AT + 3 * 3_600_000, timezone: 'Asia/Dubai', pace: 'steady', category: 'hike' }) },
      env(),
    )
    expect(response.status).toBe(400)
    const body = await response.json() as { error: string }
    expect(body.error).toContain('no longer exists')
  })
})
