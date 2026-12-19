import { Hono, type Context } from 'hono'

import { isAdminUser, masterGuard } from '../admin'
import { recordAudit } from '../audit'
import { requireRegisteredMember } from '../access'
import { ensureSchema, now } from '../db'
import type { AppContext } from '../env'
import { readImageUpload, stripImageMetadata, stripSvgMetadata } from '../image-metadata'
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

type StoredImage = { key: string; contentType?: string; updatedAt?: number; by?: string; stagedKey?: string; stagedContentType?: string; stagedAt?: number }

/**
 * A saved image setting, addressed with a cache-busting version. Nothing saved
 * means no URL: the caller falls back to the shipped mark or photo, rather than
 * pointing every unset setting at the logo.
 */
/** A setting that only holds a staged upload: nothing is live under it yet. */
function isStagedOnlyKey(key: string | undefined | null): boolean {
  return !key || key.endsWith('-pending')
}

function imageUrl(path: string, value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as StoredImage
    return isStagedOnlyKey(parsed.key) ? null : `${path}?v=${parsed.updatedAt ?? 1}`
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

// Members only, except /info: signed-out pages (sign-in, the parental
// approval link) show the shipped mark, so the info route answers for them
// with empty logos instead of a sign-in refusal the client must swallow.
// The custom logo URLs /brand/logo etc. stay members-only.
brandPublic.use('*', async (c, next) => {
  if (c.req.method === 'GET' && c.req.path.endsWith('/info')) {
    return next()
  }
  // Signed-out pages only ever load the shipped mark file itself; every
  // other path here stays a registered-member route.
  const name = c.req.path.split('/').pop() ?? ''
  if (c.req.method === 'GET' && name === 'adventur-next-mark.svg') {
    const asset = await c.env.ASSETS.fetch(c.req.raw)
    if ((asset.headers.get('content-type') ?? '').includes('image/svg+xml')) return asset
    return c.text('Not found', 404)
  }
  return requireRegisteredMember(c, next)
})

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
        mobileLogoUrl: null,
        faviconUrl: null,
        loginLogoUrl: null,
      })
    const settings = await settingsMap(db, [
      'brand_logo',
      'brand_logo_mobile',
      'brand_favicon',
      'brand_logo_login',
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
      mobileLogoUrl: imageUrl('/brand/logo-mobile', settings.get('brand_logo_mobile') ?? null) ?? imageUrl('/brand/logo', settings.get('brand_logo') ?? null),
      faviconUrl: imageUrl('/brand/favicon', settings.get('brand_favicon') ?? null) ?? imageUrl('/brand/logo', settings.get('brand_logo') ?? null),
      loginLogoUrl: imageUrl('/brand/logo-login', settings.get('brand_logo_login') ?? null) ?? imageUrl('/brand/logo', settings.get('brand_logo') ?? null),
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
      mobileLogoUrl: null,
      faviconUrl: null,
      loginLogoUrl: null,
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
    headers.set('X-Content-Type-Options', 'nosniff')
    if ((stored.contentType || object.httpMetadata?.contentType) === 'image/svg+xml') {
      headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:")
    }
    return new Response(object.body, { headers })
  } catch {
    return missing()
  }
}

brandPublic.get('/logo', (c) => serveImage(c, 'brand_logo'))
brandPublic.get('/hero', (c) => serveImage(c, 'brand_hero'))
brandPublic.get('/logo-mobile', (c) => serveImage(c, 'brand_logo_mobile'))
brandPublic.get('/favicon', (c) => serveImage(c, 'brand_favicon'))
brandPublic.get('/logo-login', (c) => serveImage(c, 'brand_logo_login'))

/** Serves a staged or previous logo file, for the master admin's preview. */
async function serveStaged(c: Context<AppContext>, slot: LogoSlot, which: 'staged' | 'previous') {
  const missing = () => c.json({ error: 'Not found.' }, 404)
  const denied = masterGuard(c, false)
  if (denied) return denied
  try {
    const db = await getDb(c)
    if (!db || !c.env.FILES) return missing()
    const spec = LOGO_SLOTS[slot]
    const key = which === 'previous' ? `${spec.setting}_previous` : spec.setting
    const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(key).first<{ value: string | null }>()
    if (!row?.value) return missing()
    const parsed = JSON.parse(row.value) as StoredImage & { stagedKey?: string }
    const objectKey = which === 'previous' ? parsed.key : parsed.stagedKey
    if (!objectKey) return missing()
    const object = await c.env.FILES.get(objectKey)
    if (!object) return missing()
    const headers = new Headers()
    headers.set('Content-Type', parsed.contentType || object.httpMetadata?.contentType || 'image/png')
    headers.set('Cache-Control', 'private, no-store')
    headers.set('X-Content-Type-Options', 'nosniff')
    if (parsed.contentType === 'image/svg+xml') headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:")
    return new Response(object.body, { headers })
  } catch {
    return missing()
  }
}

brandPublic.get('/logo/staged', (c) => serveStaged(c, 'main', 'staged'))
brandPublic.get('/logo/previous', (c) => serveStaged(c, 'main', 'previous'))
brandPublic.get('/logo-mobile/staged', (c) => serveStaged(c, 'mobile', 'staged'))
brandPublic.get('/logo-mobile/previous', (c) => serveStaged(c, 'mobile', 'previous'))
brandPublic.get('/favicon/staged', (c) => serveStaged(c, 'favicon', 'staged'))
brandPublic.get('/favicon/previous', (c) => serveStaged(c, 'favicon', 'previous'))
brandPublic.get('/logo-login/staged', (c) => serveStaged(c, 'login', 'staged'))
brandPublic.get('/logo-login/previous', (c) => serveStaged(c, 'login', 'previous'))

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

// ---------------------------------------------------------------------------
// Logo & Branding (master admin only)
// ---------------------------------------------------------------------------
//
// Four separately managed logos. The main logo keeps the existing `brand_logo`
// setting and `/brand/logo` URL, so anything that already shows it keeps
// working. Every other slot has its own setting, object key and served path,
// and falls back to the main logo when nothing extra is published:
//
//   main      brand_logo        brand/logo-<version>      /brand/logo
//   mobile    brand_logo_mobile brand/logo-mobile-<v>     /brand/logo-mobile
//   favicon   brand_favicon     brand/favicon-<v>         /brand/favicon
//   login     brand_logo_login  brand/logo-login-<v>      /brand/logo-login
//
// Uploads are staged: PUT .../stage validates and stores the file under a
// `brand/staged/` key and returns a preview URL, but nothing live changes.
// POST .../publish then points the slot setting at the staged file, copying
// the file it replaces into `brand/previous/` first, so the old logo is never
// deleted before the new one is verified live and can always be restored.
// POST .../restore swaps the current and previous files back; DELETE removes
// the custom logo and restores the shipped default.
//
// SVG is sanitised before it is stored: scripts, event handlers, foreign
// objects, javascript: links and external references are stripped. Raster
// uploads are checked by their real bytes (PNG/JPEG/WebP signatures), not by
// the name or type the browser sent. Files are stored as uploaded, with no
// recompression, so high-resolution logos keep their quality.

export type LogoSlot = 'main' | 'mobile' | 'favicon' | 'login'

const LOGO_MAX_BYTES = 16 * 1024 * 1024
const LOGO_TYPES = 'PNG, JPG, WebP or SVG'

export const LOGO_SLOTS: Record<LogoSlot, { setting: string; path: string; noun: string; prefix: string }> = {
  main: { setting: 'brand_logo', path: '/brand/logo', noun: 'main website logo', prefix: 'brand/logo' },
  mobile: { setting: 'brand_logo_mobile', path: '/brand/logo-mobile', noun: 'mobile logo', prefix: 'brand/logo-mobile' },
  favicon: { setting: 'brand_favicon', path: '/brand/favicon', noun: 'browser favicon', prefix: 'brand/favicon' },
  login: { setting: 'brand_logo_login', path: '/brand/logo-login', noun: 'login logo', prefix: 'brand/logo-login' },
}

const LOGO_SLOT_KEYS = Object.values(LOGO_SLOTS).map((slot) => slot.setting)

const RASTER_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

function masterLogoDenied(c: Context<AppContext>): Response | null {
  return masterGuard(c)
}

/** The slots whose settings hold an uploaded image, for backups and exports. */
export const LOGO_IMAGE_SETTINGS = new Set(LOGO_SLOT_KEYS)

/** Strips anything that can run code or load far-away content out of an SVG. */
export function sanitiseSvg(text: string): string | null {
  if (!/<svg\b/i.test(text)) return null
  if (text.length > LOGO_MAX_BYTES) return null
  let out = text
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed|link|meta|base|form|input|button|a)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed|link|meta|base|form|input|button|a)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(?:href|xlink:href|src)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (match, value: string) => {
      const raw = String(value).replace(/^["']|["']$/g, '').trim()
      // Same-document fragments and inline data images cannot run code or
      // phone home, so a logo that links to its own parts still works.
      return /^#/.test(raw) || /^data:image\//i.test(raw) ? match : ''
    })
    .replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (match) => (/expression\s*\(|javascript:|@import|url\s*\(\s*['"]?\s*(?!data:|#)/i.test(match) ? '' : match))
    .replace(/url\s*\(\s*['"]?\s*(?!data:|#)[^)]*\)/gi, 'url()')
  out = out.replace(/<!--[^>]*-->|<\?[\s\S]*?\?>/g, '')
  if (!/<svg\b/i.test(out)) return null
  return out
}

/** The real image type of a file, from its bytes; null when it is not one. */
export function detectLogoType(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'image/webp'
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 4096))
  if (/^\s*(<\?xml[^>]*>\s*)?<!doctype\s+svg/i.test(head) || /<svg\b/i.test(head)) return 'image/svg+xml'
  return null
}

/** Reads the staged file for a slot from its setting value, if one is saved. */
function stagedImageOf(value: string | null | undefined): StoredImage | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as StoredImage & { stagedKey?: string }
    return typeof parsed.stagedKey === 'string' && parsed.stagedKey ? { key: parsed.stagedKey, contentType: parsed.contentType, updatedAt: parsed.updatedAt } : null
  } catch {
    return null
  }
}

async function logoStates(c: Context<AppContext>) {
  const map = await settingsMap(c.get('db') as never, LOGO_SLOT_KEYS)
  const slots = await Promise.all((Object.keys(LOGO_SLOTS) as LogoSlot[]).map(async (slot) => {
    const spec = LOGO_SLOTS[slot]
    const parse = (value: string | null | undefined) => {
      if (!value) return null
      try { const parsed = JSON.parse(value) as StoredImage; return parsed.key && !isStagedOnlyKey(parsed.key) ? parsed : null } catch { return null }
    }
    const current = parse(map.get(spec.setting))
    const staged = stagedImageOf(map.get(spec.setting))
    let previous: StoredImage | null = null
    const prevRow = await c.get('db').prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(`${spec.setting}_previous`).first<{ value: string | null }>().catch(() => null)
    if (prevRow?.value) { try { const parsed = JSON.parse(prevRow.value) as StoredImage; previous = parsed.key ? parsed : null } catch { previous = null } }
    return {
      slot,
      path: spec.path,
      url: current ? `${spec.path}?v=${current.updatedAt ?? 1}` : null,
      contentType: current?.contentType ?? null,
      updatedAt: current?.updatedAt ?? null,
      hasCustom: Boolean(current),
      stagedUrl: staged ? `${spec.path}/staged?v=${staged.updatedAt ?? 1}` : null,
      stagedContentType: staged?.contentType ?? null,
      hasStaged: Boolean(staged),
      hasPrevious: Boolean(previous),
      previousUrl: previous ? `${spec.path}/previous?v=${previous.updatedAt ?? 1}` : null,
    }
  }))
  return slots
}

async function uploadImage(c: Context<AppContext>, kind: ImageKind) {
  const spec = SPECS[kind]
  const user = c.get('user')
  // The main logo is branding, so only the master admin may change it now, and
  // the upload only stages it: publish (below) is what makes it live. The hero
  // photo stays an ordinary-admin, publish-on-upload control.
  if (kind === 'logo') {
    const denied = masterGuard(c)
    if (denied) return denied
    return stageLogo(c, 'main')
  }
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

  const body = await readImageUpload(file)
  await bucket.put(spec.objectKey, body, { httpMetadata: { contentType: file.type } })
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

/** Validates one logo file and stores it as the slot's staged (unpublished) file. */
async function stageLogo(c: Context<AppContext>, slot: LogoSlot) {
  const spec = LOGO_SLOTS[slot]
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Logo uploads need file storage named FILES.' }, 503)
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || file.size < 1) return c.json({ error: `Choose a ${spec.noun} to upload.` }, 400)
  if (file.size > LOGO_MAX_BYTES) {
    return c.json({ error: `That image is too large (max ${Math.round(LOGO_MAX_BYTES / 1024 / 1024)} MB).` }, 400)
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length < 1) return c.json({ error: `Choose a ${spec.noun} to upload.` }, 400)
  const detected = detectLogoType(bytes)
  if (!detected || !(RASTER_TYPES as readonly string[]).includes(detected) && detected !== 'image/svg+xml') {
    return c.json({ error: `Please upload an image file (${LOGO_TYPES}).` }, 400)
  }
  let body: ArrayBuffer | string = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  let contentType = detected
  if (detected === 'image/svg+xml') {
    const clean = sanitiseSvg(new TextDecoder('utf-8', { fatal: false }).decode(bytes))
    if (!clean) return c.json({ error: 'That SVG could not be read safely. Please fix the file and try again.' }, 400)
    body = stripSvgMetadata(clean)
    contentType = 'image/svg+xml'
  } else {
    const clean = stripImageMetadata(bytes, detected)
    body = clean.buffer.slice(clean.byteOffset, clean.byteOffset + clean.byteLength) as ArrayBuffer
  }
  const t = now()
  const stagedKey = `brand/staged/${slot}-${t}`
  await bucket.put(stagedKey, body, { httpMetadata: { contentType } })
  // Keep the live pointer exactly as it is; only record what is staged, so the
  // current logo stays on the site until Publish.
  const db = c.get('db')
  const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(spec.setting).first<{ value: string | null }>()
  let current: (StoredImage & { stagedKey?: string }) | null = null
  try { current = row?.value ? (JSON.parse(row.value) as StoredImage & { stagedKey?: string }) : null } catch { current = null }
  const value: StoredImage & { stagedKey?: string } = {
    ...(current?.key ? current : { key: `${spec.prefix}-pending`, contentType: undefined, updatedAt: t }),
    stagedKey,
    stagedContentType: contentType,
    stagedAt: t,
  }
  await db.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(spec.setting, JSON.stringify(value), t).run()
  return c.json({ ok: true, slot, stagedUrl: `${spec.path}/staged?v=${t}`, contentType, slots: await logoStates(c) })
}

/** Makes the staged file live. The file it replaces is copied aside first, so
 *  nothing is deleted until the new logo is live and verified. */
async function publishLogo(c: Context<AppContext>, slot: LogoSlot) {
  const spec = LOGO_SLOTS[slot]
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Logo uploads need file storage named FILES.' }, 503)
  const db = c.get('db')
  const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(spec.setting).first<{ value: string | null }>()
  let current: (StoredImage & { stagedKey?: string; stagedContentType?: string }) | null = null
  try { current = row?.value ? (JSON.parse(row.value) as StoredImage & { stagedKey?: string; stagedContentType?: string }) : null } catch { current = null }
  if (!current?.stagedKey) return c.json({ error: 'No staged logo to publish. Upload a logo first.' }, 400)
  const stagedObject = await bucket.get(current.stagedKey)
  if (!stagedObject) return c.json({ error: 'The staged logo file is missing. Please upload it again.' }, 400)
  const contentType = current.stagedContentType || stagedObject.httpMetadata?.contentType || 'image/png'
  const t = now()
  const liveKey = `${spec.prefix}-${t}`
  // Verified: the staged bytes are readable before anything changes.
  await bucket.put(liveKey, await stagedObject.arrayBuffer(), { httpMetadata: { contentType } })
  if (current?.key && !isStagedOnlyKey(current.key)) {
    const previousKey = `${spec.prefix}-previous-${t}`
    const copied = await bucket.get(current.key).catch(() => null)
    if (copied) await bucket.put(previousKey, await copied.arrayBuffer(), { httpMetadata: { contentType: current.contentType ?? copied.httpMetadata?.contentType } })
    // Keep the pointer even when the old file is not in storage yet (for
    // example a restored database whose media files have not been copied
    // in): once that file is present again, Restore can still bring the
    // previous logo back. The pointer names the copied key when one was
    // made, and otherwise the original key itself.
    await db.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(`${spec.setting}_previous`, JSON.stringify({ key: copied ? previousKey : current.key, contentType: current.contentType, updatedAt: current.updatedAt ?? t, by: c.get('user')?.sub }), t).run()
  }
  await db.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(spec.setting, JSON.stringify({ key: liveKey, contentType, updatedAt: t, by: c.get('user')?.sub }), t).run()
  await bucket.delete(current.stagedKey).catch(() => undefined)
  await recordAudit(db, { actor: c.get('user') as never, action: 'brand.logo.publish', targetType: 'brand_logo', targetId: slot, targetLabel: spec.noun, details: { key: liveKey, contentType } })
  return c.json({ ok: true, slot, url: `${spec.path}?v=${t}`, slots: await logoStates(c) })
}

/** Swaps the live logo with the kept previous one. The swapped-out file is kept
 *  as the new previous copy, so publishing again still has a way back. */
async function restoreLogo(c: Context<AppContext>, slot: LogoSlot) {
  const spec = LOGO_SLOTS[slot]
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Logo uploads need file storage named FILES.' }, 503)
  const db = c.get('db')
  const prevRow = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(`${spec.setting}_previous`).first<{ value: string | null }>()
  let previous: StoredImage | null = null
  try { previous = prevRow?.value ? (JSON.parse(prevRow.value) as StoredImage) : null } catch { previous = null }
  if (!previous?.key) return c.json({ error: 'There is no previous logo to restore.' }, 400)
  const previousObject = await bucket.get(previous.key)
  if (!previousObject) return c.json({ error: 'The previous logo file is missing, so it cannot be restored.' }, 400)
  const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(spec.setting).first<{ value: string | null }>()
  let current: StoredImage | null = null
  try { current = row?.value ? (JSON.parse(row.value) as StoredImage) : null } catch { current = null }
  const contentType = previous.contentType || previousObject.httpMetadata?.contentType || 'image/png'
  const t = now()
  const liveKey = `${spec.prefix}-${t}`
  await bucket.put(liveKey, await previousObject.arrayBuffer(), { httpMetadata: { contentType } })
  if (current?.key) {
    const swappedKey = `${spec.prefix}-previous-${t}`
    const copied = await bucket.get(current.key)
    if (copied) await bucket.put(swappedKey, await copied.arrayBuffer(), { httpMetadata: { contentType: current.contentType ?? copied.httpMetadata?.contentType } })
    await db.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(`${spec.setting}_previous`, JSON.stringify({ key: swappedKey, contentType: current.contentType, updatedAt: current.updatedAt ?? t, by: c.get('user')?.sub }), t).run()
  } else {
    await db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(`${spec.setting}_previous`).run()
  }
  await db.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(spec.setting, JSON.stringify({ key: liveKey, contentType, updatedAt: t, by: c.get('user')?.sub }), t).run()
  await recordAudit(db, { actor: c.get('user') as never, action: 'brand.logo.restore', targetType: 'brand_logo', targetId: slot, targetLabel: spec.noun, details: { key: liveKey } })
  return c.json({ ok: true, slot, url: `${spec.path}?v=${t}`, slots: await logoStates(c) })
}

/** Removes a slot's custom logo. The file is kept as the previous copy, so the
 *  removal itself can still be undone with Restore. Only an unpublished staged
 *  file is thrown away with the slot. */
async function removeLogo(c: Context<AppContext>, slot: LogoSlot) {
  const spec = LOGO_SLOTS[slot]
  const bucket = c.env.FILES
  const db = c.get('db')
  const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(spec.setting).first<{ value: string | null }>()
  let current: (StoredImage & { stagedKey?: string }) | null = null
  try { current = row?.value ? (JSON.parse(row.value) as StoredImage & { stagedKey?: string }) : null } catch { current = null }
  const t = now()
  if (current?.key && !isStagedOnlyKey(current.key) && bucket) {
    const live = await bucket.get(current.key).catch(() => null)
    const keptKey = `${spec.prefix}-previous-${t}`
    if (live) await bucket.put(keptKey, await live.arrayBuffer(), { httpMetadata: { contentType: current.contentType ?? live.httpMetadata?.contentType } })
    await db.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(`${spec.setting}_previous`, JSON.stringify({ key: live ? keptKey : current.key, contentType: current.contentType, updatedAt: current.updatedAt ?? t, by: c.get('user')?.sub }), t).run()
  }
  await db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(spec.setting).run()
  if (current?.stagedKey && bucket) await bucket.delete(current.stagedKey).catch(() => undefined)
  await recordAudit(db, { actor: c.get('user') as never, action: 'brand.logo.remove', targetType: 'brand_logo', targetId: slot, targetLabel: spec.noun, details: {} })
  return c.json({ ok: true, slot, url: null, slots: await logoStates(c) })
}

async function removeImage(c: Context<AppContext>, kind: ImageKind) {
  const spec = SPECS[kind]
  const user = c.get('user')
  if (kind === 'logo') {
    const denied = masterGuard(c)
    if (denied) return denied
    return removeLogo(c, 'main')
  }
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

// ---------------------------------------------------------------------------
// Logo & Branding routes (master admin only)
// ---------------------------------------------------------------------------
// Stage is a PUT with the file in `file`; publish, restore and remove act on
// the slot named in the path. None of these is reachable by an ordinary admin.

brandAdmin.get('/logos', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  return c.json({ ok: true, slots: await logoStates(c) })
})

for (const slot of Object.keys(LOGO_SLOTS) as LogoSlot[]) {
  const spec = LOGO_SLOTS[slot]
  brandAdmin.put(`/logos/${slot}/stage`, async (c) => {
    const denied = masterLogoDenied(c)
    if (denied) return denied
    return stageLogo(c, slot)
  })
  brandAdmin.post(`/logos/${slot}/publish`, async (c) => {
    const denied = masterLogoDenied(c)
    if (denied) return denied
    return publishLogo(c, slot)
  })
  brandAdmin.post(`/logos/${slot}/restore`, async (c) => {
    const denied = masterLogoDenied(c)
    if (denied) return denied
    return restoreLogo(c, slot)
  })
  brandAdmin.delete(`/logos/${slot}`, async (c) => {
    const denied = masterLogoDenied(c)
    if (denied) return denied
    return removeLogo(c, slot)
  })
  void spec
}
