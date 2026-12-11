import { Hono } from 'hono'

import { masterGuard } from '../admin'
import type { AppContext } from '../env'

export const errorLogRoutes = new Hono<AppContext>()

/** GET /api/admin/errors/grouped?days=7
 * Group identical errors by message so crash-loop failures don't push
 * distinct errors off the Recent Errors list. Shows count and last-seen
 * timestamp per message.
 */
errorLogRoutes.get('/grouped', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied

  const requestedDays = Number(c.req.query('days'))
  const days = Number.isFinite(requestedDays) ? Math.min(90, Math.max(1, Math.trunc(requestedDays))) : 7
  const since = Date.now() - days * 86_400_000

  const db = c.get('db')

  // Group errors by message: count, first-seen, last-seen
  const grouped = (
    await db
      .prepare(
        `SELECT message,
         COUNT(*) AS count,
         MIN(created_at) AS first_seen,
         MAX(created_at) AS last_seen
        FROM error_log
        WHERE created_at >= ?
        GROUP BY message
        ORDER BY last_seen DESC`,
      )
      .bind(since)
      .all<{ message: string; count: number; first_seen: number; last_seen: number }>()
  ).results

  return c.json({ days, since, grouped })
})