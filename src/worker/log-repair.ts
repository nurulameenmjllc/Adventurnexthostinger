import { Hono } from 'hono'

import { masterGuard } from './admin'
import { recordAudit } from './audit'
import { reconciliation } from './backup'
import { notSocialEventSql } from './db'
import type { AppContext } from './env'

/**
 * Logbook repair. A hike entered by hand carries the trail name as free text
 * and often no trail id, so its logbook row and its trip never join the library
 * trail: community totals and that trail's ascents disagree. Only the master
 * admin can relink or delete someone else's entry, because it changes that
 * member's record — the ordinary routes are owner-only by design.
 *
 * Kept in its own router so admin.ts stays readable; mounted under /admin.
 */

export const logRepairRoutes = new Hono<AppContext>()

// Master admin for every route here; the mutations also have to come from this
// site, while the read-only reconciliation view does not.
logRepairRoutes.use('*', async (c, next) => {
  const denied = masterGuard(c, c.req.method !== 'GET')
  if (denied) return denied
  await next()
})

/** The listing cap; the counts in `summary` are always the whole table. */
const LIST_LIMIT = 100

/**
 * Drift, before anyone reaches for a repair route: rows that do not join a
 * library trail, hikes that never got one, and the arithmetic gap between the
 * community total and the ascent total. Read-only and master-only.
 * Social events are left out of the hike list: an event has no trail by design.
 */
logRepairRoutes.get('/reconciliation', async (c) => {
  const db = c.get('db')
  const state = await reconciliation(db)
  const tripsWithoutTrail = Number(
    (await db.prepare(`SELECT COUNT(*) AS n FROM trips p WHERE p.trail_id IS NULL AND ${notSocialEventSql('p')}`).first<{ n: number }>())?.n ?? 0,
  )

  const logs = await db
    .prepare(
      `SELECT l.id, l.hiker_sub, COALESCE(h.name, l.hiker_sub) AS hiker, l.trail_id, l.trail_name, l.hiked_on
         FROM logs l
         LEFT JOIN hikers h ON h.sub = l.hiker_sub
         LEFT JOIN trails t ON t.id = l.trail_id
        WHERE l.trail_id IS NULL OR t.id IS NULL
        ORDER BY l.hiked_on DESC
        LIMIT ?`,
    )
    .bind(LIST_LIMIT)
    .all<Record<string, unknown>>()

  const trips = await db
    .prepare(
      `SELECT p.id, p.title, p.meet_at, COALESCE(h.name, p.organizer_sub) AS organizer
         FROM trips p
         LEFT JOIN hikers h ON h.sub = p.organizer_sub
        WHERE p.trail_id IS NULL AND ${notSocialEventSql('p')}
        ORDER BY p.meet_at DESC
        LIMIT ?`,
    )
    .bind(LIST_LIMIT)
    .all<Record<string, unknown>>()

  c.header('Cache-Control', 'private, no-store')
  return c.json({
    summary: {
      logs: state.logs,
      trailAscents: state.logs - state.unlinked,
      gap: state.unlinked,
      tripsWithoutTrail,
    },
    logs: (logs.results ?? []).map((row) => ({
      id: String(row.id),
      hikerSub: String(row.hiker_sub),
      hiker: String(row.hiker),
      trailId: (row.trail_id as string | null) ?? null,
      trailName: String(row.trail_name),
      hikedOn: String(row.hiked_on),
    })),
    trips: (trips.results ?? []).map((row) => ({
      id: String(row.id),
      title: String(row.title),
      meetAt: Number(row.meet_at),
      organizer: String(row.organizer),
    })),
    limit: LIST_LIMIT,
  })
})

logRepairRoutes.patch('/logs/:id/relink', async (c) => {
  const db = c.get('db')
  const logId = c.req.param('id')
  const body = (await c.req.json().catch(() => ({}))) as { trailId?: string }
  const log = await db
    .prepare(`SELECT id, hiker_sub, trail_id, trail_name, trip_id FROM logs WHERE id = ?`)
    .bind(logId)
    .first<{ id: string; hiker_sub: string; trail_id: string | null; trail_name: string; trip_id: string | null }>()
  if (!log) return c.json({ error: 'Not found.' }, 404)
  if (!body.trailId) return c.json({ error: 'Pick the trail this hike belongs to.' }, 400)

  const trail = await db.prepare(`SELECT id, name FROM trails WHERE id = ?`).bind(body.trailId).first<{ id: string; name: string }>()
  if (!trail) return c.json({ error: 'Not found', message: 'That trail is not in the library.' }, 404)

  // The name is free text on the log, so it is corrected from the trail it now
  // points at: an id that disagrees with the name is the same inconsistency.
  await db.prepare(`UPDATE logs SET trail_id = ?, trail_name = ? WHERE id = ?`).bind(trail.id, trail.name, logId).run()

  // The trip the hike came from points at the same library trail, or the logbook
  // and the hike would still disagree.
  let trip: { id: string; before: string | null; after: string } | null = null
  if (log.trip_id) {
    const row = await db
      .prepare(`SELECT id, trail_id FROM trips WHERE id = ?`)
      .bind(log.trip_id)
      .first<{ id: string; trail_id: string | null }>()
    if (row) {
      await db.prepare(`UPDATE trips SET trail_id = ? WHERE id = ?`).bind(trail.id, log.trip_id).run()
      trip = { id: row.id, before: row.trail_id, after: trail.id }
    }
  }

  await recordAudit(c.get('db'), {
    actor: c.get('user'),
    action: 'log.relink',
    targetType: 'log',
    targetId: log.id,
    targetLabel: log.trail_name,
    details: {
      hiker: log.hiker_sub,
      before: { trailId: log.trail_id, trailName: log.trail_name },
      after: { trailId: trail.id, trailName: trail.name },
      trip,
    },
  })

  c.header('Cache-Control', 'private, no-store')
  return c.json({
    ok: true,
    log: {
      id: log.id,
      hiker: log.hiker_sub,
      before: { trailId: log.trail_id, trailName: log.trail_name },
      after: { trailId: trail.id, trailName: trail.name },
    },
    trip,
  })
})

/** Removing a stray entry (a test row, a duplicate) from anyone's logbook. */
logRepairRoutes.delete('/logs/:id', async (c) => {
  const db = c.get('db')
  const logId = c.req.param('id')
  const row = await db
    .prepare(`SELECT id, hiker_sub, trail_name FROM logs WHERE id = ?`)
    .bind(logId)
    .first<{ id: string; hiker_sub: string; trail_name: string }>()
  if (!row) return c.json({ error: 'Not found.' }, 404)
  await db.prepare(`DELETE FROM logs WHERE id = ?`).bind(logId).run()

  await recordAudit(db, {
    actor: c.get('user'),
    action: 'log.delete',
    targetType: 'log',
    targetId: row.id,
    targetLabel: row.trail_name,
    details: { hiker: row.hiker_sub },
  })

  c.header('Cache-Control', 'private, no-store')
  return c.json({ ok: true })
})
