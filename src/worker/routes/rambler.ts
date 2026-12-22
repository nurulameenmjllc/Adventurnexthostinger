import { Hono, type Context } from 'hono'

import { isAdminUser, isMasterAdmin, masterGuard } from '../admin'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { id, now } from '../db'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'
import { createNotification } from '../notifications-helper'
import { storyPrefs } from '../stories'
import { formatIsoDmy } from '../../shared/date'
import { isJuniorForDisplay } from '../../shared/junior'

/**
 * RAMBLER – The Annual Mountain Expedition.
 *
 * Editions are permanent records. Only organiser-entered, published fields are
 * shown; anything missing stays NULL and reads as "Not yet announced" /
 * "Not recorded" on the page. Finishers come only from authorised verification
 * (rambler_finishers) — never from attendance or registration — and every
 * finisher write is audited. Only the Master Admin can create an edition.
 * Edition edits, announcements, organisers, photos and finisher verification
 * require the Master Admin or an admin linked as organiser of that one
 * edition; revoke is Master-only. Reads are for
 * signed-in members, and unpublished editions are visible only to admins.
 *
 * An under-18 finisher never appears on a public list, count or history,
 * even with sharing on: the public reads require an adult date of birth
 * and no active junior status. Bad or missing dates fail closed in SQL.
 * The junior's own read and the organiser audit list still keep the record.
 */

export const rambler = new Hono<AppContext>()

export const REGISTRATION_STATUSES = [
  'not_announced',
  'coming_soon',
  'open',
  'closed',
  'full',
  'completed',
  'cancelled',
] as const
type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number]

const IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']

const ACTIVE_JUNIOR_SQL = `(h.junior_status IN ('pending_parent_approval','pending_verification','approved','rejected','consent_withdrawn','suspended','admin_override'))`
const VALID_ADULT_DOB_SQL = `(date(h.date_of_birth) IS NOT NULL AND date(h.date_of_birth) = h.date_of_birth AND date(h.date_of_birth, '+18 years') <= date('now'))`
/** Adult-only public RAMBLER reads, matching isJuniorForDisplay in
 *  src/shared/junior.ts. Public when: status is 'adult', or a valid adult
 *  date of birth proves 18+, or there is no active junior status and the
 *  date of birth does not prove under-18. An active junior status with a
 *  bad, missing or under-18 date stays hidden. */
const ADULT_PUBLIC_SQL = `(h.junior_status = 'adult' OR ((h.junior_status IS NULL OR NOT ${ACTIVE_JUNIOR_SQL}) AND NOT (date(h.date_of_birth) IS NOT NULL AND date(h.date_of_birth) = h.date_of_birth AND date(h.date_of_birth, '+18 years') > date('now'))) OR (${ACTIVE_JUNIOR_SQL} AND ${VALID_ADULT_DOB_SQL}))`

type EditionRow = {
  id: string
  year: number
  name: string
  edition_at: number | null
  timezone: string | null
  location: string | null
  meeting_point: string | null
  description: string | null
  route_name: string | null
  route_url: string | null
  trail_id: string | null
  trip_id: string | null
  distance_km: number | null
  elevation_m: number | null
  duration_min: number | null
  expected_duration_text: string | null
  difficulty: string | null
  required_equipment: string | null
  eligibility: string | null
  safety_instructions: string | null
  registration_status: string
  registration_url: string | null
  report_text: string | null
  published: number
  archived: number
  created_at: number
  updated_at: number
}

const text = (v: unknown, max = 4000): string | null => {
  if (typeof v !== 'string') return null
  const s = v.replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}
const longText = (v: unknown, max = 12000): string | null => {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return s ? s.slice(0, max) : null
}
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}
const intOrNull = (v: unknown): number | null => {
  const n = numOrNull(v)
  return n === null ? null : Math.round(n)
}
const bool = (v: unknown) => v === true || v === 1 || v === '1'

function isUrl(v: string | null): boolean {
  if (!v) return false
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

async function canManage(c: Context<AppContext>, editionId?: string): Promise<boolean> {
  if (isMasterAdmin(c.env, c.get('user'))) return true
  if (!isAdminUser(c.env, c.get('user'))) return false
  try {
    const row = editionId
      ? await c
          .get('db')
          .prepare(`SELECT 1 AS ok FROM rambler_organisers WHERE edition_id = ? AND hiker_sub = ? LIMIT 1`)
          .bind(editionId, c.get('user').sub)
          .first<{ ok: number }>()
      : await c
          .get('db')
          .prepare(`SELECT 1 AS ok FROM rambler_organisers WHERE hiker_sub = ? LIMIT 1`)
          .bind(c.get('user').sub)
          .first<{ ok: number }>()
    return !!row?.ok
  } catch {
    return false
  }
}

async function manageGuard(c: Context<AppContext>, editionId?: string): Promise<Response | null> {
  if (await canManage(c, editionId)) return null
  return c.json({ error: 'forbidden', message: 'Only the Master Admin or an authorised RAMBLER organiser can manage RAMBLER.' }, 403)
}

async function editionById(db: D1Database, editionId: string): Promise<EditionRow | null> {
  return db.prepare(`SELECT * FROM rambler_editions WHERE id = ?`).bind(editionId).first<EditionRow>()
}

/** True when the route param is a 4-digit legacy year (1900-2200). */
function isYearParam(param: string): boolean {
  const n = Number(param)
  return Number.isInteger(n) && n >= 1900 && n <= 2200
}

/** Resolve an edition from either a legacy year or an edition id. */
async function editionByParam(db: D1Database, param: string): Promise<EditionRow | null> {
  if (isYearParam(param)) {
    const year = Number(param)
    return db.prepare(`SELECT * FROM rambler_editions WHERE year = ? ORDER BY created_at DESC LIMIT 1`).bind(year).first<EditionRow>()
  }
  return editionById(db, param)
}

/** Count editions for a given year (used for 409 on legacy writes). */
async function countEditionsByYear(db: D1Database, year: number): Promise<number> {
  const row = await db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year = ?`).bind(year).first<{ c: number }>()
  return Number(row?.c ?? 0)
}

/** For legacy year params, return true if multiple editions exist. */
async function legacyYearConflict(db: D1Database, param: string): Promise<boolean> {
  if (!isYearParam(param)) return false
  return (await countEditionsByYear(db, Number(param))) > 1
}

function photoUrl(photoId: string): string {
  return `/api/rambler/photos/${encodeURIComponent(photoId)}`
}

type RamblerSyncPlan = {
  statements: D1PreparedStatement[]
  trailId: string | null
  tripId: string | null
}

/**
 * Plan the statements that keep a published edition linked to one normal hike.
 * This only reads; the caller runs the statements in one batch so the edition,
 * trail and hike are written together or rolled back together.
 */
async function planRamblerTripSync(db: D1Database, edition: EditionRow, organizerSub: string): Promise<RamblerSyncPlan> {
  const plan: RamblerSyncPlan = { statements: [], trailId: edition.trail_id, tripId: edition.trip_id }
  if (Number(edition.published) !== 1) return plan
  if (edition.edition_at == null) return plan

  const nowMs = now()

  let tripId = edition.trip_id
  let tripExists = false
  if (tripId) {
    const existing = await db.prepare(`SELECT id FROM trips WHERE id = ?`).bind(tripId).first<{ id: string }>()
    tripExists = !!existing
  }

  let trailId = edition.trail_id
  const trailInsert = (idValue: string) =>
    db
      .prepare(`INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(idValue, organizerSub, edition.name, text(edition.location, 200) ?? 'Hatta, Dubai', edition.distance_km ?? 0, edition.elevation_m ?? 0, edition.duration_min ?? 0, edition.difficulty ?? 'moderate', nowMs, nowMs)
  if (trailId) {
    const trailExists = await db.prepare(`SELECT id FROM trails WHERE id = ?`).bind(trailId).first<{ id: string }>()
    if (!trailExists) plan.statements.push(trailInsert(trailId))
  } else {
    trailId = id()
    plan.statements.push(trailInsert(trailId))
    plan.statements.push(db.prepare(`UPDATE rambler_editions SET trail_id = ? WHERE id = ?`).bind(trailId, edition.id))
  }

  const detailsParts: string[] = []
  if (edition.description) detailsParts.push(edition.description)
  if (edition.required_equipment) detailsParts.push(`Required equipment: ${edition.required_equipment}`)
  if (edition.eligibility) detailsParts.push(`Eligibility: ${edition.eligibility}`)
  if (edition.safety_instructions) detailsParts.push(`Safety: ${edition.safety_instructions}`)
  const details = detailsParts.length > 0 ? detailsParts.join('\n\n') : null

  const meetAt = edition.edition_at!
  const endsAt = edition.duration_min ? meetAt + edition.duration_min * 60_000 : meetAt

  if (tripExists && tripId) {
    plan.statements.push(
      db
        .prepare(`UPDATE trips SET title = ?, meet_at = ?, ends_at = ?, meeting_point = ?, details = ?, timezone = ?, trail_id = ?, updated_at = ? WHERE id = ?`)
        .bind(edition.name, meetAt, endsAt, edition.meeting_point, details, edition.timezone ?? 'Asia/Dubai', trailId, nowMs, tripId),
    )
  } else {
    const newTripId = id()
    tripId = newTripId
    plan.statements.push(
      db
        .prepare(`INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, meeting_point, pace, capacity, details, status, timezone, series_id, recurrence, provenance, created_at, updated_at) VALUES (?, ?, ?, ?, 'hike', ?, ?, ?, 'steady', ?, ?, 'open', ?, 'rambler', 'none', 'rambler', ?, ?)`)
        .bind(newTripId, trailId, organizerSub, edition.name, meetAt, endsAt, edition.meeting_point, null, details, edition.timezone ?? 'Asia/Dubai', nowMs, nowMs),
      db.prepare(`UPDATE rambler_editions SET trip_id = ? WHERE id = ?`).bind(newTripId, edition.id),
    )
  }
  plan.trailId = trailId
  plan.tripId = tripId
  return plan
}

async function syncRamblerTrip(db: D1Database, edition: EditionRow, organizerSub: string): Promise<void> {
  const plan = await planRamblerTripSync(db, edition, organizerSub)
  if (plan.statements.length > 0) await db.batch(plan.statements)
}

async function editionPayload(db: D1Database, row: EditionRow) {
  const [photos, organisers, announcements, finisherCount] = await Promise.all([
    db
      .prepare(`SELECT id, caption, is_banner, sort_order FROM rambler_photos WHERE edition_id = ? ORDER BY is_banner DESC, sort_order ASC, created_at ASC`)
      .bind(row.id)
      .all<{ id: string; caption: string | null; is_banner: number; sort_order: number }>(),
    db
      .prepare(`SELECT id, hiker_sub, display_name, role FROM rambler_organisers WHERE edition_id = ? ORDER BY sort_order ASC, created_at ASC`)
      .bind(row.id)
      .all<{ id: string; hiker_sub: string | null; display_name: string; role: string }>(),
    db
      .prepare(`SELECT id, title, body, published_at FROM rambler_announcements WHERE edition_id = ? ORDER BY published_at DESC`)
      .bind(row.id)
      .all<{ id: string; title: string; body: string; published_at: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM rambler_finishers f JOIN hikers h ON h.sub = f.hiker_sub
         WHERE f.edition_id = ? AND f.revoked_at IS NULL AND ${ADULT_PUBLIC_SQL}`,
      )
      .bind(row.id)
      .first<{ c: number }>(),
  ])
  const photoList = (photos.results ?? []).map((p) => ({
    id: p.id,
    src: photoUrl(p.id),
    caption: p.caption,
    isBanner: Number(p.is_banner) === 1,
  }))
  return {
    id: row.id,
    year: row.year,
    name: row.name,
    editionAt: row.edition_at,
    timezone: row.timezone,
    location: row.location,
    meetingPoint: row.meeting_point,
    description: row.description,
    routeName: row.route_name,
    routeUrl: row.route_url,
    trailId: row.trail_id,
    tripId: row.trip_id,
    distanceKm: row.distance_km,
    elevationM: row.elevation_m,
    durationMin: row.duration_min,
    expectedDurationText: row.expected_duration_text,
    difficulty: row.difficulty,
    requiredEquipment: row.required_equipment,
    eligibility: row.eligibility,
    safetyInstructions: row.safety_instructions,
    registrationStatus: row.registration_status,
    registrationUrl: row.registration_status === 'open' ? row.registration_url : null,
    reportText: row.report_text,
    published: Number(row.published) === 1,
    archived: Number(row.archived) === 1,
    bannerUrl: photoList.find((p) => p.isBanner)?.src ?? photoList[0]?.src ?? null,
    photos: photoList,
    organisers: (organisers.results ?? []).map((o) => ({ id: o.id, hikerSub: o.hiker_sub, displayName: o.display_name, role: o.role })),
    announcements: (announcements.results ?? []).map((a) => ({ id: a.id, title: a.title, body: a.body, publishedAt: a.published_at })),
    finisherCount: Number(finisherCount?.c ?? 0),
    updatedAt: row.updated_at,
  }
}

/** GET /api/rambler — landing payload: upcoming edition, archive, Hall of Fame summary. */
rambler.get('/', async (c) => {
  const db = c.get('db')
  const admin = isAdminUser(c.env, c.get('user'))
  const search = (c.req.query('q') ?? '').trim().toLowerCase()
  const statusFilter = c.req.query('status') ?? ''
  let sql = `SELECT * FROM rambler_editions WHERE (published = 1 OR ? = 1)`
  const binds: any[] = [admin ? 1 : 0]
  if (search) {
    sql += ` AND (LOWER(name) LIKE ? OR CAST(year AS TEXT) LIKE ? OR LOWER(COALESCE(location, '')) LIKE ?)`
    binds.push(String(search) + '%', String(search) + '%', String(search) + '%')
  }
  if (statusFilter && admin) {
    if (statusFilter === 'draft') { sql += ` AND published = 0 AND archived = 0` }
    else if (statusFilter === 'published') { sql += ` AND published = 1 AND archived = 0` }
    else if (statusFilter === 'completed') { sql += ` AND published = 1 AND archived = 0 AND registration_status = 'completed'` }
    else if (statusFilter === 'archived') { sql += ` AND archived = 1` }
  }
  sql += ` ORDER BY year DESC, created_at DESC`
  const rows = await db.prepare(sql).bind(...binds as any[]).all<EditionRow>()
  const editions = rows.results ?? []
  const nowMs = Date.now()
  const upcomingRow =
    editions.find((e) => e.edition_at != null && e.edition_at >= nowMs) ??
    [...editions].filter((e) => e.registration_status !== 'completed' && e.registration_status !== 'cancelled').sort((a, b) => a.year - b.year)[0] ??
    null
  const [upcoming, archive] = await Promise.all([
    upcomingRow ? editionPayload(db, upcomingRow) : Promise.resolve(null),
    Promise.all(editions.map((e) => editionPayload(db, e))),
  ])
  const fame = await db
    .prepare(
      `SELECT f.hiker_sub, h.name AS hiker_name, e.id AS edition_id, e.year, e.name AS edition_name, f.completed_on
       FROM rambler_finishers f
       JOIN rambler_editions e ON e.id = f.edition_id
       JOIN hikers h ON h.sub = f.hiker_sub
       WHERE f.revoked_at IS NULL AND e.published = 1 AND ${ADULT_PUBLIC_SQL}
       ORDER BY e.year DESC, f.completed_on ASC
       LIMIT 200`,
    )
    .all<{ hiker_sub: string; hiker_name: string; edition_id: string; year: number; edition_name: string; completed_on: string }>()
  return privateJson(c, {
    upcoming,
    editions: archive,
    hallOfFame: (fame.results ?? []).map((f) => ({
      sub: f.hiker_sub,
      name: f.hiker_name,
      editionId: f.edition_id,
      year: f.year,
      editionName: f.edition_name,
      completedOn: f.completed_on,
    })),
    canManage: await canManage(c),
    isMasterAdmin: isMasterAdmin(c.env, c.get('user')),
  })
})

/** GET /api/rambler/:year — one edition, with verified finishers. */
rambler.get('/:year', async (c) => {
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const admin = isAdminUser(c.env, c.get('user'))
  if (Number(row.published) !== 1 && !admin) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const payload = await editionPayload(db, row)
  const finishers = await db
    .prepare(
      `SELECT f.hiker_sub, h.name AS hiker_name, f.completed_on
       FROM rambler_finishers f JOIN hikers h ON h.sub = f.hiker_sub
       WHERE f.edition_id = ? AND f.revoked_at IS NULL AND ${ADULT_PUBLIC_SQL} ORDER BY f.completed_on ASC, h.name ASC`,
    )
    .bind(row.id)
    .all<{ hiker_sub: string; hiker_name: string; completed_on: string }>()
  return privateJson(c, {
    edition: payload,
    finishers: (finishers.results ?? []).map((f) => ({ sub: f.hiker_sub, name: f.hiker_name, completedOn: f.completed_on })),
    canManage: await canManage(c, row.id),
    isMasterAdmin: isMasterAdmin(c.env, c.get('user')),
  })
})

/** GET /api/rambler/photos/:id — serve an uploaded edition photo. */
rambler.get('/photos/:id', async (c) => {
  if (!c.env.FILES) return c.json({ error: 'Not found.' }, 404)
  const db = c.get('db')
  const row = await db
    .prepare(`SELECT object_key, edition_id FROM rambler_photos WHERE id = ?`)
    .bind(c.req.param('id'))
    .first<{ object_key: string; edition_id: string }>()
  if (!row) return c.json({ error: 'Not found.' }, 404)
  const edition = await editionById(db, row.edition_id)
  if (!edition || (Number(edition.published) !== 1 && !isAdminUser(c.env, c.get('user')))) {
    return c.json({ error: 'Not found.' }, 404)
  }
  const object = await c.env.FILES.get(row.object_key)
  if (!object) return c.json({ error: 'Not found.' }, 404)
  const headers = new Headers()
  const storedType = object.httpMetadata?.contentType ?? ''
  headers.set('Content-Type', IMAGE_MIME.includes(storedType) ? storedType : 'application/octet-stream')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Cache-Control', 'private, max-age=31536000, immutable')
  return new Response(object.body, { headers })
})

/** GET /api/rambler/members/:sub — a member's verified RAMBLER history (privacy-gated for others). */
rambler.get('/members/:sub', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const sub = c.req.param('sub')
  const isSelf = user.sub === sub
  const admin = isAdminUser(c.env, user)
  if (!isSelf && !admin) {
    const target = await db.prepare(`SELECT date_of_birth, junior_status FROM hikers WHERE sub = ?`).bind(sub).first<{ date_of_birth: string | null; junior_status: string | null }>().catch(() => null)
    if (target && isJuniorForDisplay(target.date_of_birth, target.junior_status)) {
      return privateJson(c, { completions: [], private: true })
    }
    const prefs = await storyPrefs(db, sub).catch(() => null)
    if (!prefs?.sharePostsPublicly) {
      return privateJson(c, { completions: [], private: true })
    }
  }
  const rows = await db
    .prepare(
      `SELECT e.id AS edition_id, e.year, e.name, f.completed_on
       FROM rambler_finishers f JOIN rambler_editions e ON e.id = f.edition_id
       WHERE f.hiker_sub = ? AND f.revoked_at IS NULL AND (e.published = 1 OR ? = 1)
       ORDER BY f.completed_on ASC`,
    )
    .bind(sub, admin ? 1 : 0)
    .all<{ edition_id: string; year: number; name: string; completed_on: string }>()
  return privateJson(c, {
    completions: (rows.results ?? []).map((r) => ({ editionId: r.edition_id, year: r.year, name: r.name, completedOn: r.completed_on })),
    private: false,
  })
})

/** POST /api/rambler — create an edition (Master Admin only). */
rambler.post('/', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the Master Admin can create a RAMBLER edition.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const year = Number(body.year)
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return c.json({ error: 'bad_request', message: 'Choose a valid edition year.' }, 400)
  const name = text(body.name, 160) ?? `RAMBLER ${year}`
  const at = now()
  const editionId = id()
  const status = (REGISTRATION_STATUSES as readonly string[]).includes(String(body.registrationStatus))
    ? (String(body.registrationStatus) as RegistrationStatus)
    : 'not_announced'
  await db
    .prepare(
      `INSERT INTO rambler_editions
         (id, year, name, edition_at, timezone, location, meeting_point, description, route_name, route_url,
          trail_id, trip_id, distance_km, elevation_m, duration_min, expected_duration_text, difficulty,
          required_equipment, eligibility, safety_instructions, registration_status, registration_url,
          report_text, published, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      editionId, year, name,
      intOrNull(body.editionAt), text(body.timezone, 64), text(body.location, 300), text(body.meetingPoint, 300),
      longText(body.description), text(body.routeName, 300), isUrl(text(body.routeUrl, 600)) ? text(body.routeUrl, 600) : null,
      text(body.trailId, 120), text(body.tripId, 120),
      numOrNull(body.distanceKm), intOrNull(body.elevationM), intOrNull(body.durationMin),
      text(body.expectedDurationText, 120), text(body.difficulty, 80),
      longText(body.requiredEquipment), longText(body.eligibility), longText(body.safetyInstructions),
      status, isUrl(text(body.registrationUrl, 600)) ? text(body.registrationUrl, 600) : null,
      longText(body.reportText), bool(body.published) ? 1 : 0, bool(body.archived) ? 1 : 0,
      at, at,
    )
    .run()
  await recordAudit(db, { actor: user, action: 'rambler.edition.create', targetType: 'rambler_edition', targetId: editionId, targetLabel: name, details: { year } })
  const row = await editionById(db, editionId)
  let tripSyncError: string | null = null
  if (row && Number(row.published) === 1) {
    try {
      await syncRamblerTrip(db, row, user.sub)
    } catch (err) {
      tripSyncError = err instanceof Error ? err.message : String(err)
      console.error('[rambler] trip sync failed on create:', err)
    }
  }
  const updatedRow = await editionById(db, editionId)
  const payload = { edition: updatedRow ? await editionPayload(db, updatedRow) : null } as Record<string, unknown>
  if (tripSyncError) payload.tripSyncWarning = `Linked hike could not be created: ${tripSyncError}`
  if (updatedRow && Number(updatedRow.published) === 1 && !updatedRow.edition_at) {
    payload.tripSyncWarning = payload.tripSyncWarning ?? 'Published edition has no event date. Set a date to create a linked hike.'
  }
  if (updatedRow && Number(updatedRow.published) === 1 && !updatedRow.trip_id && updatedRow.edition_at) {
    payload.tripSyncWarning = payload.tripSyncWarning ?? 'Published edition has no linked hike. Retry by saving again.'
  }
  return privateJson(c, payload, 201)
})

/** PATCH /api/rambler/:year — edit an edition. */
rambler.patch('/:year', async (c) => {
  const denied = await manageGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k)
  const sets: string[] = []
  const vals: unknown[] = []
  const set = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v) }
  if (has('name')) set('name', text(body.name, 160) ?? row.name)
  if (has('editionAt')) set('edition_at', intOrNull(body.editionAt))
  if (has('timezone')) set('timezone', text(body.timezone, 64))
  if (has('location')) set('location', text(body.location, 300))
  if (has('meetingPoint')) set('meeting_point', text(body.meetingPoint, 300))
  if (has('description')) set('description', longText(body.description))
  if (has('routeName')) set('route_name', text(body.routeName, 300))
  if (has('routeUrl')) set('route_url', isUrl(text(body.routeUrl, 600)) ? text(body.routeUrl, 600) : null)
  if (has('trailId')) set('trail_id', text(body.trailId, 120))
  if (has('tripId')) set('trip_id', text(body.tripId, 120))
  if (has('distanceKm')) set('distance_km', numOrNull(body.distanceKm))
  if (has('elevationM')) set('elevation_m', intOrNull(body.elevationM))
  if (has('durationMin')) set('duration_min', intOrNull(body.durationMin))
  if (has('expectedDurationText')) set('expected_duration_text', text(body.expectedDurationText, 120))
  if (has('difficulty')) set('difficulty', text(body.difficulty, 80))
  if (has('requiredEquipment')) set('required_equipment', longText(body.requiredEquipment))
  if (has('eligibility')) set('eligibility', longText(body.eligibility))
  if (has('safetyInstructions')) set('safety_instructions', longText(body.safetyInstructions))
  if (has('registrationStatus') && (REGISTRATION_STATUSES as readonly string[]).includes(String(body.registrationStatus))) {
    set('registration_status', String(body.registrationStatus))
  }
  if (has('registrationUrl')) set('registration_url', isUrl(text(body.registrationUrl, 600)) ? text(body.registrationUrl, 600) : null)
  if (has('reportText')) set('report_text', longText(body.reportText))
  if (has('published')) set('published', bool(body.published) ? 1 : 0)
  if (has('archived')) set('archived', bool(body.archived) ? 1 : 0)
  if (!sets.length) return c.json({ error: 'bad_request', message: 'Nothing to update.' }, 400)
  set('updated_at', now())
  await db.prepare(`UPDATE rambler_editions SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, row.id).run()
  await recordAudit(db, {
    actor: user, action: 'rambler.edition.update', targetType: 'rambler_edition', targetId: row.id,
    targetLabel: row.name, details: { year: row.year, fields: Object.keys(body) },
  })
  const updated = await editionById(db, row.id)
  let tripSyncError: string | null = null
  if (updated && Number(updated.published) === 1) {
    try {
      await syncRamblerTrip(db, updated, user.sub)
    } catch (err) {
      tripSyncError = err instanceof Error ? err.message : String(err)
      console.error('[rambler] trip sync failed on update:', err)
    }
  }
  const finalUpdated = await editionById(db, row.id)
  const payload = { edition: finalUpdated ? await editionPayload(db, finalUpdated) : null } as Record<string, unknown>
  if (tripSyncError) payload.tripSyncWarning = `Linked hike could not be updated: ${tripSyncError}`
  if (finalUpdated && Number(finalUpdated.published) === 1 && !finalUpdated.edition_at) {
    payload.tripSyncWarning = payload.tripSyncWarning ?? 'Published edition has no event date. Set a date to create a linked hike.'
  }
  if (finalUpdated && Number(finalUpdated.published) === 1 && !finalUpdated.trip_id && finalUpdated.edition_at) {
    payload.tripSyncWarning = payload.tripSyncWarning ?? 'Published edition has no linked hike. Retry by saving again.'
  }
  return privateJson(c, payload)
})

/** POST /api/rambler/:year/publish */
rambler.post('/:year/publish', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const at = now()
  await db.prepare(`UPDATE rambler_editions SET published = 1, archived = 0, updated_at = ? WHERE id = ?`).bind(at, row.id).run()
  await recordAudit(db, { actor: user, action: 'rambler.edition.publish', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { year: row.year } })
  const updated = await editionById(db, row.id)
  let tripSyncError = null
  if (updated) {
    try { await syncRamblerTrip(db, updated, user.sub) } catch (err) { tripSyncError = err instanceof Error ? err.message : String(err); console.error('[rambler] trip sync failed on publish:', err) }
  }
  const finalRow = await editionById(db, row.id)
  const payload: Record<string, unknown> = { edition: finalRow ? await editionPayload(db, finalRow) : null }
  if (tripSyncError) payload.tripSyncWarning = `Linked hike could not be created: ${tripSyncError}`
  if (finalRow && Number(finalRow.published) === 1 && !finalRow.edition_at) payload.tripSyncWarning = payload.tripSyncWarning ?? 'Published edition has no event date. Set a date to create a linked hike.'
  if (finalRow && Number(finalRow.published) === 1 && !finalRow.trip_id && finalRow.edition_at) payload.tripSyncWarning = payload.tripSyncWarning ?? 'Published edition has no linked hike. Retry by saving again.'
  return privateJson(c, payload)
})

/** POST /api/rambler/:year/unpublish */
rambler.post('/:year/unpublish', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const at = now()
  await db.prepare(`UPDATE rambler_editions SET published = 0, updated_at = ? WHERE id = ?`).bind(at, row.id).run()
  await recordAudit(db, { actor: user, action: 'rambler.edition.unpublish', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { year: row.year } })
  const updated = await editionById(db, row.id)
  return privateJson(c, { edition: updated ? await editionPayload(db, updated) : null })
})

/** POST /api/rambler/:year/archive */
rambler.post('/:year/archive', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const at = now()
  await db.prepare(`UPDATE rambler_editions SET archived = 1, updated_at = ? WHERE id = ?`).bind(at, row.id).run()
  await recordAudit(db, { actor: user, action: 'rambler.edition.archive', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { year: row.year } })
  const updated = await editionById(db, row.id)
  return privateJson(c, { edition: updated ? await editionPayload(db, updated) : null })
})

/** POST /api/rambler/:year/restore */
rambler.post('/:year/restore', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const at = now()
  await db.prepare(`UPDATE rambler_editions SET archived = 0, updated_at = ? WHERE id = ?`).bind(at, row.id).run()
  await recordAudit(db, { actor: user, action: 'rambler.edition.restore', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { year: row.year } })
  const updated = await editionById(db, row.id)
  return privateJson(c, { edition: updated ? await editionPayload(db, updated) : null })
})

/** POST /api/rambler/:year/complete */
rambler.post('/:year/complete', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const at = now()
  await db.prepare(`UPDATE rambler_editions SET registration_status = 'completed', updated_at = ? WHERE id = ?`).bind(at, row.id).run()
  await recordAudit(db, { actor: user, action: 'rambler.edition.complete', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { year: row.year } })
  const updated = await editionById(db, row.id)
  return privateJson(c, { edition: updated ? await editionPayload(db, updated) : null })
})

/** POST /api/rambler/:year/announcements */
rambler.post('/:year/announcements', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = masterGuard(c, false)
  if (deniedEdition) return deniedEdition
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const title = text(body.title, 200)
  const textBody = longText(body.body)
  if (!title || !textBody) return c.json({ error: 'bad_request', message: 'An announcement needs a title and text.' }, 400)
  const at = now()
  const annId = id()
  await db
    .prepare(`INSERT INTO rambler_announcements (id, edition_id, title, body, published_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(annId, row.id, title, textBody, at, at)
    .run()
  await recordAudit(db, { actor: c.get('user'), action: 'rambler.announcement.create', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { title } })
  return privateJson(c, { ok: true, id: annId }, 201)
})

/** PATCH /api/rambler/:id/announcements/:annId — edit an announcement. */
rambler.patch('/:year/announcements/:annId', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = masterGuard(c, false)
  if (deniedEdition) return deniedEdition
  const annId = c.req.param('annId')
  const existing = await db.prepare(`SELECT id, title, body FROM rambler_announcements WHERE id = ? AND edition_id = ?`).bind(annId, row.id).first<{ id: string; title: string; body: string }>()
  if (!existing) return c.json({ error: 'not_found', message: 'No such announcement.' }, 404)
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const title = body.title !== undefined ? text(body.title, 200) : existing.title
  const textBody = body.body !== undefined ? longText(body.body) : existing.body
  if (!title || !textBody) return c.json({ error: 'bad_request', message: 'An announcement needs a title and text.' }, 400)
  await db.prepare(`UPDATE rambler_announcements SET title = ?, body = ? WHERE id = ?`).bind(title, textBody, annId).run()
  await recordAudit(db, { actor: c.get('user'), action: 'rambler.announcement.edit', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { announcementId: annId, title } })
  return privateJson(c, { ok: true, id: annId })
})

/** DELETE /api/rambler/:year/announcements/:id — delete an announcement. */
rambler.delete('/:year/announcements/:annId', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = masterGuard(c, false)
  if (deniedEdition) return deniedEdition
  const annId = c.req.param('annId')
  const existing = await db.prepare(`SELECT id FROM rambler_announcements WHERE id = ? AND edition_id = ?`).bind(annId, row.id).first<{ id: string }>()
  if (!existing) return c.json({ error: 'not_found', message: 'No such announcement.' }, 404)
  await db.prepare(`DELETE FROM rambler_announcements WHERE id = ?`).bind(annId).run()
  await recordAudit(db, { actor: c.get('user'), action: 'rambler.announcement.delete', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { announcementId: annId } })
  return privateJson(c, { ok: true })
})

/** POST /api/rambler/:editionId/duplicate — duplicate an edition as a new one. */
rambler.post('/:editionId/duplicate', async (c) => {
  const denied = await masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const sourceId = c.req.param('editionId')
  const source = await db.prepare(`SELECT * FROM rambler_editions WHERE id = ?`).bind(sourceId).first<{ id: string; year: number; name: string; description: string | null; location: string | null; edition_at: number | null; published: number; archived: number }>()
  if (!source) return c.json({ error: 'not_found', message: 'No such edition.' }, 404)
  const duplicateId = id()
  const at = now()
  const duplicateName = source.name + ' (copy)'
  await db.prepare(`INSERT INTO rambler_editions (id, year, name, description, location, edition_at, published, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`)
    .bind(duplicateId, source.year, duplicateName, source.description, source.location, source.edition_at, at, at)
  // Copy organisers
  const orgRows = await db.prepare(`SELECT hiker_sub, display_name, role, sort_order FROM rambler_organisers WHERE edition_id = ?`).bind(source.id).all<{ hiker_sub: string; display_name: string; role: string; sort_order: number }>()
  for (const org of orgRows.results ?? []) {
    const orgId = id()
    await db.prepare(`INSERT INTO rambler_organisers (id, edition_id, hiker_sub, display_name, role, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(orgId, duplicateId, org.hiker_sub, org.display_name, org.role, org.sort_order, at)
      .run()
  }
  // Copy photos (copy object keys, keep separate)
  // Photos are not copied (file references remain shared); DB records are not duplicated.
  // Copy announcements
  const annRows = await db.prepare(`SELECT id, title, body, published_at FROM rambler_announcements WHERE edition_id = ?`).bind(source.id).all<{ id: string; title: string; body: string; published_at: number }>()
  for (const ann of annRows.results ?? []) {
    const annId = id()
    await db.prepare(`INSERT INTO rambler_announcements (id, edition_id, title, body, published_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(annId, duplicateId, ann.title, ann.body, ann.published_at, at)
      .run()
  }
  // Copy finishers
  const finisherRows = await db.prepare(`SELECT id, hiker_sub, completed_on, verified_by, verified_at, revoked_at, revoke_reason FROM rambler_finishers WHERE edition_id = ?`).bind(source.id).all<{ id: string; hiker_sub: string; completed_on: string; verified_by: string; verified_at: number; revoked_at: number | null; revoke_reason: string | null }>()
  for (const fin of finisherRows.results ?? []) {
    await db.prepare(`INSERT INTO rambler_finishers (id, edition_id, hiker_sub, completed_on, verified_by, verified_at, verification_note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id(), duplicateId, fin.hiker_sub, fin.completed_on, fin.verified_by, fin.verified_at, fin.verified_at, fin.verified_at, at)
      .run()
  }
  await recordAudit(db, { actor: c.get('user'), action: 'rambler.edition.duplicate', targetType: 'rambler_edition', targetId: source.id, targetLabel: source.name, details: { duplicateId, duplicateName } })
  return privateJson(c, { ok: true, duplicateId, duplicateName })
})

/** POST /api/rambler/:year/organisers — add/replace organiser rows for the edition. */
rambler.post('/:year/organisers', async (c) => {
  const denied = await manageGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const displayName = text(body.displayName, 160)
  const role = text(body.role, 120)
  if (!displayName || !role) return c.json({ error: 'bad_request', message: 'An organiser needs a name and a role.' }, 400)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const hikerSub = text(body.hikerSub, 120)
  if (hikerSub) {
    const member = await db.prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(hikerSub).first()
    if (!member) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
    // Prevent duplicate organiser assignments
    const existingOrg = await db.prepare(`SELECT id FROM rambler_organisers WHERE edition_id = ? AND hiker_sub = ?`).bind(row.id, hikerSub).first<{ id: string }>()
    if (existingOrg) return c.json({ error: 'conflict', message: 'This member is already an organiser of this edition.' }, 409)
  }
  let sortOrder = 0
  const countRow = await db.prepare(`SELECT COUNT(*) AS c FROM rambler_organisers WHERE edition_id = ?`).bind(row.id).first<{ c: number }>()
  sortOrder = Number(countRow?.c ?? 0)
  const at = now()
  const orgId = id()
  await db
    .prepare(`INSERT INTO rambler_organisers (id, edition_id, hiker_sub, display_name, role, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(orgId, row.id, hikerSub, displayName, role, sortOrder, at)
    .run()
  await recordAudit(db, { actor: c.get('user'), action: 'rambler.organiser.add', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { displayName, role, hikerSub } })
  return privateJson(c, { ok: true, id: orgId }, 201)
})

/** DELETE /api/rambler/:year/organisers/:id */
rambler.delete('/:year/organisers/:id', async (c) => {
  const denied = await manageGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const before = await db.prepare(`SELECT display_name, role FROM rambler_organisers WHERE id = ? AND edition_id = ?`).bind(c.req.param('id'), row.id).first<{ display_name: string; role: string }>()
  if (!before) return c.json({ error: 'not_found', message: 'Organiser not found.' }, 404)
  await db.prepare(`DELETE FROM rambler_organisers WHERE id = ?`).bind(c.req.param('id')).run()
  await recordAudit(db, { actor: c.get('user'), action: 'rambler.organiser.remove', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { displayName: before.display_name, role: before.role } })
  return privateJson(c, { ok: true })
})

/** POST /api/rambler/:year/finishers — verify a finisher (audited, notified once). */
rambler.post('/:year/finishers', async (c) => {
  const denied = await manageGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const hikerSub = text(body.hikerSub, 120)
  const completedOnRaw = text(body.completedOn, 32)
  if (!hikerSub) return c.json({ error: 'bad_request', message: 'Choose a member.' }, 400)
  if (!completedOnRaw || !/^\d{4}-\d{2}-\d{2}$/.test(completedOnRaw)) {
    return c.json({ error: 'bad_request', message: 'Choose the verified completion date.' }, 400)
  }
  const parsedDate = new Date(`${completedOnRaw}T12:00:00Z`)
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== completedOnRaw) {
    return c.json({ error: 'bad_request', message: 'Choose the verified completion date.' }, 400)
  }
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const member = await db.prepare(`SELECT sub, name FROM hikers WHERE sub = ?`).bind(hikerSub).first<{ sub: string; name: string }>()
  if (!member) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const note = text(body.note, 500)
  const at = now()
  const finisherId = id()
  const existing = await db
    .prepare(`SELECT id, revoked_at FROM rambler_finishers WHERE edition_id = ? AND hiker_sub = ?`)
    .bind(row.id, hikerSub)
    .first<{ id: string; revoked_at: number | null }>()
  if (existing && existing.revoked_at == null) {
    return c.json({ ok: true, already: true })
  }
  if (existing) {
    await db
      .prepare(`UPDATE rambler_finishers SET completed_on = ?, verified_by = ?, verified_at = ?, verification_note = ?, revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL, updated_at = ? WHERE id = ?`)
      .bind(completedOnRaw, user.sub, at, note, at, existing.id)
      .run()
  } else {
    await db
      .prepare(
        `INSERT INTO rambler_finishers (id, edition_id, hiker_sub, completed_on, verified_by, verified_at, verification_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(finisherId, row.id, hikerSub, completedOnRaw, user.sub, at, note, at, at)
      .run()
  }
  await recordAudit(db, {
    actor: user, action: 'rambler.finisher.verify', targetType: 'rambler_edition', targetId: row.id,
    targetLabel: row.name, details: { hikerSub, hikerName: member.name, completedOn: completedOnRaw, note },
  })
  await createNotification(db, {
    recipientSub: hikerSub, recipientRole: 'hiker', type: 'rambler_finisher',
    title: `RAMBLER ${row.year} completion verified`,
    body: `Your verified completion of ${row.name} on ${formatIsoDmy(completedOnRaw)} is recorded. It now appears in your Adventure Passport and RAMBLER history. LIVE • LOVE • HIKE`,
    link: '/rambler',
  }).catch(() => undefined)
  return privateJson(c, { ok: true }, 201)
})

/** POST /api/rambler/:year/finishers/revoke — revoke a verified finisher (audited, never deleted). */
rambler.post('/:year/finishers/revoke', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the Master Admin can revoke a verified finisher.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const hikerSub = text(body.hikerSub, 120)
  const reason = text(body.reason, 500)
  if (!hikerSub || !reason) return c.json({ error: 'bad_request', message: 'Choose a member and give a reason for the audit log.' }, 400)
  const at = now()
  const before = await db
    .prepare(`SELECT id, completed_on, revoked_at FROM rambler_finishers WHERE edition_id = ? AND hiker_sub = ?`)
    .bind(row.id, hikerSub)
    .first<{ id: string; completed_on: string; revoked_at: number | null }>()
  if (!before) return c.json({ error: 'not_found', message: 'No finisher record for that member.' }, 404)
  if (before.revoked_at != null) return c.json({ ok: true, already: true })
  await db
    .prepare(`UPDATE rambler_finishers SET revoked_at = ?, revoked_by = ?, revoke_reason = ?, updated_at = ? WHERE id = ?`)
    .bind(at, user.sub, reason, at, before.id)
    .run()
  await recordAudit(db, {
    actor: user, action: 'rambler.finisher.revoke', targetType: 'rambler_edition', targetId: row.id,
    targetLabel: row.name, details: { hikerSub, completedOn: before.completed_on, reason },
  })
  return privateJson(c, { ok: true })
})

/** GET /api/rambler/:year/finishers — admin list incl. revoked (Master / organiser). */
rambler.get('/:year/finishers', async (c) => {
  const denied = await manageGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const rows = await db
    .prepare(
      `SELECT f.hiker_sub, h.name AS hiker_name, f.completed_on, f.verified_by, f.verified_at, f.revoked_at, f.revoke_reason
       FROM rambler_finishers f JOIN hikers h ON h.sub = f.hiker_sub
       WHERE f.edition_id = ? ORDER BY f.completed_on ASC, h.name ASC`,
    )
    .bind(row.id)
    .all<{ hiker_sub: string; hiker_name: string; completed_on: string; verified_by: string; verified_at: number; revoked_at: number | null; revoke_reason: string | null }>()
  return privateJson(c, {
    finishers: (rows.results ?? []).map((f) => ({
      sub: f.hiker_sub, name: f.hiker_name, completedOn: f.completed_on,
      verifiedBy: f.verified_by, verifiedAt: f.verified_at,
      revokedAt: f.revoked_at, revokeReason: f.revoke_reason,
    })),
  })
})

/** POST /api/rambler/:year/photos — upload banner/gallery photo. */
rambler.post('/:year/photos', async (c) => {
  const denied = await manageGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  if (!c.env.FILES) return c.json({ error: 'storage_missing', message: 'Photo uploads need R2 storage named FILES.' }, 503)
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || file.size < 1) return c.json({ error: 'bad_request', message: 'Choose a photo to upload.' }, 400)
  if (!IMAGE_MIME.includes(file.type)) return c.json({ error: 'bad_request', message: 'Please upload a JPEG, PNG, WebP, GIF or AVIF image.' }, 400)
  if (file.size > 12 * 1024 * 1024) return c.json({ error: 'bad_request', message: 'Photo is too large (max 12 MB).' }, 400)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const ascii = (from: number, to: number) => String.fromCharCode(...head.slice(from, to))
  const bytesOk =
    (head[0] === 0xff && head[1] === 0xd8) ||
    (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) ||
    (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') ||
    ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a' ||
    ascii(4, 8) === 'ftyp'
  if (!bytesOk) return c.json({ error: 'bad_request', message: 'That file is not a JPEG, PNG, WebP, GIF or AVIF image.' }, 400)
  const caption = form?.get('caption')
  const isBanner = form?.get('isBanner') === '1' || form?.get('isBanner') === 'true'
  const photoId = id()
  const key = `rambler/${row.year}/${photoId}`
  const body = await readImageUpload(file)
  await c.env.FILES.put(key, body, { httpMetadata: { contentType: file.type } })
  const at = now()
  if (isBanner) {
    await db.prepare(`UPDATE rambler_photos SET is_banner = 0 WHERE edition_id = ?`).bind(row.id).run()
  }
  const countRow = await db.prepare(`SELECT COUNT(*) AS c FROM rambler_photos WHERE edition_id = ?`).bind(row.id).first<{ c: number }>()
  await db
    .prepare(`INSERT INTO rambler_photos (id, edition_id, object_key, caption, is_banner, sort_order, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(photoId, row.id, key, typeof caption === 'string' && caption.trim() ? caption.trim().slice(0, 240) : null, isBanner ? 1 : 0, Number(countRow?.c ?? 0), user.sub, at)
    .run()
  await recordAudit(db, { actor: user, action: 'rambler.photo.upload', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { photoId, isBanner } })
  return privateJson(c, { ok: true, photo: { id: photoId, src: photoUrl(photoId), isBanner } }, 201)
})

/** DELETE /api/rambler/:year/photos/:id */
rambler.delete('/:year/photos/:id', async (c) => {
  const denied = await manageGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const photo = await db
    .prepare(`SELECT object_key FROM rambler_photos WHERE id = ? AND edition_id = ?`)
    .bind(c.req.param('id'), row.id)
    .first<{ object_key: string }>()
  if (!photo) return c.json({ error: 'not_found', message: 'Photo not found.' }, 404)
  await db.prepare(`DELETE FROM rambler_photos WHERE id = ?`).bind(c.req.param('id')).run()
  if (c.env.FILES) await c.env.FILES.delete(photo.object_key).catch(() => undefined)
  await recordAudit(db, { actor: c.get('user'), action: 'rambler.photo.remove', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { photoId: c.req.param('id') } })
  return privateJson(c, { ok: true })
})

/** PATCH /api/rambler/:year/photos/reorder — reorder photos by providing ordered photo IDs. */
rambler.patch('/:year/photos/reorder', async (c) => {
  const denied = await manageGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const param = c.req.param('year')
  if (/^\d+$/.test(param) && !isYearParam(param)) return c.json({ error: 'bad_request', message: 'Invalid RAMBLER year.' }, 400)
  if (await legacyYearConflict(db, param)) return c.json({ error: 'conflict', message: 'Multiple RAMBLER editions exist for this year. Use the edition ID instead.' }, 409)
  const row = await editionByParam(db, param)
  if (!row) return c.json({ error: 'not_found', message: 'No such RAMBLER edition.' }, 404)
  const deniedEdition = await manageGuard(c, row.id)
  if (deniedEdition) return deniedEdition
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const photoIds = Array.isArray(body.photoIds) ? body.photoIds.map(String) : []
  if (photoIds.length === 0) return c.json({ error: 'bad_request', message: 'Provide at least one photo ID.' }, 400)
  for (let i = 0; i < photoIds.length; i++) {
    await db.prepare(`UPDATE rambler_photos SET sort_order = ? WHERE id = ? AND edition_id = ?`).bind(i, photoIds[i], row.id).run()
  }
  await recordAudit(db, { actor: c.get('user'), action: 'rambler.photo.reorder', targetType: 'rambler_edition', targetId: row.id, targetLabel: row.name, details: { photoIds } })
  return privateJson(c, { ok: true })
})


// ---------------------------------------------------------------------------
// Phase 6 — CSV historical import
// ---------------------------------------------------------------------------

const MAX_CSV_BYTES = 1_000_000
const MAX_CSV_ROWS = 500
const MAX_EXECUTE_BYTES = 4 * MAX_CSV_BYTES

const CSV_COLUMNS = [
  'year', 'name', 'editionAt', 'timezone', 'location', 'meetingPoint',
  'description', 'routeName', 'routeUrl', 'distanceKm', 'elevationM',
  'durationMin', 'expectedDurationText', 'difficulty', 'requiredEquipment',
  'eligibility', 'safetyInstructions', 'registrationStatus', 'registrationUrl',
  'reportText', 'published', 'archived',
] as const

const CSV_TEMPLATE_HEADER = CSV_COLUMNS.join(',')

const CSV_TEMPLATE_EXAMPLE = [
  '2024', 'RAMBLER 2024', '15/03/2024 05:00', 'Asia/Dubai',
  'Hatta, Dubai', 'Hatta Dam car park', '', 'Hatta Ridge Loop', '',
  '25', '1200', '480', '8 hours', 'Hard', '', '', '', 'completed', '', '', '1', '0',
].join(',')

const IMPORT_FIELD_LIMITS: Record<string, number> = {
  name: 160,
  timezone: 64,
  location: 300,
  meetingPoint: 300,
  description: 12000,
  routeName: 300,
  routeUrl: 600,
  expectedDurationText: 120,
  difficulty: 80,
  requiredEquipment: 12000,
  eligibility: 12000,
  safetyInstructions: 12000,
  registrationUrl: 600,
  reportText: 12000,
}

interface ParsedCsvRow {
  data: Record<string, string>
  errors: string[]
}

interface CsvParseResult {
  header: string[]
  rows: ParsedCsvRow[]
  errors: string[]
  tooManyRows: boolean
}

/** RFC 4180 CSV reader: quoted fields, doubled quotes, embedded commas and multiline values. */
function parseCsv(text: string): CsvParseResult {
  const errors: string[] = []
  const source = text.length > 0 && text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text
  if (source.length === 0) return { header: [], rows: [], errors, tooManyRows: false }
  const records: Array<{ fields: string[]; line: number }> = []
  let field = ''
  let fields: string[] = []
  let inQuotes = false
  let quotedField = false
  let quoteClosed = false
  let line = 1
  let recordLine = 1
  let i = 0
  const len = source.length
  const newline = String.fromCharCode(10)

  const endField = () => {
    fields.push(field)
    field = ''
    quotedField = false
    quoteClosed = false
  }
  const endRecord = () => {
    endField()
    records.push({ fields, line: recordLine })
    fields = []
    recordLine = line + 1
  }

  while (i < len) {
    const ch = source[i]
    const code = source.charCodeAt(i)
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && source[i + 1] === '"') { field += '"'; i += 2 } else { inQuotes = false; quoteClosed = true; i += 1 }
      } else {
        if (code === 10) line += 1
        field += ch
        i += 1
      }
      continue
    }
    if (ch === '"') {
      if (!quotedField && field.trim() === '') {
        field = ''
        inQuotes = true
        quotedField = true
        i += 1
      } else {
        errors.push(`Row ${recordLine}: quote inside an unquoted field.`)
        field += ch
        i += 1
      }
      continue
    }
    if (quoteClosed) {
      if (ch === ',') { endField(); i += 1; continue }
      if (code === 10 || code === 13) {
        if (code === 13 && i + 1 < len && source[i + 1] === newline) i += 1
        endRecord()
        line += 1
        i += 1
        continue
      }
      errors.push(`Row ${recordLine}: unexpected character after a closing quote.`)
      field += ch
      i += 1
      continue
    }
    if (ch === ',') { endField(); i += 1; continue }
    if (code === 10 || code === 13) {
      if (code === 13 && i + 1 < len && source[i + 1] === newline) i += 1
      endRecord()
      line += 1
      i += 1
      continue
    }
    field += ch
    i += 1
  }
  if (inQuotes) errors.push(`Row ${recordLine}: unclosed quoted field.`)
  if (field.length > 0 || fields.length > 0 || quotedField || quoteClosed) {
    fields.push(field)
    records.push({ fields, line: recordLine })
  }

  const nonEmpty = records.filter((r) => r.fields.some((f) => f.trim() !== ''))
  if (nonEmpty.length === 0) return { header: [], rows: [], errors, tooManyRows: false }
  const rawHeader = nonEmpty[0].fields.map((h) => h.trim())
  const seen = new Set<string>()
  rawHeader.forEach((h, idx) => {
    if (!h) { errors.push(`Header column ${idx + 1} is empty.`); return }
    if (seen.has(h)) errors.push(`Header column "${h}" appears more than once.`)
    seen.add(h)
    if (!(CSV_COLUMNS as readonly string[]).includes(h)) errors.push(`Unknown CSV column: ${h}.`)
  })
  if (!seen.has('year')) errors.push('The header must include the year column.')
  const safeHeader = rawHeader.map((h) => (h === '__proto__' || h === 'constructor' || h === 'prototype' ? `_${h}` : h))

  const rows: ParsedCsvRow[] = []
  let tooManyRows = false
  for (let r = 1; r < nonEmpty.length; r++) {
    if (rows.length >= MAX_CSV_ROWS) {
      tooManyRows = true
      break
    }
    const rec = nonEmpty[r]
    const rowErrors: string[] = []
    if (rec.fields.length > safeHeader.length) {
      rowErrors.push(`Row ${rec.line}: has ${rec.fields.length} fields but the header has ${safeHeader.length}.`)
    }
    const obj: Record<string, string> = Object.create(null)
    safeHeader.forEach((h, idx) => { obj[h] = (rec.fields[idx] ?? '').trim() })
    rows.push({ data: obj, errors: rowErrors })
  }
  return { header: safeHeader, rows, errors, tooManyRows }
}

function isCalendarDate(value: string): boolean {
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function parseEditionDate(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  // DD/MM/YYYY HH:mm (or DD/MM/YYYY) in UAE time, the same order the site shows.
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2}))?$/.exec(trimmed)
  if (dmy) {
    const [, day, month, year, hour = '00', minute = '00'] = dmy
    if (!isCalendarDate(`${year}-${month}-${day}`)) return null
    if (Number(hour) > 23 || Number(minute) > 59) return null
    const parsed = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:00+04:00`)
    return Number.isNaN(parsed) ? null : parsed
  }
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(trimmed)) {
    if (!isCalendarDate(trimmed)) return null
    const parsed = Date.parse(trimmed + 'T00:00:00+04:00')
    return Number.isNaN(parsed) ? null : parsed
  }
  const datePrefix = /^([0-9]{4}-[0-9]{2}-[0-9]{2})[T ]/.exec(trimmed)
  if (datePrefix && !isCalendarDate(datePrefix[1])) return null
  const parsed = Date.parse(trimmed)
  return Number.isNaN(parsed) ? null : parsed
}

function normalizeLocation(value: string | null | undefined): string | null {
  const s = (value ?? '').trim().toLowerCase()
  return s ? s : null
}

function validateImportRow(row: Record<string, string>): { errors: string[]; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const year = Number(row.year)
  if (!Number.isInteger(year) || year < 1900 || year > 2200) errors.push('Invalid or missing year')
  if (row.editionAt?.trim()) {
    const parsed = parseEditionDate(row.editionAt.trim())
    if (parsed === null) errors.push('Invalid edition date')
  }
  if (row.published?.trim() === '1' && !row.editionAt?.trim()) {
    errors.push('Published editions need an edition date')
  }
  for (const field of ['distanceKm', 'elevationM', 'durationMin']) {
    const val = row[field]?.trim()
    if (val) {
      const n = Number(val)
      if (!Number.isFinite(n) || n < 0) errors.push(`Invalid ${field}`)
      else if (field !== 'distanceKm' && !Number.isInteger(n)) errors.push(`Invalid ${field} (must be a whole number)`)
    }
  }
  for (const field of ['routeUrl', 'registrationUrl']) {
    const val = row[field]?.trim()
    if (val && !isUrl(val)) errors.push(`Invalid ${field} URL`)
  }
  for (const [field, limit] of Object.entries(IMPORT_FIELD_LIMITS)) {
    const val = row[field]?.trim()
    if (val && val.length > limit) errors.push(`${field} is too long (max ${limit} characters)`)
  }
  for (const field of ['published', 'archived']) {
    const val = row[field]?.trim()
    if (val && val !== '0' && val !== '1') errors.push(`Invalid ${field} (use 1 or 0)`)
  }
  const status = row.registrationStatus?.trim()
  if (status && !(REGISTRATION_STATUSES as readonly string[]).includes(status)) {
    errors.push('Invalid registration status')
  }
  return { errors, warnings }
}

interface EditionKey {
  year: number
  editionAt: number | null
  location: string | null
}

function datesMatch(a: number | null, b: number | null): boolean {
  return (a === null && b === null) || (a !== null && b !== null && Math.abs(a - b) < 86400000)
}

function locationsMatch(a: string | null, b: string | null): boolean {
  const left = normalizeLocation(a)
  const right = normalizeLocation(b)
  return (left === null && right === null) || (left !== null && right !== null && left === right)
}

function editionKeysMatch(a: EditionKey, b: EditionKey): boolean {
  return a.year === b.year && datesMatch(a.editionAt, b.editionAt) && locationsMatch(a.location, b.location)
}

async function detectImportDuplicates(
  db: D1Database,
  year: number,
  editionAt: number | null,
  location: string | null,
): Promise<{ exact: EditionRow | null; partial: EditionRow | null }> {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return { exact: null, partial: null }
  const candidates = await db.prepare(`SELECT * FROM rambler_editions WHERE year = ?`).bind(year).all<EditionRow>()
  let exact: EditionRow | null = null
  let partial: EditionRow | null = null
  for (const cand of (candidates.results ?? [])) {
    const sameDate = datesMatch(cand.edition_at, editionAt)
    const sameLoc = locationsMatch(cand.location, location)
    if (sameDate && sameLoc) { if (!exact) exact = cand }
    else if ((sameDate || sameLoc) && !partial) partial = cand
  }
  if (exact) partial = null
  return { exact, partial }
}

interface ImportValues {
  name: string | null
  timezone: string | null
  location: string | null
  meetingPoint: string | null
  description: string | null
  routeName: string | null
  routeUrl: string | null
  distanceKm: number | null
  elevationM: number | null
  durationMin: number | null
  expectedDurationText: string | null
  difficulty: string | null
  requiredEquipment: string | null
  eligibility: string | null
  safetyInstructions: string | null
  registrationStatus: string | null
  registrationUrl: string | null
  reportText: string | null
  published: number | null
  archived: number | null
}

function importRowValues(row: Record<string, string>): ImportValues {
  const field = (key: string) => row[key]?.trim() || null
  const flag = (key: string) => {
    const value = row[key]?.trim()
    return value === '1' ? 1 : value === '0' ? 0 : null
  }
  return {
    name: field('name'),
    timezone: field('timezone'),
    location: field('location'),
    meetingPoint: field('meetingPoint'),
    description: field('description'),
    routeName: field('routeName'),
    routeUrl: field('routeUrl'),
    distanceKm: field('distanceKm') ? Number(field('distanceKm')) : null,
    elevationM: field('elevationM') ? Number(field('elevationM')) : null,
    durationMin: field('durationMin') ? Number(field('durationMin')) : null,
    expectedDurationText: field('expectedDurationText'),
    difficulty: field('difficulty'),
    requiredEquipment: field('requiredEquipment'),
    eligibility: field('eligibility'),
    safetyInstructions: field('safetyInstructions'),
    registrationStatus: field('registrationStatus'),
    registrationUrl: field('registrationUrl'),
    reportText: field('reportText'),
    published: flag('published'),
    archived: flag('archived'),
  }
}

/** GET /api/rambler/import/template — download CSV template (master admin only). */
rambler.get('/import/template', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the Master Admin can access RAMBLER import.' }, 403)
  const csv = `${CSV_TEMPLATE_HEADER}\n${CSV_TEMPLATE_EXAMPLE}\n`
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="rambler-import-template.csv"',
      'Cache-Control': 'no-store',
    },
  })
})

/** POST /api/rambler/import/preview — parse CSV and return validated rows (master admin only). */
rambler.post('/import/preview', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the Master Admin can import RAMBLER editions.' }, 403)
  const db = c.get('db')

  const declared = Number(c.req.header('content-length') ?? '')
  if (Number.isFinite(declared) && declared > MAX_CSV_BYTES) {
    return c.json({ error: 'too_large', message: 'CSV exceeds maximum size of 1 MB.' }, 413)
  }
  const body = await c.req.text()
  if (new TextEncoder().encode(body).byteLength > MAX_CSV_BYTES) {
    return c.json({ error: 'too_large', message: 'CSV exceeds maximum size of 1 MB.' }, 413)
  }
  const { header, rows, errors: parseErrors, tooManyRows } = parseCsv(body)
  if (tooManyRows) {
    return c.json({ error: 'too_many_rows', message: `CSV exceeds maximum of ${MAX_CSV_ROWS} data rows.` }, 400)
  }
  if (rows.length === 0) {
    return c.json({ error: 'bad_request', message: parseErrors.length > 0 ? parseErrors.join('; ') : 'No data rows found in CSV.' }, 400)
  }
  const validated = await Promise.all(
    rows.map(async (entry, idx) => {
      const { errors, warnings } = validateImportRow(entry.data)
      const rowErrors = [...entry.errors, ...errors]
      if (parseErrors.length > 0) rowErrors.push('Fix the CSV file errors before importing.')
      const year = Number(entry.data.year)
      let editionAt: number | null = null
      if (entry.data.editionAt?.trim()) {
        editionAt = parseEditionDate(entry.data.editionAt.trim())
        if (editionAt === null && !rowErrors.includes('Invalid edition date')) rowErrors.push('Invalid edition date')
      }
      const location = entry.data.location?.trim() || null
      let duplicate: { id: string; name: string; year: number; exact: boolean } | null = null
      if (Number.isInteger(year) && year >= 1900 && year <= 2200) {
        const { exact, partial } = await detectImportDuplicates(db, year, editionAt, location)
        if (exact) duplicate = { id: exact.id, name: exact.name, year: exact.year, exact: true }
        else if (partial) {
          duplicate = { id: partial.id, name: partial.name, year: partial.year, exact: false }
          warnings.push(`Possible duplicate: ${partial.name}`)
        }
      }
      return { rowIndex: idx + 2, data: entry.data, errors: rowErrors, warnings, duplicate, valid: rowErrors.length === 0 }
    }),
  )
  const seenImportKeys: EditionKey[] = []
  for (const row of validated) {
    const year = Number(row.data.year)
    if (!Number.isInteger(year) || year < 1900 || year > 2200) continue
    const rawDate = row.data.editionAt?.trim() ?? ''
    const editionAt = rawDate ? parseEditionDate(rawDate) : null
    if (rawDate && editionAt === null) continue
    const key: EditionKey = { year, editionAt, location: row.data.location?.trim() || null }
    if (seenImportKeys.some((k) => editionKeysMatch(k, key))) {
      row.errors.push('Duplicate row in this CSV (same year, date and location).')
      row.valid = false
    } else {
      seenImportKeys.push(key)
    }
  }
  return privateJson(c, { header, rows: validated, total: validated.length, valid: validated.filter((r) => r.valid).length, parseErrors })
})

interface ImportResultRow {
  rowIndex: number
  status: string
  editionId?: string
  message?: string
}

function importSummary(results: ImportResultRow[], total: number) {
  return {
    total,
    created: results.filter((r) => r.status === 'created').length,
    replaced: results.filter((r) => r.status === 'replaced').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    errors: results.filter((r) => r.status === 'error').length,
  }
}

/** POST /api/rambler/import/execute — import validated rows (master admin only). */
rambler.post('/import/execute', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the Master Admin can import RAMBLER editions.' }, 403)
  const db = c.get('db')
  const user = c.get('user')

  const declared = Number(c.req.header('content-length') ?? '')
  if (Number.isFinite(declared) && declared > MAX_EXECUTE_BYTES) {
    return c.json({ error: 'too_large', message: 'Import request exceeds maximum size.' }, 413)
  }
  const raw = await c.req.text()
  if (new TextEncoder().encode(raw).byteLength > MAX_EXECUTE_BYTES) {
    return c.json({ error: 'too_large', message: 'Import request exceeds maximum size.' }, 413)
  }
  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(raw)
  } catch {
    return c.json({ error: 'bad_request', message: 'Invalid JSON body.' }, 400)
  }
  const body = parsedBody && typeof parsedBody === 'object' ? (parsedBody as { rows?: unknown }) : null
  if (!body || !Array.isArray(body.rows)) return c.json({ error: 'bad_request', message: 'rows must be an array.' }, 400)
  const rows = body.rows as unknown[]
  if (rows.length === 0) return c.json({ error: 'bad_request', message: 'No rows to import.' }, 400)
  if (rows.length > MAX_CSV_ROWS) {
    return c.json({ error: 'too_many_rows', message: `Import exceeds maximum of ${MAX_CSV_ROWS} rows.` }, 400)
  }

  type PlannedRow =
    | { rowIndex: number; action: 'skip'; result: ImportResultRow }
    | { rowIndex: number; action: 'error'; result: ImportResultRow }
    | { rowIndex: number; action: 'create'; result: ImportResultRow; row: Record<string, string>; year: number; editionAt: number | null; location: string | null }
    | { rowIndex: number; action: 'replace'; result: ImportResultRow; row: Record<string, string>; year: number; editionAt: number | null; location: string | null; existing: EditionRow }

  // Pass 1: validate every row and check duplicates before any write.
  const plans: PlannedRow[] = []
  const plannedKeys: EditionKey[] = []
  const replacementTargets = new Set<string>()
  for (let i = 0; i < rows.length; i++) {
    const rowIndex = i + 2
    const entry = rows[i]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      plans.push({ rowIndex, action: 'error', result: { rowIndex, status: 'error', message: 'Invalid row entry.' } })
      continue
    }
    const input = entry as Record<string, unknown>
    if (input.skip === true) {
      plans.push({ rowIndex, action: 'skip', result: { rowIndex, status: 'skipped' } })
      continue
    }
    if (input.skip !== undefined && input.skip !== false) {
      plans.push({ rowIndex, action: 'error', result: { rowIndex, status: 'error', message: 'Invalid skip value.' } })
      continue
    }
    const rawData = input.data
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
      plans.push({ rowIndex, action: 'error', result: { rowIndex, status: 'error', message: 'Missing row data.' } })
      continue
    }
    const unknownKey = Object.keys(rawData as Record<string, unknown>).find((key) => !(CSV_COLUMNS as readonly string[]).includes(key))
    if (unknownKey) {
      plans.push({ rowIndex, action: 'error', result: { rowIndex, status: 'error', message: `Unknown column: ${unknownKey}.` } })
      continue
    }
    const row: Record<string, string> = {}
    let badValue = ''
    for (const [key, value] of Object.entries(rawData as Record<string, unknown>)) {
      if (typeof value !== 'string') { badValue = key; break }
      row[key] = value
    }
    if (badValue) {
      plans.push({ rowIndex, action: 'error', result: { rowIndex, status: 'error', message: `Column ${badValue} must be text.` } })
      continue
    }
    const errors = validateImportRow(row).errors
    const year = Number(row.year)
    let editionAt: number | null = null
    if (row.editionAt?.trim()) editionAt = parseEditionDate(row.editionAt.trim())
    const location = row.location?.trim() || null
    const replaceProvided = input.replaceId !== undefined && input.replaceId !== null
    const replaceId = typeof input.replaceId === 'string' ? input.replaceId.trim() : ''
    if (replaceProvided && (!replaceId || replaceId.length > 120)) errors.push('Invalid replacement edition ID.')
    if (replaceId && input.confirmReplace !== true) errors.push('Replacement requires explicit confirmation (confirmReplace: true).')
    if (errors.length > 0) {
      plans.push({ rowIndex, action: 'error', result: { rowIndex, status: 'error', message: errors.join('; ') } })
      continue
    }
    const key: EditionKey = { year, editionAt, location }
    const { exact: dupExact } = await detectImportDuplicates(db, year, editionAt, location)
    if (replaceId) {
      const existing = await editionById(db, replaceId)
      if (!existing) errors.push('Replacement edition not found.')
      else {
        if (existing.year !== year) errors.push('Replacement edition year does not match.')
        if (!datesMatch(existing.edition_at, editionAt)) errors.push('Replacement edition date does not match.')
        if (!locationsMatch(existing.location, location)) errors.push('Replacement edition location does not match.')
        if (!dupExact || dupExact.id !== replaceId) errors.push('Replacement edition is not the detected duplicate.')
      }
      if (replacementTargets.has(replaceId)) errors.push('The same edition is selected for replacement more than once.')
      if (plannedKeys.some((k) => editionKeysMatch(k, key))) errors.push('Duplicate row in this import (same year, date and location).')
      if (errors.length > 0 || !existing) {
        plans.push({ rowIndex, action: 'error', result: { rowIndex, status: 'error', message: errors.join('; ') || 'Replacement failed validation.' } })
        continue
      }
      replacementTargets.add(replaceId)
      plannedKeys.push(key)
      plans.push({ rowIndex, action: 'replace', result: { rowIndex, status: 'replace_pending' }, row, year, editionAt, location, existing })
      continue
    }
    if (plannedKeys.some((k) => editionKeysMatch(k, key))) errors.push('Duplicate row in this import (same year, date and location).')
    if (dupExact) errors.push('Duplicate edition already exists. Use Skip or Replace.')
    if (errors.length > 0) {
      plans.push({ rowIndex, action: 'error', result: { rowIndex, status: 'error', message: errors.join('; ') } })
      continue
    }
    plannedKeys.push(key)
    plans.push({ rowIndex, action: 'create', result: { rowIndex, status: 'create_pending' }, row, year, editionAt, location })
  }

  // A validation error stops the whole import: nothing is written.
  if (plans.some((p) => p.action === 'error')) {
    const results: ImportResultRow[] = plans.map((p) => {
      if (p.action === 'error' || p.action === 'skip') return p.result
      return { rowIndex: p.rowIndex, status: 'error', message: 'Not imported: fix the row errors and try again.' }
    })
    const summary = importSummary(results, rows.length)
    await recordAudit(db, {
      actor: user,
      action: 'rambler.edition.import.execute',
      targetType: 'rambler_import',
      targetId: `import-${Date.now()}`,
      targetLabel: 'RAMBLER CSV import rejected',
      outcome: 'rejected',
      details: { source: 'csv', total: rows.length, created: 0, replaced: 0, skipped: summary.skipped, errors: summary.errors, rolledBack: false, rejected: true },
    })
    return privateJson(c, { results, summary, rolledBack: false, rejected: true })
  }

  // Pass 2: build every write into one batch, so the whole import commits or
  // rolls back together. Nothing is written until validation has passed.
  const statements: D1PreparedStatement[] = []
  const outcomeByRow = new Map<number, ImportResultRow>()
  const auditOutcomes: Array<{ action: string; editionId: string; name: string; year: number; tripId: string | null; trailId: string | null }> = []
  for (const p of plans) {
    if (p.action === 'error') continue
    if (p.action === 'skip') {
      outcomeByRow.set(p.rowIndex, p.result)
      continue
    }
    const values = importRowValues(p.row)
    if (p.action === 'replace') {
      const existing = p.existing
      const updated: EditionRow = {
        ...existing,
        name: values.name ?? existing.name,
        edition_at: p.editionAt,
        timezone: values.timezone ?? existing.timezone,
        location: p.location,
        meeting_point: values.meetingPoint ?? existing.meeting_point,
        description: values.description ?? existing.description,
        route_name: values.routeName ?? existing.route_name,
        route_url: values.routeUrl ?? existing.route_url,
        distance_km: values.distanceKm ?? existing.distance_km,
        elevation_m: values.elevationM ?? existing.elevation_m,
        duration_min: values.durationMin ?? existing.duration_min,
        expected_duration_text: values.expectedDurationText ?? existing.expected_duration_text,
        difficulty: values.difficulty ?? existing.difficulty,
        required_equipment: values.requiredEquipment ?? existing.required_equipment,
        eligibility: values.eligibility ?? existing.eligibility,
        safety_instructions: values.safetyInstructions ?? existing.safety_instructions,
        registration_status: values.registrationStatus ?? existing.registration_status,
        registration_url: values.registrationUrl ?? existing.registration_url,
        report_text: values.reportText ?? existing.report_text,
        published: values.published ?? existing.published,
        archived: values.archived ?? existing.archived,
        updated_at: now(),
      }
      statements.push(
        db
          .prepare(`UPDATE rambler_editions SET name = ?, edition_at = ?, timezone = ?, location = ?, meeting_point = ?, description = ?, route_name = ?, route_url = ?, distance_km = ?, elevation_m = ?, duration_min = ?, expected_duration_text = ?, difficulty = ?, required_equipment = ?, eligibility = ?, safety_instructions = ?, registration_status = ?, registration_url = ?, report_text = ?, published = ?, archived = ?, updated_at = ? WHERE id = ?`)
          .bind(updated.name, updated.edition_at, updated.timezone, updated.location, updated.meeting_point, updated.description, updated.route_name, updated.route_url, updated.distance_km, updated.elevation_m, updated.duration_min, updated.expected_duration_text, updated.difficulty, updated.required_equipment, updated.eligibility, updated.safety_instructions, updated.registration_status, updated.registration_url, updated.report_text, updated.published, updated.archived, updated.updated_at, existing.id),
      )
      const syncPlan = await planRamblerTripSync(db, updated, user.sub)
      statements.push(...syncPlan.statements)
      outcomeByRow.set(p.rowIndex, { rowIndex: p.rowIndex, status: 'replaced', editionId: existing.id })
      auditOutcomes.push({ action: 'rambler.edition.import.replace', editionId: existing.id, name: updated.name, year: p.year, tripId: syncPlan.tripId, trailId: syncPlan.trailId })
      continue
    }
    const editionId = id()
    const at = now()
    const name = values.name ?? `RAMBLER ${p.year}`
    const published = values.published ?? 0
    const archived = values.archived ?? 0
    const edition: EditionRow = {
      id: editionId,
      year: p.year,
      name,
      edition_at: p.editionAt,
      timezone: values.timezone,
      location: p.location,
      meeting_point: values.meetingPoint,
      description: values.description,
      route_name: values.routeName,
      route_url: values.routeUrl,
      trail_id: null,
      trip_id: null,
      distance_km: values.distanceKm,
      elevation_m: values.elevationM,
      duration_min: values.durationMin,
      expected_duration_text: values.expectedDurationText,
      difficulty: values.difficulty,
      required_equipment: values.requiredEquipment,
      eligibility: values.eligibility,
      safety_instructions: values.safetyInstructions,
      registration_status: values.registrationStatus ?? 'not_announced',
      registration_url: values.registrationUrl,
      report_text: values.reportText,
      published,
      archived,
      created_at: at,
      updated_at: at,
    }
    statements.push(
      db
        .prepare(`INSERT INTO rambler_editions (id, year, name, edition_at, timezone, location, meeting_point, description, route_name, route_url, trail_id, trip_id, distance_km, elevation_m, duration_min, expected_duration_text, difficulty, required_equipment, eligibility, safety_instructions, registration_status, registration_url, report_text, published, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(editionId, p.year, name, p.editionAt, edition.timezone, p.location, edition.meeting_point, edition.description, edition.route_name, edition.route_url, null, null, edition.distance_km, edition.elevation_m, edition.duration_min, edition.expected_duration_text, edition.difficulty, edition.required_equipment, edition.eligibility, edition.safety_instructions, edition.registration_status, edition.registration_url, edition.report_text, published, archived, at, at),
    )
    const syncPlan = await planRamblerTripSync(db, edition, user.sub)
    statements.push(...syncPlan.statements)
    outcomeByRow.set(p.rowIndex, { rowIndex: p.rowIndex, status: 'created', editionId })
    auditOutcomes.push({ action: 'rambler.edition.import', editionId, name, year: p.year, tripId: syncPlan.tripId, trailId: syncPlan.trailId })
  }

  if (statements.length > 0) {
    try {
      await db.batch(statements)
    } catch (error) {
      const message = `Import failed and rolled back. Failed to sync hike or save edition: ${error instanceof Error ? error.message : String(error)}`
      const results: ImportResultRow[] = plans.map((p) =>
        p.action === 'skip' ? p.result : { rowIndex: p.rowIndex, status: 'error', message },
      )
      const summary = importSummary(results, rows.length)
      await recordAudit(db, {
        actor: user,
        action: 'rambler.edition.import.execute',
        targetType: 'rambler_import',
        targetId: `import-${Date.now()}`,
        targetLabel: 'RAMBLER CSV import failed',
        outcome: 'failed',
        details: { source: 'csv', total: rows.length, created: 0, replaced: 0, skipped: summary.skipped, errors: summary.errors, rolledBack: true, error: message },
      })
      return privateJson(c, { results, summary, rolledBack: true })
    }
  }

  const results: ImportResultRow[] = plans.map((p) => outcomeByRow.get(p.rowIndex) ?? p.result)
  for (const item of auditOutcomes) {
    await recordAudit(db, {
      actor: user,
      action: item.action,
      targetType: 'rambler_edition',
      targetId: item.editionId,
      targetLabel: item.name,
      details: { year: item.year, source: 'csv', tripId: item.tripId, trailId: item.trailId },
    })
  }
  const summary = importSummary(results, rows.length)
  await recordAudit(db, {
    actor: user,
    action: 'rambler.edition.import.execute',
    targetType: 'rambler_import',
    targetId: `import-${Date.now()}`,
    targetLabel: `RAMBLER CSV import: ${summary.created} created, ${summary.replaced} replaced`,
    outcome: 'success',
    details: { source: 'csv', total: rows.length, created: summary.created, replaced: summary.replaced, skipped: summary.skipped, errors: summary.errors, rolledBack: false },
  })
  return privateJson(c, { results, summary, rolledBack: false })
})
