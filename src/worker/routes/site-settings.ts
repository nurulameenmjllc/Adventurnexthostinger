import { Hono } from 'hono'

import { isAdminUser } from '../admin'
import { now } from '../db'
import type { AppContext } from '../env'
import { mergeSiteContent, sanitizeSiteContent } from '../../shared/site-content'

export const siteSettings = new Hono<AppContext>()

// Saves whichever fields the editor sent. Unknown keys are dropped, toggles are
// coerced to "1"/"0", so a bad payload can never write arbitrary settings rows.
siteSettings.put('/', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can change site content.' }, 403)

  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'bad_request', message: 'Send the site content as JSON.' }, 400)
  }

  const payload = (body && typeof body === 'object' ? (body as Record<string, unknown>) : {}).values ?? body
  const values = sanitizeSiteContent(payload)
  const entries = Object.entries(values)
  if (entries.length === 0) return c.json({ error: 'bad_request', message: 'No site content fields were sent.' }, 400)

  const db = c.get('db')
  const t = now()
  await db.batch(
    entries.map(([key, value]) =>
      db
        .prepare(
          `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .bind(key, value, t),
    ),
  )

  const rows = await db.prepare(`SELECT key, value FROM site_settings`).all<{ key: string; value: string }>()
  return c.json({ ok: true, content: mergeSiteContent(rows.results), updatedAt: t })
})

// Deletes the saved values, so every field falls back to the shipped default.
siteSettings.delete('/', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can reset site content.' }, 403)

  const db = c.get('db')
  const rows = await db
    .prepare(`SELECT key FROM site_settings WHERE key NOT IN ('brand_logo', 'brand_hero', 'brand_logo_mobile', 'brand_favicon', 'brand_logo_login', 'brand_logo_previous', 'brand_logo_mobile_previous', 'brand_favicon_previous', 'brand_logo_login_previous', 'brand_hero_photo', 'brand_photo_band', 'brand_about_gallery', 'brand_category_tiles', 'brand_featured_photo', 'brand_home_lockup', 'brand_home_wordmark_size', 'brand_home_show_tagline', 'admin_emails')`)
    .all<{ key: string }>()
  const removable = rows.results.map((row) => row.key)
  if (removable.length > 0) {
    await db.batch(removable.map((key) => db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(key)))
  }
  return c.json({ ok: true, content: mergeSiteContent([]), updatedAt: null })
})
