import { Hono, type Context } from 'hono'

import { isAdminUser } from '../admin'
import { requireRegisteredMember } from '../access'
import { ensureSchema, now } from '../db'
import type { AppContext } from '../env'
import { GALLERY } from '../../shared/community'

const GALLERY_SET = new Set(GALLERY)
const HERO_PHOTO_KEY = 'brand_hero_photo'
const BAND_KEY = 'brand_photo_band'
const ABOUT_KEY = 'brand_about_gallery'
const TILES_KEY = 'brand_category_tiles'
const FEATURED_KEY = 'brand_featured_photo'
const TILE_KEYS = new Set(['hike', 'urban', 'social'])
const LOCKUP_KEY = 'brand_home_lockup'
const SIZE_KEY = 'brand_home_wordmark_size'
const TAGLINE_SHOW_KEY = 'brand_home_show_tagline'
const LOCKUP_MODES = ['both', 'wordmark', 'logo'] as const
type LockupMode = (typeof LOCKUP_MODES)[number]

function parseLockup(value: string | null | undefined): LockupMode | null {
  return value && (LOCKUP_MODES as readonly string[]).includes(value) ? (value as LockupMode) : null
}

function parseSize(value: string | null | undefined): number | null {
  if (!value) return null
  const size = Number(value)
  return Number.isInteger(size) && size >= 30 && size <= 96 ? size : null
}

function parseShowTagline(value: string | null | undefined): boolean | null {
  if (value === '1') return true
  if (value === '0') return false
  return null
}

/** Reads a saved photo list, keeping only real gallery photos (null = use defaults). */
function parsePhotos(value: string | null | undefined, limit: number): string[] | null {
  if (!value) return null
  try {
    const list = JSON.parse(value) as unknown
    if (!Array.isArray(list)) return null
    const photos = [
      ...new Set(list.filter((src): src is string => typeof src === 'string' && GALLERY_SET.has(src))),
    ].slice(0, limit)
    return photos.length > 0 ? photos : null
  } catch {
    return null
  }
}

type CategoryTile = { key: string; photo: string }

/** Reads the saved adventure tiles; null unless all three are present and valid. */
function parseTiles(value: string | null | undefined): CategoryTile[] | null {
  if (!value) return null
  try {
    const list = JSON.parse(value) as unknown
    if (!Array.isArray(list)) return null
    const seen = new Set<string>()
    const tiles: CategoryTile[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const { key, photo } = item as { key?: unknown; photo?: unknown }
      if (typeof key !== 'string' || !TILE_KEYS.has(key) || seen.has(key)) continue
      if (typeof photo !== 'string' || !GALLERY_SET.has(photo)) continue
      seen.add(key)
      tiles.push({ key, photo })
    }
    return tiles.length === TILE_KEYS.size ? tiles : null
  } catch {
    return null
  }
}

export const brandPublic = new Hono<AppContext>()

async function getDb(c: { env: AppContext['Bindings']; var: any; set: any }) {
  const db = c.env.DB
  if (!db) return null
  await ensureSchema(db)
  return db
}

type StoredImage = { key: string; contentType?: string; updatedAt?: number }

/**
 * A saved image setting, addressed with a cache-busting version. Nothing saved
 * means no URL: the caller falls back to the shipped mark or photo, rather than
 * pointing every unset setting at the logo.
 */
function imageUrl(path: string, value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as StoredImage
    return `${path}?v=${parsed.updatedAt ?? 1}`
  } catch {
    return path
  }
}

async function settingsMap(db: Awaited<ReturnType<typeof getDb>>, keys: string[]) {
  const map = new Map<string, string | null>()
  if (!db) return map
  const rows = await db
    .prepare(`SELECT key, value FROM site_settings WHERE key IN (${keys.map(() => '?').join(', ')})`)
    .bind(...keys)
    .all<{ key: string; value: string | null }>()
  for (const row of rows.results) map.set(row.key, row.value)
  return map
}

brandPublic.use('*', requireRegisteredMember)

brandPublic.get('/info', async (c) => {
  try {
    const db = await getDb(c)
    if (!db)
      return c.json({
        logoUrl: null,
        heroUrl: null,
        heroPhoto: null,
        photoBand: null,
        aboutGallery: null,
        categoryTiles: null,
        featuredPhoto: null,
        homeLockup: null,
        homeWordmarkSize: null,
        homeShowTagline: null,
      })
    const settings = await settingsMap(db, [
      'brand_logo',
      'brand_hero',
      HERO_PHOTO_KEY,
      BAND_KEY,
      ABOUT_KEY,
      TILES_KEY,
      FEATURED_KEY,
      LOCKUP_KEY,
      SIZE_KEY,
      TAGLINE_SHOW_KEY,
    ])
    const picked = settings.get(HERO_PHOTO_KEY) ?? null
    const featured = settings.get(FEATURED_KEY) ?? null
    c.header('Cache-Control', 'private, max-age=300')
    return c.json({
      logoUrl: imageUrl('/brand/logo', settings.get('brand_logo') ?? null),
      heroUrl: imageUrl('/brand/hero', settings.get('brand_hero') ?? null),
      // Only a photo that really ships with the site can be used as the hero.
      heroPhoto: picked && GALLERY.includes(picked) ? picked : null,
      photoBand: parsePhotos(settings.get(BAND_KEY) ?? null, 8),
      aboutGallery: parsePhotos(settings.get(ABOUT_KEY) ?? null, GALLERY.length),
      categoryTiles: parseTiles(settings.get(TILES_KEY) ?? null),
      featuredPhoto: featured && GALLERY_SET.has(featured) ? featured : null,
      homeLockup: parseLockup(settings.get(LOCKUP_KEY) ?? null),
      homeWordmarkSize: parseSize(settings.get(SIZE_KEY) ?? null),
      homeShowTagline: parseShowTagline(settings.get(TAGLINE_SHOW_KEY) ?? null),
    })
  } catch {
    c.header('Cache-Control', 'no-store')
    return c.json({
      logoUrl: null,
      heroUrl: null,
      heroPhoto: null,
      photoBand: null,
      aboutGallery: null,
      categoryTiles: null,
      featuredPhoto: null,
      homeLockup: null,
      homeWordmarkSize: null,
      homeShowTagline: null,
    })
  }
})

async function serveImage(c: Context<AppContext>, setting: string) {
  // Image paths must never fall through to the SPA handler, which would answer
  // a missing logo with index.html and a 200.
  const missing = () => c.json({ error: 'Not found.' }, 404)
  try {
    const db = await getDb(c)
    if (!db || !c.env.FILES) return missing()
    const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(setting).first<{ value: string | null }>()
    if (!row?.value) return missing()
    const stored = JSON.parse(row.value) as StoredImage
    if (!stored.key) return missing()
    const object = await c.env.FILES.get(stored.key)
    if (!object) return missing()
    const headers = new Headers()
    headers.set('Content-Type', stored.contentType || object.httpMetadata?.contentType || 'image/png')
    headers.set('Cache-Control', 'private, max-age=3600')
    return new Response(object.body, { headers })
  } catch {
    return missing()
  }
}

brandPublic.get('/logo', (c) => serveImage(c, 'brand_logo'))
brandPublic.get('/hero', (c) => serveImage(c, 'brand_hero'))

export const brandAdmin = new Hono<AppContext>()

type ImageKind = 'logo' | 'hero'

const SPECS: Record<
  ImageKind,
  { setting: string; objectKey: string; noun: string; path: string; maxBytes: number; types: string }
> = {
  logo: {
    setting: 'brand_logo',
    objectKey: 'brand/logo',
    noun: 'logo',
    path: '/brand/logo',
    maxBytes: 4 * 1024 * 1024,
    types: 'SVG, PNG, JPG, WebP',
  },
  hero: {
    setting: 'brand_hero',
    objectKey: 'brand/hero',
    noun: 'homepage hero image',
    path: '/brand/hero',
    maxBytes: 8 * 1024 * 1024,
    types: 'JPG, PNG, WebP',
  },
}

async function uploadImage(c: Context<AppContext>, kind: ImageKind) {
  const spec = SPECS[kind]
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: `Only admins can change the ${spec.noun}.` }, 403)
  }
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Image uploads need R2 storage named FILES.' }, 503)

  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size < 1) return c.json({ error: `Choose a ${spec.noun} to upload.` }, 400)
  if (!file.type.startsWith('image/')) return c.json({ error: `Please upload an image file (${spec.types}).` }, 400)
  if (file.size > spec.maxBytes) {
    return c.json({ error: `That image is too large (max ${Math.round(spec.maxBytes / 1024 / 1024)} MB).` }, 400)
  }

  await bucket.put(spec.objectKey, file.stream(), { httpMetadata: { contentType: file.type } })
  const t = now()
  await c
    .get('db')
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(spec.setting, JSON.stringify({ key: spec.objectKey, contentType: file.type, updatedAt: t, by: user.sub }), t)
    .run()
  return c.json({ ok: true, url: `${spec.path}?v=${t}` })
}

async function removeImage(c: Context<AppContext>, kind: ImageKind) {
  const spec = SPECS[kind]
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: `Only admins can remove the ${spec.noun}.` }, 403)
  }
  const db = c.get('db')
  const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(spec.setting).first<{ value: string | null }>()
  await db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(spec.setting).run()
  if (row?.value && c.env.FILES) {
    try {
      const stored = JSON.parse(row.value) as StoredImage
      if (stored.key) await c.env.FILES.delete(stored.key)
    } catch {
      /* ignore a malformed row */
    }
  }
  return c.json({ ok: true, url: null })
}

// Saves which gallery photos appear in the homepage strip and the About page grid.
// An empty selection clears the saved list, so the shipped defaults come back.
brandAdmin.put('/galleries', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can change the photo selections.' }, 403)

  const body = await c.req.json().catch(() => null)
  const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  if (!input) return c.json({ error: 'Send the photo selection as JSON.' }, 400)

  const targets = [
    { field: 'photoBand', key: BAND_KEY, limit: 8 },
    { field: 'aboutGallery', key: ABOUT_KEY, limit: GALLERY.length },
  ] as const

  const db = c.get('db')
  const t = now()
  const writes: { key: string; value: string | null }[] = []
  for (const target of targets) {
    if (!(target.field in input)) continue
    const raw = input[target.field]
    if (raw === null) {
      writes.push({ key: target.key, value: null })
      continue
    }
    if (!Array.isArray(raw)) return c.json({ error: 'Photo selections must be lists of gallery photos.' }, 400)
    const photos = [
      ...new Set(raw.filter((src): src is string => typeof src === 'string' && GALLERY_SET.has(src))),
    ].slice(0, target.limit)
    writes.push({ key: target.key, value: photos.length > 0 ? JSON.stringify(photos) : null })
  }
  if (writes.length === 0) return c.json({ error: 'No photo selections were sent.' }, 400)

  await db.batch(
    writes.map((write) =>
      write.value === null
        ? db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(write.key)
        : db
            .prepare(
              `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
            )
            .bind(write.key, write.value, t),
    ),
  )

  const rows = await db
    .prepare(`SELECT key, value FROM site_settings WHERE key IN (?, ?)`)
    .bind(BAND_KEY, ABOUT_KEY)
    .all<{ key: string; value: string | null }>()
  const saved = new Map(rows.results.map((row) => [row.key, row.value]))
  return c.json({
    ok: true,
    photoBand: parsePhotos(saved.get(BAND_KEY) ?? null, 8),
    aboutGallery: parsePhotos(saved.get(ABOUT_KEY) ?? null, GALLERY.length),
  })
})

// Saves the photos and order of the homepage adventure tiles, plus the featured trip image.
brandAdmin.put('/home-photos', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can change the homepage photos.' }, 403)

  const body = await c.req.json().catch(() => null)
  const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  if (!input) return c.json({ error: 'Send the photo choices as JSON.' }, 400)

  const writes: { key: string; value: string | null }[] = []
  if ('categoryTiles' in input) {
    const raw = input.categoryTiles
    if (!Array.isArray(raw)) return c.json({ error: 'Send the three adventure tiles as a list.' }, 400)
    const tiles = parseTiles(JSON.stringify(raw))
    if (!tiles) return c.json({ error: 'Each of the three adventure tiles needs a gallery photo.' }, 400)
    writes.push({ key: TILES_KEY, value: JSON.stringify(tiles) })
  }
  if ('featuredPhoto' in input) {
    const raw = input.featuredPhoto
    if (raw === null) writes.push({ key: FEATURED_KEY, value: null })
    else if (typeof raw === 'string' && GALLERY_SET.has(raw)) writes.push({ key: FEATURED_KEY, value: raw })
    else return c.json({ error: 'Choose a photo from the group gallery.' }, 400)
  }
  if (writes.length === 0) return c.json({ error: 'Nothing to save.' }, 400)

  const db = c.get('db')
  const t = now()
  await db.batch(
    writes.map((write) =>
      write.value === null
        ? db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(write.key)
        : db
            .prepare(
              `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
            )
            .bind(write.key, write.value, t),
    ),
  )

  const rows = await db
    .prepare(`SELECT key, value FROM site_settings WHERE key IN (?, ?)`)
    .bind(TILES_KEY, FEATURED_KEY)
    .all<{ key: string; value: string | null }>()
  const saved = new Map(rows.results.map((row) => [row.key, row.value]))
  const featured = saved.get(FEATURED_KEY) ?? null
  return c.json({
    ok: true,
    categoryTiles: parseTiles(saved.get(TILES_KEY) ?? null),
    featuredPhoto: featured && GALLERY_SET.has(featured) ? featured : null,
  })
})

// Chooses what the home page lockup shows and how large the wordmark is.
brandAdmin.put('/lockup', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can change the homepage lockup.' }, 403)

  const body = await c.req.json().catch(() => null)
  const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  if (!input) return c.json({ error: 'Send the lockup choice as JSON.' }, 400)

  const writes: { key: string; value: string }[] = []
  if ('homeLockup' in input) {
    const mode = input.homeLockup
    if (typeof mode !== 'string' || !(LOCKUP_MODES as readonly string[]).includes(mode)) {
      return c.json({ error: 'Choose logo + name, name only, or logo only.' }, 400)
    }
    writes.push({ key: LOCKUP_KEY, value: mode })
  }
  if ('homeWordmarkSize' in input) {
    const size = input.homeWordmarkSize
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 30 || size > 96) {
      return c.json({ error: 'Name size must be a whole number between 30 and 96 pixels.' }, 400)
    }
    writes.push({ key: SIZE_KEY, value: String(size) })
  }
  if ('homeShowTagline' in input) {
    if (typeof input.homeShowTagline !== 'boolean') {
      return c.json({ error: 'Tagline visibility must be on or off.' }, 400)
    }
    writes.push({ key: TAGLINE_SHOW_KEY, value: input.homeShowTagline ? '1' : '0' })
  }
  if (writes.length === 0) return c.json({ error: 'Nothing to save.' }, 400)

  const db = c.get('db')
  const t = now()
  await db.batch(
    writes.map((write) =>
      db
        .prepare(
          `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .bind(write.key, write.value, t),
    ),
  )

  const rows = await db
    .prepare(`SELECT key, value FROM site_settings WHERE key IN (?, ?, ?)`)
    .bind(LOCKUP_KEY, SIZE_KEY, TAGLINE_SHOW_KEY)
    .all<{ key: string; value: string | null }>()
  const saved = new Map(rows.results.map((row) => [row.key, row.value]))
  return c.json({
    ok: true,
    homeLockup: parseLockup(saved.get(LOCKUP_KEY) ?? null),
    homeWordmarkSize: parseSize(saved.get(SIZE_KEY) ?? null),
    homeShowTagline: parseShowTagline(saved.get(TAGLINE_SHOW_KEY) ?? null),
  })
})

// Picks which bundled gallery photo is the homepage hero, without an upload.
// Choosing a gallery photo replaces any uploaded custom hero so the pick is shown.
brandAdmin.put('/hero-photo', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can change the homepage hero image.' }, 403)

  const body = await c.req.json().catch(() => null)
  const src = (body as { src?: unknown } | null)?.src ?? null
  if (src !== null && (typeof src !== 'string' || !GALLERY.includes(src))) {
    return c.json({ error: 'Choose a photo from the group gallery.' }, 400)
  }

  const db = c.get('db')
  if (src === null) {
    await db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(HERO_PHOTO_KEY).run()
    return c.json({ ok: true, heroPhoto: null })
  }

  // Remove a custom uploaded hero (and its file) so the selected gallery photo takes effect.
  const uploaded = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind('brand_hero').first<{ value: string | null }>()
  if (uploaded?.value) {
    await db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind('brand_hero').run()
    if (c.env.FILES) {
      try {
        const stored = JSON.parse(uploaded.value) as { key?: string }
        if (stored.key) await c.env.FILES.delete(stored.key)
      } catch {
        /* ignore a malformed row */
      }
    }
  }

  const t = now()
  await db
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(HERO_PHOTO_KEY, src, t)
    .run()
  return c.json({ ok: true, heroPhoto: src })
})

brandAdmin.put('/logo', (c) => uploadImage(c, 'logo'))
brandAdmin.put('/hero', (c) => uploadImage(c, 'hero'))
brandAdmin.delete('/logo', (c) => removeImage(c, 'logo'))
brandAdmin.delete('/hero', (c) => removeImage(c, 'hero'))
