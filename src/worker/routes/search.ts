import { likeContains, notGeneratedTripSql } from '../db'
import type { AppContext } from '../env'
import type { Context } from 'hono'

/**
 * Members-only search across trails, trips (hikes), and logs.
 *
 * Query params:
 *   q       Search term. No term means no results.
 *   limit   Max results (default 20, clamped to 1-50)
 *
 * Returns unified items with: id, title, type, score, trail_id (when relevant)
 *
 * Mounted in index.ts before the authenticated router, behind
 * requireRegisteredMember and requireDb, so the gate there is the one
 * that runs. A logbook row belongs to a member: it carries their hike
 * dates and conditions in its body and its id opens the entry, and the
 * gate has already signed the caller in, so the rows are theirs to
 * search.
 */
export async function search(c: Context<AppContext>) {
  const q = (c.req.query('q') ?? '').trim()
  if (!q) return c.json({ items: [], total: 0 })
  const like = likeContains(q)
  const limit = Math.min(50, Math.max(1, Number.parseInt(c.req.query('limit') ?? '20', 10) || 20))
  const db = c.get('db')

  const trailRows = await db.prepare
    (`SELECT id, name AS title, 'trail' AS type,
        NULL AS trail_id,
        0 AS score
     FROM trails t
     WHERE t.name LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\' OR t.summary LIKE ? ESCAPE '\\'
     ORDER BY t.name COLLATE NOCASE LIMIT ?`)
    .bind(like, like, like, limit)
    .all()

  const tripRows = await db.prepare
         (`SELECT p.id, p.title, 'trip' AS type,
        p.trail_id AS trail_id,
        0 AS score
     FROM trips p
     WHERE (p.title LIKE ? ESCAPE '\\' OR p.details LIKE ? ESCAPE '\\') AND ${notGeneratedTripSql('p')}
     ORDER BY p.title COLLATE NOCASE LIMIT ?`)
    .bind(like, like, limit)
    .all()

  const logRows = await db.prepare
         (`SELECT id, trail_name AS title, 'log' AS type,
        trail_id AS trail_id,
        0 AS score
     FROM logs
     WHERE trail_name LIKE ? ESCAPE '\\' OR conditions LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
     ORDER BY trail_name COLLATE NOCASE LIMIT ?`)
    .bind(like, like, like, limit)
    .all()

  const all = [
    ...(trailRows?.results ?? []),
    ...(tripRows?.results ?? []),
    ...(logRows?.results ?? [])
  ]
    .sort((a, b) => {
      const at = a.type as string | undefined
      const bt = b.type as string | undefined
      if (at !== bt) return at!.localeCompare(bt!)
      return Number(a.score) - Number(b.score)
    })

  return c.json({ items: all, total: all.length })
}
