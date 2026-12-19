import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Env } from './env'
import { missingSafetyParts, safetyNudgeMessage, sendSafetyNudge } from './safety-nudge'

const env = (overrides: Partial<Env> = {}) =>
  ({ RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', ...overrides }) as unknown as Env

// A week from today, so the hike is always still ahead when the suite runs.
// A fixed date would make the nudge stale once that day passed.
const MEET_AT = (() => {
  const d = new Date(Date.now() + 7 * 86_400_000)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5)
})()

/** A dd/mm/yyyy hh:mm stamp in Dubai time, for a moment in UTC. */
const dubaiStamp = (ms: number) => {
  const m = new Date(ms + 4 * 3_600_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(m.getUTCDate())}/${pad(m.getUTCMonth() + 1)}/${m.getUTCFullYear()} ${pad(m.getUTCHours())}:${pad(m.getUTCMinutes())}`
}

const trip = {
  title: 'Wadi Shawka loop',
  meet_at: MEET_AT,
  timezone: 'Asia/Dubai',
  meeting_point: 'Shawka dam car park',
  status: 'open',
}

type HikerRowFixture = {
  name: string
  email: string | null
  phone: string | null
  mobile_number?: string | null
  whatsapp_number?: string | null
  whatsapp_opt_in: number
  emergency_name: string | null
  emergency_phone: string | null
  medical_notes: string | null
  emergency_relation: string | null
  allergies: string | null
  medications: string | null
  blood_type: string | null
  insurance_provider: string | null
  insurance_policy: string | null
}

/** Someone who finished the required registration but skipped the extras. */
const hiker: HikerRowFixture = {
  name: 'Ravi Kumar',
  email: 'ravi@example.com',
  phone: '+971500000000',
  whatsapp_opt_in: 0,
  emergency_name: 'Anita Kumar',
  emergency_phone: '+971500000001',
  medical_notes: 'None',
  emergency_relation: '',
  allergies: null,
  medications: '',
  blood_type: null,
  insurance_provider: null,
  insurance_policy: null,
}

/** The same hiker with the optional half filled in. */
const completeHiker: HikerRowFixture = {
  ...hiker,
  emergency_relation: 'Sister',
  allergies: 'Penicillin',
  medications: 'None',
  blood_type: 'O+',
  insurance_provider: 'Daman',
  insurance_policy: 'DAM-1234',
}

/** Answers the lookups and behaves like `safety_nudges`' primary key. */
function fakeDb(
  rows: {
    trip?: typeof trip | null
    rsvp?: { status: string } | null
    hiker?: HikerRowFixture | null
  } = {},
) {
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
          if (sql.includes('FROM rsvps')) return rows.rsvp === undefined ? { status: 'accepted' } : rows.rsvp
          if (sql.includes('FROM hikers')) return rows.hiker === undefined ? hiker : rows.hiker
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => {
          const key = `${String(args[0])}|${String(args[1])}`
          if (sql.includes('INSERT INTO safety_nudges')) {
            if (sent.has(key)) return { meta: { changes: 0 } }
            sent.add(key)
            return { meta: { changes: 1 } }
          }
          if (sql.includes('DELETE FROM safety_nudges')) {
            const had = sent.delete(key)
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

describe('what the reminder asks for', () => {
  it('names the optional details registration leaves blank, not the required ones', () => {
    expect(missingSafetyParts(hiker)).toEqual([
      'your relationship to your emergency contact',
      'allergies',
      'current medications',
      'blood type',
      'insurance details',
    ])
  })

  it('still notices a mandatory field on an older row', () => {
    expect(missingSafetyParts({ ...completeHiker, phone: '', emergency_phone: ' ' })).toEqual([
      'your mobile number',
      'your WhatsApp number',
      'emergency contact phone number',
    ])
  })

  it('says nothing when every field is filled', () => {
    expect(missingSafetyParts(completeHiker)).toEqual([])
  })

  it('treats a provider with no policy number as insurance given', () => {
    expect(missingSafetyParts({ ...completeHiker, insurance_policy: null })).toEqual([])
    expect(missingSafetyParts({ ...completeHiker, insurance_provider: null })).toEqual([])
  })
})

describe('pre-hike safety reminder wording', () => {
  const details = {
    hikerName: 'Ravi Kumar',
    tripTitle: trip.title,
    meetAt: trip.meet_at,
    timezone: trip.timezone,
    meetingPoint: trip.meeting_point,
    missing: ['blood type', 'allergies'],
    origin: 'https://hikes.example',
  }

  it('reads as finishing a profile, not repairing a required field', () => {
    const { subject, text } = safetyNudgeMessage(details)
    expect(subject).toBe('Finish your safety profile for Wadi Shawka loop')
    expect(text).toContain('Hi Ravi Kumar,')
    // 05:00 UTC is 09:00 in Dubai, like the other hike emails. The stamp is
    // built from the fixture, so it does not expire with the calendar.
    expect(text).toContain(`starts ${dubaiStamp(MEET_AT)}, at Shawka dam car park`)
    expect(text).toContain('Your safety profile is nearly complete. Still blank: blood type and allergies.')
    expect(text).toContain('https://hikes.example/settings')
    expect(text).toContain('write “None”')
    // Never framed as something the site insists on.
    expect(text).not.toContain('required')
    expect(text).not.toContain('missing')
  })

  it('reads as one list when several details are blank', () => {
    const { text } = safetyNudgeMessage({
      ...details,
      missing: ['your relationship to your emergency contact', 'allergies', 'insurance details'],
    })
    expect(text).toContain(
      'Still blank: your relationship to your emergency contact, allergies and insurance details.',
    )
  })
})

describe('sending the pre-hike safety reminder', () => {
  it('emails the hiker once per hike', async () => {
    const fetchMock = stubFetch()
    const { db } = fakeDb()

    expect(await sendSafetyNudge(env(), db, { tripId: 'trip-1', hikerSub: 'hiker-1' })).toEqual({
      sent: true,
      to: 'ravi@example.com',
    })
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.to).toEqual(['ravi@example.com'])
    expect(body.subject).toBe('Finish your safety profile for Wadi Shawka loop')
    expect(body.text).toContain('blood type')

    expect(await sendSafetyNudge(env(), db, { tripId: 'trip-1', hikerSub: 'hiker-1' })).toEqual({
      sent: false,
      reason: 'already-sent',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('falls back to WhatsApp when an opted-in hiker has no email address', async () => {
    const fetchMock = stubFetch()
    const { db } = fakeDb({ hiker: { ...hiker, email: null, whatsapp_opt_in: 1 } })

    expect(
      await sendSafetyNudge(env({ SENT_API_KEY: 'sent-key', SENT_REMINDER_TEMPLATE_ID: 'reminder-template' }), db, {
        tripId: 'trip-1',
        hikerSub: 'hiker-1',
      }),
    ).toEqual({ sent: true, to: '+971500000000' })

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.sent.dm/v3/messages')
    const body = JSON.parse(String(init.body))
    expect(body.to).toEqual(['+971500000000'])
    expect(body.channel).toEqual(['whatsapp'])
    expect(body.template.id).toBe('reminder-template')
    expect(body.template.parameters.message).toContain('Finish your safety profile for Wadi Shawka loop')
  })

  it('does not WhatsApp a phone number without the member’s opt-in', async () => {
    const fetchMock = stubFetch()
    const { db } = fakeDb({ hiker: { ...hiker, email: null } })

    expect(
      await sendSafetyNudge(
        env({ SENT_API_KEY: 'sent-key', SENT_REMINDER_TEMPLATE_ID: 'reminder-template' }),
        db,
        { tripId: 'trip-1', hikerSub: 'hiker-1' },
      ),
    ).toEqual({ sent: false, reason: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not reuse the admin alert template for a member reminder', async () => {
    const fetchMock = stubFetch()
    const { db } = fakeDb({ hiker: { ...hiker, email: null, whatsapp_opt_in: 1 } })

    expect(
      await sendSafetyNudge(
        env({ SENT_API_KEY: 'sent-key', SENT_TEMPLATE_ID: 'admin-template' }),
        db,
        { tripId: 'trip-1', hikerSub: 'hiker-1' },
      ),
    ).toEqual({ sent: false, reason: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets a later request retry when the send failed', async () => {
    const { db } = fakeDb()
    stubFetch(false)
    expect(await sendSafetyNudge(env(), db, { tripId: 'trip-1', hikerSub: 'hiker-1' })).toEqual({
      sent: false,
      reason: 'failed',
    })

    stubFetch(true)
    expect(await sendSafetyNudge(env(), db, { tripId: 'trip-1', hikerSub: 'hiker-1' })).toMatchObject({ sent: true })
  })

  it('stays quiet for a complete profile, a hike already started, a cancelled hike and a hiker not going', async () => {
    const fetchMock = stubFetch()
    expect(
      await sendSafetyNudge(env(), fakeDb({ hiker: completeHiker }).db, { tripId: 'trip-1', hikerSub: 'hiker-1' }),
    ).toEqual({ sent: false, reason: 'complete' })
    expect(
      await sendSafetyNudge(env(), fakeDb({ trip: { ...trip, meet_at: Date.now() - 60_000 } }).db, {
        tripId: 'trip-1',
        hikerSub: 'hiker-1',
      }),
    ).toEqual({ sent: false, reason: 'already-started' })
    expect(
      await sendSafetyNudge(env(), fakeDb({ trip: { ...trip, status: 'cancelled' } }).db, {
        tripId: 'trip-1',
        hikerSub: 'hiker-1',
      }),
    ).toEqual({ sent: false, reason: 'not-open' })
    expect(
      await sendSafetyNudge(env(), fakeDb({ rsvp: { status: 'waiting' } }).db, {
        tripId: 'trip-1',
        hikerSub: 'hiker-1',
      }),
    ).toEqual({ sent: false, reason: 'not-going' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
