import { Hono } from 'hono'

import { isAdminUser } from '../admin'
import { privateJson } from '../auth'
import { LOG_SELECT, mapLog } from '../db'
import type { AppContext } from '../env'

// Mounted at /api/hikers so the admin-only paths are /hikers/:sub/logs.
export const memberLogs = new Hono<AppContext>()

memberLogs.get('/:sub/logs', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can view another member’s hike history this way.' }, 403)
  const targetSub = c.req.param('sub')
  if (!targetSub) return c.json({ error: 'Not found.' }, 404)
  const existing = await c.get('db').prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(targetSub).first<{ sub: string } | undefined>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  const rows = await c.get('db').prepare(`${LOG_SELECT} WHERE l.hiker_sub = ? ORDER BY l.hiked_on DESC, l.created_at DESC LIMIT 200`).bind(targetSub).all()
  return privateJson(c, { items: (rows.results as Record<string, unknown>[]).map(mapLog) })
})
