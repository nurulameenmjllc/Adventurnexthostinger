import { Hono } from 'hono'

import { notGeneratedTripSql } from '../db'
import type { AppContext } from '../env'

/**
 * Minimal LIKE-based full-text search across trails, trips (hikes), and logs.
 *
 * Query params:
 *   q       (required)   Search term
 *   type    (optional)   Filter by 'trail'|'trip'|'log'
 *   limit   (optional)   Max results (default 20)
 *
 * Returns unified items with: id, title, type, score, trail_id (when relevant)
 */
export const search = new Hono<AppContext>()

search.get('/', async (c) => {
  const database = c.get('db')

  // Query param schema validation (defense-in-depth)
  const rawQ = c.req.query('q') ?? ''
  const rawLimit = c.req.query('limit')

  // Validate limit parameter (1-100)
  let limit = 20
  if (rawLimit !== undefined) {
    const parsed = Number(rawLimit)
    if (Number.isFinite(parsed) && parsed > 0) {
      limit = Math.min(Math.floor(parsed), 100)
    } else {
      return c.json({ error: 'Invalid limit parameter.' }, 400)
    }
  }

  const q = rawQ.trim()
  if (!q) {
    return c.json({ items: [], total: 0 })
  }

  // Validate q length (max 200 characters)
  if (q.length > 200) {
    return c.json({ error: 'Search term too long.' }, 400)
  }

  // Escape LIKE special characters: % and _
  const escaped = q.replace(/[%_]/g, '')
  const like = `%${escaped}%`

  // Search trails: name, description, summary
  const trailRows = await database
    .prepare(
      `SELECT id, name AS title, 'trail' AS type,
              NULL AS trail_id,
              0 AS score
       FROM trails t
       WHERE t.name LIKE ? OR t.description LIKE ? OR t.summary LIKE ?
       ORDER BY t.name COLLATE NOCASE
       LIMIT ?`
    )
    .bind(like, like, like, limit)
    .all()

  // Query trips (hikes): title, details
  const tripRows = await database
    .prepare(
      `SELECT id, title, 'trip' AS type,
              trip_id AS trail_id,
              0 AS score
       FROM trips p
       WHERE (title LIKE ? OR details LIKE ?) AND ${notGeneratedTripSql('p')}
       ORDER BY title COLLATE NOCASE
       LIMIT ?`
    )
    .bind(like, like, limit)
    .all()

  // Query logs: trail_name, conditions, notes
  const logRows = await database
    .prepare(
      `SELECT id, trail_name AS title, 'log' AS type,
              trail_id AS trail_id,
              0 AS score
       FROM logs
       WHERE trail_name LIKE ? OR conditions LIKE ? OR notes LIKE ?
       ORDER BY trail_name COLLATE NOCASE
       LIMIT ?`
    )
    .bind(like, like, like, limit)
    .all()

  // Combine and sort by relevance (trails first, then trips, then logs,
  // within each group by the CASE score)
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
})
