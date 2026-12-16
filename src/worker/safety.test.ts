import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Env } from './env'
import { alertLeaderOfMissingEmergency, safetyAlertMessage } from './safety'

const env = (overrides: Partial<Env> = {}) =>
  ({ RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', ...overrides }) as unknown as Env

const trip = {
  title: 'Wadi Shawka loop',
  meet_at: Date.UTC(2026, 10, 21, 6),
  timezone: 'Asia/Dubai',
  organizer_sub: 'leader-1',
}
const leader = { name: 'Layla Haddad', email: 'layla@example.com' }

/**
 * Answers each query by the table it reads, so the route's lookups just work.
 * `safety_alerts` behaves like the real primary key: a second reservation for
 * the same hiker and hike changes no rows.
 */
function fakeDb(rows: {
  trip?: typeof trip | null
  hiker?: { name: string; emergency_name: string | null; emergency_phone: string | null } | null
  leader?: { name: string; email: string | null } | null
  alerted?: boolean
}) {
  const alerts = new Set<string>()
  if (rows.alerted) alerts.add('trip-1:h1')
  return {
    prepare(sql: string) {
      const chain = {
        bind: (_tripId: string, hikerSub: string) => {
          chain.key = `${_tripId}:${hikerSub}`
          return chain
        },
        key: '',
        first: async () => {
          if (sql.includes('FROM trips')) return rows.trip === undefined ? trip : rows.trip
          if (sql.includes('emergency_name')) return rows.hiker === undefined ? sampleHiker : rows.hiker
          if (sql.includes('email')) return rows.leader === undefined ? leader : rows.leader
          return null
        },
        run: async () => {
          if (sql.includes('INSERT INTO safety_alerts')) {
            if (alerts.has(chain.key)) return { meta: { changes: 0 } }
            alerts.add(chain.key)
            return { meta: { changes: 1 } }
          }
          if (sql.includes('DELETE FROM safety_alerts')) {
            const had = alerts.delete(chain.key)
            return { meta: { changes: had ? 1 : 0 } }
          }
          return { meta: { changes: 1 } }
        },
      }
      return chain
    },
  } as unknown as D1Database
}

const sampleHiker = { name: 'Ravi Kumar', emergency_name: 'Anita Kumar', emergency_phone: '' }

function stubFetch(ok = true) {
  const mock = vi.fn(async () => new Response('{"id":"email-1"}', { status: ok ? 200 : 422 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('safety alert for a participant without an emergency contact', () => {
  it('emails the hike leader, naming the participant and what is missing', async () => {
    const fetchMock = stubFetch()
    const result = await alertLeaderOfMissingEmergency(env(), fakeDb({}), { tripId: 'trip-1', hikerSub: 'h1' })

    expect(result).toEqual({ sent: true, to: 'layla@example.com' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.to).toEqual(['layla@example.com'])
    expect(body.subject).toBe('Safety alert: Ravi Kumar has no complete emergency contact')
    expect(body.text).toContain('Hi Layla Haddad,')
    // 06:00 UTC is 10:00 in Dubai, the hike's own zone.
    expect(body.text).toContain('"Wadi Shawka loop" (21/11/2026 10:00)')
    expect(body.text).toContain('missing phone number')
    expect(body.text).toContain('https://hikes.example/schedule/trip-1')
    // The alert says what is missing, never the contact details themselves.
    expect(body.text).not.toContain('Anita Kumar')
  })

  it('describes both parts when the whole contact is empty', () => {
    const { text } = safetyAlertMessage({
      leaderName: 'Layla',
      hikerName: 'Ravi',
      tripTitle: 'Wadi Shawka loop',
      tripId: 'trip-1',
      meetAt: Date.UTC(2026, 10, 21),
      timezone: 'Asia/Dubai',
      missing: ['name', 'phone number'],
    })
    expect(text).toContain('missing name and phone number')
  })

  it('says nothing when the participant is complete', async () => {
    const fetchMock = stubFetch()
    const result = await alertLeaderOfMissingEmergency(
      env(),
      fakeDb({ hiker: { name: 'Ravi Kumar', emergency_name: 'Anita', emergency_phone: '+971500000000' } }),
      { tripId: 'trip-1', hikerSub: 'h1' },
    )
    expect(result).toEqual({ sent: false, reason: 'complete' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says nothing when the leader has no email address', async () => {
    const fetchMock = stubFetch()
    const result = await alertLeaderOfMissingEmergency(env(), fakeDb({ leader: { name: 'Layla', email: '  ' } }), {
      tripId: 'trip-1',
      hikerSub: 'h1',
    })
    expect(result).toEqual({ sent: false, reason: 'no-leader-email' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not try to send without the email service', async () => {
    const fetchMock = stubFetch()
    const result = await alertLeaderOfMissingEmergency(env({ RESEND_API_KEY: undefined }), fakeDb({}), {
      tripId: 'trip-1',
      hikerSub: 'h1',
    })
    expect(result).toEqual({ sent: false, reason: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a rejected send without throwing', async () => {
    stubFetch(false)
    const result = await alertLeaderOfMissingEmergency(env(), fakeDb({}), { tripId: 'trip-1', hikerSub: 'h1' })
    expect(result).toEqual({ sent: false, reason: 'failed' })
  })

  it('alerts the leader only once per hike, however often the participant visits', async () => {
    const fetchMock = stubFetch()
    const db = fakeDb({})

    expect(await alertLeaderOfMissingEmergency(env(), db, { tripId: 'trip-1', hikerSub: 'h1' })).toEqual({
      sent: true,
      to: 'layla@example.com',
    })
    expect(await alertLeaderOfMissingEmergency(env(), db, { tripId: 'trip-1', hikerSub: 'h1' })).toEqual({
      sent: false,
      reason: 'already-alerted',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not alert for a hike that has already been alerted about', async () => {
    // A join that already alerted means opening the hike stays quiet.
    const fetchMock = stubFetch()
    const result = await alertLeaderOfMissingEmergency(env(), fakeDb({ alerted: true }), {
      tripId: 'trip-1',
      hikerSub: 'h1',
    })
    expect(result).toEqual({ sent: false, reason: 'already-alerted' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets a later visit try again when the send failed', async () => {
    const db = fakeDb({})
    stubFetch(false)
    expect(await alertLeaderOfMissingEmergency(env(), db, { tripId: 'trip-1', hikerSub: 'h1' })).toEqual({
      sent: false,
      reason: 'failed',
    })
    stubFetch(true)
    expect(await alertLeaderOfMissingEmergency(env(), db, { tripId: 'trip-1', hikerSub: 'h1' })).toEqual({
      sent: true,
      to: 'layla@example.com',
    })
  })
})
