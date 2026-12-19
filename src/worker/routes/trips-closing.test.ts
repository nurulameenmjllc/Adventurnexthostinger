import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key' } as never
const TRAIL_ID = 'trail-closing'

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  for (const [sub, name] of [
    ['organizer', 'Organizer'],
    ['amina', 'Amina'],
  ] as const) {
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, 1, ?, ?)`, sub, name, `${sub}@example.com`, now, now)
  }
  run(db, `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, 'organizer', 'Closing Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`, TRAIL_ID, now, now)
})

function hike(id: string, meetAt: number, status = 'open') {
  const now = Date.now()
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

const asUser = (sub: string) => ({ sub, email: `${sub}@example.com` })

async function saveClosing(tripId: string, body: Record<string, unknown>, actor = 'organizer') {
  const bg = background()
  const response = await tripsApp(db, asUser(actor)).request(
    `/api/trips/${tripId}/closing`,
    { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ENV,
    bg.executionCtx,
  )
  return { response, bg }
}

const closeBody = (overrides: Record<string, unknown> = {}) => ({
  allAccounted: true,
  outcome: 'completed',
  incidents: false,
  followUp: false,
  ...overrides,
})

const stored = (tripId: string) =>
  db.prepare(`SELECT * FROM hike_closings WHERE trip_id = ?`).get(tripId) as Record<string, unknown> | undefined

const sentEmails: { to: string[]; subject: string; text: string }[] = []

function stubEmails() {
  sentEmails.length = 0
  const mock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { to: string[]; subject: string; text: string }
    sentEmails.push(body)
    return new Response('{"id":"email-1"}', { status: 200 })
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const followUpReminders = () =>
  db
    .prepare(`SELECT * FROM notifications WHERE type = 'closing_follow_up' ORDER BY created_at ASC`)
    .all() as unknown as Record<string, unknown>[]

/** Run every promise the route handed to waitUntil, like the real runtime. */
async function flush(bg: ReturnType<typeof background>) {
  await Promise.all(bg.pending)
  bg.pending.length = 0
}

describe('closing checklist', () => {
  it('saves an accounted, completed hike', async () => {
    hike('done', Date.now() - 3_600_000)
    const response = (await saveClosing('done', closeBody())).response
    expect(response.status).toBe(200)
    const body = (await response.json()) as { closing: Record<string, unknown> }
    expect(body.closing).toMatchObject({ outcome: 'completed', allAccounted: true, incidents: false, followUp: false })
    expect(Number(stored('done')?.closed_at)).toBeGreaterThan(0)
  })

  it('records a hike stopped early with an incident and a follow-up', async () => {
    hike('early', Date.now() - 3_600_000)
    const response = (await saveClosing(
      'early',
      closeBody({
        outcome: 'stopped_early',
        incidents: true,
        incidentNotes: 'Twisted ankle near the ridge; escorted down by two leaders.',
        followUp: true,
        followUpNotes: 'Check in with the member tomorrow and file the report.',
      }),
    )).response
    expect(response.status).toBe(200)
    expect(stored('early')).toMatchObject({
      outcome: 'stopped_early',
      incidents: 1,
      follow_up: 1,
      incident_notes: 'Twisted ankle near the ridge; escorted down by two leaders.',
    })
  })

  it('requires a note when someone is not accounted for', async () => {
    hike('missing', Date.now() - 3_600_000)
    const refused = (await saveClosing('missing', closeBody({ allAccounted: false }))).response
    expect(refused.status).toBe(400)
    expect(stored('missing')).toBeUndefined()

    const ok = (await saveClosing(
      'missing',
      closeBody({ allAccounted: false, accountedNote: 'Rina left from the car park; called and confirmed safe.' }),
    )).response
    expect(ok.status).toBe(200)
  })

  it('requires a note for an incident and for follow-up', async () => {
    hike('notes', Date.now() - 3_600_000)
    expect((await saveClosing('notes', closeBody({ incidents: true }))).response.status).toBe(400)
    expect((await saveClosing('notes', closeBody({ followUp: true }))).response.status).toBe(400)
  })

  it('refuses a closing from anyone but the organiser or an admin', async () => {
    hike('who', Date.now() - 3_600_000)
    expect((await saveClosing('who', closeBody(), 'amina')).response.status).toBe(403)
    expect(stored('who')).toBeUndefined()
  })

  it('refuses to close a hike before it starts or after it is cancelled', async () => {
    hike('future', Date.now() + 86_400_000)
    hike('cancelled', Date.now() - 3_600_000, 'cancelled')
    expect((await saveClosing('future', closeBody())).response.status).toBe(409)
    expect((await saveClosing('cancelled', closeBody())).response.status).toBe(409)
    expect(stored('future')).toBeUndefined()
    expect(stored('cancelled')).toBeUndefined()
  })

  it('updates the same record and keeps the first closing time', async () => {
    hike('again', Date.now() - 3_600_000)
    const first = (await (await saveClosing('again', closeBody())).response.json()) as { closing: { closedAt: number } }
    const second = (await (
      await saveClosing('again', closeBody({ outcome: 'stopped_early', incidentNotes: 'Storm', incidents: true }))
    ).response.json()) as { closing: { closedAt: number; outcome: string } }
    expect(second.closing.outcome).toBe('stopped_early')
    expect(second.closing.closedAt).toBe(first.closing.closedAt)
    const count = db.prepare(`SELECT COUNT(*) AS n FROM hike_closings WHERE trip_id = 'again'`).get() as { n: number }
    expect(count.n).toBe(1)
  })

  it('shows the closing to the organiser and hides it from a member', async () => {
    hike('visible', Date.now() - 3_600_000)
    await saveClosing('visible', closeBody({ outcome: 'stopped_early' }))

    const organiser = await tripsApp(db, asUser('organizer')).request('/api/trips/visible', {}, ENV, background().executionCtx)
    const organiserBody = (await organiser.json()) as { closing: { outcome: string } | null }
    expect(organiserBody.closing?.outcome).toBe('stopped_early')

    const member = await tripsApp(db, asUser('amina')).request('/api/trips/visible', {}, ENV, background().executionCtx)
    const memberBody = (await member.json()) as { closing: unknown }
    expect(memberBody.closing).toBeNull()
  })

  it('reminds the organiser when the first closing save has a follow-up action', async () => {
    stubEmails()
    hike('remind', Date.now() - 3_600_000)
    const { response, bg } = await saveClosing(
      'remind',
      closeBody({ followUp: true, followUpNotes: 'Call the member tomorrow and file the report.' }),
    )
    expect(response.status).toBe(200)
    await flush(bg)

    const reminders = followUpReminders()
    expect(reminders).toHaveLength(1)
    expect(reminders[0]).toMatchObject({
      recipient_sub: 'organizer',
      recipient_role: 'organiser',
      type: 'closing_follow_up',
      body: 'Call the member tomorrow and file the report.',
      link: '/schedule/remind',
    })
    expect(String(reminders[0].title)).toContain('Follow-up still needed')
    expect(String(reminders[0].title)).toContain('Hike remind')

    expect(sentEmails).toHaveLength(1)
    expect(sentEmails[0].to).toEqual(['organizer@example.com'])
    expect(sentEmails[0].subject).toContain('Follow-up still needed')
    expect(sentEmails[0].text).toContain('Call the member tomorrow and file the report.')
    expect(sentEmails[0].text).toContain('http://localhost/schedule/remind')
  })

  it('sends no reminder when there is no follow-up action', async () => {
    stubEmails()
    hike('quiet', Date.now() - 3_600_000)
    const { response, bg } = await saveClosing('quiet', closeBody())
    expect(response.status).toBe(200)
    await flush(bg)
    expect(followUpReminders()).toHaveLength(0)
    expect(sentEmails).toHaveLength(0)
  })

  it('sends no second reminder when the closing checklist is saved again', async () => {
    stubEmails()
    hike('twice', Date.now() - 3_600_000)
    const body = closeBody({ followUp: true, followUpNotes: 'Book the follow-up room.' })

    const first = await saveClosing('twice', body)
    expect(first.response.status).toBe(200)
    await flush(first.bg)
    expect(followUpReminders()).toHaveLength(1)
    expect(sentEmails).toHaveLength(1)

    const second = await saveClosing('twice', body)
    expect(second.response.status).toBe(200)
    await flush(second.bg)
    expect(followUpReminders()).toHaveLength(1)
    expect(sentEmails).toHaveLength(1)
  })

  it('still saves the closing checklist when the reminder cannot be sent', async () => {
    const failing = vi.fn(async () => new Response('nope', { status: 500 }))
    vi.stubGlobal('fetch', failing)
    hike('nosend', Date.now() - 3_600_000)
    const { response, bg } = await saveClosing(
      'nosend',
      closeBody({ followUp: true, followUpNotes: 'Check the member tomorrow.' }),
    )
    expect(response.status).toBe(200)
    // The reminder runs in the background and must fail soft, never reject.
    await expect(flush(bg)).resolves.toBeUndefined()
    expect(Number(stored('nosend')?.follow_up)).toBe(1)
    // The in-app reminder is written before the email, so it still lands.
    expect(followUpReminders()).toHaveLength(1)
  })
})
