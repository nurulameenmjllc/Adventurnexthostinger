import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Env } from './env'
import {
  attendanceDecisionMessage,
  attendanceRequestAdminMessage,
  broadcastTripCancelled,
  broadcastTripChanged,
  cancellationMessage,
  checkedInMessage,
  notifyAdminsAttendanceRequest,
  notifyCancelled,
  notifyCheckedIn,
  notifyMemberAttendanceDecision,
  notifyLeft,
  notifyOrganiser,
  notifyPromoted,
  organiserMessage,
  promotedMessage,
  tripCancelledMessage,
  waitlistOfferMessage,
  tripChangedMessage,
  whenPhrase,
} from './notify'

const env = (overrides: Partial<Env> = {}) =>
  ({ RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', ...overrides }) as unknown as Env

const trip = {
  title: 'Wadi Shawka loop',
  meet_at: Date.UTC(2026, 10, 21, 2, 30),
  timezone: 'Asia/Dubai',
  meeting_point: 'Shawka dam car park',
  organizer_sub: 'leader-1',
}
const hiker = { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '+971500000000', whatsapp_opt_in: 1 }
const leader = { name: 'Layla Haddad', email: 'layla@example.com', phone: '+971500000001', whatsapp_opt_in: 1 }

const notice = {
  hikerName: hiker.name,
  tripTitle: trip.title,
  tripId: 'trip-1',
  meetAt: trip.meet_at,
  timezone: trip.timezone,
  meetingPoint: trip.meeting_point,
  origin: 'https://hikes.example',
}

/** Answers the trip and the two hiker lookups by the sub that was bound. */
function fakeDb(rows: {
  trip?: typeof trip | null
  hiker?: { name: string; email: string | null; phone?: string | null; whatsapp_opt_in?: number } | null
  organiser?: { name: string; email: string | null; phone?: string | null; whatsapp_opt_in?: number } | null
}) {
  return {
    prepare(sql: string) {
      let bound = ''
      const chain = {
        bind: (first: string, second?: string) => {
          bound = second ?? first
          return chain
        },
        first: async () => {
          if (sql.includes('FROM trips')) return rows.trip === undefined ? trip : rows.trip
          if (sql.includes('FROM hikers')) return bound === 'hiker-1' ? (rows.hiker ?? hiker) : (rows.organiser ?? leader)
          return null
        },
        run: async () => ({ meta: { changes: 1 } }),
      }
      return chain
    },
  } as unknown as D1Database
}

function stubFetch(ok = true) {
  const mock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{"id":"email-1"}', { status: ok ? 200 : 422 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

const sentBody = (mock: ReturnType<typeof stubFetch>) => JSON.parse((mock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RSVP notification wording', () => {
  it('reads the meeting time in the hike zone', () => {
    // 02:30 UTC is 06:30 in Dubai.
    const phrase = whenPhrase(trip.meet_at, 'Asia/Dubai')
    expect(phrase).toMatch(/21\/11\/2026/)
    expect(phrase).toMatch(/06:30/)
  })

  it('falls back instead of throwing on an unknown zone', () => {
    expect(whenPhrase(trip.meet_at, 'Mars/Olympus_Mons')).toContain('21/11/2026')
  })

  it('tells a promoted hiker they are going, with the place and a link', () => {
    const { subject, text } = promotedMessage(notice)
    expect(subject).toContain('Wadi Shawka loop')
    expect(text).toContain('automatically confirmed')
    expect(text).toContain('Shawka dam car park')
    expect(text).toContain('https://hikes.example/schedule/trip-1')
  })

  it('points a waitlist offer at the one-tap claim URL', () => {
    const { text } = waitlistOfferMessage({ ...notice, expiresAt: notice.meetAt - 3_600_000 })
    expect(text).toContain('https://hikes.example/schedule/trip-1?claim=waitlist')
    expect(text).toContain('Claim your place now')
  })

  it('tells a hiker whose place was cancelled, and offers to rejoin', () => {
    const { subject, text } = cancellationMessage({ ...notice, byOrganiser: true })
    expect(subject).toContain('cancelled')
    expect(text).toContain('cancelled by the hike organiser')
    expect(text).toContain('join again')
  })

  it('confirms a self-cancellation with the hike details, without blaming anyone', () => {
    const { subject, text } = cancellationMessage({ ...notice, byOrganiser: false })
    expect(subject).toBe('Cancellation confirmed: Wadi Shawka loop')
    expect(text).toContain('is cancelled, as you asked')
    expect(text).not.toContain('organiser')
    // The details are the point: the hiker should be able to tell which hike this was.
    expect(text).toContain('Wadi Shawka loop')
    expect(text).toContain(whenPhrase(trip.meet_at, trip.timezone))
    expect(text).toContain('Shawka dam car park')
    expect(text).toContain('https://hikes.example/schedule/trip-1')
  })

  it('confirms a check-in briefly, with the hike and the meeting point', () => {
    const { subject, text } = checkedInMessage(notice)
    expect(subject).toBe('You are checked in: Wadi Shawka loop')
    expect(text).toContain('You are checked in for "Wadi Shawka loop"')
    expect(text).toContain('Shawka dam car park')
    expect(text).toContain('https://hikes.example/schedule/trip-1')
    // Short: greeting, the news, where and when, and the link — nothing else.
    expect(text.split('\n').filter((line) => line.trim())).toHaveLength(4)
  })

  it('names the dropout in the organiser alert', () => {
    const left = organiserMessage(notice)
    expect(left.subject).toBe('Dropout: Ravi Kumar left Wadi Shawka loop')
    expect(left.text).toContain('dropped out')
    expect(left.text).toContain('waitlist')
  })
})

describe('RSVP notification sending', () => {
  it('emails the promoted hiker through the existing plumbing', async () => {
    const fetchMock = stubFetch()
    const result = await notifyPromoted(env(), fakeDb({}), { tripId: 'trip-1', hikerSub: 'hiker-1' })
    expect(result).toEqual({ sent: true, to: 'ravi@example.com' })
    const body = sentBody(fetchMock)
    expect(body.to).toEqual(['ravi@example.com'])
    expect(body.from).toContain('Adventur Next')
    expect(body.subject).toContain('Good news! A place has become available')
  })

  it('emails the organiser about a dropout, not the hiker', async () => {
    const fetchMock = stubFetch()
    const result = await notifyOrganiser(env(), fakeDb({}), { tripId: 'trip-1', hikerSub: 'hiker-1' })
    expect(result).toEqual({ sent: true, to: 'layla@example.com' })
    expect(sentBody(fetchMock).subject).toContain('Dropout')
  })

  it('emails the cancelled hiker', async () => {
    const fetchMock = stubFetch()
    const result = await notifyCancelled(env(), fakeDb({}), { tripId: 'trip-1', hikerSub: 'hiker-1' })
    expect(result).toEqual({ sent: true, to: 'ravi@example.com' })
    expect(sentBody(fetchMock).subject).toContain('Your place is cancelled')
  })

  it('emails the hiker who dropped out themselves', async () => {
    const fetchMock = stubFetch()
    const result = await notifyLeft(env(), fakeDb({}), { tripId: 'trip-1', hikerSub: 'hiker-1' })
    expect(result).toEqual({ sent: true, to: 'ravi@example.com' })
    const body = sentBody(fetchMock)
    expect(body.to).toEqual(['ravi@example.com'])
    expect(body.subject).toBe('Cancellation confirmed: Wadi Shawka loop')
    expect(body.text).toContain('Shawka dam car park')
  })

  it('does not pretend an organiser cancelled a hiker who left by themselves', async () => {
    const fetchMock = stubFetch()
    await notifyLeft(env(), fakeDb({}), { tripId: 'trip-1', hikerSub: 'hiker-1' })
    expect(sentBody(fetchMock).text).not.toContain('by the hike organiser')
  })

  it('emails the hiker the organiser checked in', async () => {
    const fetchMock = stubFetch()
    const result = await notifyCheckedIn(env(), fakeDb({}), { tripId: 'trip-1', hikerSub: 'hiker-1' })
    expect(result).toEqual({ sent: true, to: 'ravi@example.com' })
    expect(sentBody(fetchMock).subject).toBe('You are checked in: Wadi Shawka loop')
  })

  it('skips a hiker with no email address on file', async () => {
    const fetchMock = stubFetch()
    const result = await notifyPromoted(env(), fakeDb({ hiker: { name: 'Ravi Kumar', email: null } }), {
      tripId: 'trip-1',
      hikerSub: 'hiker-1',
    })
    expect(result).toEqual({ sent: false, reason: 'no-email' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never emails an organiser about their own RSVP', async () => {
    const fetchMock = stubFetch()
    const result = await notifyOrganiser(env(), fakeDb({ organiser: leader }), {
      tripId: 'trip-1',
      hikerSub: 'leader-1',
    })
    expect(result.sent).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a missing trip instead of throwing', async () => {
    stubFetch()
    expect(await notifyPromoted(env(), fakeDb({ trip: null }), { tripId: 'gone', hikerSub: 'hiker-1' })).toEqual({
      sent: false,
      reason: 'no-trip',
    })
  })

  it('surfaces an unconfigured email service to the caller', async () => {
    const fetchMock = stubFetch()
    const result = await notifyOrganiser(env({ RESEND_API_KEY: undefined }), fakeDb({}), {
      tripId: 'trip-1',
      hikerSub: 'hiker-1',
    })
    expect(result).toEqual({ sent: false, reason: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

/** Answers the post-edit trip read and the roster query of a broadcast. */
function broadcastDb(
  recipients: { sub?: string; name: string; email: string | null; phone?: string | null; whatsapp_opt_in?: number }[],
  overrides: Record<string, unknown> = {},
) {
  return {
    prepare(sql: string) {
      const chain = {
        sql,
        bind: () => chain,
        first: async () =>
          sql.includes('FROM trips')
            ? {
                title: trip.title,
                // Always a week ahead, so the broadcast is not skipped as already
                // started. A fixed date would stop working once that day passes.
                meet_at: Date.now() + 7 * 86_400_000,
                timezone: trip.timezone,
                meeting_point: trip.meeting_point,
                status: 'open',
                ...overrides,
              }
            : null,
        all: async () => ({ results: recipients }),
        run: async () => ({ meta: { changes: 1 } }),
      }
      return chain
    },
  } as unknown as D1Database
}

describe('broadcasting a change to the roster', () => {
  const changes = [{ label: 'New date and time', value: '21/11/2026, 08:30' }]

  it('lists what changed, with the current place and a link', () => {
    const { subject, text } = tripChangedMessage({ ...notice, changes })
    expect(subject).toBe('Hike updated: Wadi Shawka loop')
    expect(text).toContain('- New date and time: 21/11/2026, 08:30')
    expect(text).toContain('Where and when: 21/11/2026 06:30, at Shawka dam car park.')
    expect(text).toContain('https://hikes.example/schedule/trip-1')
  })

  it('emails every hiker holding a place, each with their own greeting', async () => {
    const fetchMock = stubFetch()
    const result = await broadcastTripChanged(env(), broadcastDb([
      { name: 'Ravi Kumar', email: 'ravi@example.com' },
      { name: 'Sam Ito', email: 'sam@example.com' },
    ]), { tripId: 'trip-1', changes })

    expect(result).toEqual({ sent: 2, skipped: 0, failed: 0 })
    const bodies = fetchMock.mock.calls.map((call) =>
      JSON.parse(String((call as unknown as [string, RequestInit])[1].body)) as { to: string[]; text: string },
    )
    expect(bodies.map((body) => body.to[0])).toEqual(['ravi@example.com', 'sam@example.com'])
    expect(bodies[0].text).toContain('Hi Ravi Kumar,')
    expect(bodies[1].text).toContain('Hi Sam Ito,')
  })

  it('sends nothing when no watched field changed', async () => {
    const fetchMock = stubFetch()
    expect(await broadcastTripChanged(env(), broadcastDb([]), { tripId: 'trip-1', changes: [] })).toEqual({
      sent: 0,
      skipped: 0,
      failed: 0,
      reason: 'no-changes',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('leaves a hike that already started alone', async () => {
    const fetchMock = stubFetch()
    const result = await broadcastTripChanged(env(), broadcastDb([], { meet_at: Date.now() - 60_000 }), {
      tripId: 'trip-1',
      changes,
    })
    expect(result).toEqual({ sent: 0, skipped: 0, failed: 0, reason: 'already-started' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('broadcasting a cancellation', () => {
  const cancelledNotice = {
    hikerName: 'Ravi Kumar',
    tripTitle: trip.title,
    tripId: 'trip-1',
    meetAt: trip.meet_at,
    timezone: trip.timezone,
    meetingPoint: trip.meeting_point,
  }

  it('says the hike is off, with the details it was going to happen on', () => {
    const { subject, text } = tripCancelledMessage(cancelledNotice)
    expect(subject).toBe('Hike cancelled: Wadi Shawka loop')
    expect(text).toContain('has been cancelled')
    expect(text).toContain('21/11/2026 06:30, at Shawka dam car park')
    // The hike page is gone, so there is nothing to link to.
    expect(text).not.toContain('/schedule/')
  })

  it('tells everyone who was going, and skips an address it cannot use', async () => {
    const fetchMock = stubFetch()
    const result = await broadcastTripCancelled(env(), broadcastDb([]), {
      ...cancelledNotice,
      tripId: 'trip-1',
      recipients: [
        { name: 'Ravi Kumar', email: 'ravi@example.com' },
        { name: 'No Mail', email: null },
      ],
    })

    expect(result).toEqual({ sent: 1, skipped: 1, failed: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentBody(fetchMock).subject).toBe('Hike cancelled: Wadi Shawka loop')
    expect(sentBody(fetchMock).text).toContain('Hi Ravi Kumar,')
  })
})

describe('member WhatsApp event notices', () => {
  const whatsAppEnv = () =>
    env({ SENT_API_KEY: 'sent-key', SENT_REMINDER_TEMPLATE_ID: 'reminder-template' })

  it('sends a promotion on WhatsApp when an opted-in member has no email', async () => {
    const fetchMock = stubFetch()
    const result = await notifyPromoted(
      whatsAppEnv(),
      fakeDb({ hiker: { name: 'Ravi Kumar', email: null, phone: '+971500000000', whatsapp_opt_in: 1 } }),
      { tripId: 'trip-1', hikerSub: 'hiker-1' },
    )

    expect(result).toEqual({ sent: true, to: '+971500000000' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.sent.dm/v3/messages')
    const body = JSON.parse(String(init.body)) as {
      to: string[]
      template: { id: string; parameters: { message: string } }
    }
    expect(body.to).toEqual(['+971500000000'])
    expect(body.template.id).toBe('reminder-template')
    expect(body.template.parameters.message).toContain('automatically confirmed')
  })

  it('does not WhatsApp a member who has not opted in', async () => {
    const fetchMock = stubFetch()
    await notifyPromoted(
      whatsAppEnv(),
      fakeDb({ hiker: { name: 'Ravi Kumar', email: null, phone: '+971500000000', whatsapp_opt_in: 0 } }),
      { tripId: 'trip-1', hikerSub: 'hiker-1' },
    )

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends the edited-hike notice on WhatsApp', async () => {
    const fetchMock = stubFetch()
    const result = await broadcastTripChanged(
      whatsAppEnv(),
      broadcastDb([{ sub: 'hiker-1', name: 'Ravi Kumar', email: 'ravi@example.com', phone: '+971500000000', whatsapp_opt_in: 1 }]),
      { tripId: 'trip-1', changes: [{ label: 'New meeting point', value: 'New car park' }] },
    )

    expect(result).toEqual({ sent: 1, skipped: 0, failed: 0 })
    const [url, init] = fetchMock.mock.calls.find((call) => String(call[0]).includes('sent.dm')) as unknown as [string, RequestInit]
    expect(url).toBe('https://api.sent.dm/v3/messages')
    const body = JSON.parse(String(init.body)) as { template: { parameters: { message: string } } }
    expect(body.template.parameters.message).toContain('Hike updated: Wadi Shawka loop')
    expect(body.template.parameters.message).toContain('New meeting point: New car park')
  })

  it('sends the cancellation notice on WhatsApp', async () => {
    const fetchMock = stubFetch()
    await broadcastTripCancelled(whatsAppEnv(), broadcastDb([]), {
      tripTitle: trip.title,
      tripId: 'trip-1',
      meetAt: trip.meet_at,
      timezone: trip.timezone,
      meetingPoint: trip.meeting_point,
      recipients: [{ sub: 'hiker-1', name: 'Ravi Kumar', email: 'ravi@example.com', phone: '+971500000000', whatsapp_opt_in: 1 }],
    })

    const [url, init] = fetchMock.mock.calls.find((call) => String(call[0]).includes('sent.dm')) as unknown as [string, RequestInit]
    expect(url).toBe('https://api.sent.dm/v3/messages')
    const body = JSON.parse(String(init.body)) as { template: { parameters: { message: string } } }
    expect(body.template.parameters.message).toContain('Hike cancelled: Wadi Shawka loop')
  })
})

describe('attendance verification notifications', () => {
  it('tells admins about a new request with a link to the admin centre', () => {
    const { subject, text } = attendanceRequestAdminMessage({
      memberName: 'Ravi Kumar',
      tripTitle: 'Wadi Shawka loop',
      requestId: 'req-1',
      origin: 'https://hikes.example',
    })
    expect(subject).toBe('New attendance verification request: Wadi Shawka loop')
    expect(text).toContain('Ravi Kumar')
    expect(text).toContain('https://hikes.example/admin/requests?request=attendance_verification%3Areq-1')
  })

  it('emails every admin once for a new attendance verification request', async () => {
    const fetchMock = stubFetch()
    const result = await notifyAdminsAttendanceRequest(
      env({ ADMIN_EMAILS: 'ops@example.com,lead@example.com', MASTER_ADMIN_EMAIL: 'Lead@example.com' }),
      fakeDb({}),
      { requestId: 'req-1', tripId: 'trip-1', hikerSub: 'hiker-1' },
    )

    expect(result).toEqual({ sent: 2, failed: 0 })
    const bodies = fetchMock.mock.calls.map((call) =>
      JSON.parse(String((call as unknown as [string, RequestInit])[1].body)) as {
        to: string[]
        subject: string
        text: string
      },
    )
    expect(bodies.map((body) => body.to)).toEqual([['ops@example.com'], ['lead@example.com']])
    expect(bodies[0]?.subject).toBe('New attendance verification request: Wadi Shawka loop')
    expect(bodies[0]?.text).toContain('Ravi Kumar')
    expect(bodies[0]?.text).toContain('https://hikes.example/admin/requests?request=attendance_verification%3Areq-1')
  })

  it('skips admin email when email is not configured or there are no admins', async () => {
    const fetchMock = stubFetch()
    expect(
      await notifyAdminsAttendanceRequest(
        env({ RESEND_API_KEY: undefined, ADMIN_EMAILS: 'ops@example.com' }),
        fakeDb({}),
        {
          requestId: 'req-1',
          tripId: 'trip-1',
          hikerSub: 'hiker-1',
        },
      ),
    ).toEqual({ sent: 0, failed: 0, reason: 'not_configured' })
    expect(
      await notifyAdminsAttendanceRequest(env({ ADMIN_EMAILS: '', MASTER_ADMIN_EMAIL: '' }), fakeDb({}), {
        requestId: 'req-1',
        tripId: 'trip-1',
        hikerSub: 'hiker-1',
      }),
    ).toEqual({ sent: 0, failed: 0, reason: 'no-admins' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('emails the member when attendance is approved', async () => {
    const fetchMock = stubFetch()
    const result = await notifyMemberAttendanceDecision(env(), fakeDb({}), {
      tripId: 'trip-1',
      hikerSub: 'hiker-1',
      approved: true,
    })

    expect(result).toEqual({ sent: true, to: 'ravi@example.com' })
    const body = sentBody(fetchMock)
    expect(body.to).toEqual(['ravi@example.com'])
    expect(body.subject).toBe('Attendance verified: Wadi Shawka loop')
    expect(body.text).toContain('Hi Ravi Kumar,')
    expect(body.text).toContain('https://hikes.example/schedule/trip-1')
  })

  it('emails the member when attendance is rejected, including the reason', async () => {
    const fetchMock = stubFetch()
    const result = await notifyMemberAttendanceDecision(env(), fakeDb({}), {
      tripId: 'trip-1',
      hikerSub: 'hiker-1',
      approved: false,
      reason: 'No record of you on the trail',
    })

    expect(result).toEqual({ sent: true, to: 'ravi@example.com' })
    const body = sentBody(fetchMock)
    expect(body.subject).toBe('Attendance not verified: Wadi Shawka loop')
    expect(body.text).toContain('Reason: No record of you on the trail')
    expect(body.text).toContain('ask again')
    expect(body.text).toContain('https://hikes.example/schedule/trip-1')
  })

  it('keeps the decision email optional when the member has no email', async () => {
    const fetchMock = stubFetch()
    const result = await notifyMemberAttendanceDecision(
      env(),
      fakeDb({ hiker: { name: 'Ravi Kumar', email: null } }),
      { tripId: 'trip-1', hikerSub: 'hiker-1', approved: false },
    )
    expect(result).toEqual({ sent: false, reason: 'no-email' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(attendanceDecisionMessage({
      hikerName: 'Ravi Kumar',
      tripTitle: 'Wadi Shawka loop',
      tripId: 'trip-1',
      approved: false,
      origin: 'https://hikes.example',
    }).text).not.toContain('Reason:')
  })
})
