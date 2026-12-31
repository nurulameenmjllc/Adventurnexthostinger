import { Hono } from 'hono'

import { isAdminUser, isMasterAdmin } from '../admin'
import { notifyAllAdmins } from '../notifications-helper'
import { privateJson } from '../auth'
import {
  LOG_SELECT,
  NOT_SOCIAL_EVENT_TRAIL,
  TRAIL_SELECT,
  TRIP_SELECT,
  hueFor,
  id,
  likeContains,
  mapLog,
  mapRef,
  mapTrail,
  mapTrip,
  now,
  realignGeneratedTitles,
} from '../db'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'
import { canonicalCountry } from '../../shared/community'
import { DIFFICULTIES, FOUR_BY_FOUR_OPTIONS, TRAIL_CONDITIONS, TRAIL_MARKINGS, TRAIL_TYPES, UAE_EMIRATES, type Difficulty, type FourByFour, type TrailCondition, type TrailMarking, type TrailReport, type TrailType, type UaeEmirate } from '../../shared/types'
import { isWikilocUrl, wikilocTrailId } from '../../shared/wikiloc'
export const trails = new Hono<AppContext>()

const SELECT = TRAIL_SELECT

/**
 * Condition reports join their author, because a report without a name is not
 * useful when a hiker wants to ask what they found.
 */
const REPORT_SELECT = `
  SELECT r.*, h.sub AS hiker_sub, h.name AS hiker_name, h.hue AS hiker_hue,
         h.avatar_key AS hiker_avatar, h.picture AS hiker_picture
  FROM trail_reports r
  JOIN hikers h ON h.sub = r.author_sub
`

const REPORT_CONDITIONS = new Set<string>(TRAIL_CONDITIONS.map((condition) => condition.key))

function mapTrailReport(row: Record<string, unknown>): TrailReport {
  const createdAt = Number(row.created_at)
  return {
    id: String(row.id),
    trailId: String(row.trail_id),
    condition: row.condition as TrailCondition,
    note: (row.note as string | null) ?? null,
    createdAt,
    // Rows from before reconfirmation confirm themselves once, when written.
    lastConfirmedAt: row.last_confirmed_at === null || row.last_confirmed_at === undefined ? createdAt : Number(row.last_confirmed_at),
    confirmedCount: Math.max(1, Number(row.confirmed_count ?? 1)),
    resolvedAt: row.resolved_at === null || row.resolved_at === undefined ? null : Number(row.resolved_at),
    resolvedBy: (row.resolved_by as string | null) ?? null,
    author: {
      sub: String(row.hiker_sub),
      name: String(row.hiker_name),
      hue: Number(row.hiker_hue ?? 140),
      avatarKey: (row.hiker_avatar as string | null) ?? null,
      previousAvatarKey: null,
      previousAvatarExpiresAt: null,
      picture: (row.hiker_picture as string | null) ?? null,
    },
  }
}

async function listTrailReports(db: AppContext['Variables']['db'], trailId: string): Promise<TrailReport[]> {
  const rows = await db.prepare(`${REPORT_SELECT} WHERE r.trail_id = ? ORDER BY r.created_at DESC LIMIT 20`).bind(trailId).all()
  return (rows.results ?? []).map((row) => mapTrailReport(row as Record<string, unknown>))
}

trails.get('/', async (c) => {
  const q = (c.req.query('q') ?? '').trim()
  const difficulty = c.req.query('difficulty')
  const region = c.req.query('region')
  const sort = c.req.query('sort') ?? 'popular'
  const gps = c.req.query('gps')
  const familyFriendly = c.req.query('familyFriendly')
  const marking = c.req.query('marking')
  const fourByFour = c.req.query('fourByFour')
  const trailType = c.req.query('trailType')
  const emirate = c.req.query('emirate')
  const db = c.get('db')
  // Duplicate imported routes were collapsed once by the seed step under its
  // community_meta claim (see mergeDuplicateTrails); reading the library never
  // writes to the trail table.
  // The library is a list of routes. Imported social events (dinners, bowling,
  // donation drives) stay out of the grid by their trip category, not by a
  // missing length, so a route with no distance is still listed.
  const where: string[] = [NOT_SOCIAL_EVENT_TRAIL]
  const binds: unknown[] = [now()]
  if (q) {
    where.push(`(t.name LIKE ? ESCAPE '\\' OR t.region LIKE ? ESCAPE '\\' OR t.summary LIKE ? ESCAPE '\\')`)
    const like = likeContains(q)
    binds.push(like, like, like)
  }
  if (difficulty && DIFFICULTIES.includes(difficulty as Difficulty)) {
    where.push(`t.difficulty = ?`)
    binds.push(difficulty)
  }
  if (region) {
    where.push(`t.region = ?`)
    binds.push(region)
  }
  // Same test the library card uses to show its GPS badge.
  if (gps === '1') {
    where.push(`t.wikiloc_url IS NOT NULL AND TRIM(t.wikiloc_url) <> ''`)
  }
  // The practical details members fill in on the trail form are filters too.
  if (marking && TRAIL_MARKINGS.some((entry) => entry.key === marking)) {
    where.push(`t.trail_marking = ?`)
    binds.push(marking)
  }
  if (fourByFour && FOUR_BY_FOUR_OPTIONS.some((entry) => entry.key === fourByFour)) {
    where.push(`t.four_by_four = ?`)
    binds.push(fourByFour)
  }
  if (trailType && TRAIL_TYPES.some((entry) => entry.key === trailType)) {
    where.push(`t.trail_type = ?`)
    binds.push(trailType)
  }
  if (emirate && UAE_EMIRATES.some((name) => name === emirate)) {
    where.push(`t.emirate = ?`)
    binds.push(emirate)
  }
  if (familyFriendly === '1') {
    where.push(`t.family_friendly = 1`)
  }
  const order = sort === 'name' ? 't.name COLLATE NOCASE' : sort === 'distance' ? 't.distance_km DESC' : 'log_count DESC, t.name COLLATE NOCASE'
  const [rows, regions] = await db.batch([
    db
      .prepare(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${order}`)
      .bind(...binds),
    db.prepare(`SELECT DISTINCT region FROM trails t WHERE ${NOT_SOCIAL_EVENT_TRAIL} ORDER BY region COLLATE NOCASE`).bind(),
  ])
  return privateJson(c, {
    items: (rows.results as Record<string, unknown>[]).map(mapTrail),
    regions: (regions.results as { region: string }[]).map((r) => r.region),
  })
})

trails.get('/:id', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const trailId = c.req.param('id')
  const [row, tripRows, ascents, creator, reportRows] = await db.batch([
    db.prepare(`${SELECT} WHERE t.id = ?`).bind(now(), trailId),
    db.prepare(`${TRIP_SELECT} WHERE p.trail_id = ? AND p.meet_at >= ? AND p.status = 'open' ORDER BY p.meet_at ASC LIMIT 6`).bind(viewer, viewer, trailId, now()),
    db.prepare(`${LOG_SELECT} WHERE l.trail_id = ? ORDER BY l.hiked_on DESC LIMIT 15`).bind(trailId),
    db.prepare(`SELECT * FROM hikers WHERE sub = (SELECT created_by FROM trails WHERE id = ?)`).bind(trailId),
    db.prepare(`${REPORT_SELECT} WHERE r.trail_id = ? ORDER BY r.created_at DESC LIMIT 20`).bind(trailId),
  ])

  const trail = row.results[0]
  if (!trail) return c.json({ error: 'Not found.' }, 404)
  const creatorRow = creator.results[0]
  return privateJson(c, {
    trail: mapTrail(trail as Record<string, unknown>),
    creator: creatorRow ? mapRef(creatorRow as Record<string, unknown>) : null,
    trips: (tripRows.results as Record<string, unknown>[]).map(mapTrip),
    ascents: (ascents.results as Record<string, unknown>[]).map(mapLog),
    reports: (reportRows.results as Record<string, unknown>[]).map(mapTrailReport),
  })
})

/** Every condition report for a trail, newest first. */
trails.get('/:id/reports', async (c) => {
  const db = c.get('db')
  const trailId = c.req.param('id')
  const trail = await db.prepare(`SELECT id FROM trails WHERE id = ?`).bind(trailId).first()
  if (!trail) return c.json({ error: 'Not found.' }, 404)
  return privateJson(c, { items: await listTrailReports(db, trailId) })
})

/**
 * Any signed-in member can say what the trail is like today. A member is capped
 * at three reports per trail a day so one person cannot bury the page.
 */
trails.post('/:id/reports', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const trailId = c.req.param('id')
  const trail = await db.prepare(`SELECT id FROM trails WHERE id = ?`).bind(trailId).first<{ id: string }>()
  if (!trail) return c.json({ error: 'Not found.' }, 404)

  const body = await c.req.json<{ condition?: string; note?: string }>().catch(() => ({}) as { condition?: string; note?: string })
  if (!body.condition || !REPORT_CONDITIONS.has(body.condition)) {
    return c.json({ error: 'bad_request', message: 'Choose the condition you found on the trail.' }, 400)
  }
  const condition = body.condition as TrailCondition
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : ''
  // A hazard or closure with no explanation leaves the next hiker guessing.
  if ((condition === 'hazard' || condition === 'closed') && !note) {
    return c.json({ error: 'bad_request', message: 'Add a line about what is blocking the trail.' }, 400)
  }

  const since = now() - 24 * 60 * 60 * 1000
  const recent = await db
    .prepare(`SELECT COUNT(*) AS n FROM trail_reports WHERE trail_id = ? AND author_sub = ? AND created_at > ?`)
    .bind(trailId, user.sub, since)
    .first<{ n: number }>()
  if (Number(recent?.n ?? 0) >= 3) {
    return c.json({ error: 'too_many_requests', message: 'You have reported this trail three times today. Add more tomorrow.' }, 429)
  }

  const reportId = id()
  const at = now()
  await db
    .prepare(
      `INSERT INTO trail_reports (id, trail_id, author_sub, condition, note, created_at, last_confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(reportId, trailId, user.sub, condition, note || null, at, at)
    .run()

  // Notify admins about the trail report (best-effort, non-blocking).
  try {
    await notifyAllAdmins(db, c.env, {
      type: 'trail_report',
      title: `Trail report: ${condition}`,
      body: `${user.name ?? user.email ?? 'A member'} reported a ${condition} condition${note ? ': ' + note.slice(0, 100) : ''}.`,
      link: `/trails/${trailId}`,
    })
  } catch {
    // Best effort.
  }

  const created = await db.prepare(`${REPORT_SELECT} WHERE r.id = ?`).bind(reportId).first()
  return privateJson(
    c,
    { report: created ? mapTrailReport(created as Record<string, unknown>) : null, items: await listTrailReports(db, trailId) },
    201,
  )
})

/** An admin marks a report no longer current; the row stays as history. */
trails.patch('/:id/reports/:reportId', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only admins can resolve trail reports.' }, 403)
  }
  const db = c.get('db')
  const trailId = c.req.param('id')
  const reportId = c.req.param('reportId')
  const existing = await db
    .prepare(`SELECT id FROM trail_reports WHERE id = ? AND trail_id = ?`)
    .bind(reportId, trailId)
    .first()
  if (!existing) return c.json({ error: 'Not found.' }, 404)

  await db
    .prepare(`UPDATE trail_reports SET resolved_at = COALESCE(resolved_at, ?), resolved_by = COALESCE(resolved_by, ?) WHERE id = ?`)
    .bind(now(), c.get('user').sub, reportId)
    .run()

  return privateJson(c, { items: await listTrailReports(db, trailId) })
})

/**
 * One tap of "still like this": a signed-in member vouches that the report still
 * describes the trail, which restarts its validity window. There is no note to
 * write, and the tap counts once per member per UTC day, so a single hiker cannot
 * keep a lapsed report alive by tapping repeatedly while a colleague can still
 * add their own confirmation the same day. The author is already the report's
 * first voice, so renewing their own report moves the clock without inflating
 * the count.
 */
trails.post('/:id/reports/:reportId/confirm', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const trailId = c.req.param('id')
  const reportId = c.req.param('reportId')
  const existing = await db
    .prepare(`SELECT id, author_sub, resolved_at FROM trail_reports WHERE id = ? AND trail_id = ?`)
    .bind(reportId, trailId)
    .first<{ id: string; author_sub: string; resolved_at: number | null }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  if (existing.resolved_at !== null) {
    return c.json({ error: 'resolved', message: 'This report has been resolved, so it can no longer be confirmed.' }, 409)
  }

  const at = now()
  const claim = await db
    .prepare(
      `INSERT OR IGNORE INTO trail_report_confirmations (report_id, hiker_sub, confirmed_day, created_at) VALUES (?, ?, ?, ?)`,
    )
    .bind(reportId, user.sub, Math.floor(at / 86_400_000), at)
    .run()
  const alreadyConfirmed = Number(claim.meta.changes ?? 0) === 0

  if (!alreadyConfirmed) {
    const addsVoice = user.sub !== existing.author_sub ? 1 : 0
    await db
      .prepare(`UPDATE trail_reports SET last_confirmed_at = ?, confirmed_count = confirmed_count + ? WHERE id = ?`)
      .bind(at, addsVoice, reportId)
      .run()
  }

  const row = await db.prepare(`${REPORT_SELECT} WHERE r.id = ?`).bind(reportId).first()
  return privateJson(c, {
    report: row ? mapTrailReport(row as Record<string, unknown>) : null,
    alreadyConfirmed,
    items: await listTrailReports(db, trailId),
  })
})

type TrailInput = {
  name?: string
  region?: string
  country?: string | null
  distanceKm?: number | string
  elevationM?: number | string
  elevationLossM?: number | string
  durationMin?: number | string
  difficulty?: string
  trailType?: string | null
  trailMarking?: string | null
  emirate?: string | null
  parkingUrl?: string | null
  parkingName?: string | null
  parkingAddress?: string | null
  parkingLat?: number | null
  parkingLng?: number | null
  parkingPlaceId?: string | null
  fourByFour?: string | null
  familyFriendly?: boolean | number | string
  terrain?: string | null
  terrainTypes?: string[] | null
  summary?: string | null
  description?: string | null
  bestSeason?: string | null
  bestSeasonFromMonth?: number | null
  bestSeasonToMonth?: number | null
  wikilocUrl?: string | null
  isSummit?: boolean
  summitName?: string | null
}

/** Only a real Wikiloc trail link is stored; anything else is refused, not dropped. */
function wikilocValue(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  return value.trim().slice(0, 300)
}

function wikilocError(value: unknown): string | null {
  const raw = wikilocValue(value)
  if (!raw) return null
  if (!isWikilocUrl(raw) || !wikilocTrailId(raw)) return 'Paste a Wikiloc trail link, for example a wikiloc.com trail page.'
  return null
}

/** Any web map link is fine for parking: Google Maps, Apple Maps, a pin drop. */
function parkingValue(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  return value.trim().slice(0, 500)
}

function parkingError(value: unknown): string | null {
  const raw = parkingValue(value)
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol === 'http:' || url.protocol === 'https:') return null
  } catch {
    // fall through to the explanation below
  }
  return 'Paste a parking link starting with http:// or https://.'
}

const clampNum = (value: unknown, max: number) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.min(Math.max(n, 0), max)
}

function cleanTrail(input: TrailInput) {
  const difficulty = DIFFICULTIES.includes(input.difficulty as Difficulty) ? (input.difficulty as Difficulty) : 'moderate'
  const terrainTypes = Array.isArray(input.terrainTypes)
    ? input.terrainTypes.map((v) => String(v).trim()).filter(Boolean).slice(0, 50)
    : input.terrainTypes === null
      ? []
      : input.terrain
        ? [String(input.terrain).trim()].filter(Boolean)
        : []
  const terrain = terrainTypes.length ? terrainTypes.join(', ') : null
  return {
    name: input.name?.trim().slice(0, 100) ?? '',
    region: input.region?.trim().slice(0, 100) ?? '',
    // A country the list has renamed (the old 'Congo') is stored under its
    // current name, so editing a legacy trail settles it.
    country: canonicalCountry(input.country?.slice(0, 60) ?? '') || null,
    // Two decimals, not one: an imported route of 9.11 km has to survive an edit
    // round trip unchanged instead of snapping to 9.1.
    distanceKm: Math.round(clampNum(input.distanceKm, 500) * 100) / 100,
    elevationM: Math.round(clampNum(input.elevationM, 10000)),
    elevationLossM: Math.round(clampNum(input.elevationLossM, 10000)),
    durationMin: Math.round(clampNum(input.durationMin, 60 * 72)),
    difficulty,
    trailType: TRAIL_TYPES.some((entry) => entry.key === input.trailType) ? (input.trailType as TrailType) : null,
    trailMarking: TRAIL_MARKINGS.some((entry) => entry.key === input.trailMarking) ? (input.trailMarking as TrailMarking) : null,
    emirate: UAE_EMIRATES.some((name) => name === input.emirate) ? (input.emirate as UaeEmirate) : null,
    parkingUrl: parkingValue(input.parkingUrl),
    parkingName: input.parkingName === undefined ? null : (input.parkingName?.trim().slice(0, 120) || null),
    parkingAddress: input.parkingAddress === undefined ? null : (input.parkingAddress?.trim().slice(0, 240) || null),
    parkingLat: input.parkingLat === undefined ? null : (input.parkingLat === null ? null : (Number.isFinite(Number(input.parkingLat)) ? Number(input.parkingLat) : null)),
    parkingLng: input.parkingLng === undefined ? null : (input.parkingLng === null ? null : (Number.isFinite(Number(input.parkingLng)) ? Number(input.parkingLng) : null)),
    parkingPlaceId: input.parkingPlaceId === undefined ? null : (input.parkingPlaceId?.trim().slice(0, 120) || null),
    fourByFour: FOUR_BY_FOUR_OPTIONS.some((entry) => entry.key === input.fourByFour) ? (input.fourByFour as FourByFour) : null,
    familyFriendly: input.familyFriendly === true || input.familyFriendly === 1 || input.familyFriendly === '1' ? 1 : 0,
    terrain,
    terrainTypes,

    summary: input.summary?.trim().slice(0, 240) || null,
    description: input.description?.trim().slice(0, 2000) || null,
    bestSeasonFromMonth: input.bestSeasonFromMonth === undefined ? null : (input.bestSeasonFromMonth === null ? null : Number(input.bestSeasonFromMonth)),
    bestSeasonToMonth: input.bestSeasonToMonth === undefined ? null : (input.bestSeasonToMonth === null ? null : Number(input.bestSeasonToMonth)),
    bestSeason: (() => {
      const from = input.bestSeasonFromMonth === undefined ? null : (input.bestSeasonFromMonth === null ? null : Number(input.bestSeasonFromMonth))
      const to = input.bestSeasonToMonth === undefined ? null : (input.bestSeasonToMonth === null ? null : Number(input.bestSeasonToMonth))
      const months = ['January','February','March','April','May','June','July','August','September','October','November','December']
      if (from && to && from >= 1 && from <= 12 && to >= 1 && to <= 12) return `${months[from - 1]} – ${months[to - 1]}`
      if (input.bestSeason === undefined) return null
      return input.bestSeason?.trim().slice(0, 80) || null
    })(),
    wikilocUrl: wikilocValue(input.wikilocUrl),
  }
}

trails.post('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only admins can add trails.' }, 403)
  }
  const owner = user.sub
  const input = await c.req.json<TrailInput>()
  const wikilocProblem = wikilocError(input.wikilocUrl)
  if (wikilocProblem) return c.json({ error: wikilocProblem }, 400)
  const parkingProblem = parkingError(input.parkingUrl)
  if (parkingProblem) return c.json({ error: parkingProblem }, 400)
  const body = cleanTrail(input)
  if (!body.name) return c.json({ error: 'A trail name is required.' }, 400)
  if (!body.region) return c.json({ error: 'Add the region this trail is in.' }, 400)
  if (body.distanceKm <= 0) return c.json({ error: 'Distance should be greater than zero.' }, 400)
  const trailId = id()
  const t = now()
  await db
    .prepare(
      `INSERT INTO trails (id, created_by, name, region, country, distance_km, elevation_m, elevation_loss_m, duration_min, difficulty, trail_type, trail_marking, emirate, parking_url, parking_name, parking_address, parking_lat, parking_lng, parking_place_id, four_by_four, family_friendly, terrain, terrain_types, summary, description, best_season, best_season_from_month, best_season_to_month, wikiloc_url, hue, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      trailId,
      owner,
      body.name,
      body.region,
      body.country,
      body.distanceKm,
      body.elevationM,
      body.elevationLossM,
      body.durationMin,
      body.difficulty,
      body.trailType,
      body.trailMarking,
      body.emirate,
      body.parkingUrl,
      body.parkingName,
      body.parkingAddress,
      body.parkingLat,
      body.parkingLng,
      body.parkingPlaceId,
      body.fourByFour,
      body.familyFriendly,
      body.terrain,
      JSON.stringify(body.terrainTypes),
      body.summary,
      body.description,
      body.bestSeason,
      body.bestSeasonFromMonth,
      body.bestSeasonToMonth,
      body.wikilocUrl,
      (hueFor(body.name) % 90) + 100,
      t,
      t,
    )
    .run()
  const row = await db.prepare(`${SELECT} WHERE t.id = ?`).bind(t, trailId).first()
  return privateJson(c, { trail: mapTrail(row as Record<string, unknown>) }, 201)
})

trails.patch('/:id', async (c) => {
  const db = c.get('db')
  const owner = c.get('user').sub
  const trailId = c.req.param('id')
  const existing = await db.prepare(`SELECT * FROM trails WHERE id = ?`).bind(trailId).first<Record<string, unknown>>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  // The member who added it, or an admin: imported trails have no owner, so
  // otherwise nobody could ever fill in their details.
  if (existing.created_by !== owner && !isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'Only the member who added this trail, or an admin, can edit it.' }, 403)
  }
  const input = await c.req.json<TrailInput>()
  const wikilocProblem = wikilocError(input.wikilocUrl)
  if (wikilocProblem) return c.json({ error: wikilocProblem }, 400)
  const parkingProblem = parkingError(input.parkingUrl)
  if (parkingProblem) return c.json({ error: parkingProblem }, 400)
  const merged = cleanTrail({
    name: input.name ?? (existing.name as string),
    region: input.region ?? (existing.region as string),
    country: input.country === undefined ? (existing.country as string | null) : input.country,
    distanceKm: input.distanceKm ?? Number(existing.distance_km),
    elevationM: input.elevationM ?? Number(existing.elevation_m),
    elevationLossM: input.elevationLossM ?? Number(existing.elevation_loss_m),
    durationMin: input.durationMin ?? Number(existing.duration_min),
    difficulty: input.difficulty ?? (existing.difficulty as string),
    trailType: input.trailType === undefined ? (existing.trail_type as string | null) : input.trailType,
    trailMarking: input.trailMarking === undefined ? (existing.trail_marking as string | null) : input.trailMarking,
    emirate: input.emirate === undefined ? (existing.emirate as string | null) : input.emirate,
    parkingUrl: input.parkingUrl === undefined ? (existing.parking_url as string | null) : input.parkingUrl,
    parkingName: input.parkingName === undefined ? (existing.parking_name as string | null) : input.parkingName,
    parkingAddress: input.parkingAddress === undefined ? (existing.parking_address as string | null) : input.parkingAddress,
    parkingLat: input.parkingLat === undefined ? (existing.parking_lat as number | null) : input.parkingLat,
    parkingLng: input.parkingLng === undefined ? (existing.parking_lng as number | null) : input.parkingLng,
    parkingPlaceId: input.parkingPlaceId === undefined ? (existing.parking_place_id as string | null) : input.parkingPlaceId,
    fourByFour: input.fourByFour === undefined ? (existing.four_by_four as string | null) : input.fourByFour,
    familyFriendly: input.familyFriendly ?? Number(existing.family_friendly ?? 0),
    terrain: input.terrain === undefined && input.terrainTypes === undefined ? (existing.terrain as string | null) : input.terrain,
    terrainTypes: input.terrainTypes === undefined ? (existing.terrain_types ? JSON.parse(String(existing.terrain_types)) : (existing.terrain ? [String(existing.terrain)] : null)) : input.terrainTypes,
    summary: input.summary === undefined ? (existing.summary as string | null) : input.summary,
    description: input.description === undefined ? (existing.description as string | null) : input.description,
    bestSeason: (input.bestSeasonFromMonth !== undefined || input.bestSeasonToMonth !== undefined) ? null : (input.bestSeason === undefined ? (existing.best_season as string | null) : input.bestSeason),
    bestSeasonFromMonth: input.bestSeasonFromMonth === undefined ? (existing.best_season_from_month as number | null) : input.bestSeasonFromMonth,
    bestSeasonToMonth: input.bestSeasonToMonth === undefined ? (existing.best_season_to_month as number | null) : input.bestSeasonToMonth,
    wikilocUrl: input.wikilocUrl === undefined ? (existing.wikiloc_url as string | null) : input.wikilocUrl,
  })
  if (!merged.name || !merged.region) return c.json({ error: 'Name and region are required.' }, 400)
  await db
    .prepare(
      `UPDATE trails SET name = ?, region = ?, country = ?, distance_km = ?, elevation_m = ?, elevation_loss_m = ?, duration_min = ?, difficulty = ?, trail_type = ?, trail_marking = ?, emirate = ?, parking_url = ?, parking_name = ?, parking_address = ?, parking_lat = ?, parking_lng = ?, parking_place_id = ?, four_by_four = ?, family_friendly = ?, terrain = ?, terrain_types = ?, summary = ?, description = ?, best_season = ?, best_season_from_month = ?, best_season_to_month = ?, wikiloc_url = ?, is_summit = ?, summit_name = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(
      merged.name,
      merged.region,
      merged.country,
      merged.distanceKm,
      merged.elevationM,
      merged.elevationLossM,
      merged.durationMin,
      merged.difficulty,
      merged.trailType,
      merged.trailMarking,
      merged.emirate,
      merged.parkingUrl,
      merged.parkingName,
      merged.parkingAddress,
      merged.parkingLat,
      merged.parkingLng,
      merged.parkingPlaceId,
      merged.fourByFour,
      merged.familyFriendly,
      merged.terrain,
      JSON.stringify(merged.terrainTypes),
      merged.summary,
      merged.description,
      merged.bestSeason,
      merged.bestSeasonFromMonth,
      merged.bestSeasonToMonth,
      merged.wikilocUrl,
      // A verified summit is set by the Master Admin only. An ordinary edit
      // keeps whatever is stored, so a summit cannot be claimed by editing.
      isMasterAdmin(c.env, c.get('user')) && input.isSummit !== undefined ? (input.isSummit ? 1 : 0) : Number(existing.is_summit ?? 0),
      isMasterAdmin(c.env, c.get('user')) && input.summitName !== undefined ? (String(input.summitName).trim().slice(0, 120) || null) : ((existing.summit_name as string | null) ?? null),
      now(),
      trailId,
    )
    .run()
  // The archive's placeholders carry this trail's name, so a rename has to reach
  // them too. It writes nothing when they already agree.
  await realignGeneratedTitles(db, trailId)
  const row = await db.prepare(`${SELECT} WHERE t.id = ?`).bind(now(), trailId).first()
  return privateJson(c, { trail: mapTrail(row as Record<string, unknown>) })
})

/** A trail photo is a cover shot, not a gallery: one image, replaced in place. */
const TRAIL_PHOTO_MAX_BYTES = 8 * 1024 * 1024

/** The one photo shown for a trail, replaced or removed by whoever may edit it. */
trails.put('/:id/photo', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const trailId = c.req.param('id')
  const trail = await db
    .prepare(`SELECT created_by, photo_key FROM trails WHERE id = ?`)
    .bind(trailId)
    .first<{ created_by: string; photo_key: string | null }>()
  if (!trail) return c.json({ error: 'Not found.' }, 404)
  if (trail.created_by !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'Only the member who added this trail, or an admin, can change its photo.' }, 403)
  }
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Trail photo uploads need R2 storage named FILES.' }, 503)

  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size < 1) return c.json({ error: 'Choose a photo to upload.' }, 400)
  if (!file.type.startsWith('image/')) return c.json({ error: 'Please upload an image file.' }, 400)
  if (file.size > TRAIL_PHOTO_MAX_BYTES) return c.json({ error: 'That photo is too large (max 8 MB).' }, 400)

  // A fresh key per upload: the photo URL is cached by year, so replacing the
  // object under the same key would leave browsers on the old shot.
  const key = `trails/${trailId}/photo-${id()}`
  const body = await readImageUpload(file)
  // Optimize image for Node hosts; on Cloudflare Workers fall back to original
  // Attempt to optimize - on Node hosts with Sharp available
  try {
    // Store sanitized image and create optimized versions
    await bucket.put(key, body, { httpMetadata: { contentType: file.type } })
    // Record optimization in DB - original size, optimized size (same as original for now), savings
    await db.prepare(
      `INSERT INTO image_optimisations (stored_key, original_key, original_format, original_size_bytes, optimized_size_bytes, savings_bytes, savings_percent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'))`
    ).bind(key, key, file.type, body.length, body.length, 0, 0).run()
  } catch (e) {
    // Fallback: store sanitized image on Cloudflare Workers or if Sharp unavailable
    await bucket.put(key, body, { httpMetadata: { contentType: file.type } })
  }
  const t = now()
  await db
    .prepare(`UPDATE trails SET photo_key = ?, photo_content_type = ?, updated_at = ? WHERE id = ?`)
    .bind(key, file.type, t, trailId)
    .run()
  if (trail.photo_key) {
    try {
      await bucket.delete(trail.photo_key)
    } catch (error) {
      console.error('[trails] could not delete the old photo', error)
    }
  }
  return privateJson(c, { ok: true, photoUrl: `/api/public/trails/${trailId}/photo?v=${t}` })
})

trails.delete('/:id/photo', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const trailId = c.req.param('id')
  const trail = await db
    .prepare(`SELECT created_by, photo_key FROM trails WHERE id = ?`)
    .bind(trailId)
    .first<{ created_by: string; photo_key: string | null }>()
  if (!trail) return c.json({ error: 'Not found.' }, 404)
  if (trail.created_by !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'Only the member who added this trail, or an admin, can change its photo.' }, 403)
  }

  await db.prepare(`UPDATE trails SET photo_key = NULL, photo_content_type = NULL, updated_at = ? WHERE id = ?`).bind(now(), trailId).run()
  if (trail.photo_key) {
    try {
      await c.env.FILES?.delete(trail.photo_key)
    } catch (error) {
      console.error('[trails] could not delete the trail photo', error)
    }
  }
  return privateJson(c, { ok: true, photoUrl: null })
})

trails.delete('/:id', async (c) => {
  const db = c.get('db')
  const owner = c.get('user').sub
  const trailId = c.req.param('id')
  const existing = await db.prepare(`SELECT created_by FROM trails WHERE id = ?`).bind(trailId).first<{ created_by: string }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  if (existing.created_by !== owner && !isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'Only the member who added this trail, or an admin, can remove it.' }, 403)
  }
  // A trail that has linked hikes may still be removed, but only the Master
  // Admin may remove a trail that carries generated historical archive hikes
  // (those are protected content). Linked hikes are preserved; only the trail
  // record itself is deleted.
  const generated = await db
    .prepare(`SELECT 1 AS ok FROM trips WHERE trail_id = ? AND provenance = 'generated' LIMIT 1`)
    .bind(trailId)
    .first<{ ok: number }>()
  if (generated && !isMasterAdmin(c.env, c.get('user'))) {
    return c.json({ error: 'Only the master admin can remove a trail that has historical archive hikes.' }, 403)
  }
  // Delete only the selected trail. Linked hikes, RSVPs, attendance and other
  // hike records are preserved; their trail_id now references a missing trail,
  // which is handled safely as a LEFT JOIN elsewhere. Log entries have their
  // trail reference cleared so they keep the trail name they were logged with.
  await db.batch([
    db.prepare(`UPDATE logs SET trail_id = NULL WHERE trail_id = ?`).bind(trailId),
    db.prepare(`DELETE FROM trails WHERE id = ?`).bind(trailId),
  ])
  return privateJson(c, { ok: true })
})
