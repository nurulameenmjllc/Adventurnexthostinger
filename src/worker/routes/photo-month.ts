import { Hono, type Context } from 'hono'

import { isAdminUser } from '../admin'
import { isAllowedOriginRequest } from '../cors'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { id, now } from '../db'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'
import { createNotification } from '../notifications-helper'
import { hasSignedJuniorConsent, loadFreshJunior } from '../junior'
import { isUnder18 } from '../../shared/junior'
import {
  PHOTO_ACCEPTED_TYPES,
  PHOTO_CATEGORIES,
  PHOTO_MAX_BYTES_DEFAULT,
  PHOTO_MAX_ENTRIES_DEFAULT,
  monthLabel,
  photoPhase,
  type PhotoArchiveItem,
  type PhotoContestView,
  type PhotoEntryStatus,
  type PhotoEntryView,
  type PhotoGalleryPayload,
} from '../../shared/photo-month'

export const photoMonth = new Hono<AppContext>()

/* -------------------------------------------------------------------------- */
/* Reading                                                                     */
/* -------------------------------------------------------------------------- */

const ENTRY_COLUMNS = `
  e.id, e.contest_id, e.achievement_id, e.media_id, e.submitter_sub, e.caption, e.status,
  e.created_at, e.title, e.description, e.category, e.location, e.trip_id, e.object_key,
  e.rejection_reason, e.withdrawn_at, e.disqualified_reason,
  h.name AS submitter_name, h.date_of_birth AS submitter_dob, h.junior_status AS submitter_junior_status`

const ENTRY_FROM = `FROM photo_contest_entries e LEFT JOIN hikers h ON h.sub = e.submitter_sub`

/** A stored upload is served by this route; a story photo keeps its gallery URL. */
function entrySrc(row: Record<string, unknown>): string {
  if (row.object_key) return `/api/photo-month/file/${encodeURIComponent(String(row.id))}`
  if (row.media_id) return `/api/gallery/file/${encodeURIComponent(String(row.media_id))}`
  return ''
}

async function votesForEntries(db: D1Database, entryIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (entryIds.length === 0) return out
  const placeholders = entryIds.map(() => '?').join(', ')
  const rows = await db
    .prepare(`SELECT entry_id, COUNT(*) AS n FROM photo_contest_votes WHERE entry_id IN (${placeholders}) GROUP BY entry_id`)
    .bind(...entryIds)
    .all<{ entry_id: string; n: number }>()
  for (const row of rows.results ?? []) out.set(String(row.entry_id), Number(row.n))
  return out
}

function mapEntry(
  row: Record<string, unknown>,
  options: { viewer: string; showVotes: boolean; voteCounts: Map<string, number>; places: Map<string, 1 | 2 | 3> },
): PhotoEntryView {
  return {
    id: String(row.id),
    title: (row.title as string | null) ?? (row.caption as string | null) ?? 'Untitled photograph',
    description: (row.description as string | null) ?? null,
    category: (row.category as string | null) ?? null,
    location: (row.location as string | null) ?? null,
    tripId: (row.trip_id as string | null) ?? null,
    photographerSub: String(row.submitter_sub ?? ''),
    photographerName: (row.submitter_name as string | null) ?? 'A member',
    src: entrySrc(row),
    status: String(row.status ?? 'submitted') as PhotoEntryStatus,
    createdAt: Number(row.created_at ?? 0),
    voteCount: options.showVotes ? (options.voteCounts.get(String(row.id)) ?? 0) : null,
    isMine: String(row.submitter_sub ?? '') === options.viewer,
    place: options.places.get(String(row.id)) ?? null,
    rejectionReason: (row.rejection_reason as string | null) ?? null,
  }
}

/** Month keys sort correctly, so the newest contest is simply the greatest key. */
async function latestContest(db: D1Database): Promise<Record<string, unknown> | null> {
  return (await db.prepare(`SELECT * FROM photo_contests ORDER BY month_key DESC LIMIT 1`).first<Record<string, unknown>>()) ?? null
}

/**
 * Every month gets a competition, even when nobody has configured it: the
 * current month is created on first read with sensible dates, so the tradition
 * continues without an admin action. An admin can then change the dates.
 */
async function ensureCurrentContest(db: D1Database): Promise<Record<string, unknown> | null> {
  const monthKey = new Date().toISOString().slice(0, 7)
  // The competition on show is the newest month. When a new calendar month
  // starts and nothing later is configured yet, that month is opened here.
  const latest = await latestContest(db)
  if (latest && String(latest.month_key) >= monthKey) return latest
  const existing = await db.prepare(`SELECT * FROM photo_contests WHERE month_key = ?`).bind(monthKey).first<Record<string, unknown>>()
  if (existing) return existing
  const [year, month] = monthKey.split('-').map(Number)
  const start = Date.UTC(year, month - 1, 1)
  const end = Date.UTC(year, month, 1)
  const contestId = id()
  try {
    await db
      .prepare(
        `INSERT INTO photo_contests (id, month_key, title, submission_deadline, voting_deadline, status,
           created_at, description, submission_opens_at, voting_opens_at, max_entries, max_bytes, show_votes,
           allow_vote_change, tie_rule, featured_on_home, updated_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, 0, 1, 'earliest', 1, ?)`,
      )
      .bind(
        contestId,
        monthKey,
        `Photo of the Month — ${monthLabel(monthKey)}`,
        end - 3 * 86_400_000,
        end - 1,
        now(),
        'Submit your best photograph from a hike this month. The community votes, and the winner is announced after voting closes.',
        start,
        end - 2 * 86_400_000,
        PHOTO_MAX_ENTRIES_DEFAULT,
        PHOTO_MAX_BYTES_DEFAULT,
        now(),
      )
      .run()
  } catch {
    // A parallel request created it first; read that one.
  }
  return (await db.prepare(`SELECT * FROM photo_contests WHERE month_key = ?`).bind(monthKey).first<Record<string, unknown>>()) ?? null
}

async function contestPayload(
  db: D1Database,
  contest: Record<string, unknown>,
  viewer: string,
  adminViewer = false,
): Promise<PhotoContestView> {
  const phase = photoPhase(contest as never)
  const showVotes =
    Number(contest.show_votes ?? 0) === 1 || phase === 'results' || phase === 'announced' || phase === 'archived'
  // Public gallery: approved photographs only. The viewer also sees their own
  // submission, whatever its state, so moderation is never invisible to them.
  const rows =
    (
      await db
        .prepare(
          `SELECT ${ENTRY_COLUMNS} ${ENTRY_FROM}
           WHERE e.contest_id = ? AND (e.status IN ('approved','withdrawn','rejected','hidden','disqualified') OR e.submitter_sub = ?)
           ORDER BY e.created_at ASC`,
        )
        .bind(String(contest.id), viewer)
        .all<Record<string, unknown>>()
    ).results ?? []
  const visible = rows.filter(
    (row) => row.status === 'approved' || String(row.submitter_sub) === viewer || adminViewer,
  )
  const counts = await votesForEntries(db, visible.map((row) => String(row.id)))
  const places = new Map<string, 1 | 2 | 3>()
  const winner = contest.winner_entry_id ? String(contest.winner_entry_id) : null
  const runnerUp = contest.runner_up_entry_id ? String(contest.runner_up_entry_id) : null
  const third = contest.third_entry_id ? String(contest.third_entry_id) : null
  if (winner) places.set(winner, 1)
  if (runnerUp) places.set(runnerUp, 2)
  if (third) places.set(third, 3)
  const map = (row: Record<string, unknown> | undefined) =>
    row ? mapEntry(row, { viewer, showVotes: true, voteCounts: counts, places }) : null
  const entry = (entryId: string | null) =>
    map(entryId ? rows.find((row) => String(row.id) === entryId) : undefined)

  const myBallot = await db
    .prepare(`SELECT entry_id FROM photo_contest_votes WHERE contest_id = ? AND voter_sub = ?`)
    .bind(String(contest.id), viewer)
    .first<{ entry_id: string }>()
  const mine = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM photo_contest_entries
       WHERE contest_id = ? AND submitter_sub = ? AND status <> 'withdrawn'`,
    )
    .bind(String(contest.id), viewer)
    .first<{ n: number }>()

  return {
    id: String(contest.id),
    monthKey: String(contest.month_key),
    monthLabel: monthLabel(String(contest.month_key)),
    title: String(contest.title ?? ''),
    description: (contest.description as string | null) ?? null,
    status: String(contest.status ?? 'open'),
    phase,
    submissionOpensAt: contest.submission_opens_at == null ? null : Number(contest.submission_opens_at),
    submissionDeadline: Number(contest.submission_deadline ?? 0),
    votingOpensAt: contest.voting_opens_at == null ? null : Number(contest.voting_opens_at),
    votingDeadline: Number(contest.voting_deadline ?? 0),
    maxEntries: Number(contest.max_entries ?? PHOTO_MAX_ENTRIES_DEFAULT),
    maxBytes: Number(contest.max_bytes ?? PHOTO_MAX_BYTES_DEFAULT),
    showVotes,
    allowVoteChange: Number(contest.allow_vote_change ?? 1) === 1,
    tieRule: String(contest.tie_rule ?? 'earliest'),
    entries: visible.map((row) => mapEntry(row, { viewer, showVotes, voteCounts: counts, places })),
    results: { winner: entry(winner), runnerUp: entry(runnerUp), third: entry(third) },
    resultsConfirmedAt: contest.results_confirmed_at == null ? null : Number(contest.results_confirmed_at),
    myVotes: myBallot?.entry_id ?? null,
    mySubmitted: Number(mine?.n ?? 0),
    canSubmit: phase === 'submissions',
    canVote: phase === 'voting',
  }
}

async function archiveItems(db: D1Database, viewer: string): Promise<PhotoArchiveItem[]> {
  const rows =
    (
      await db
        .prepare(
          `SELECT * FROM photo_contests
           WHERE winner_entry_id IS NOT NULL
           ORDER BY month_key DESC LIMIT 60`,
        )
        .all<Record<string, unknown>>()
    ).results ?? []
  const out: PhotoArchiveItem[] = []
  for (const contest of rows) {
    const ids = [contest.winner_entry_id, contest.runner_up_entry_id, contest.third_entry_id]
      .filter(Boolean)
      .map(String)
    if (ids.length === 0) continue
    const placeholders = ids.map(() => '?').join(', ')
    const entries =
      (
        await db
          .prepare(`SELECT ${ENTRY_COLUMNS} ${ENTRY_FROM} WHERE e.id IN (${placeholders})`)
          .bind(...ids)
          .all<Record<string, unknown>>()
      ).results ?? []
    const counts = await votesForEntries(db, ids)
    const places = new Map<string, 1 | 2 | 3>()
    if (contest.winner_entry_id) places.set(String(contest.winner_entry_id), 1)
    if (contest.runner_up_entry_id) places.set(String(contest.runner_up_entry_id), 2)
    if (contest.third_entry_id) places.set(String(contest.third_entry_id), 3)
    const map = (entryId: unknown) =>
      entryId
        ? mapEntry(entries.find((row) => String(row.id) === String(entryId)) ?? {}, {
            viewer,
            showVotes: true,
            voteCounts: counts,
            places,
          })
        : null
    out.push({
      monthKey: String(contest.month_key),
      monthLabel: monthLabel(String(contest.month_key)),
      winner: map(contest.winner_entry_id),
      runnerUp: map(contest.runner_up_entry_id),
      third: map(contest.third_entry_id),
      voteCount: contest.winner_entry_id ? counts.get(String(contest.winner_entry_id)) ?? 0 : null,
    })
  }
  return out
}

/** A member's verified photography record, from confirmed contest results only. */
async function memberTotals(db: D1Database, sub: string) {
  const wins = await db
    .prepare(`SELECT COUNT(*) AS n FROM photo_contests WHERE winner_entry_id IN (SELECT id FROM photo_contest_entries WHERE submitter_sub = ?)`)
    .bind(sub)
    .first<{ n: number }>()
  const runnerUps = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM photo_contests
       WHERE runner_up_entry_id IN (SELECT id FROM photo_contest_entries WHERE submitter_sub = ?)
          OR third_entry_id IN (SELECT id FROM photo_contest_entries WHERE submitter_sub = ?)`,
    )
    .bind(sub, sub)
    .first<{ n: number }>()
  const entries = await db
    .prepare(`SELECT COUNT(*) AS n FROM photo_contest_entries WHERE submitter_sub = ? AND status = 'approved'`)
    .bind(sub)
    .first<{ n: number }>()
  return {
    wins: Number(wins?.n ?? 0),
    runnerUps: Number(runnerUps?.n ?? 0),
    entries: Number(entries?.n ?? 0),
  }
}

photoMonth.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const contest = await ensureCurrentContest(db)
  const payload: PhotoGalleryPayload = {
    contest: contest ? await contestPayload(db, contest, user.sub, isAdminUser(c.env, user)) : null,
    archive: await archiveItems(db, user.sub),
    totals: await memberTotals(db, user.sub),
  }
  return privateJson(c, payload)
})

photoMonth.get('/archive', async (c) => {
  const viewer = c.get('user').sub
  return privateJson(c, { archive: await archiveItems(c.get('db'), viewer) })
})

photoMonth.get('/me/stats', async (c) => {
  const db = c.get('db')
  const sub = c.get('user').sub
  const totals = await memberTotals(db, sub)
  const winning =
    (
      await db
        .prepare(
          `SELECT c.month_key, e.id, ${ENTRY_COLUMNS} FROM photo_contests c
           JOIN photo_contest_entries e ON e.id = c.winner_entry_id
           LEFT JOIN hikers h ON h.sub = e.submitter_sub
           WHERE e.submitter_sub = ? ORDER BY c.month_key DESC LIMIT 12`,
        )
        .bind(sub)
        .all<Record<string, unknown>>()
    ).results ?? []
  return privateJson(c, {
    totals,
    wins: winning.map((row) => ({
      monthKey: String(row.month_key),
      monthLabel: monthLabel(String(row.month_key)),
      title: (row.title as string | null) ?? 'Untitled photograph',
      src: entrySrc(row),
    })),
  })
})

/** Serves one uploaded entry. Members only, like the rest of this competition. */
photoMonth.get('/file/:id', async (c) => {
  const db = c.get('db')
  const entryId = c.req.param('id')
  const row = await db
    .prepare(`SELECT object_key, status, submitter_sub FROM photo_contest_entries WHERE id = ?`)
    .bind(entryId)
    .first<{ object_key: string | null; status: string; submitter_sub: string }>()
  if (!row?.object_key) return c.json({ error: 'Not found.' }, 404)
  if (row.status !== 'approved' && row.submitter_sub !== c.get('user').sub && !isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'Not found.' }, 404)
  }
  if (!c.env.FILES) return c.json({ error: 'Not found.' }, 404)
  const object = await c.env.FILES.get(row.object_key)
  if (!object) return c.json({ error: 'Not found.' }, 404)
  const headers = new Headers()
  if (object.httpMetadata?.contentType) headers.set('Content-Type', object.httpMetadata.contentType)
  headers.set('Cache-Control', 'private, max-age=86400')
  return new Response(object.body, { headers })
})

/* -------------------------------------------------------------------------- */
/* Submitting                                                                  */
/* -------------------------------------------------------------------------- */

const jsonOk = (c: Context<AppContext>, body: Record<string, unknown>, status = 200) => c.json(body, status as 200)

function sameOrigin(c: Context<AppContext>): boolean {
  return isAllowedOriginRequest(c.req.raw, c.env)
}

/** Refuse a file whose first bytes do not match an accepted image format. */
async function looksLikeImage(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  if (head.length < 12) return false
  const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
  const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
  const webp =
    head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
    head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
  return jpeg || png || webp
}

photoMonth.post('/entry', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const contest = await ensureCurrentContest(db)
  if (!contest) return c.json({ error: 'not_found', message: 'No competition is running.' }, 404)
  const phase = photoPhase(contest as never)
  if (phase !== 'submissions') {
    return c.json({ error: 'closed', message: 'Submissions are not open for this month.' }, 409)
  }
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Photo uploads need file storage.' }, 503)

  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size < 1) return c.json({ error: 'Choose a photograph to submit.' }, 400)
  const maxBytes = Number(contest.max_bytes ?? PHOTO_MAX_BYTES_DEFAULT)
  if (!PHOTO_ACCEPTED_TYPES.includes(file.type.toLowerCase())) {
    return c.json({ error: 'Use a JPG, PNG or WebP photograph.' }, 400)
  }
  if (file.size > maxBytes) {
    return c.json({ error: `That photograph is larger than ${Math.round(maxBytes / 1_048_576)} MB.` }, 400)
  }
  if (!(await looksLikeImage(file))) {
    return c.json({ error: 'That file is not a valid photograph.' }, 400)
  }

  const text = (key: string, max: number) => {
    const value = form.get(key)
    return typeof value === 'string' ? value.trim().slice(0, max) || null : null
  }
  const title = text('title', 120)
  if (!title) return c.json({ error: 'Give the photograph a title.' }, 400)
  const categoryRaw = text('category', 60)
  const category = categoryRaw && (PHOTO_CATEGORIES as readonly string[]).includes(categoryRaw) ? categoryRaw : null
  if (!category) return c.json({ error: 'Choose a photography category.' }, 400)
  if (form.get('ownWork') !== 'true') return c.json({ error: 'Confirm the photograph is your own work, or that you have permission to submit it.' }, 400)
  if (form.get('rulesAccepted') !== 'true') return c.json({ error: 'Agree to the competition rules to submit.' }, 400)
  const juniorPermission = form.get('juniorPermission') === 'true'

  // A Junior Hiker needs the parent's general consent on record, and a
  // photograph with an identifiable junior needs that guardian's permission.
  const junior = await loadFreshJunior(db, user.sub)
  const viewerIsJunior = junior ? isUnder18(junior.date_of_birth as string | null) : false
  if (viewerIsJunior && !(await hasSignedJuniorConsent(db, user.sub))) {
    return c.json({ error: 'junior_blocked', message: 'A parent or guardian must give consent before a Junior Hiker can enter photographs.' }, 403)
  }
  if (viewerIsJunior && !juniorPermission) {
    return c.json({ error: 'junior_blocked', message: 'A parent or guardian must confirm permission for this photograph.' }, 403)
  }

  const used = await db
    .prepare(`SELECT COUNT(*) AS n FROM photo_contest_entries WHERE contest_id = ? AND submitter_sub = ? AND status <> 'withdrawn'`)
    .bind(String(contest.id), user.sub)
    .first<{ n: number }>()
  const maxEntries = Number(contest.max_entries ?? PHOTO_MAX_ENTRIES_DEFAULT)
  if (Number(used?.n ?? 0) >= maxEntries) {
    return c.json({ error: 'limit', message: `You can submit ${maxEntries} photographs this month.` }, 409)
  }

  const entryId = id()
  const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
  const key = `photo-month/${String(contest.id)}/${entryId}.${extension}`
  const body = await readImageUpload(file)
  await bucket.put(key, body, { httpMetadata: { contentType: file.type } })

  const tripId = text('tripId', 120)
  await db
    .prepare(
      `INSERT INTO photo_contest_entries (id, contest_id, achievement_id, media_id, submitter_sub, caption, status, created_at,
         title, description, category, location, trip_id, object_key, content_type, file_size, own_work, rules_accepted, junior_permission)
       VALUES (?, ?, '', ?, ?, ?, 'submitted', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`,
    )
    .bind(
      entryId,
      String(contest.id),
      `upload:${entryId}`,
      user.sub,
      title,
      now(),
      title,
      text('description', 600),
      category,
      text('location', 160),
      tripId,
      key,
      file.type,
      file.size,
      juniorPermission ? 1 : 0,
    )
    .run()

  await createNotification(db, {
    recipientSub: user.sub,
    recipientRole: 'member',
    type: 'photo_entry_received',
    title: 'Photograph received',
    body: `"${title}" is in the ${monthLabel(String(contest.month_key))} Photo of the Month. It appears in the gallery once an admin approves it.`,
    link: '/photo-of-month',
  }).catch(() => undefined)
  await recordAudit(db, { actor: user, action: 'photo.entry_submitted', targetType: 'photo_entry', targetId: entryId, targetLabel: title, details: { contestId: String(contest.id) } })
  return jsonOk(c, { ok: true, entryId }, 201)
})

/** Edit or withdraw before the deadline. An edit goes back to moderation. */
photoMonth.patch('/entry/:id', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const entryId = c.req.param('id')
  const entry = await db
    .prepare(`SELECT e.id, e.contest_id, e.submitter_sub, e.status, c.submission_deadline, c.month_key FROM photo_contest_entries e JOIN photo_contests c ON c.id = e.contest_id WHERE e.id = ?`)
    .bind(entryId)
    .first<{ id: string; contest_id: string; submitter_sub: string; status: string; submission_deadline: number; month_key: string }>()
  if (!entry) return c.json({ error: 'Not found.' }, 404)
  if (entry.submitter_sub !== user.sub) return c.json({ error: 'forbidden' }, 403)
  if (Date.now() > Number(entry.submission_deadline)) {
    return c.json({ error: 'closed', message: 'The submission deadline has passed.' }, 409)
  }
  if (entry.status === 'disqualified') return c.json({ error: 'A disqualified photograph cannot be changed.' }, 409)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const str = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) || null : null)
  const title = str(body.title, 120)
  if (!title) return c.json({ error: 'Give the photograph a title.' }, 400)
  const category = str(body.category, 60)
  if (!category || !(PHOTO_CATEGORIES as readonly string[]).includes(category)) {
    return c.json({ error: 'Choose a photography category.' }, 400)
  }
  await db
    .prepare(
      `UPDATE photo_contest_entries SET title = ?, caption = ?, description = ?, category = ?, location = ?,
         status = 'submitted', rejection_reason = NULL, moderated_by = NULL, moderated_at = NULL
       WHERE id = ?`,
    )
    .bind(title, title, str(body.description, 600), category, str(body.location, 160), entryId)
    .run()
  await recordAudit(db, { actor: user, action: 'photo.entry_edited', targetType: 'photo_entry', targetId: entryId, targetLabel: title })
  return jsonOk(c, { ok: true })
})

photoMonth.delete('/entry/:id', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const entryId = c.req.param('id')
  const entry = await db
    .prepare(`SELECT e.submitter_sub, e.status, c.submission_deadline FROM photo_contest_entries e JOIN photo_contests c ON c.id = e.contest_id WHERE e.id = ?`)
    .bind(entryId)
    .first<{ submitter_sub: string; status: string; submission_deadline: number }>()
  if (!entry) return c.json({ error: 'Not found.' }, 404)
  if (entry.submitter_sub !== user.sub) return c.json({ error: 'forbidden' }, 403)
  if (Date.now() > Number(entry.submission_deadline)) {
    return c.json({ error: 'closed', message: 'The submission deadline has passed, so a photograph cannot be withdrawn. Ask an admin.' }, 409)
  }
  // Withdrawal keeps the row and the file so the vote history stays honest;
  // the entry simply stops appearing and stops counting.
  await db.prepare(`UPDATE photo_contest_entries SET status = 'withdrawn', withdrawn_at = ? WHERE id = ?`).bind(now(), entryId).run()
  await recordAudit(db, { actor: user, action: 'photo.entry_withdrawn', targetType: 'photo_entry', targetId: entryId })
  return jsonOk(c, { ok: true })
})

/* -------------------------------------------------------------------------- */
/* Voting                                                                      */
/* -------------------------------------------------------------------------- */

photoMonth.post('/vote', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const entryId = typeof body.entryId === 'string' ? body.entryId : ''
  if (!entryId) return c.json({ error: 'Choose a photograph.' }, 400)

  const entry = await db
    .prepare(`SELECT e.id, e.contest_id, e.submitter_sub, e.status FROM photo_contest_entries e WHERE e.id = ?`)
    .bind(entryId)
    .first<{ id: string; contest_id: string; submitter_sub: string; status: string }>()
  if (!entry) return c.json({ error: 'not_found', message: 'That photograph is not in a competition.' }, 404)
  const contest = await db.prepare(`SELECT * FROM photo_contests WHERE id = ?`).bind(entry.contest_id).first<Record<string, unknown>>()
  if (!contest) return c.json({ error: 'not_found' }, 404)
  if (photoPhase(contest as never) !== 'voting') {
    return c.json({ error: 'closed', message: 'Voting is not open right now.' }, 409)
  }
  if (entry.status !== 'approved') {
    return c.json({ error: 'not_eligible', message: 'That photograph is not eligible for votes.' }, 409)
  }
  if (entry.submitter_sub === user.sub) {
    return c.json({ error: 'own_entry', message: 'You cannot vote for your own photograph.' }, 403)
  }

  const allowChange = Number(contest.allow_vote_change ?? 1) === 1
  const existing = await db
    .prepare(`SELECT entry_id, changes FROM photo_contest_votes WHERE contest_id = ? AND voter_sub = ?`)
    .bind(entry.contest_id, user.sub)
    .first<{ entry_id: string; changes: number }>()
  if (existing?.entry_id === entryId) {
    // A repeated click or a refresh must not count twice.
    return jsonOk(c, { ok: true, unchanged: true, entryId })
  }
  if (existing && !allowChange) {
    return c.json({ error: 'vote_locked', message: 'You already voted this month, and vote changes are closed.' }, 409)
  }

  if (existing) {
    await db.prepare(`DELETE FROM photo_contest_votes WHERE contest_id = ? AND voter_sub = ?`).bind(entry.contest_id, user.sub).run()
  }
  try {
    await db
      .prepare(
        `INSERT INTO photo_contest_votes (entry_id, voter_sub, created_at, contest_id, updated_at, changes)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(entryId, user.sub, now(), entry.contest_id, now(), existing ? Number(existing.changes ?? 0) + 1 : 0)
      .run()
  } catch {
    // The unique ballot index lost the race: the one vote already exists.
    return c.json({ error: 'already_voted', message: 'Your vote is already recorded.' }, 409)
  }
  await recordAudit(db, {
    actor: user,
    action: existing ? 'photo.vote_changed' : 'photo.vote_cast',
    targetType: 'photo_entry',
    targetId: entryId,
    details: { contestId: entry.contest_id, from: existing?.entry_id ?? null },
  })
  return jsonOk(c, { ok: true, entryId })
})

/* -------------------------------------------------------------------------- */
/* Administration                                                              */
/* -------------------------------------------------------------------------- */

async function adminGuard(c: Context<AppContext>): Promise<Response | null> {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only an administrator can manage Photo of the Month.' }, 403)
  }
  if (!sameOrigin(c)) return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  return null
}

const cuid = () => id()

photoMonth.post('/admin/contests', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const monthKey = typeof body.monthKey === 'string' && /^\d{4}-\d{2}$/.test(body.monthKey) ? body.monthKey : ''
  if (!monthKey) return c.json({ error: 'Choose the month and year.' }, 400)
  const existing = await db.prepare(`SELECT id FROM photo_contests WHERE month_key = ?`).bind(monthKey).first<{ id: string }>()
  if (existing) return c.json({ error: 'duplicate', message: 'A competition already exists for that month.' }, 409)
  const [year, month] = monthKey.split('-').map(Number)
  const start = Number(body.submissionOpensAt ?? Date.UTC(year, month - 1, 1))
  const submissionsEnd = Number(body.submissionDeadline ?? Date.UTC(year, month, 1) - 3 * 86_400_000)
  const votingStart = Number(body.votingOpensAt ?? submissionsEnd)
  const votingEnd = Number(body.votingDeadline ?? Date.UTC(year, month, 1) - 1)
  if (!(submissionsEnd > start)) return c.json({ error: 'Submissions must close after they open.' }, 400)
  if (!(votingEnd >= votingStart)) return c.json({ error: 'Voting must close after it opens.' }, 400)
  const contestId = cuid()
  await db
    .prepare(
      `INSERT INTO photo_contests (id, month_key, title, submission_deadline, voting_deadline, status, created_by, created_at,
         description, submission_opens_at, voting_opens_at, max_entries, max_bytes, show_votes, allow_vote_change, tie_rule,
         featured_on_home, updated_at)
       VALUES (?, ?, ?, ?, ?, 'upcoming', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      contestId,
      monthKey,
      typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 160) : `Photo of the Month — ${monthLabel(monthKey)}`,
      submissionsEnd,
      votingEnd,
      user.sub,
      now(),
      typeof body.description === 'string' ? body.description.trim().slice(0, 1000) || null : null,
      start,
      votingStart,
      Math.min(Math.max(Number(body.maxEntries ?? PHOTO_MAX_ENTRIES_DEFAULT) || 3, 1), 20),
      Math.min(Math.max(Number(body.maxBytes ?? PHOTO_MAX_BYTES_DEFAULT) || PHOTO_MAX_BYTES_DEFAULT, 1_048_576), 25 * 1_048_576),
      body.showVotes === true ? 1 : 0,
      body.allowVoteChange === false ? 0 : 1,
      body.tieRule === 'manual' ? 'manual' : 'earliest',
      body.featuredOnHome === false ? 0 : 1,
      now(),
    )
    .run()
  await recordAudit(db, { actor: user, action: 'photo.contest_created', targetType: 'photo_contest', targetId: contestId, targetLabel: monthKey })
  return jsonOk(c, { ok: true, id: contestId }, 201)
})

photoMonth.patch('/admin/contests/:id', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const contestId = c.req.param('id')
  const contest = await db.prepare(`SELECT * FROM photo_contests WHERE id = ?`).bind(contestId).first<Record<string, unknown>>()
  if (!contest) return c.json({ error: 'Not found.' }, 404)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const number = (value: unknown, fallback: number) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  }
  const statusRaw = typeof body.status === 'string' ? body.status : String(contest.status)
  const allowedStatuses = ['upcoming', 'open', 'closed', 'announced', 'archived']
  if (!allowedStatuses.includes(statusRaw)) return c.json({ error: 'Unknown competition status.' }, 400)
  const submissionDeadline = number(body.submissionDeadline, Number(contest.submission_deadline))
  const votingDeadline = number(body.votingDeadline, Number(contest.voting_deadline))
  if (votingDeadline < submissionDeadline) {
    return c.json({ error: 'Voting must close after submissions close.' }, 400)
  }
  await db
    .prepare(
      `UPDATE photo_contests SET title = ?, description = ?, submission_opens_at = ?, submission_deadline = ?,
         voting_opens_at = ?, voting_deadline = ?, status = ?, max_entries = ?, max_bytes = ?, show_votes = ?,
         allow_vote_change = ?, tie_rule = ?, featured_on_home = ?, archived_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 160) : contest.title,
      body.description === undefined ? contest.description ?? null : typeof body.description === 'string' ? body.description.trim().slice(0, 1000) || null : null,
      number(body.submissionOpensAt, Number(contest.submission_opens_at ?? 0)),
      submissionDeadline,
      number(body.votingOpensAt, Number(contest.voting_opens_at ?? submissionDeadline)),
      votingDeadline,
      statusRaw,
      Math.min(Math.max(Number(body.maxEntries ?? contest.max_entries ?? 3), 1), 20),
      Math.min(Math.max(Number(body.maxBytes ?? contest.max_bytes ?? PHOTO_MAX_BYTES_DEFAULT), 1_048_576), 25 * 1_048_576),
      body.showVotes === undefined ? Number(contest.show_votes ?? 0) : body.showVotes === true ? 1 : 0,
      body.allowVoteChange === undefined ? Number(contest.allow_vote_change ?? 1) : body.allowVoteChange === false ? 0 : 1,
      typeof body.tieRule === 'string' ? (body.tieRule === 'manual' ? 'manual' : 'earliest') : String(contest.tie_rule ?? 'earliest'),
      body.featuredOnHome === undefined ? Number(contest.featured_on_home ?? 1) : body.featuredOnHome === false ? 0 : 1,
      statusRaw === 'archived' ? now() : contest.archived_at ?? null,
      now(),
      contestId,
    )
    .run()
  await recordAudit(db, { actor: user, action: 'photo.contest_updated', targetType: 'photo_contest', targetId: contestId, details: { status: statusRaw } })
  return jsonOk(c, { ok: true })
})

photoMonth.post('/admin/entries/:id/moderate', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const entryId = c.req.param('id')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const action = String(body.action ?? '')
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) || null : null
  const entry = await db
    .prepare(`SELECT e.id, e.submitter_sub, e.title, e.contest_id, c.month_key FROM photo_contest_entries e JOIN photo_contests c ON c.id = e.contest_id WHERE e.id = ?`)
    .bind(entryId)
    .first<{ id: string; submitter_sub: string; title: string | null; contest_id: string; month_key: string }>()
  if (!entry) return c.json({ error: 'Not found.' }, 404)
  const map: Record<string, PhotoEntryStatus> = {
    approve: 'approved',
    reject: 'rejected',
    hide: 'hidden',
    remove: 'withdrawn',
    disqualify: 'disqualified',
  }
  const status = map[action]
  if (!status) return c.json({ error: 'Choose approve, reject, hide, remove or disqualify.' }, 400)
  if ((action === 'reject' || action === 'disqualify') && !reason) {
    return c.json({ error: 'Give a reason, so the member is told why.' }, 400)
  }
  await db
    .prepare(
      `UPDATE photo_contest_entries SET status = ?, rejection_reason = ?, moderated_by = ?, moderated_at = ?,
         disqualified_reason = CASE WHEN ? = 'disqualified' THEN ? ELSE disqualified_reason END,
         withdrawn_at = CASE WHEN ? = 'withdrawn' THEN ? ELSE withdrawn_at END
       WHERE id = ?`,
    )
    .bind(status, reason, user.sub, now(), status, reason, status, now(), entryId)
    .run()
  // A photograph that leaves the contest also loses its votes, so a hidden or
  // disqualified entry cannot influence the result.
  if (status !== 'approved') {
    await db.prepare(`DELETE FROM photo_contest_votes WHERE entry_id = ?`).bind(entryId).run()
  }
  await createNotification(db, {
    recipientSub: entry.submitter_sub,
    recipientRole: 'member',
    type: status === 'approved' ? 'photo_entry_approved' : 'photo_entry_rejected',
    title: status === 'approved' ? 'Your photograph is in the gallery' : 'Your photograph was not accepted',
    body:
      status === 'approved'
        ? `"${entry.title ?? 'Your photograph'}" was approved for ${monthLabel(entry.month_key)}.`
        : `"${entry.title ?? 'Your photograph'}" was not accepted this month.${reason ? ` Reason: ${reason}` : ''}`,
    link: '/photo-of-month',
  }).catch(() => undefined)
  await recordAudit(db, { actor: user, action: `photo.entry_${status}`, targetType: 'photo_entry', targetId: entryId, targetLabel: entry.title, details: { reason } })
  return jsonOk(c, { ok: true, status })
})

/** Voting statistics and the signals an admin checks before confirming results. */
photoMonth.get('/admin/contests/:id/summary', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const contestId = c.req.param('id')
  const contest = await db.prepare(`SELECT * FROM photo_contests WHERE id = ?`).bind(contestId).first<Record<string, unknown>>()
  if (!contest) return c.json({ error: 'Not found.' }, 404)
  const ranking =
    (
      await db
        .prepare(
          `SELECT e.id, e.title, e.status, e.submitter_sub, h.name AS submitter_name,
                  (SELECT COUNT(*) FROM photo_contest_votes v WHERE v.entry_id = e.id) AS votes
           FROM photo_contest_entries e LEFT JOIN hikers h ON h.sub = e.submitter_sub
           WHERE e.contest_id = ? ORDER BY votes DESC, e.created_at ASC`,
        )
        .bind(contestId)
        .all<Record<string, unknown>>()
    ).results ?? []
  const ballots = await db
    .prepare(
      `SELECT voter_sub, COUNT(*) AS ballots, MAX(changes) AS changes
       FROM photo_contest_votes WHERE contest_id = ? GROUP BY voter_sub ORDER BY changes DESC LIMIT 20`,
    )
    .bind(contestId)
    .all<{ voter_sub: string; ballots: number; changes: number }>()
  return privateJson(c, {
    contest: {
      id: String(contest.id),
      monthKey: String(contest.month_key),
      phase: photoPhase(contest as never),
      tieRule: String(contest.tie_rule ?? 'earliest'),
      resultsConfirmedAt: contest.results_confirmed_at == null ? null : Number(contest.results_confirmed_at),
      winnerEntryId: contest.winner_entry_id ?? null,
      runnerUpEntryId: contest.runner_up_entry_id ?? null,
      thirdEntryId: contest.third_entry_id ?? null,
    },
    ranking: ranking.map((row) => ({
      id: String(row.id),
      title: (row.title as string | null) ?? 'Untitled photograph',
      status: String(row.status ?? ''),
      submitterName: (row.submitter_name as string | null) ?? 'A member',
      votes: Number(row.votes ?? 0),
    })),
    suspicious: (ballots.results ?? []).filter((row) => Number(row.changes) >= 3),
  })
})

/** Compute and confirm the results. Ties are surfaced, never guessed. */
photoMonth.post('/admin/contests/:id/results', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const contestId = c.req.param('id')
  const contest = await db.prepare(`SELECT * FROM photo_contests WHERE id = ?`).bind(contestId).first<Record<string, unknown>>()
  if (!contest) return c.json({ error: 'Not found.' }, 404)
  const phase = photoPhase(contest as never)
  if (phase === 'submissions' || phase === 'voting' || phase === 'upcoming') {
    return c.json({ error: 'voting_open', message: 'Wait until voting has closed before confirming the results.' }, 409)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const ranking =
    (
      await db
        .prepare(
          `SELECT e.id, e.title, e.submitter_sub, e.created_at,
                  (SELECT COUNT(*) FROM photo_contest_votes v WHERE v.entry_id = e.id) AS votes
           FROM photo_contest_entries e
           WHERE e.contest_id = ? AND e.status = 'approved'
           ORDER BY votes DESC, e.created_at ASC`,
        )
        .bind(contestId)
        .all<{ id: string; title: string | null; submitter_sub: string; created_at: number; votes: number }>()
    ).results ?? []
  if (ranking.length === 0) return c.json({ error: 'no_entries', message: 'No approved photograph can win this month.' }, 409)

  const votesOf = (row: { votes: number } | undefined) => Number(row?.votes ?? 0)
  const chosen: string[] = []
  const manualWinner = typeof body.winnerEntryId === 'string' ? body.winnerEntryId : ''
  if (ranking.length > 1 && votesOf(ranking[0]) === votesOf(ranking[1])) {
    const tieRule = String(contest.tie_rule ?? 'earliest')
    if (tieRule !== 'earliest' && !manualWinner) {
      return c.json(
        {
          error: 'tie',
          message: 'The top photographs have the same number of votes. Choose the winner explicitly.',
          tied: ranking.filter((row) => votesOf(row) === votesOf(ranking[0])).map((row) => ({ id: row.id, title: row.title, votes: votesOf(row) })),
        },
        409,
      )
    }
  }
  if (manualWinner) {
    const found = ranking.find((row) => row.id === manualWinner)
    if (!found) return c.json({ error: 'That photograph is not an approved entry of this month.' }, 400)
    chosen.push(found.id)
  } else {
    chosen.push(ranking[0].id)
  }
  const rest = ranking.filter((row) => row.id !== chosen[0])
  if (rest[0]) chosen.push(rest[0].id)
  if (rest[1]) chosen.push(rest[1].id)

  const t = now()
  await db
    .prepare(
      `UPDATE photo_contests SET winner_entry_id = ?, runner_up_entry_id = ?, third_entry_id = ?,
         results_confirmed_at = ?, results_confirmed_by = ?, status = 'announced', updated_at = ? WHERE id = ?`,
    )
    .bind(chosen[0] ?? null, chosen[1] ?? null, chosen[2] ?? null, t, user.sub, t, contestId)
    .run()

  const notifyFor = [chosen[0], chosen[1], chosen[2]]
  const labels = ['Photo of the Month winner', 'Runner-up', 'Third place']
  for (let index = 0; index < notifyFor.length; index++) {
    const entryId = notifyFor[index]
    if (!entryId) continue
    const entry = ranking.find((row) => row.id === entryId)
    if (!entry) continue
    await createNotification(db, {
      recipientSub: entry.submitter_sub,
      recipientRole: 'member',
      type: 'photo_result',
      title: `You are ${labels[index]} for ${monthLabel(String(contest.month_key))}`,
      body: `"${entry.title ?? 'Your photograph'}" finished with ${votesOf(entry)} vote${votesOf(entry) === 1 ? '' : 's'}.`,
      link: '/photo-of-month',
    }).catch(() => undefined)
  }
  await recordAudit(db, {
    actor: user,
    action: 'photo.results_confirmed',
    targetType: 'photo_contest',
    targetId: contestId,
    targetLabel: String(contest.month_key),
    details: { winner: chosen[0] ?? null, runnerUp: chosen[1] ?? null, third: chosen[2] ?? null, manual: Boolean(manualWinner) },
  })
  return jsonOk(c, { ok: true, winner: chosen[0] ?? null, runnerUp: chosen[1] ?? null, third: chosen[2] ?? null })
})

/** Admin: send one competition notification to every registered member. */
photoMonth.post('/admin/contests/:id/announce', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const contestId = c.req.param('id')
  const contest = await db.prepare(`SELECT * FROM photo_contests WHERE id = ?`).bind(contestId).first<Record<string, unknown>>()
  if (!contest) return c.json({ error: 'Not found.' }, 404)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const kind = String(body.kind ?? '')
  const month = monthLabel(String(contest.month_key))
  const texts: Record<string, { title: string; body: string }> = {
    open: { title: `${month} Photo of the Month is open`, body: 'Submit your best photograph from a hike.' },
    reminder: { title: `${month} submissions close soon`, body: 'Send your photograph before the deadline.' },
    voting: { title: `Voting is open for ${month}`, body: 'Pick your favourite photograph in the gallery.' },
    voting_reminder: { title: `Last days to vote for ${month}`, body: 'The poll closes soon.' },
    winner: { title: `${month} Photo of the Month winner`, body: 'See the winning photograph in the gallery.' },
  }
  const text = texts[kind]
  if (!text) return c.json({ error: 'Unknown announcement.' }, 400)
  const members = await db.prepare(`SELECT sub FROM hikers WHERE registration_complete = 1 LIMIT 2000`).all<{ sub: string }>()
  let sent = 0
  for (const row of members.results ?? []) {
    await createNotification(db, {
      recipientSub: row.sub,
      recipientRole: 'member',
      type: `photo_${kind}`,
      title: text.title,
      body: text.body,
      link: '/photo-of-month',
    }).catch(() => undefined)
    sent++
  }
  await recordAudit(db, { actor: user, action: 'photo.announcement', targetType: 'photo_contest', targetId: contestId, details: { kind, sent } })
  return jsonOk(c, { ok: true, sent })
})

/** The homepage card: only a contest the admin has made visible. */
photoMonth.get('/home', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const contest = await latestContest(db)
  if (!contest || Number(contest.featured_on_home ?? 1) !== 1) return privateJson(c, { card: null })
  const payload = await contestPayload(db, contest, viewer)
  return privateJson(c, {
    card: {
      phase: payload.phase,
      monthKey: payload.monthKey,
      monthLabel: payload.monthLabel,
      title: payload.title,
      submissionDeadline: payload.submissionDeadline,
      votingDeadline: payload.votingDeadline,
      winner: payload.results.winner,
    },
  })
})
