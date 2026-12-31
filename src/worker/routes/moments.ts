import { Hono } from 'hono'

import { adminGuard } from '../admin'
import { id, now, requireDb } from '../db'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'
import {
  MOMENT_CATEGORY_LABEL,
  MOMENT_STATUSES,
  momentMissingFields,
  momentsFileUrl,
  type Moment,
  type MomentInput,
  type MomentStatus,
  type MomentsAdminList,
  type MomentsFeed,
} from '../../shared/moments'

/** Public reads: published posts only, and only inside their publication window. */
export const momentsPublic = new Hono<AppContext>()
momentsPublic.use('*', requireDb)

/** Admin management: Admin or Master Admin only. */
export const momentsAdmin = new Hono<AppContext>()

const MAX_IMAGE_BYTES = 12 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

/** Promote any scheduled post whose start time has arrived. Idempotent. */
async function promoteDueScheduled(db: D1Database, at: number): Promise<void> {
  await db
    .prepare(
      `UPDATE moments
       SET status = 'published', published_at = COALESCE(published_at, publish_at), updated_at = ?
       WHERE status = 'scheduled' AND publish_at IS NOT NULL AND publish_at <= ?`,
    )
    .bind(at, at)
    .run()
}

function parsePhotoKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function optionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : null
}

function mapMoment(row: Record<string, unknown>): Moment {
  const coverKey = (row.cover_key as string | null) ?? null
  const photoKeys = parsePhotoKeys(row.photo_keys)
  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    category: String(row.category ?? ''),
    summary: String(row.summary ?? ''),
    body: String(row.body ?? ''),
    coverKey,
    coverUrl: momentsFileUrl(coverKey),
    photoKeys,
    photoUrls: photoKeys.map((key) => momentsFileUrl(key)).filter((url): url is string => Boolean(url)),
    externalUrl: (row.external_url as string | null) ?? null,
    tripId: (row.trip_id as string | null) ?? null,
    tripTitle: (row.trip_title as string | null) ?? null,
    tripUrl: row.trip_id && row.trip_title ? `/schedule/${encodeURIComponent(String(row.trip_id))}` : null,
    momentDate: optionalNumber(row.moment_date),
    publishAt: optionalNumber(row.publish_at),
    publishEndAt: optionalNumber(row.publish_end_at),
    featuredFrom: optionalNumber(row.featured_from),
    featuredUntil: optionalNumber(row.featured_until),
    homepageFeatured: Number(row.homepage_featured ?? 0) === 1,
    isFeatured: Number(row.is_featured ?? 0) === 1,
    momentOfMonth: Number(row.moment_of_month ?? 0) === 1,
    showUpcoming: Number(row.show_upcoming ?? 1) === 1,
    status: (String(row.status ?? 'draft') as MomentStatus),
    publishedAt: optionalNumber(row.published_at),
    archivedFrom: (row.archived_from as string | null) ?? null,
    archivedAt: optionalNumber(row.archived_at),
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  }
}

const MOMENT_SELECT = `SELECT m.*, t.title AS trip_title
  FROM moments m LEFT JOIN trips t ON t.id = m.trip_id`

/**
 * Published posts that have started. Expired posts stay here for the archive;
 * the feed keeps them out of the active homepage placements.
 */
async function publishedMoments(db: D1Database, at: number): Promise<Moment[]> {
  await promoteDueScheduled(db, at)
  const rows = await db
    .prepare(
      `${MOMENT_SELECT}
       WHERE m.status = 'published'
         AND (m.publish_at IS NULL OR m.publish_at <= ?)
       ORDER BY COALESCE(m.published_at, m.publish_at, m.created_at) DESC`,
    )
    .bind(at)
    .all<Record<string, unknown>>()
  return (rows.results ?? []).map(mapMoment)
}

/** A published post is active until its optional publication end passes. */
function isActiveMoment(moment: Moment, at: number): boolean {
  return moment.publishEndAt === null || moment.publishEndAt > at
}

function dayKey(ms: number): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms))
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  return { year: get('year'), month: get('month'), day: get('day') }
}

/** Earlier published moments on today's calendar date. */
export function onThisDay(items: Moment[], at = Date.now()): Moment[] {
  const today = dayKey(at)
  return items.filter((moment) => {
    if (!moment.momentDate) return false
    const date = dayKey(moment.momentDate)
    return date.month === today.month && date.day === today.day && date.year < today.year
  })
}

momentsPublic.get('/', async (c) => {
  const db = c.get('db')
  const at = now()
  const items = await publishedMoments(db, at)
  const active = items.filter((moment) => isActiveMoment(moment, at))
  const homepageReady = active.filter(
    (moment) =>
      (!moment.featuredFrom || moment.featuredFrom <= at) &&
      (!moment.featuredUntil || moment.featuredUntil > at),
  )
  const featured =
    homepageReady.find((moment) => moment.isFeatured) ??
    homepageReady.find((moment) => moment.homepageFeatured) ??
    homepageReady[0] ??
    null
  const momentOfMonth = active.find((moment) => moment.momentOfMonth) ?? null
  const upcoming = active
    .filter((moment) => moment.showUpcoming && moment.momentDate !== null && moment.momentDate >= at)
    .sort((a, b) => (a.momentDate ?? 0) - (b.momentDate ?? 0))
    .slice(0, 6)
  const recent = [...active]
    .sort((a, b) => (b.publishedAt ?? b.publishAt ?? b.createdAt) - (a.publishedAt ?? a.publishAt ?? a.createdAt))
    .slice(0, 12)
  const years = Array.from(
    new Set(
      items
        .map((moment) => {
          const ts = moment.momentDate ?? moment.publishedAt ?? moment.publishAt
          return ts ? dayKey(ts).year : null
        })
        .filter((year): year is number => year !== null),
    ),
  ).sort((a, b) => b - a)
  const feed: MomentsFeed = {
    items,
    featured,
    momentOfMonth,
    upcoming,
    recent,
    onThisDay: onThisDay(active, at),
    years,
  }
  c.header('Cache-Control', 'private, no-store')
  return c.json(feed)
})

momentsPublic.get('/file/:key', async (c) => {
  if (!c.env.FILES) return c.json({ error: 'Not found.' }, 404)
  let key = ''
  try {
    key = decodeURIComponent(c.req.param('key') ?? '')
  } catch {
    return c.json({ error: 'Not found.' }, 404)
  }
  // Only files stored by the Moments uploader are served here, and only when
  // a published post that has started uses them. Draft, scheduled, archived
  // and expired-only uploads stay private.
  if (!key.startsWith('moments/') || key.includes('..')) return c.json({ error: 'Not found.' }, 404)
  const publishedUse = await c
    .get('db')
    .prepare(
      `SELECT 1 AS ok FROM moments
       WHERE status = 'published'
         AND (publish_at IS NULL OR publish_at <= ?)
         AND (cover_key = ? OR EXISTS (SELECT 1 FROM json_each(moments.photo_keys) WHERE json_each.value = ?))
       LIMIT 1`,
    )
    .bind(now(), key, key)
    .first<{ ok: number }>()
  if (!publishedUse) return c.json({ error: 'Not found.' }, 404)
  const object = await c.env.FILES.get(key)
  if (!object) return c.json({ error: 'Not found.' }, 404)
  const headers = new Headers()
  if (object.httpMetadata?.contentType) headers.set('Content-Type', object.httpMetadata.contentType)
  headers.set('Cache-Control', 'private, max-age=31536000, immutable')
  return new Response(object.body, { headers })
})

momentsPublic.get('/:id', async (c) => {
  const db = c.get('db')
  const at = now()
  await promoteDueScheduled(db, at)
  const row = await db
    .prepare(
      `${MOMENT_SELECT}
       WHERE m.id = ? AND m.status = 'published'
         AND (m.publish_at IS NULL OR m.publish_at <= ?)`,
    )
    .bind(c.req.param('id'), at)
    .first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'not_found', message: 'This moment is not available.' }, 404)
  c.header('Cache-Control', 'private, no-store')
  return c.json({ moment: mapMoment(row) })
})

/* -------------------------------------------------------------------------- */
/* Admin                                                                      */
/* -------------------------------------------------------------------------- */

async function readBody(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json()
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const cleanText = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '')

function cleanUrl(value: unknown): { value: string | null; valid: boolean } {
  const raw = cleanText(value, 500)
  if (!raw) return { value: null, valid: true }
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { value: null, valid: false }
    return { value: url.toString(), valid: true }
  } catch {
    return { value: null, valid: false }
  }
}

function cleanKey(value: unknown): string | null {
  const key = cleanText(value, 200)
  if (!key) return null
  return key.startsWith('moments/') && !key.includes('..') ? key : null
}

function cleanKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const keys = value.map(cleanKey).filter((key): key is string => Boolean(key))
  return Array.from(new Set(keys)).slice(0, 12)
}

interface SanitisedInput extends MomentInput {
  invalid?: string
}

function sanitiseInput(raw: Record<string, unknown>): SanitisedInput {
  const title = cleanText(raw.title, 160)
  const category = cleanText(raw.category, 40)
  const summary = cleanText(raw.summary, 500)
  const body = cleanText(raw.body, 20000)
  const external = cleanUrl(raw.externalUrl)
  const coverKey = cleanKey(raw.coverKey)
  const photoKeys = cleanKeys(raw.photoKeys)
  const tripIdRaw = cleanText(raw.tripId, 100)
  const momentDate = optionalNumber(raw.momentDate)
  const publishAt = optionalNumber(raw.publishAt)
  const publishEndAt = optionalNumber(raw.publishEndAt)
  const featuredFrom = optionalNumber(raw.featuredFrom)
  const featuredUntil = optionalNumber(raw.featuredUntil)
  const input: SanitisedInput = {
    title,
    category,
    summary,
    body,
    coverKey,
    photoKeys,
    externalUrl: external.value,
    tripId: tripIdRaw || null,
    momentDate,
    publishAt,
    publishEndAt,
    featuredFrom,
    featuredUntil,
    homepageFeatured: raw.homepageFeatured === true || raw.homepageFeatured === 1 || raw.homepageFeatured === '1',
    isFeatured: raw.isFeatured === true || raw.isFeatured === 1 || raw.isFeatured === '1',
    momentOfMonth: raw.momentOfMonth === true || raw.momentOfMonth === 1 || raw.momentOfMonth === '1',
    showUpcoming: raw.showUpcoming === undefined
      ? true
      : raw.showUpcoming === true || raw.showUpcoming === 1 || raw.showUpcoming === '1',
  }
  if (!external.valid) input.invalid = 'The external link must start with http:// or https://.'
  if (category && !MOMENT_CATEGORY_LABEL[category]) input.invalid = 'Choose one of the six categories.'
  if (publishAt !== null && publishEndAt !== null && publishEndAt <= publishAt) {
    input.invalid = 'The publication end date must be after the publication start date.'
  }
  if (featuredFrom !== null && featuredUntil !== null && featuredUntil <= featuredFrom) {
    input.invalid = 'The featured end date must be after the featured start date.'
  }
  if (raw.coverKey && !coverKey) input.invalid = 'The cover image is not valid.'
  return input
}

async function tripIdValid(db: D1Database, tripId: string | null): Promise<boolean> {
  if (!tripId) return true
  const row = await db.prepare(`SELECT id FROM trips WHERE id = ?`).bind(tripId).first<{ id: string }>()
  return Boolean(row)
}

async function applySelections(db: D1Database, input: MomentInput, momentId: string, at: number): Promise<void> {
  const statements: D1PreparedStatement[] = []
  if (input.isFeatured) {
    statements.push(
      db.prepare(`UPDATE moments SET is_featured = 0, updated_at = ? WHERE is_featured = 1 AND id <> ?`).bind(at, momentId),
    )
  }
  if (input.momentOfMonth) {
    statements.push(
      db
        .prepare(`UPDATE moments SET moment_of_month = 0, updated_at = ? WHERE moment_of_month = 1 AND id <> ?`)
        .bind(at, momentId),
    )
  }
  if (statements.length > 0) await db.batch(statements)
}

momentsAdmin.get('/admin/list', async (c) => {
  const denied = await adminGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const at = now()
  await promoteDueScheduled(db, at)
  const rows = await db
    .prepare(`${MOMENT_SELECT} ORDER BY m.updated_at DESC, m.created_at DESC`)
    .all<Record<string, unknown>>()
  const items = (rows.results ?? []).map(mapMoment)
  const counts = Object.fromEntries(MOMENT_STATUSES.map((status) => [status, 0])) as Record<MomentStatus, number>
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1
  const payload: MomentsAdminList = { items, counts }
  c.header('Cache-Control', 'private, no-store')
  return c.json(payload)
})

momentsAdmin.post('/admin/upload', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Photo uploads need persistent file storage.' }, 503)
  let form: FormData
  try {
    form = await c.req.formData()
  } catch {
    return c.json({ error: 'Send a photo in the form field named file.' }, 400)
  }
  const raw = form.get('file')
  if (!(raw instanceof File) || raw.size < 1) return c.json({ error: 'Choose a photo to upload.' }, 400)
  if (!ALLOWED_IMAGE_TYPES.has(raw.type)) {
    return c.json({ error: 'Please upload a JPEG, PNG, WebP, GIF or AVIF image.' }, 400)
  }
  if (raw.size > MAX_IMAGE_BYTES) return c.json({ error: 'Photo is too large (max 12 MB).' }, 400)
  const key = `moments/${id()}`
  const bytes = await readImageUpload(raw)
  await bucket.put(key, bytes, { httpMetadata: { contentType: raw.type } })
  return c.json({ ok: true, key, url: momentsFileUrl(key) })
})

momentsAdmin.post('/admin/posts', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const raw = await readBody(c)
  const input = sanitiseInput(raw)
  if (input.invalid) return c.json({ error: 'invalid_input', message: input.invalid }, 400)
  if (!input.title) return c.json({ error: 'validation', message: 'Add a title before saving.' }, 400)
  if (!input.category || !MOMENT_CATEGORY_LABEL[input.category]) {
    return c.json({ error: 'validation', message: 'Choose a category.' }, 400)
  }
  if (!(await tripIdValid(db, input.tripId))) {
    return c.json({ error: 'validation', message: 'The related hike or event was not found.' }, 400)
  }
  const at = now()
  const momentId = id()
  await db
    .prepare(
      `INSERT INTO moments (
        id, title, category, summary, body, cover_key, photo_keys, external_url, trip_id,
        moment_date, publish_at, publish_end_at, featured_from, featured_until,
        homepage_featured, is_featured, moment_of_month, show_upcoming,
        status, published_at, archived_from, archived_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, NULL, NULL, ?, ?, ?)`,
    )
    .bind(
      momentId,
      input.title,
      input.category,
      input.summary,
      input.body,
      input.coverKey,
      JSON.stringify(input.photoKeys),
      input.externalUrl,
      input.tripId,
      input.momentDate,
      input.publishAt,
      input.publishEndAt,
      input.featuredFrom,
      input.featuredUntil,
      input.homepageFeatured ? 1 : 0,
      input.isFeatured ? 1 : 0,
      input.momentOfMonth ? 1 : 0,
      input.showUpcoming ? 1 : 0,
      c.get('user').sub,
      at,
      at,
    )
    .run()
  await applySelections(db, input, momentId, at)
  const row = await db.prepare(`${MOMENT_SELECT} WHERE m.id = ?`).bind(momentId).first<Record<string, unknown>>()
  return c.json({ ok: true, moment: row ? mapMoment(row) : null })
})

momentsAdmin.put('/admin/posts/:id', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const momentId = c.req.param('id')
  const existing = await db.prepare(`SELECT * FROM moments WHERE id = ?`).bind(momentId).first<Record<string, unknown>>()
  if (!existing) return c.json({ error: 'not_found', message: 'Moment not found.' }, 404)
  const raw = await readBody(c)
  const input = sanitiseInput(raw)
  if (input.invalid) return c.json({ error: 'invalid_input', message: input.invalid }, 400)
  if (!input.title) return c.json({ error: 'validation', message: 'Add a title before saving.' }, 400)
  if (!input.category || !MOMENT_CATEGORY_LABEL[input.category]) {
    return c.json({ error: 'validation', message: 'Choose a category.' }, 400)
  }
  if (!(await tripIdValid(db, input.tripId))) {
    return c.json({ error: 'validation', message: 'The related hike or event was not found.' }, 400)
  }
  // A published or scheduled post may not be edited into an incomplete state.
  if (existing.status === 'published' || existing.status === 'scheduled') {
    const missing = momentMissingFields(input)
    if (missing.length > 0) {
      return c.json({ error: 'incomplete', message: `Add ${missing.join(', ')} before keeping this post ${String(existing.status)}.` }, 400)
    }
  }
  const at = now()
  await db
    .prepare(
      `UPDATE moments SET
        title = ?, category = ?, summary = ?, body = ?, cover_key = ?, photo_keys = ?, external_url = ?, trip_id = ?,
        moment_date = ?, publish_at = ?, publish_end_at = ?, featured_from = ?, featured_until = ?,
        homepage_featured = ?, is_featured = ?, moment_of_month = ?, show_upcoming = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      input.title,
      input.category,
      input.summary,
      input.body,
      input.coverKey,
      JSON.stringify(input.photoKeys),
      input.externalUrl,
      input.tripId,
      input.momentDate,
      input.publishAt,
      input.publishEndAt,
      input.featuredFrom,
      input.featuredUntil,
      input.homepageFeatured ? 1 : 0,
      input.isFeatured ? 1 : 0,
      input.momentOfMonth ? 1 : 0,
      input.showUpcoming ? 1 : 0,
      at,
      momentId,
    )
    .run()
  await applySelections(db, input, momentId, at)
  const row = await db.prepare(`${MOMENT_SELECT} WHERE m.id = ?`).bind(momentId).first<Record<string, unknown>>()
  return c.json({ ok: true, moment: row ? mapMoment(row) : null })
})

momentsAdmin.post('/admin/posts/:id/action', async (c) => {
  const denied = await adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const momentId = c.req.param('id')
  const existing = await db.prepare(`SELECT * FROM moments WHERE id = ?`).bind(momentId).first<Record<string, unknown>>()
  if (!existing) return c.json({ error: 'not_found', message: 'Moment not found.' }, 404)
  const raw = await readBody(c)
  const action = cleanText(raw.action, 20)
  const at = now()
  const currentStatus = String(existing.status ?? 'draft') as MomentStatus
  const input = mapMoment(existing)

  if (action === 'publish' || action === 'schedule') {
    const missing = momentMissingFields({
      title: input.title,
      category: input.category,
      summary: input.summary,
      body: input.body,
    })
    if (missing.length > 0) {
      return c.json({ error: 'incomplete', message: `Add ${missing.join(', ')} before publishing this post.` }, 400)
    }
  }

  if (action === 'publish') {
    const existingStart = optionalNumber(existing.publish_at)
    const publishAt = existingStart && existingStart <= at ? existingStart : at
    await db
      .prepare(
        `UPDATE moments SET status = 'published', published_at = COALESCE(published_at, ?), publish_at = ?, archived_from = NULL, archived_at = NULL, updated_at = ? WHERE id = ?`,
      )
      .bind(at, publishAt, at, momentId)
      .run()
  } else if (action === 'schedule') {
    const requested = optionalNumber(raw.publishAt) ?? optionalNumber(existing.publish_at)
    if (!requested) return c.json({ error: 'validation', message: 'Set a publication date and time to schedule this post.' }, 400)
    if (requested <= at) {
      return c.json({ error: 'validation', message: 'The schedule time must be in the future. Use Publish to publish now.' }, 400)
    }
    await db
      .prepare(
        `UPDATE moments SET status = 'scheduled', publish_at = ?, archived_from = NULL, archived_at = NULL, updated_at = ? WHERE id = ?`,
      )
      .bind(requested, at, momentId)
      .run()
  } else if (action === 'unpublish') {
    await db.prepare(`UPDATE moments SET status = 'draft', updated_at = ? WHERE id = ?`).bind(at, momentId).run()
  } else if (action === 'archive') {
    await db
      .prepare(
        `UPDATE moments SET status = 'archived', archived_from = ?, archived_at = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(currentStatus === 'archived' ? (existing.archived_from as string | null) ?? 'draft' : currentStatus, at, at, momentId)
      .run()
  } else if (action === 'restore') {
    const previous = String(existing.archived_from ?? 'draft')
    const restored = MOMENT_STATUSES.includes(previous as MomentStatus) && previous !== 'archived' ? previous : 'draft'
    await db
      .prepare(
        `UPDATE moments SET status = ?, archived_from = NULL, archived_at = NULL, updated_at = ? WHERE id = ?`,
      )
      .bind(restored, at, momentId)
      .run()
    // A restored scheduled post whose time has passed is published right away.
    await promoteDueScheduled(db, at)
  } else {
    return c.json({ error: 'invalid_action', message: 'Unknown action.' }, 400)
  }

  const row = await db.prepare(`${MOMENT_SELECT} WHERE m.id = ?`).bind(momentId).first<Record<string, unknown>>()
  return c.json({ ok: true, moment: row ? mapMoment(row) : null })
})
