import { Hono } from 'hono'

import { requireRegisteredMember } from '../access'
import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { DEFAULT_SITE_CONTENT, mergeSiteContent } from '../../shared/site-content'

// Members only: the shell reads this after sign-in, so it sits behind the
// registered-member gate. Writes live in site-settings.ts (admin only).
export const siteContent = new Hono<AppContext>()

siteContent.use('*', requireRegisteredMember)

siteContent.get('/', async (c) => {
  const db = c.env.DB
  if (!db) {
    c.header('Cache-Control', 'no-store')
    return c.json({ content: DEFAULT_SITE_CONTENT, updatedAt: null })
  }
  try {
    await ensureSchema(db)
    const rows = await db
      .prepare(`SELECT key, value, updated_at FROM site_settings`)
      .all<{ key: string; value: string; updated_at: number }>()
    const updatedAt = rows.results.reduce((latest, row) => Math.max(latest, Number(row.updated_at ?? 0)), 0) || null
    // Menu toggles and site words change at admin request. A cached copy here
    // showed the old Published/Unpublished status after a refresh.
    c.header('Cache-Control', 'private, no-store')
    return c.json({ content: mergeSiteContent(rows.results), updatedAt })
  } catch (error) {
    console.error(error)
    c.header('Cache-Control', 'no-store')
    return c.json({ content: DEFAULT_SITE_CONTENT, updatedAt: null })
  }
})
