import { afterEach, describe, expect, it, vi } from 'vitest'

import { maybeSendWeeklyDigest, missingEmergencyDigest, sendMissingEmergencyDigest, type MissingEmergencyItem } from './digest'
import type { Env } from './env'

const boss = 'boss@example.com'
const env = (overrides: Partial<Env> = {}) =>
  ({ MASTER_ADMIN_EMAIL: boss, RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', ...overrides }) as unknown as Env

/** Minimal stand-in for D1: the schedule row plus a fixed report. */
function fakeDb(state: { last: number | null }, rows: MissingEmergencyItem[]) {
  const make = (sql: string, args: unknown[] = []) => ({
    bind: (...next: unknown[]) => make(sql, next),
    first: async () =>
      sql.includes('digest_state') ? (state.last === null ? null : { last_sent_at: state.last }) : null,
    all: async () => ({ results: rows }),
    run: async () => {
      if (sql.includes('INTO digest_state')) state.last = Number(args[1])
      return {}
    },
  })
  return { prepare: (sql: string) => make(sql) } as unknown as D1Database
}

const report: MissingEmergencyItem[] = [
  {
    sub: 'h1',
    name: 'Priya Menon',
    homeBase: 'Dubai',
    emergencyName: 'Ravi Menon',
    emergencyPhone: '',
    emergencyRelation: 'brother',
    isMissingName: false,
    isMissingPhone: true,
  },
  {
    sub: 'h2',
    name: 'James Whitfield',
    homeBase: null,
    emergencyName: '',
    emergencyPhone: '+971 50 000 0000',
    emergencyRelation: '',
    isMissingName: true,
    isMissingPhone: false,
  },
]

function stubFetch(ok = true) {
  const mock = vi.fn(async () => new Response('{"id":"email-1"}', { status: ok ? 200 : 422 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('missing-emergency digest', () => {
  it('emails the report to the master admin and records when it went out', async () => {
    const state = { last: null as number | null }
    const fetchMock = stubFetch()
    const db = fakeDb(state, report)

    const result = await sendMissingEmergencyDigest(env(), db)
    expect(result).toEqual({ sent: true, count: 2 })
    expect(state.last).not.toBeNull()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.to).toEqual([boss])
    expect(body.subject).toBe('Emergency contacts: 2 hikers to follow up')
    expect(body.text).toContain('- Priya Menon — Dubai: missing phone number')
    expect(body.text).toContain('- James Whitfield: missing name')
    expect(body.text).toContain('https://hikes.example/admin/dashboard')
  })

  it('does not send twice in the same week', async () => {
    const state = { last: Date.now() - 3 * 24 * 60 * 60 * 1000 }
    const fetchMock = stubFetch()

    const result = await sendMissingEmergencyDigest(env(), fakeDb(state, report))
    expect(result).toEqual({ sent: false, reason: 'already-sent' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('waits a week, then sends again', async () => {
    const state = { last: Date.now() - 8 * 24 * 60 * 60 * 1000 }
    const fetchMock = stubFetch()

    const result = await sendMissingEmergencyDigest(env(), fakeDb(state, report))
    expect(result.sent).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('needs a master admin address', async () => {
    const fetchMock = stubFetch()
    const result = await sendMissingEmergencyDigest(
      env({ MASTER_ADMIN_EMAIL: undefined }),
      fakeDb({ last: null }, report),
    )
    expect(result).toEqual({ sent: false, reason: 'no-master-admin' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('needs the email service, and leaves the week unclaimed when it cannot send', async () => {
    const state = { last: null as number | null }
    const result = await sendMissingEmergencyDigest(env({ RESEND_API_KEY: undefined }), fakeDb(state, report))
    expect(result).toEqual({ sent: false, reason: 'not_configured', count: 2 })
    expect(state.last).toBeNull()
  })

  it('stays quiet when the email service rejects the message', async () => {
    const state = { last: null as number | null }
    const fetchMock = stubFetch(false)
    const result = await sendMissingEmergencyDigest(env(), fakeDb(state, report))
    expect(result.sent).toBe(false)
    expect(state.last).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports an all-clear week rather than an empty list', () => {
    const { subject, text } = missingEmergencyDigest([], Date.UTC(2026, 10, 14), undefined)
    expect(subject).toContain('everyone is covered')
    expect(text).toContain('2026-11-14')
    expect(text).toContain('Every member has an emergency contact')
  })

  it('does nothing when the master admin address is not configured', async () => {
    const state = { last: null as number | null }
    const fetchMock = stubFetch()
    await maybeSendWeeklyDigest(env({ MASTER_ADMIN_EMAIL: undefined }), fakeDb(state, report))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(state.last).toBeNull()
  })
})
