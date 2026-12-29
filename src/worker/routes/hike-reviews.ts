import { Hono } from 'hono'

import { privateJson } from '../auth'
import { isAdminUser } from '../admin'
import { recordAudit } from '../audit'
import { mapReview, id, now } from '../db'
import type { AppContext } from '../env'

export const hikeReviews = new Hono<AppContext>()

const clampRating = (v: unknown) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(Math.max(Math.round(n), 0), 5)
}

const isHikeEnded = (trip: { meet_at: number; ends_at: number | null }) => {
  const end = trip.ends_at ?? trip.meet_at
  return Number(end) < Date.now()
}

// GET /api/reviews?trailId=... or ?tripId=... - list reviews
hikeReviews.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const admin = isAdminUser(c.env, user)
  const includeHidden = admin && c.req.query('includeHidden') === '1'
  const trailId = c.req.query('trailId')
  const tripId = c.req.query('tripId')
  const where: string[] = []
  const binds: unknown[] = []
  if (trailId) { where.push('r.trail_id = ?'); binds.push(trailId) }
  if (tripId) { where.push('r.trip_id = ?'); binds.push(tripId) }
  if (!includeHidden) { where.push('r.hidden = 0') }
  const sql = `SELECT r.*, h.name AS hiker_name, h.hue AS hiker_hue, h.picture AS hiker_picture, h.avatar_key AS hiker_avatar
    FROM hike_reviews r JOIN hikers h ON h.sub = r.hiker_sub
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY r.created_at DESC LIMIT 100`
  const rows = await db.prepare(sql).bind(...binds).all()
  return c.json({ items: (rows.results as Record<string, unknown>[]).map(mapReview) })
})

// GET /api/reviews/summary?tripId=... or ?trailId=... - aggregate overall rating for a hike/trail
hikeReviews.get('/summary', async (c) => {
  const db = c.get('db')
  const tripId = c.req.query('tripId')
  const trailId = c.req.query('trailId')
  const where: string[] = ['hidden = 0']
  const binds: unknown[] = []
  if (tripId) { where.push('trip_id = ?'); binds.push(tripId) }
  if (trailId) { where.push('trail_id = ?'); binds.push(trailId) }
  const row = await db.prepare(
    `SELECT COUNT(*) AS count, AVG(rating) AS avg_rating
     FROM hike_reviews WHERE ${where.join(' AND ')}`,
  ).bind(...binds).first<{ count: number; avg_rating: number | null }>()
  const count = Number(row?.count ?? 0)
  return c.json({
    count,
    avgRating: row?.avg_rating ? Math.round(row.avg_rating * 10) / 10 : null,
  })
})

// POST /api/reviews - create or update a review for a trip
hikeReviews.post('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const body = await c.req.json<{
    tripId?: string
    trailId?: string | null
    rating?: number
    reviewText?: string | null
  }>().catch(() => ({} as any))

  if (!body.tripId) return c.json({ error: 'tripId is required.' }, 400)

  // Verify the trip exists
  const trip = await db.prepare(`SELECT id, trail_id, meet_at, ends_at FROM trips WHERE id = ?`).bind(body.tripId).first<{ id: string; trail_id: string | null; meet_at: number; ends_at: number | null }>()
  if (!trip) return c.json({ error: 'Trip not found.' }, 404)

  // Hike must have ended
  if (!isHikeEnded(trip)) return c.json({ error: 'Reviews are available only after the hike has ended.' }, 400)

  // Verified attendance required (unless admin)
  const attendance = await db.prepare(`SELECT 1 AS ok FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`).bind(body.tripId, user.sub).first<{ ok: number }>()
  if (!attendance && !isAdminUser(c.env, user)) {
    return c.json({ error: 'You must have verified attendance for this hike to review it.' }, 403)
  }

  // Rating 1-5 required
  const rating = clampRating(body.rating)
  if (rating < 1) return c.json({ error: 'Rating must be between 1 and 5.' }, 400)
  const reviewText = body.reviewText?.trim().slice(0, 2000) || null
  const trailId = body.trailId || trip.trail_id || null
  const reviewId = id()

  // Check if existing review (for edit detection)
  const existing = await db.prepare(`SELECT id FROM hike_reviews WHERE trip_id = ? AND hiker_sub = ?`).bind(body.tripId, user.sub).first<{ id: string }>()

  await db.prepare(
    `INSERT INTO hike_reviews (id, trip_id, trail_id, hiker_sub, rating, review_text, difficulty_rating, condition_rating, hidden, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)
     ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET
       rating = excluded.rating,
       review_text = excluded.review_text,
       trail_id = excluded.trail_id,
       hidden = 0,
       updated_at = excluded.updated_at`,
  ).bind(reviewId, body.tripId, trailId, user.sub, rating, reviewText, now(), now()).run()

  const row = await db.prepare(
    `SELECT r.*, h.name AS hiker_name, h.hue AS hiker_hue, h.picture AS hiker_picture, h.avatar_key AS hiker_avatar
     FROM hike_reviews r JOIN hikers h ON h.sub = r.hiker_sub WHERE r.trip_id = ? AND r.hiker_sub = ?`,
  ).bind(body.tripId, user.sub).first()
  return privateJson(c, { review: mapReview(row as Record<string, unknown>), edited: !!existing }, 201)
})

// PATCH /api/reviews/:id/hide - admin hides a review
hikeReviews.patch('/:id/hide', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  const reviewId = c.req.param('id')
  const body = await c.req.json<{ reason?: string; note?: string }>().catch(() => ({} as any))
  const existing = await db.prepare(`SELECT hiker_sub, trip_id FROM hike_reviews WHERE id = ?`).bind(reviewId).first<{ hiker_sub: string; trip_id: string }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  await db.prepare(
    `UPDATE hike_reviews SET hidden = 1, hidden_by = ?, hidden_at = ?, hidden_reason = ?, moderation_note = ? WHERE id = ?`,
  ).bind(user.sub, now(), body.reason?.trim().slice(0, 500) || null, body.note?.trim().slice(0, 500) || null, reviewId).run()
  await recordAudit(db, {
    actor: user,
    action: 'review.hidden',
    targetType: 'review',
    targetId: reviewId,
    targetLabel: existing.trip_id,
    details: { hikerSub: existing.hiker_sub, tripId: existing.trip_id, reason: body.reason || null },
  })
  return privateJson(c, { ok: true })
})

// PATCH /api/reviews/:id/restore - admin restores a hidden review
hikeReviews.patch('/:id/restore', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  const reviewId = c.req.param('id')
  const existing = await db.prepare(`SELECT hiker_sub, trip_id FROM hike_reviews WHERE id = ?`).bind(reviewId).first<{ hiker_sub: string; trip_id: string }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  await db.prepare(
    `UPDATE hike_reviews SET hidden = 0, hidden_by = NULL, hidden_at = NULL, hidden_reason = NULL, moderation_note = NULL WHERE id = ?`,
  ).bind(reviewId).run()
  await recordAudit(db, {
    actor: user,
    action: 'review.restored',
    targetType: 'review',
    targetId: reviewId,
    targetLabel: existing.trip_id,
    details: { hikerSub: existing.hiker_sub, tripId: existing.trip_id },
  })
  return privateJson(c, { ok: true })
})

// DELETE /api/reviews/:id - delete own review (or admin)
hikeReviews.delete('/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const reviewId = c.req.param('id')
  const existing = await db.prepare(`SELECT hiker_sub, trip_id FROM hike_reviews WHERE id = ?`).bind(reviewId).first<{ hiker_sub: string; trip_id: string }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  if (existing.hiker_sub !== user.sub && !isAdminUser(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  await db.prepare(`DELETE FROM hike_reviews WHERE id = ?`).bind(reviewId).run()
  await recordAudit(db, {
    actor: user,
    action: 'review.deleted',
    targetType: 'review',
    targetId: reviewId,
    targetLabel: existing.trip_id,
    details: { hikerSub: existing.hiker_sub, tripId: existing.trip_id },
  })
  return privateJson(c, { ok: true })
})
