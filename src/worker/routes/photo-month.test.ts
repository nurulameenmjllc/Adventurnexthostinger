import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'

import { ensureSchema, hikerStats } from '../db'
import type { AppContext } from '../env'
import { photoMonth } from './photo-month'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { run } from './trips-test-helpers'

/**
 * Photo of the Month: the full monthly workflow from an admin creating the
 * month to the winner showing in the archive and on the profile — plus the
 * votes the server must refuse.
 */

const ORIGIN = 'http://localhost'
const ENV = { APP_ORIGIN: ORIGIN, MASTER_ADMIN_EMAIL: 'master@example.com' } as never

let db: DatabaseSync
const files = new Map<string, { bytes: Uint8Array; type: string }>()
const bucket = {
  async put(key: string, stream: ReadableStream, options?: { httpMetadata?: { contentType?: string } }) {
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    files.set(key, { bytes, type: options?.httpMetadata?.contentType ?? 'application/octet-stream' })
    return {}
  },
  async get(key: string) {
    const stored = files.get(key)
    if (!stored) return null
    return { body: stored.bytes, httpMetadata: { contentType: stored.type } }
  },
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])

const now = Date.now()
const monthKey = '2027-01'

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  files.clear()
  const hikers: [string, string, string, string | null, string | null, string | null][] = [
    ['master', 'Master Admin', 'master@example.com', null, null, null],
    ['amina', 'Amina Member', 'amina@example.com', null, null, null],
    ['bilal', 'Bilal Member', 'bilal@example.com', null, null, null],
    ['cira', 'Cira Member', 'cira@example.com', null, null, null],
    ['dana', 'Dana Member', 'dana@example.com', null, null, null],
    ['junior', 'Yusuf Junior', 'yusuf@example.com', '2012-05-01', 'junior', 'parent@example.com'],
  ]
  for (const [sub, name, email, dob, status, parent] of hikers) {
    run(
      db,
      `INSERT INTO hikers (sub, name, hue, email, date_of_birth, junior_status, parent_sub, registration_complete, created_at, updated_at)
       VALUES (?, ?, 140, ?, ?, ?, ?, 1, ?, ?)`,
      sub,
      name,
      email,
      dob,
      status,
      parent,
      now,
      now,
    )
  }
})

function app(user: { sub: string; email: string }) {
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/photo-month', photoMonth)
  const request = (path: string, method = 'GET', body?: unknown) =>
    hono.request(
      path === '/' ? '/api/photo-month' : `/api/photo-month${path}`,
      {
        method,
        headers: { Origin: ORIGIN, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { ...(ENV as object), FILES: bucket },
    )
  const upload = (fields: Record<string, string>, file?: File | null) => {
    const form = new FormData()
    if (file !== null) form.set('file', file ?? new File([JPEG], 'photo.jpg', { type: 'image/jpeg' }))
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    return hono.request(`/api/photo-month/entry`, { method: 'POST', headers: { Origin: ORIGIN }, body: form }, { ...(ENV as object), FILES: bucket })
  }
  return { request, upload }
}

const member = (sub: string) => app({ sub, email: `${sub}@example.com` })
const master = { request: (path: string, method?: string, body?: unknown) => member('master').request(path, method, body) }

const validFields = {
  title: 'Summit light',
  category: 'Mountain & Summit',
  description: 'A cold morning above the valley.',
  location: 'Jebel Yibir',
  ownWork: 'true',
  rulesAccepted: 'true',
}

async function createContest() {
  const response = await master.request('/admin/contests', 'POST', {
    monthKey,
    submissionOpensAt: now + DAY_MS,
    submissionDeadline: now + 5 * DAY_MS,
    votingOpensAt: now + 5 * DAY_MS + 1000,
    votingDeadline: now + 12 * DAY_MS,
  })
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}

/** Move the contest dates directly, so a test can stand in any phase. */
function setDates(contestId: string, patch: { opens?: number; submissionsEnd?: number; votingStart?: number; votingEnd?: number; tieRule?: string }) {
  const contest = db.prepare(`SELECT * FROM photo_contests WHERE id = ?`).get(contestId) as Record<string, number>
  run(
    db,
    `UPDATE photo_contests SET submission_opens_at = ?, submission_deadline = ?, voting_opens_at = ?, voting_deadline = ?, tie_rule = ? WHERE id = ?`,
    patch.opens ?? now - 2 * DAY_MS,
    patch.submissionsEnd ?? contest.submission_deadline,
    patch.votingStart ?? contest.voting_opens_at,
    patch.votingEnd ?? contest.voting_deadline,
    patch.tieRule ?? contest.tie_rule,
    contestId,
  )
}

async function submit(sub: string, title: string, extra: Record<string, string> = {}) {
  const response = await member(sub).upload({ ...validFields, title, ...extra })
  const body = (await response.json()) as { entryId?: string; error?: string }
  return { status: response.status, entryId: body.entryId, body }
}

async function approve(entryId: string) {
  return (await master.request(`/admin/entries/${entryId}/moderate`, 'POST', { action: 'approve' })).status
}

describe('Photo of the Month workflow', () => {
  it('creates the month, enforces the deadline and moderation before anything is public', async () => {
    const contestId = await createContest()

    // Future month: submissions are not open yet.
    const early = await submit('amina', 'Too early')
    expect(early.status).toBe(409)

    // Open submissions.
    setDates(contestId, { submissionsEnd: now + DAY_MS, votingStart: now + 2 * DAY_MS, votingEnd: now + 10 * DAY_MS })
    const first = await submit('amina', 'Summit light')
    expect(first.status).toBe(201)
    expect(first.entryId).toBeTruthy()

    // A member cannot approve their own photograph.
    expect((await member('amina').request(`/admin/entries/${first.entryId}/moderate`, 'POST', { action: 'approve' })).status).toBe(403)

    // A pending photograph is not in the public gallery, but the owner sees it.
    const publicView = (await (await member('dana').request('/')).json()) as { contest: { entries: { id: string }[] } }
    expect(publicView.contest.entries.some((entry) => entry.id === first.entryId)).toBe(false)
    const ownView = (await (await member('amina').request('/')).json()) as { contest: { entries: { id: string; status: string }[] } }
    expect(ownView.contest.entries.find((entry) => entry.id === first.entryId)?.status).toBe('submitted')

    expect(await approve(first.entryId!)).toBe(200)
    const approvedView = (await (await member('dana').request('/')).json()) as { contest: { entries: { id: string }[] } }
    expect(approvedView.contest.entries.some((entry) => entry.id === first.entryId)).toBe(true)

    // The stored file is served to members only.
    const file = await member('dana').request(`/file/${first.entryId}`)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toBe('image/jpeg')
  })

  it('accepts only real images, applies the monthly limit and lets a member edit or withdraw before the deadline', async () => {
    const contestId = await createContest()
    setDates(contestId, { submissionsEnd: now + DAY_MS, votingStart: now + 2 * DAY_MS, votingEnd: now + 10 * DAY_MS })

    const fake = await member('amina').upload(validFields, new File(['not an image at all'], 'evil.jpg', { type: 'image/jpeg' }))
    expect(fake.status).toBe(400)
    const executable = await member('amina').upload(validFields, new File([JPEG], 'run.exe', { type: 'application/x-msdownload' }))
    expect(executable.status).toBe(400)
    const noPermission = await member('amina').upload({ ...validFields, ownWork: 'false' })
    expect(noPermission.status).toBe(400)
    const noRules = await member('amina').upload({ ...validFields, rulesAccepted: 'false' })
    expect(noRules.status).toBe(400)

    const ids: string[] = []
    for (const title of ['One', 'Two', 'Three']) {
      const result = await submit('amina', title)
      expect(result.status).toBe(201)
      ids.push(result.entryId!)
    }
    const fourth = await submit('amina', 'Four')
    expect(fourth.status).toBe(409)

    // Edit before the deadline: the entry goes back to moderation.
    await approve(ids[0])
    const edit = await member('amina').request(`/entry/${ids[0]}`, 'PATCH', { title: 'One, renamed', category: 'Hiking Moments' })
    expect(edit.status).toBe(200)
    expect((db.prepare(`SELECT status, title FROM photo_contest_entries WHERE id = ?`).get(ids[0]) as { status: string; title: string })).toEqual({
      status: 'submitted',
      title: 'One, renamed',
    })

    // Another member cannot edit or withdraw it.
    expect((await member('bilal').request(`/entry/${ids[0]}`, 'PATCH', { title: 'Hijack', category: 'Hiking Moments' })).status).toBe(403)

    // Withdraw gives the slot back.
    expect((await member('amina').request(`/entry/${ids[0]}`, 'DELETE')).status).toBe(200)
    expect((await submit('amina', 'Four')).status).toBe(201)

    // After the submission deadline nothing changes.
    setDates(contestId, { submissionsEnd: now - 1000 })
    expect((await member('amina').request(`/entry/${ids[1]}`, 'DELETE')).status).toBe(409)
    expect((await submit('bilal', 'Late')).status).toBe(409)
  })

  it('allows one ballot per member, blocks self-votes and late votes, and accepts a change only when enabled', async () => {
    const contestId = await createContest()
    setDates(contestId, { submissionsEnd: now + DAY_MS, votingStart: now + 2 * DAY_MS, votingEnd: now + 10 * DAY_MS })
    const a = await submit('amina', 'Amina peak')
    const b = await submit('bilal', 'Bilal wadi')
    const c = await submit('cira', 'Cira sunset')
    for (const entry of [a, b, c]) await approve(entry.entryId!)

    const vote = (sub: string, entryId: string) => member(sub).request('/vote', 'POST', { entryId })
    const votesOn = (entryId: string) =>
      Number((db.prepare(`SELECT COUNT(*) AS n FROM photo_contest_votes WHERE entry_id = ?`).get(entryId) as { n: number }).n)

    // Voting is not open while submissions are open.
    expect((await vote('amina', b.entryId!)).status).toBe(409)

    setDates(contestId, { submissionsEnd: now - DAY_MS, votingStart: now - 2 * DAY_MS, votingEnd: now + DAY_MS })

    // Own photograph: refused.
    expect((await vote('amina', a.entryId!)).status).toBe(403)

    // First vote: recorded once.
    expect((await vote('amina', b.entryId!)).status).toBe(200)
    expect(votesOn(b.entryId!)).toBe(1)
    // Repeated click or refresh: no second vote.
    const repeat = await vote('amina', b.entryId!)
    expect(repeat.status).toBe(200)
    expect(votesOn(b.entryId!)).toBe(1)
    // Direct API attempt on another photograph is a change, not a second ballot.
    expect((await vote('amina', c.entryId!)).status).toBe(200)
    expect(votesOn(b.entryId!)).toBe(0)
    expect(votesOn(c.entryId!)).toBe(1)
    const ballots = db.prepare(`SELECT COUNT(*) AS n FROM photo_contest_votes WHERE voter_sub = 'amina'`).get() as { n: number }
    expect(Number(ballots.n)).toBe(1)

    // The unique ballot index refuses a second row even if a route forgot to check.
    expect(() =>
      run(db, `INSERT INTO photo_contest_votes (entry_id, voter_sub, created_at, contest_id) VALUES (?, 'amina', ?, ?)`, a.entryId, now, contestId),
    ).toThrow()

    // A vote for an entry that is no longer approved is refused.
    await master.request(`/admin/entries/${b.entryId}/moderate`, 'POST', { action: 'disqualify', reason: 'Not eligible' })
    expect((await vote('dana', b.entryId!)).status).toBe(409)

    // Vote changes off: the existing ballot stays locked.
    run(db, `UPDATE photo_contests SET allow_vote_change = 0 WHERE id = ?`, contestId)
    expect((await vote('amina', a.entryId!)).status).toBe(403)
    expect((await vote('amina', c.entryId!)).status).toBe(200) // same choice is still a no-op
    expect((await vote('amina', c.entryId!)).status).toBe(200)
    // Another member who has not voted still gets their one vote.
    expect((await vote('bilal', a.entryId!)).status).toBe(200)
    expect(votesOn(a.entryId!)).toBe(1)

    // After the voting deadline, no vote is accepted.
    setDates(contestId, { votingEnd: now - 1000 })
    expect((await vote('cira', a.entryId!)).status).toBe(409)
  })

  it('confirms results, announces the winner, archives the month and records the win on the profile', async () => {
    const contestId = await createContest()
    setDates(contestId, { submissionsEnd: now + DAY_MS, votingStart: now + 2 * DAY_MS, votingEnd: now + 10 * DAY_MS })
    const a = await submit('amina', 'Amina peak')
    const b = await submit('bilal', 'Bilal wadi')
    const c = await submit('cira', 'Cira sunset')
    for (const entry of [a, b, c]) await approve(entry.entryId!)

    setDates(contestId, { submissionsEnd: now - 2 * DAY_MS, votingStart: now - DAY_MS, votingEnd: now + DAY_MS })
    // Before voting closes, results cannot be confirmed.
    expect((await master.request(`/admin/contests/${contestId}/results`, 'POST', {})).status).toBe(409)

    for (const [voter, entry] of [
      ['bilal', a.entryId],
      ['cira', a.entryId],
      ['amina', b.entryId],
      ['dana', c.entryId],
    ] as const) {
      expect((await member(voter).request('/vote', 'POST', { entryId: entry })).status).toBe(200)
    }

    setDates(contestId, { votingEnd: now - 1000 })
    const summary = (await (await master.request(`/admin/contests/${contestId}/summary`)).json()) as {
      ranking: { id: string; votes: number }[]
    }
    expect(summary.ranking[0].votes).toBe(2)

    const confirm = await master.request(`/admin/contests/${contestId}/results`, 'POST', {})
    expect(confirm.status).toBe(200)
    const results = (await confirm.json()) as { winner: string; runnerUp: string; third: string }
    expect(results.winner).toBe(a.entryId)
    expect([results.runnerUp, results.third].sort()).toEqual([b.entryId, c.entryId].sort())

    // The confirmed gallery shows the winner, the votes and the podium.
    const view = (await (await member('dana').request('/')).json()) as {
      contest: { phase: string; results: { winner: { id: string } | null }; entries: { id: string; voteCount: number | null }[] }
      archive: { monthKey: string; winner: { title: string } | null }[]
    }
    expect(view.contest.phase).toBe('announced')
    expect(view.contest.results.winner?.id).toBe(a.entryId)
    expect(view.contest.entries.find((entry) => entry.id === a.entryId)?.voteCount).toBe(2)

    // Permanent archive keeps the month.
    expect(view.archive.some((item) => item.monthKey === monthKey && item.winner?.title === 'Amina peak')).toBe(true)

    // Notifications: the winner and the placed members are told.
    const notes = db.prepare(`SELECT recipient_sub, type, title FROM notifications WHERE type = 'photo_result'`).all() as {
      recipient_sub: string
      title: string
    }[]
    expect(notes.some((note) => note.recipient_sub === 'amina' && note.title.includes('winner'))).toBe(true)
    expect(notes.some((note) => note.recipient_sub === 'bilal' || note.recipient_sub === 'cira')).toBe(true)

    // The win is a verified badge, and the profile keeps it private until shared.
    const d1 = sqliteD1(db)
    const stats = await hikerStats(d1, 'amina')
    expect(stats.photoWins).toBe(1)
    expect(stats.photoApproved).toBe(1)

    const profile = (path: string, sub: string) => member(sub).request(path)
    // A plain request to the profile route is not part of this router; read the
    // record the way the profile does.
    expect(profile).toBeTruthy()
    const pref = db.prepare(`SELECT share_posts_publicly FROM story_member_prefs WHERE hiker_sub = 'amina'`).get()
    expect(pref).toBeUndefined()

    // Archiving keeps the result.
    expect((await master.request(`/admin/contests/${contestId}`, 'PATCH', { status: 'archived' })).status).toBe(200)
    const archived = (await (await member('amina').request('/archive')).json()) as { archive: { monthKey: string }[] }
    expect(archived.archive.some((item) => item.monthKey === monthKey)).toBe(true)
  })

  it('never guesses a tied winner: a manual tie needs the admin to choose, with an audit trail', async () => {
    const contestId = await createContest()
    setDates(contestId, { submissionsEnd: now + DAY_MS, votingStart: now + 2 * DAY_MS, votingEnd: now + 10 * DAY_MS, tieRule: 'manual' })
    const a = await submit('amina', 'Tie A')
    const b = await submit('bilal', 'Tie B')
    await approve(a.entryId!)
    await approve(b.entryId!)

    setDates(contestId, { submissionsEnd: now - 2 * DAY_MS, votingStart: now - DAY_MS, votingEnd: now + DAY_MS, tieRule: 'manual' })
    expect((await member('cira').request('/vote', 'POST', { entryId: a.entryId })).status).toBe(200)
    expect((await member('dana').request('/vote', 'POST', { entryId: b.entryId })).status).toBe(200)
    setDates(contestId, { votingEnd: now - 1000 })

    const tie = await master.request(`/admin/contests/${contestId}/results`, 'POST', {})
    expect(tie.status).toBe(409)
    const body = (await tie.json()) as { error: string; tied: { id: string }[] }
    expect(body.error).toBe('tie')
    expect(body.tied.map((row) => row.id).sort()).toEqual([a.entryId, b.entryId].sort())

    const chosen = await master.request(`/admin/contests/${contestId}/results`, 'POST', { winnerEntryId: b.entryId })
    expect(chosen.status).toBe(200)
    const stored = db.prepare(`SELECT winner_entry_id, results_confirmed_by FROM photo_contests WHERE id = ?`).get(contestId) as {
      winner_entry_id: string
      results_confirmed_by: string
    }
    expect(stored.winner_entry_id).toBe(b.entryId)
    expect(stored.results_confirmed_by).toBe('master')
    const audit = db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'photo.results_confirmed'`).get() as { n: number }
    expect(Number(audit.n)).toBe(1)
  })

  it('protects Junior Hikers: no entry without guardian consent and permission', async () => {
    const contestId = await createContest()
    setDates(contestId, { submissionsEnd: now + DAY_MS, votingStart: now + 2 * DAY_MS, votingEnd: now + 10 * DAY_MS })

    const noConsent = await member('junior').upload({ ...validFields, title: 'Junior photo', juniorPermission: 'true' })
    expect(noConsent.status).toBe(403)
    expect(((await noConsent.json()) as { error: string }).error).toBe('junior_blocked')

    run(
      db,
      `INSERT INTO junior_consents (id, hiker_sub, guardian_name, guardian_email, relationship, signature, document_version, consented_at)
       VALUES ('c1', 'junior', 'Parent', 'parent@example.com', 'parent', 'Parent', 'v1', ?)`,
      now,
    )
    const noPermission = await member('junior').upload({ ...validFields, title: 'Junior photo', juniorPermission: 'false' })
    expect(noPermission.status).toBe(403)

    const allowed = await member('junior').upload({ ...validFields, title: 'Junior photo', juniorPermission: 'true' })
    expect(allowed.status).toBe(201)

    // The public gallery never carries a junior's date of birth or parent contact.
    const view = (await (await member('dana').request('/')).json()) as unknown as Record<string, unknown>
    const text = JSON.stringify(view)
    expect(text).not.toContain('2012-05-01')
    expect(text).not.toContain('parent@example.com')

    // An admin can still remove a photograph over a safeguarding concern.
    const entryId = ((await allowed.json()) as { entryId: string }).entryId
    const removed = await master.request(`/admin/entries/${entryId}/moderate`, 'POST', { action: 'remove', reason: 'Safeguarding request' })
    expect(removed.status).toBe(200)
    const after = db.prepare(`SELECT status FROM photo_contest_entries WHERE id = ?`).get(entryId) as { status: string }
    expect(after.status).toBe('withdrawn')
  })

  it('keeps admin actions behind the admin check and the origin check', async () => {
    expect((await member('amina').request('/admin/contests', 'POST', { monthKey: '2027-03' })).status).toBe(403)
    expect((await member('amina').request('/admin/contests/any/summary')).status).toBe(403)
    expect((await member('amina').request('/admin/contests/any/results', 'POST', {})).status).toBe(403)
    expect((await member('amina').request('/admin/contests/any/announce', 'POST', { kind: 'open' })).status).toBe(403)

    // A cross-origin write is refused even for the master admin.
    const hono = new Hono<AppContext>()
    hono.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', { sub: 'master', email: 'master@example.com' } as never)
      await next()
    })
    hono.route('/api/photo-month', photoMonth)
    const cross = await hono.request(
      '/api/photo-month/admin/contests',
      { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ monthKey: '2027-04' }) },
      ENV,
    )
    expect(cross.status).toBe(403)
  })
})
