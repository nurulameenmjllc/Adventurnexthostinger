import { Hono } from 'hono'

import { privateJson } from '../auth'
import { isAdminUser } from '../admin'
import { mapReview, id, now } from '../db'
import type { AppContext } from '../env'

export const hikeReviews = new Hono<AppContext>()

const clampRating = (v: unknown) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(Math.max(Math.round(n), 0), 5)
}

// GET /api/reviews?trailId=... or ?tripId=... - list reviews
hikeReviews.get('/', async (c) => {
  const db = c.get('db')
  const trailId = c.req.query('trailId')
  const tripId = c.req.query('tripId')
  const where: string[] = []
  const binds: unknown[] = []
  if (trailId) { where.push('r.trail_id = ?'); binds.push(trailId) }
  if (tripId) { where.push('r.trip_id = ?'); binds.push(tripId) }
  const sql = `SELECT r.*, h.name AS hiker_name, h.hue AS hiker_hue, h.picture AS hiker_picture, h.avatar_key AS hiker_avatar
    FROM hike_reviews r JOIN hikers h ON h.sub = r.hiker_sub
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY r.created_at DESC LIMIT 100`
  const rows = await db.prepare(sql).bind(...binds).all()
  return c.json({ items: (rows.results as Record<string, unknown>[]).map(mapReview) })
})

// POST /api/reviews - create or update a review for a trip
hikeReviews.post('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const body = await c.req.json<{
    tripId?: string
    trailId?: string | null
    difficultyRating?: number
    conditionRating?: number
    reviewText?: string | null
  }>().catch(() => ({} as any))

  if (!body.tripId) return c.json({ error: 'tripId is required.' }, 400)

  // Verify the trip exists
  const trip = await db.prepare(`SELECT id, trail_id FROM trips WHERE id = ?`).bind(body.tripId).first<{ id: string; trail_id: string | null }>()
  if (!trip) return c.json({ error: 'Trip not found.' }, 404)

  // Verify the user RSVP'd to this trip with accepted or checked_in status (or is admin)
  const rsvp = await db.prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`).bind(body.tripId, user.sub).first<{ status: string }>()
  if (!rsvp || !(rsvp.status === 'accepted' || rsvp.status === 'checked_in')) {
    if (!isAdminUser(c.env, user)) return c.json({ error: 'You must have joined this hike to review it.' }, 403)
  }

  const difficultyRating = clampRating(body.difficultyRating)
  const conditionRating = clampRating(body.conditionRating)
  const reviewText = body.reviewText?.trim().slice(0, 2000) || null
  const trailId = body.trailId || trip.trail_id || null
  const reviewId = id()

  await db.prepare(
    `INSERT INTO hike_reviews (id, trip_id, trail_id, hiker_sub, difficulty_rating, condition_rating, review_text, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET
       difficulty_rating = excluded.difficulty_rating,
       condition_rating = excluded.condition_rating,
       review_text = excluded.review_text,
       updated_at = excluded.updated_at`,
  ).bind(reviewId, body.tripId, trailId, user.sub, difficultyRating, conditionRating, reviewText, now(), now()).run()

  const row = await db.prepare(
    `SELECT r.*, h.name AS hiker_name, h.hue AS hiker_hue, h.picture AS hiker_picture, h.avatar_key AS hiker_avatar
     FROM hike_reviews r JOIN hikers h ON h.sub = r.hiker_sub WHERE r.trip_id = ? AND r.hiker_sub = ?`,
  ).bind(body.tripId, user.sub).first()
  return privateJson(c, { review: mapReview(row as Record<string, unknown>) }, 201)
})

// GET /api/reviews/summary?trailId=... - aggregate ratings for a trail
hikeReviews.get('/summary', async (c) => {
  const db = c.get('db')
  const trailId = c.req.query('trailId')
  if (!trailId) return c.json({ error: 'trailId is required.' }, 400)
  const row = await db.prepare(
    `SELECT
       COUNT(*) AS count,
       AVG(difficulty_rating) AS avg_difficulty,
       AVG(condition_rating) AS avg_condition
     FROM hike_reviews WHERE trail_id = ?`,
  ).bind(trailId).first<{ count: number; avg_difficulty: number | null; avg_condition: number | null }>()
  return c.json({
    count: Number(row?.count ?? 0),
    avgDifficulty: row?.avg_difficulty ? Math.round(row.avg_difficulty * 10) / 10 : null,
    avgCondition: row?.avg_condition ? Math.round(row.avg_condition * 10) / 10 : null,
  })
})

// DELETE /api/reviews/:id - delete own review (or admin)
hikeReviews.delete('/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const reviewId = c.req.param('id')
  const existing = await db.prepare(`SELECT hiker_sub FROM hike_reviews WHERE id = ?`).bind(reviewId).first<{ hiker_sub: string }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  if (existing.hiker_sub !== user.sub && !isAdminUser(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  await db.prepare(`DELETE FROM hike_reviews WHERE id = ?`).bind(reviewId).run()
  return privateJson(c, { ok: true })
})
