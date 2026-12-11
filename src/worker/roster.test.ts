import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Env } from './env'
import { rosterSummaryMessage, sendRosterSummary } from './roster'

const env = (overrides: Partial<Env> = {}) =>
  ({ RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', ...overrides }) as unknown as Env

const trip = {
  title: 'Wadi Shawka loop',
  meet_at: Date.now() + 6 * 60 * 60 * 1000,
  timezone: 'Asia/Dubai',
  meeting_point: 'Shawka dam car park',
  capacity: 8,
  organizer_sub: 'leader-1',
  status: 'open',
}

const organiser = { name: 'Layla Haddad', email: 'layla@example.com' }
const going = [
  { name: 'Ravi Kumar', emergency_name: 'Anita Kumar', emergency_phone: '' },
  { name: 'Maya Said', emergency_name: 'Omar Said', emergency_phone: '+971500000000' },
]

/** Answers each lookup, and behaves like `roster_summaries`' primary key. */
function fakeDb(rows: {
  trip?: typeof trip | null
  organiser?: { name: string; email: string | null } | null
  going?: typeof going
  waiting?: { name: string }[]
} = {}) {
  const sent = new Set<string>()
  const db = {
    prepare(sql: string) {
      const args: unknown[] = []
      const chain = {
        bind: (...next: unknown[]) => {
          args.push(...next)
          return chain
        },
        first: async () => {
          if (sql.includes('FROM trips')) return rows.trip === undefined ? trip : rows.trip
          if (sql.includes('FROM hikers')) return rows.organiser === undefined ? organiser : rows.organiser
          return null
        },
        all: async () => {
          if (sql.includes(`status = 'waiting'`)) return { results: rows.waiting ?? [] }
          return { results: rows.going ?? going }
        },
        run: async () => {
          if (sql.includes('INSERT INTO roster_summaries')) {
            const id = String(args[0])
            if (sent.has(id)) return { meta: { changes: 0 } }
            sent.add(id)
            return { meta: { changes: 1 } }
          }
          if (sql.includes('DELETE FROM roster_summaries')) {
            const had = sent.delete(String(args[0]))
            return { meta: { changes: had ? 1 : 0 } }
          }
          return { meta: { changes: 1 } }
        },
      }
      return chain
    },
  } as unknown as D1Database
  return { db, sent }
}

function stubFetch(ok = true) {
  const mock = vi.fn(async () => new Response('{"id":"email-1"}', { status: ok ? 200 : 422 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const details = {
  organiserName: 'Layla Haddad',
  tripTitle: trip.title,
  tripId: 'trip-1',
  meetAt: trip.meet_at,
  timezone: trip.timezone,
  meetingPoint: trip.meeting_point,
  capacity: 8,
  going: [
    { name: 'Ravi Kumar', missing: ['phone number'] },
    { name: 'Maya Said', missing: [] },
  ],
  waiting: ['Sam Reed'],
  origin: 'https://hikes.example',
}

describe('pre-hike roster summary wording', () => {
  it('lists who is going, who is waiting and who has no usable emergency contact', () => {
    const { subject, text } = rosterSummaryMessage(details)
    expect(subject).toBe('Roster for Wadi Shawka loop')
    expect(text).toContain('Going (2 of 8)')
    expect(text).toContain('- Ravi Kumar')
    expect(text).toContain('Waiting (1)')
    expect(text).toContain('- Sam Reed')
    expect(text).toContain('Emergency contacts missing (1)')
    expect(text).toContain('- Ravi Kumar: missing phone number')
    // Only the incomplete hiker is named as a problem.
    expect(text).toContain('https://hikes.example/schedule/trip-1')
    expect(text).not.toContain('Maya Said: missing')
  })

  it('says so when nobody has joined yet and everyone is covered', () => {
    const { text } = rosterSummaryMessage({ ...details, going: [], waiting: [] })
    expect(text).toContain('Going (0 of 8)')
    expect(text).toContain('- nobody yet')
    expect(text).toContain('Everyone on the roster has a complete emergency contact.')
    expect(text).not.toContain('Waiting')
  })
})

describe('sending the pre-hike roster summary', () => {
  it('emails the organiser once per hike', async () => {
    const fetchMock = stubFetch()
    const { db } = fakeDb()

    expect(await sendRosterSummary(env(), db, 'trip-1')).toEqual({ sent: true, to: 'layla@example.com', going: 2 })
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.to).toEqual(['layla@example.com'])
    expect(body.subject).toBe('Roster for Wadi Shawka loop')

    expect(await sendRosterSummary(env(), db, 'trip-1')).toEqual({ sent: false, reason: 'already-sent' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('lets a later request retry when the send failed', async () => {
    const { db } = fakeDb()
    stubFetch(false)
    expect(await sendRosterSummary(env(), db, 'trip-1')).toEqual({ sent: false, reason: 'failed' })

    stubFetch(true)
    expect(await sendRosterSummary(env(), db, 'trip-1')).toMatchObject({ sent: true })
  })

  it('skips a cancelled hike and an organiser with no email', async () => {
    const fetchMock = stubFetch()
    expect(await sendRosterSummary(env(), fakeDb({ trip: { ...trip, status: 'cancelled' } }).db, 'trip-1')).toEqual({
      sent: false,
      reason: 'not-open',
    })
    expect(
      await sendRosterSummary(env(), fakeDb({ organiser: { name: 'Layla', email: null } }).db, 'trip-1'),
    ).toEqual({ sent: false, reason: 'no-organiser-email' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
