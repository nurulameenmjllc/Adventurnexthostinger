import { Hono, type Context } from 'hono'

import { isAdminUser, isMasterAdmin } from '../admin'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { id, now } from '../db'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'
import { createNotification } from '../notifications-helper'
import { storyPrefs } from '../stories'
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

async function syncRamblerTrip(db: D1Database, edition: EditionRow, organizerSub: string): Promise<void> {
  if (Number(edition.published) !== 1) return
  if (edition.edition_at == null) return

  const nowMs = now()

  let tripId = edition.trip_id
  let tripExists = false
  if (tripId) {
    const existing = await db.prepare(`SELECT id FROM trips WHERE id = ?`).bind(tripId).first<{ id: string }>()
    tripExists = !!existing
  }

  let trailId = edition.trail_id
  if (trailId) {
    const trailExists = await db.prepare(`SELECT id FROM trails WHERE id = ?`).bind(trailId).first<{ id: string }>()
    if (!trailExists) {
      await db
        .prepare(`INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(trailId, organizerSub, edition.name, text(edition.location, 200) ?? 'Hatta, Dubai', edition.distance_km ?? 0, edition.elevation_m ?? 0, edition.duration_min ?? 0, edition.difficulty ?? 'moderate', nowMs, nowMs)
        .run()
    }
  } else {
    trailId = id()
    // Use batch for atomicity: trail creation + trail_id link happen together or not at all
    await db.batch([
      db.prepare(`INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(trailId, organizerSub, edition.name, text(edition.location, 200) ?? 'Hatta, Dubai', edition.distance_km ?? 0, edition.elevation_m ?? 0, edition.duration_min ?? 0, edition.difficulty ?? 'moderate', nowMs, nowMs),
      db.prepare(`UPDATE rambler_editions SET trail_id = ? WHERE id = ?`).bind(trailId, edition.id),
    ])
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
    await db
      .prepare(`UPDATE trips SET title = ?, meet_at = ?, ends_at = ?, meeting_point = ?, details = ?, timezone = ?, trail_id = ?, updated_at = ? WHERE id = ?`)
      .bind(edition.name, meetAt, endsAt, edition.meeting_point, details, edition.timezone ?? 'Asia/Dubai', trailId, nowMs, tripId)
      .run()
  } else {
    const newTripId = id()
    // Use batch for atomicity: trip creation + trip_id link happen together or not at all
    await db.batch([
      db.prepare(`INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, meeting_point, pace, capacity, details, status, timezone, series_id, recurrence, provenance, created_at, updated_at) VALUES (?, ?, ?, ?, 'hike', ?, ?, ?, 'steady', ?, ?, 'open', ?, 'rambler', 'none', 'rambler', ?, ?)`)
        .bind(newTripId, trailId, organizerSub, edition.name, meetAt, endsAt, edition.meeting_point, null, details, edition.timezone ?? 'Asia/Dubai', nowMs, nowMs),
      db.prepare(`UPDATE rambler_editions SET trip_id = ? WHERE id = ?`).bind(newTripId, edition.id),
    ])
  }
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
  const rows = await db
    .prepare(`SELECT * FROM rambler_editions WHERE published = 1 OR ? = 1 ORDER BY year DESC`)
    .bind(admin ? 1 : 0)
    .all<EditionRow>()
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

/** POST /api/rambler/:year/announcements */
rambler.post('/:year/announcements', async (c) => {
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
    body: `Your verified completion of ${row.name} on ${completedOnRaw} is recorded. It now appears in your Adventure Passport and RAMBLER history. LIVE • LOVE • HIKE`,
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


// ---------------------------------------------------------------------------
// Phase 6 — CSV historical import
// ---------------------------------------------------------------------------

const MAX_CSV_BYTES = 1_000_000
const MAX_CSV_ROWS = 500

const CSV_TEMPLATE_HEADER = [
  'year', 'name', 'editionAt', 'timezone', 'location', 'meetingPoint',
  'description', 'routeName', 'routeUrl', 'distanceKm', 'elevationM',
  'durationMin', 'expectedDurationText', 'difficulty', 'requiredEquipment',
  'eligibility', 'safetyInstructions', 'registrationStatus', 'registrationUrl',
  'reportText', 'published', 'archived',
].join(',')

const CSV_TEMPLATE_EXAMPLE = [
  '2024', 'RAMBLER 2024', '2024-03-15T05:00:00+04:00', 'Asia/Dubai',
  'Hatta, Dubai', 'Hatta Dam car park', '', 'Hatta Ridge Loop', '',
  '25', '1200', '480', '8 hours', 'Hard', '', '', '', 'completed', '', '', '1', '0',
].join(',')

function parseCsv(text: string): { header: string[]; rows: Record<string, string>[] } {
  const records: string[][] = []
  let field = ''
  let row: string[] = []
  let inQuotes = false
  let i = 0
  const len = text.length
  if (len === 0) return { header: [], rows: [] }
  while (i < len) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') { field += '"'; i += 2 } else { inQuotes = false; i++ }
      } else { field += ch; i++ }
    } else {
      if (ch === '"') { inQuotes = true; i++ }
      else if (ch === ',') { row.push(field); field = ''; i++ }
      else if (ch === '\n') { row.push(field); records.push(row); row = []; field = ''; i++ }
      else if (ch === '\r') {
        if (i + 1 < len && text[i + 1] === '\n') { i++ } else { row.push(field); records.push(row); row = []; field = ''; i++ }
      } else { field += ch; i++ }
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); records.push(row) }
  const nonEmpty = records.filter((r) => r.some((f) => f.trim() !== ''))
  if (nonEmpty.length === 0) return { header: [], rows: [] }
  const header = nonEmpty[0].map((h) => h.trim())
  const rows: Record<string, string>[] = []
  for (let r = 1; r < nonEmpty.length; r++) {
    const vals = nonEmpty[r]
    const obj: Record<string, string> = Object.create(null)
    header.forEach((h, idx) => { obj[h] = (vals[idx] ?? '').trim() })
    rows.push(obj)
  }
  return { header, rows }
}

function parseEditionDate(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!trimmed.includes('T')) {
    const parsed = Date.parse(trimmed + 'T00:00:00+04:00')
    return Number.isNaN(parsed) ? null : parsed
  }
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
  for (const field of ['distanceKm', 'elevationM', 'durationMin']) {
    const val = row[field]?.trim()
    if (val) {
      const n = Number(val)
      if (!Number.isFinite(n) || n < 0) errors.push(`Invalid ${field}`)
    }
  }
  for (const field of ['routeUrl', 'registrationUrl']) {
    const val = row[field]?.trim()
    if (val && !isUrl(val)) errors.push(`Invalid ${field} URL`)
  }
  const status = row.registrationStatus?.trim()
  if (status && !(REGISTRATION_STATUSES as readonly string[]).includes(status)) {
    errors.push('Invalid registration status')
  }
  return { errors, warnings }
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
  const normLoc = normalizeLocation(location)
  for (const cand of (candidates.results ?? [])) {
    const candDate = cand.edition_at
    const sameDate = (editionAt === null && candDate === null) || (editionAt !== null && candDate !== null && Math.abs(candDate - editionAt) < 86400000)
    const candLoc = normalizeLocation(cand.location)
    const sameLoc = (normLoc === null && candLoc === null) || (normLoc !== null && candLoc !== null && normLoc === candLoc)
    if (sameDate && sameLoc) { if (!exact) exact = cand }
    else if ((sameDate || sameLoc) && !exact) { if (!partial) partial = cand }
  }
  if (exact) partial = null
  return { exact, partial }
}

/** GET /api/rambler/import/template — download CSV template (master admin only). */
rambler.get('/import/template', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden' }, 403)
  const csv = `${CSV_TEMPLATE_HEADER}\n${CSV_TEMPLATE_EXAMPLE}\n`
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="rambler-import-template.csv"',
    },
  })
})

/** POST /api/rambler/import/preview — parse CSV and return validated rows (master admin only). */
rambler.post('/import/preview', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the Master Admin can import RAMBLER editions.' }, 403)
  const db = c.get('db')
  const body = await c.req.text()
  if (new TextEncoder().encode(body).byteLength > MAX_CSV_BYTES) {
    return c.json({ error: 'too_large', message: 'CSV exceeds maximum size of 1 MB.' }, 413)
  }
  const { header, rows } = parseCsv(body)
  if (rows.length === 0) return c.json({ error: 'bad_request', message: 'No data rows found in CSV.' }, 400)
  if (rows.length > MAX_CSV_ROWS) {
    return c.json({ error: 'too_many_rows', message: `CSV exceeds maximum of ${MAX_CSV_ROWS} data rows.` }, 400)
  }
  const validated = await Promise.all(
    rows.map(async (row, idx) => {
      const { errors, warnings } = validateImportRow(row)
      const year = Number(row.year)
      let editionAt: number | null = null
      if (row.editionAt?.trim()) {
        editionAt = parseEditionDate(row.editionAt.trim())
        if (editionAt === null) errors.push('Invalid edition date')
      }
      const location = row.location?.trim() || null
      let duplicate: { id: string; name: string; year: number; exact: boolean } | null = null
      if (Number.isInteger(year) && year >= 1900 && year <= 2200) {
        const { exact, partial } = await detectImportDuplicates(db, year, editionAt, location)
        if (exact) duplicate = { id: exact.id, name: exact.name, year: exact.year, exact: true }
        else if (partial) { duplicate = { id: partial.id, name: partial.name, year: partial.year, exact: false }; warnings.push(`Possible duplicate: ${partial.name}`) }
      }
      return { rowIndex: idx + 2, data: row, errors, warnings, duplicate, valid: errors.length === 0 }
    }),
  )
  return privateJson(c, { header, rows: validated, total: validated.length, valid: validated.filter((r) => r.valid).length })
})

/** POST /api/rambler/import/execute — import validated rows (master admin only). */
rambler.post('/import/execute', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the Master Admin can import RAMBLER editions.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const body = await c.req.json<{ rows: Array<{ data: Record<string, string>; skip?: boolean; replaceId?: string; confirmReplace?: boolean }> }>().catch(() => ({ rows: [] }))
  const rows = body.rows ?? []
  if (rows.length > MAX_CSV_ROWS) {
    return c.json({ error: 'too_many_rows', message: `Import exceeds maximum of ${MAX_CSV_ROWS} rows.` }, 400)
  }
  const results: Array<{ rowIndex: number; status: string; editionId?: string; message?: string }> = []
  for (let i = 0; i < rows.length; i++) {
    const entry = rows[i]
    const rowIndex = i + 2
    if (entry.skip) { results.push({ rowIndex, status: 'skipped' }); continue }
    const row = entry.data ?? {}
    const { errors } = validateImportRow(row)
    if (errors.length > 0) { results.push({ rowIndex, status: 'error', message: errors.join('; ') }); continue }
    const year = Number(row.year)
    let editionAt: number | null = null
    if (row.editionAt?.trim()) editionAt = parseEditionDate(row.editionAt.trim())
    const location = row.location?.trim() || null
    const { exact: dupExact } = await detectImportDuplicates(db, year, editionAt, location)
    const isDuplicate = !!dupExact
    if (entry.replaceId) {
      const existing = await editionById(db, entry.replaceId)
      if (!existing) { results.push({ rowIndex, status: 'error', message: 'Edition to replace not found' }); continue }
      if (existing.year !== year) { results.push({ rowIndex, status: 'error', message: 'Year does not match' }); continue }
      const existingDate = existing.edition_at
      const dateMatch = (existingDate === null && editionAt === null) || (existingDate !== null && editionAt !== null && Math.abs(existingDate - editionAt) < 86400000)
      if (!dateMatch) { results.push({ rowIndex, status: 'error', message: 'Date does not match' }); continue }
      const existingLoc = normalizeLocation(existing.location)
      const newLoc = normalizeLocation(location)
      const locMatch = (existingLoc === null && newLoc === null) || (existingLoc !== null && newLoc !== null && existingLoc === newLoc)
      if (!locMatch) { results.push({ rowIndex, status: 'error', message: 'Location does not match' }); continue }
      if (!entry.confirmReplace) { results.push({ rowIndex, status: 'error', message: 'Replacement requires confirmation' }); continue }
      if (!isDuplicate || dupExact?.id !== entry.replaceId) { results.push({ rowIndex, status: 'error', message: 'Not a detected duplicate' }); continue }
      const at = now()
      const regStatus = (REGISTRATION_STATUSES as readonly string[]).includes(row.registrationStatus?.trim()) ? row.registrationStatus.trim() : existing.registration_status
      await db.prepare(`UPDATE rambler_editions SET name = ?, edition_at = ?, timezone = ?, location = ?, meeting_point = ?, description = ?, route_name = ?, route_url = ?, distance_km = ?, elevation_m = ?, duration_min = ?, expected_duration_text = ?, difficulty = ?, required_equipment = ?, eligibility = ?, safety_instructions = ?, registration_status = ?, registration_url = ?, report_text = ?, published = ?, archived = ?, updated_at = ? WHERE id = ?`).bind(row.name?.trim() || existing.name, editionAt, row.timezone?.trim() || existing.timezone, location, row.meetingPoint?.trim() || existing.meeting_point, row.description?.trim() || existing.description, row.routeName?.trim() || existing.route_name, row.routeUrl?.trim() || existing.route_url, row.distanceKm?.trim() ? Number(row.distanceKm) : existing.distance_km, row.elevationM?.trim() ? Number(row.elevationM) : existing.elevation_m, row.durationMin?.trim() ? Number(row.durationMin) : existing.duration_min, row.expectedDurationText?.trim() || existing.expected_duration_text, row.difficulty?.trim() || existing.difficulty, row.requiredEquipment?.trim() || existing.required_equipment, row.eligibility?.trim() || existing.eligibility, row.safetyInstructions?.trim() || existing.safety_instructions, regStatus, row.registrationUrl?.trim() || existing.registration_url, row.reportText?.trim() || existing.report_text, row.published === '1' ? 1 : row.published === '0' ? 0 : existing.published, row.archived === '1' ? 1 : row.archived === '0' ? 0 : existing.archived, at, entry.replaceId).run()
      const updated = await editionById(db, entry.replaceId)
      if (updated && Number(updated.published) === 1) {
        try { await syncRamblerTrip(db, updated, user.sub) }
        catch (err) {
          // Put the whole edition record back, not only its flags: a failed
          // replacement must not leave new imported fields or a new trail link.
          const broken = await editionById(db, entry.replaceId)
          await db
            .prepare(
              `UPDATE rambler_editions
               SET name = ?, edition_at = ?, timezone = ?, location = ?, meeting_point = ?, description = ?,
                   route_name = ?, route_url = ?, trail_id = ?, trip_id = ?, distance_km = ?, elevation_m = ?,
                   duration_min = ?, expected_duration_text = ?, difficulty = ?, required_equipment = ?,
                   eligibility = ?, safety_instructions = ?, registration_status = ?, registration_url = ?,
                   report_text = ?, published = ?, archived = ?, updated_at = ?
               WHERE id = ?`,
            )
            .bind(
              existing.name, existing.edition_at, existing.timezone, existing.location, existing.meeting_point,
              existing.description, existing.route_name, existing.route_url, existing.trail_id, existing.trip_id,
              existing.distance_km, existing.elevation_m, existing.duration_min, existing.expected_duration_text,
              existing.difficulty, existing.required_equipment, existing.eligibility, existing.safety_instructions,
              existing.registration_status, existing.registration_url, existing.report_text, existing.published,
              existing.archived, existing.updated_at, entry.replaceId,
            )
            .run()
          if (broken?.trail_id && broken.trail_id !== existing.trail_id) {
            await db.prepare(`DELETE FROM trails WHERE id = ?`).bind(broken.trail_id).run()
          }
          if (broken?.trip_id && broken.trip_id !== existing.trip_id) {
            await db.prepare(`DELETE FROM trips WHERE id = ?`).bind(broken.trip_id).run()
          }
          results.push({ rowIndex, status: 'error', message: `Failed to sync hike: ${err instanceof Error ? err.message : String(err)}` })
          continue
        }
      }
      await recordAudit(db, { actor: user, action: 'rambler.edition.import.replace', targetType: 'rambler_edition', targetId: entry.replaceId, targetLabel: updated?.name ?? existing.name, details: { year, source: 'csv' } })
      results.push({ rowIndex, status: 'replaced', editionId: entry.replaceId })
      continue
    }
    if (isDuplicate) { results.push({ rowIndex, status: 'error', message: 'Duplicate edition exists. Use replace or skip.' }); continue }
    const editionId = id()
    const name = row.name?.trim() || `RAMBLER ${year}`
    const at2 = now()
    const regStatus = (REGISTRATION_STATUSES as readonly string[]).includes(row.registrationStatus?.trim()) ? row.registrationStatus.trim() : 'not_announced'
    await db.prepare(`INSERT INTO rambler_editions (id, year, name, edition_at, timezone, location, meeting_point, description, route_name, route_url, trail_id, trip_id, distance_km, elevation_m, duration_min, expected_duration_text, difficulty, required_equipment, eligibility, safety_instructions, registration_status, registration_url, report_text, published, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(editionId, year, name, editionAt, row.timezone?.trim() || null, location, row.meetingPoint?.trim() || null, row.description?.trim() || null, row.routeName?.trim() || null, row.routeUrl?.trim() || null, null, null, row.distanceKm?.trim() ? Number(row.distanceKm) : null, row.elevationM?.trim() ? Number(row.elevationM) : null, row.durationMin?.trim() ? Number(row.durationMin) : null, row.expectedDurationText?.trim() || null, row.difficulty?.trim() || null, row.requiredEquipment?.trim() || null, row.eligibility?.trim() || null, row.safetyInstructions?.trim() || null, regStatus, row.registrationUrl?.trim() || null, row.reportText?.trim() || null, row.published === '1' ? 1 : 0, row.archived === '1' ? 1 : 0, at2, at2).run()
    await recordAudit(db, { actor: user, action: 'rambler.edition.import', targetType: 'rambler_edition', targetId: editionId, targetLabel: name, details: { year, source: 'csv' } })
    const row2 = await editionById(db, editionId)
    if (row2 && Number(row2.published) === 1) {
      try { await syncRamblerTrip(db, row2, user.sub) }
      catch (err) {
        // A failed sync must not leave a published edition or orphan links.
        const broken = await editionById(db, editionId)
        await db.prepare(`DELETE FROM rambler_editions WHERE id = ?`).bind(editionId).run()
        if (broken?.trip_id) await db.prepare(`DELETE FROM trips WHERE id = ?`).bind(broken.trip_id).run()
        if (broken?.trail_id) await db.prepare(`DELETE FROM trails WHERE id = ?`).bind(broken.trail_id).run()
        results.push({ rowIndex, status: 'error', message: `Failed to sync hike: ${err instanceof Error ? err.message : String(err)}` })
        continue
      }
    }
    results.push({ rowIndex, status: 'created', editionId })
  }
  const summary = {
    total: rows.length,
    created: results.filter((r) => r.status === 'created').length,
    replaced: results.filter((r) => r.status === 'replaced').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    errors: results.filter((r) => r.status === 'error').length,
  }
  return privateJson(c, { results, summary })
})
