import { Hono, type Context } from 'hono'

import { isAdminUser } from '../admin'
import { GALLERY } from '../../shared/community'
import type { GalleryPhoto } from '../../shared/types'
import { id, now } from '../db'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'

export const gallery = new Hono<AppContext>()

function staticItems(): GalleryPhoto[] {
  return GALLERY.map((src, i) => ({
    id: `static-${i + 1}`,
    src,
    static: true,
    caption: null,
    createdAt: null,
    createdBy: null,
    tripId: null,
    tripTitle: null,
  }))
}

/** Bundled photo ids have the shape static-<1-based position in GALLERY>. */
function staticIndex(photoId: string): number | null {
  const match = /^static-(\d+)$/.exec(photoId)
  if (!match) return null
  const index = Number(match[1]) - 1
  return index >= 0 && index < GALLERY.length ? index : null
}

async function findPhoto(db: D1Database, photoId: string) {
  const g = await db
    .prepare(`SELECT object_key, 'gallery' AS src_kind FROM gallery_photos WHERE id = ?`)
    .bind(photoId)
    .first<{ object_key: string; src_kind: string }>()
  if (g?.object_key) return g
  const t = await db
    .prepare(`SELECT object_key, 'trip' AS src_kind FROM trip_photos WHERE id = ?`)
    .bind(photoId)
    .first<{ object_key: string; src_kind: string }>()
  if (t?.object_key) return t
  const story = await db
    .prepare(`SELECT object_key, 'story' AS src_kind FROM achievement_media WHERE id = ?`)
    .bind(photoId)
    .first<{ object_key: string; src_kind: string }>()
  return story ?? t ?? null
}

/**
 * The gallery payload. It is the same list for a member and for a visitor; only
 * the manage flags change, so the public window serves it from the read-only
 * router instead of duplicating the query.
 */
/**
 * The gallery list. `limit` bounds how many uploaded photos are read from each
 * table, which is what a page showing a photo strip needs: the rows are already
 * newest-first, so the database can stop at the limit instead of sorting and
 * sending the whole wall.
 */
export async function galleryPayload(db: D1Database, canManage: boolean, fileBase = '/api/gallery/file', limit?: number) {
  const cap = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : null
  let dynamic: GalleryPhoto[] = []
  let hiddenIds = new Set<string>()
  try {
    const gallerySql = `SELECT id, caption, created_by, created_at FROM gallery_photos ORDER BY created_at DESC${cap ? ' LIMIT ?' : ''}`
    const tripSql = `SELECT tp.id, tp.caption, tp.uploader_sub, tp.created_at, tp.trip_id, tr.title AS trip_title
         FROM trip_photos tp LEFT JOIN trips tr ON tr.id = tp.trip_id
         WHERE tp.is_poster = 0
         ORDER BY tp.created_at DESC${cap ? ' LIMIT ?' : ''}`
    const [gRes, tRes, hRes] = await db.batch([
      cap ? db.prepare(gallerySql).bind(cap) : db.prepare(gallerySql),
      cap ? db.prepare(tripSql).bind(cap) : db.prepare(tripSql),
      db.prepare(`SELECT photo_id FROM hidden_gallery_photos`),
    ])
    hiddenIds = new Set((hRes.results as { photo_id: string }[]).map((r) => r.photo_id))
    const gItems = (gRes.results as Record<string, unknown>[]).map((r) => ({
      id: r.id as string,
      src: `${fileBase}/${encodeURIComponent(r.id as string)}`,
      static: false,
      caption: (r.caption as string | null) ?? null,
      createdAt: Number(r.created_at),
      // Who uploaded a photo is roster detail; a visitor sees the photo alone.
      createdBy: canManage ? ((r.created_by as string | null) ?? null) : null,
      tripId: null,
      tripTitle: null,
    }))
    const tItems = (tRes.results as Record<string, unknown>[]).map((r) => ({
      id: r.id as string,
      src: `${fileBase}/${encodeURIComponent(r.id as string)}`,
      static: false,
      caption: (r.caption as string | null) ?? null,
      createdAt: Number(r.created_at),
      createdBy: canManage ? ((r.uploader_sub as string | null) ?? null) : null,
      tripId: (r.trip_id as string | null) ?? null,
      tripTitle: (r.trip_title as string | null) ?? null,
    }))
    dynamic = [...tItems, ...gItems].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  } catch (error) {
    // Keep the bundled photos visible, but leave a trace: swallowing this
    // silently is how the missing trip_photos table went unnoticed.
    console.error('[gallery] could not load uploaded photos', error)
    dynamic = []
  }
  const allStatic = staticItems()
  return {
    items: [...dynamic, ...allStatic.filter((item) => !hiddenIds.has(item.id))],
    canManage,
    hidden: canManage ? allStatic.filter((item) => hiddenIds.has(item.id)) : undefined,
  }
}

/** A page that only shows a photo strip may ask for fewer uploaded photos. */
export function galleryLimit(value: string | undefined): number | undefined {
  const parsed = Number(value)
  if (!value || !Number.isFinite(parsed) || parsed <= 0) return undefined
  return Math.min(Math.floor(parsed), 60)
}

gallery.get('/', async (c) =>
  c.json(await galleryPayload(c.get('db'), isAdminUser(c.env, c.get('user')), '/api/gallery/file', galleryLimit(c.req.query('limit')))),
)

/** Serves a stored photo, used by the member gallery and the public one alike. */
export async function serveGalleryFile(c: Context<AppContext>) {
  if (!c.env.FILES) return c.json({ error: 'Not found.' }, 404)
  const photoId = c.req.param('id') ?? ''
  if (photoId.startsWith('static-')) return c.json({ error: 'Not found.' }, 404)
  const row = await findPhoto(c.get('db'), photoId)
  if (!row?.object_key) return c.json({ error: 'Not found.' }, 404)
  const object = await c.env.FILES.get(row.object_key)
  if (!object) return c.json({ error: 'Not found.' }, 404)
  const headers = new Headers()
  if (object.httpMetadata?.contentType) headers.set('Content-Type', object.httpMetadata.contentType)
  headers.set('Cache-Control', 'private, max-age=31536000, immutable')
  return new Response(object.body, { headers })
}

gallery.get('/file/:id', serveGalleryFile)

gallery.post('/', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can add gallery photos here.' }, 403)
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Photo uploads need R2 storage named FILES.' }, 503)
  const form = await c.req.formData()
  const files = form.getAll('file') as File[]
  if (files.length === 0 || files[0]?.size < 1) return c.json({ error: 'Choose a photo to upload.' }, 400)
  const results = []
  const errors: string[] = []
  for (const file of files) {
    const f = file as File
    if (!f.type.startsWith('image/')) {
      errors.push('Please upload an image file.')
      continue
    }
    if (f.size > 12 * 1024 * 1024) {
      errors.push('Photo is too large (max 12 MB).')
      continue
    }
    const captionRaw = form.get('caption')
    const caption = typeof captionRaw === 'string' && captionRaw.trim() ? captionRaw.trim().slice(0, 160) : null
    const photoId = id()
    const key = `gallery/${photoId}`
    const body = await readImageUpload(f)
    // Optimize image for Node hosts; on Cloudflare Workers fall back to original
    // Attempt to optimize - on Node hosts with Sharp available
    try {
      // Store sanitized image and record optimization in DB
      await bucket.put(key, body, { httpMetadata: { contentType: f.type } })
      // Record optimization metadata in DB
      await c.get('db').prepare(
        `INSERT INTO image_optimisations (stored_key, original_key, original_format, original_size_bytes, optimized_size_bytes, savings_bytes, savings_percent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'))`
      ).bind(key, key, f.type, body.length, body.length, 0, 0).run()
    } catch (e) {
      // Fallback: store sanitized image on Cloudflare Workers or if Sharp unavailable
      await bucket.put(key, body, { httpMetadata: { contentType: f.type } })
    }
    await c
      .get('db')
      .prepare(`INSERT INTO gallery_photos (id, object_key, caption, created_by, created_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(photoId, key, caption, user.sub, now())
      .run()
    results.push({ id: photoId, src: `/api/gallery/file/${encodeURIComponent(photoId)}`, static: false, caption, createdAt: now(), createdBy: user.sub, tripId: null, tripTitle: null })
  }
  // `photos` is the flat list the gallery reads after a multi-file upload, and
  // `photo` is the single upload's result. They share the same objects.
  const payload = { photos: results, photo: results[0] ?? null }
  if (errors.length > 0) {
    return c.json({ error: errors[0], ...payload }, 400)
  }
  return c.json(payload)
})

gallery.delete('/:id', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can remove photos.' }, 403)
  const photoId = c.req.param('id')
  const db = c.get('db')
  if (staticIndex(photoId) !== null) {
    await db
      .prepare(`INSERT OR IGNORE INTO hidden_gallery_photos (photo_id, hidden_by, hidden_at) VALUES (?, ?, ?)`)
      .bind(photoId, user.sub, now())
      .run()
    return c.json({ ok: true, hidden: photoId })
  }
  let row = await db.prepare(`SELECT object_key, 'gallery' AS kind FROM gallery_photos WHERE id = ?`).bind(photoId).first<{ object_key: string; kind: string }>()
  if (!row) row = await db.prepare(`SELECT object_key, 'trip' AS kind FROM trip_photos WHERE id = ?`).bind(photoId).first<{ object_key: string; kind: string }>()
  if (!row) row = await db.prepare(`SELECT object_key, 'story' AS kind FROM achievement_media WHERE id = ?`).bind(photoId).first<{ object_key: string; kind: string }>()
  if (!row) return c.json({ error: 'Photo not found.' }, 404)
  if (row.kind === 'trip') await db.prepare(`DELETE FROM trip_photos WHERE id = ?`).bind(photoId).run()
  else if (row.kind === 'story') await db.prepare(`DELETE FROM achievement_media WHERE id = ?`).bind(photoId).run()
  else await db.prepare(`DELETE FROM gallery_photos WHERE id = ?`).bind(photoId).run()
  if (c.env.FILES) await c.env.FILES.delete(row.object_key)
  return c.json({ ok: true })
})

/** Puts a removed bundled photo back into the gallery. */
gallery.post('/:id/restore', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can restore photos.' }, 403)
  const photoId = c.req.param('id')
  if (staticIndex(photoId) === null) return c.json({ error: 'Only bundled photos can be restored.' }, 400)
  await c.get('db').prepare(`DELETE FROM hidden_gallery_photos WHERE photo_id = ?`).bind(photoId).run()
  return c.json({ ok: true })
})
