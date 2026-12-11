import { Hono } from 'hono'

import { isAdminUser } from '../admin'
import { privateJson } from '../auth'
import { LOG_SELECT, TRIP_SELECT, id, mapLog, mapTrip, now } from '../db'
import type { AppContext } from '../env'
import { purgeHomeCache } from './community'

export const logs = new Hono<AppContext>()

// Mounted at /api/hikers so the member-scoped paths are /hikers/:sub/logs and
// /hikers/:sub/trips, which is what the app calls.
export const memberLogs = new Hono<AppContext>()

const DATE = /^\d{4}-\d{2}-\d{2}$/

const clampNum = (value: unknown, max: number) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.min(Math.max(n, 0), max)
}

logs.get('/', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const hiker = c.req.query('hiker') ?? viewer
  const trailId = c.req.query('trailId')
  const where = ['l.hiker_sub = ?']
  const binds: unknown[] = [hiker]
  if (trailId) {
    where.push('l.trail_id = ?')
    binds.push(trailId)
  }
  const rows = await db
    .prepare(`${LOG_SELECT} WHERE ${where.join(' AND ')} ORDER BY l.hiked_on DESC, l.created_at DESC LIMIT 200`)
    .bind(...binds)
    .all()
  return privateJson(c, { items: (rows.results as Record<string, unknown>[]).map(mapLog) })
})

type LogInput = {
  trailId?: string | null
  trailName?: string
  hikedOn?: string
  distanceKm?: number | string
  elevationM?: number | string
  durationMin?: number | string
  rating?: number | string
  difficulty?: string | null
  region?: string | null
  conditions?: string | null
  notes?: string | null
}

async function resolveTrail(db: D1Database, trailId: string | null | undefined) {
  if (!trailId) return null
  return db.prepare(`SELECT id, name FROM trails WHERE id = ?`).bind(trailId).first<{ id: string; name: string }>()
}

function cleanLog(input: LogInput, fallbackName: string) {
  const hikedOn = DATE.test(input.hikedOn ?? '') ? (input.hikedOn as string) : new Date().toISOString().slice(0, 10)
  return {
    trailId: input.trailId || null,
    trailName: (input.trailName?.trim() || fallbackName).slice(0, 120),
    hikedOn,
    // Matches the trail catalogue: a hike logged against a 9.11 km trail records
    // 9.11 km, not a rounded 9.1.
    distanceKm: Math.round(clampNum(input.distanceKm, 500) * 100) / 100,
    elevationM: Math.round(clampNum(input.elevationM, 10000)),
    durationMin: Math.round(clampNum(input.durationMin, 60 * 72)),
    rating: Math.round(clampNum(input.rating, 5)),
    difficulty:
      input.difficulty === 'easy' || input.difficulty === 'moderate' || input.difficulty === 'hard' || input.difficulty === 'expert'
        ? input.difficulty
        : null,
    region: input.region?.trim().slice(0, 120) || null,
    conditions: input.conditions?.trim().slice(0, 120) || null,
    notes: input.notes?.trim().slice(0, 1000) || null,
  }
}

logs.post('/', async (c) => {
  const db = c.get('db')
  const owner = c.get('user').sub
  const input = await c.req.json<LogInput>()
  const trail = await resolveTrail(db, input.trailId)
  const body = cleanLog({ ...input, trailId: trail?.id ?? null, trailName: input.trailName || trail?.name }, '')
  if (!body.trailName) return c.json({ error: 'Name the trail you hiked.' }, 400)
  if (body.distanceKm <= 0) return c.json({ error: 'Add the distance you walked.' }, 400)
  const logId = id()
  await db
    .prepare(
      `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, difficulty, region, conditions, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(logId, owner, body.trailId, body.trailName, body.hikedOn, body.distanceKm, body.elevationM, body.durationMin, body.rating, body.difficulty, body.region, body.conditions, body.notes, now())
    .run()
  // A new entry changes the feed, the popular trails and the logged counters.
  await purgeHomeCache(c.req.raw)
  const row = await db.prepare(`${LOG_SELECT} WHERE l.id = ?`).bind(logId).first()
  return privateJson(c, { log: mapLog(row as Record<string, unknown>) }, 201)
})

logs.patch('/:id', async (c) => {
  const db = c.get('db')
  const owner = c.get('user').sub
  const logId = c.req.param('id')
  const existing = await db.prepare(`SELECT * FROM logs WHERE id = ?`).bind(logId).first<Record<string, unknown>>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  if (existing.hiker_sub !== owner) return c.json({ error: 'You can only edit your own logbook.' }, 403)
  const input = await c.req.json<LogInput>()
  const trail = await resolveTrail(db, input.trailId === undefined ? (existing.trail_id as string | null) : input.trailId)
  const body = cleanLog(
    {
      trailId: trail?.id ?? null,
      trailName: input.trailName ?? (trail?.name || (existing.trail_name as string)),
      hikedOn: input.hikedOn ?? (existing.hiked_on as string),
      distanceKm: input.distanceKm ?? Number(existing.distance_km),
      elevationM: input.elevationM ?? Number(existing.elevation_m),
      durationMin: input.durationMin ?? Number(existing.duration_min),
      rating: input.rating ?? Number(existing.rating),
      difficulty: input.difficulty === undefined ? (existing.difficulty as string | null) : input.difficulty,
      region: input.region === undefined ? (existing.region as string | null) : input.region,
      conditions: input.conditions === undefined ? (existing.conditions as string | null) : input.conditions,
      notes: input.notes === undefined ? (existing.notes as string | null) : input.notes,
    },
    existing.trail_name as string,
  )
  if (!body.trailName || body.distanceKm <= 0) return c.json({ error: 'A trail name and distance are required.' }, 400)
  await db
    .prepare(
      `UPDATE logs SET trail_id = ?, trail_name = ?, hiked_on = ?, distance_km = ?, elevation_m = ?, duration_min = ?, rating = ?, difficulty = ?, region = ?, conditions = ?, notes = ?
       WHERE id = ? AND hiker_sub = ?`,
    )
    .bind(body.trailId, body.trailName, body.hikedOn, body.distanceKm, body.elevationM, body.durationMin, body.rating, body.difficulty, body.region, body.conditions, body.notes, logId, owner)
    .run()
  // An edited entry can change its trail, distance or date, so the feed it
  // appears in and the totals beside it are both stale now.
  await purgeHomeCache(c.req.raw)
  const row = await db.prepare(`${LOG_SELECT} WHERE l.id = ?`).bind(logId).first()
  return privateJson(c, { log: mapLog(row as Record<string, unknown>) })
})

logs.delete('/:id', async (c) => {
  const db = c.get('db')
  const owner = c.get('user').sub
  const logId = c.req.param('id')
  const result = await db.prepare(`DELETE FROM logs WHERE id = ? AND hiker_sub = ?`).bind(logId, owner).run()
  if (Number(result.meta.changes ?? 0) === 0) return c.json({ error: 'Not found.' }, 404)
  // The removed entry would otherwise stay in the cached feed.
  await purgeHomeCache(c.req.raw)
  return privateJson(c, { ok: true })
})

memberLogs.post('/:sub/logs', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can log attendance for other members.' }, 403)
  const targetSub = c.req.param('sub')
  if (!targetSub) return c.json({ error: 'Not found.' }, 404)
  const existing = await db.prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(targetSub).first<{ sub: string } | undefined>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  const input = await c.req.json<LogInput>()
  const hiker = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(targetSub).first<{ name: string }>()
  const body = cleanLog(input, hiker?.name ?? 'A hiker')
  if (!body.trailName) return c.json({ error: 'Name the trail you hiked.' }, 400)
  if (body.distanceKm <= 0) return c.json({ error: 'Add the distance you walked.' }, 400)
  const logId = id()
  await db
    .prepare(
      `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, difficulty, region, conditions, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(logId, targetSub, body.trailId, body.trailName, body.hikedOn, body.distanceKm, body.elevationM, body.durationMin, body.rating, body.difficulty, body.region, body.conditions, body.notes, now())
    .run()
  // An admin logging attendance writes to the same table the feed reads.
  await purgeHomeCache(c.req.raw)
  const row = await db.prepare(`${LOG_SELECT} WHERE l.id = ?`).bind(logId).first()
  return privateJson(c, { log: mapLog(row as Record<string, unknown>) }, 201)
})

memberLogs.get('/:sub/logs', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can view another member’s logbook this way.' }, 403)
  const targetSub = c.req.param('sub')
  if (!targetSub) return c.json({ error: 'Not found.' }, 404)
  const existing = await c.get('db').prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(targetSub).first<{ sub: string } | undefined>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  const rows = await c.get('db').prepare(`${LOG_SELECT} WHERE l.hiker_sub = ? ORDER BY l.hiked_on DESC, l.created_at DESC LIMIT 200`).bind(targetSub).all()
  return privateJson(c, { items: (rows.results as Record<string, unknown>[]).map(mapLog) })
})

memberLogs.get('/:sub/trips', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can see another member’s joined past hikes this way.' }, 403)
  const targetSub = c.req.param('sub')
  if (!targetSub) return c.json({ error: 'Not found.' }, 404)
  const existing = await c.get('db').prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(targetSub).first<{ sub: string } | undefined>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  const rows = await c.get('db')
    .prepare(
      `${TRIP_SELECT} WHERE p.meet_at < ? AND p.status = 'open'
        AND EXISTS(SELECT 1 FROM rsvps r WHERE r.trip_id = p.id AND r.hiker_sub = ?)
       ORDER BY p.meet_at DESC LIMIT 80`,
    )
    // TRIP_SELECT has two placeholders of its own (is_going, is_organizer)
    // before the WHERE clause, so the viewer sub is bound twice.
    .bind(user.sub, user.sub, now(), targetSub)
    .all()
  return privateJson(c, { items: (rows.results as Record<string, unknown>[]).map(mapTrip) })
})
