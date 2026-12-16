import { Hono } from 'hono'

import { requireRegisteredMember } from '../access'
import { ensureSchema } from '../db'
import type { Env } from '../env'
import {
  emptyState,
  maybeSyncGoogleReviews,
  memberReviews,
  readReviewsState,
  reviewsData,
} from '../services/google-reviews'

type ReviewsContext = { Bindings: Env }

/**
 * The public reviews page.
 *
 * The page itself is a cached snapshot: one D1 read, no Google call on the
 * request path. Reading it is also the only thing that refreshes that snapshot,
 * like the RSS sweep on the news routes: the stored last attempt gates it to
 * once a day, so a busy page never spends more than one billed Places call.
 */
export const reviews = new Hono<ReviewsContext>()

reviews.use('*', requireRegisteredMember)

reviews.get('/', async (c) => {
  const db = c.env.DB
  if (!db) {
    return c.json(reviewsData(emptyState()), 200, { 'Cache-Control': 'private, max-age=300' })
  }

  try {
    // Cheap after the first call per isolate; a fresh database must exist before
    // the state row can be read.
    await ensureSchema(db)
    const state = await readReviewsState(db)
    if (c.env.GOOGLE_PLACES_API_KEY?.trim()) {
      c.executionCtx.waitUntil(maybeSyncGoogleReviews(c.env, db, state))
    }
    // Registered members' written reviews back the page whenever Google has
    // no snapshot to show.
    const members = state.snapshot?.reviews.length ? [] : await memberReviews(db)
    return c.json(reviewsData(state, members), 200, { 'Cache-Control': 'private, max-age=300' })
  } catch (error) {
    console.warn('[reviews] could not read the cached reviews', error)
    return c.json(reviewsData(emptyState()), 200, { 'Cache-Control': 'private, max-age=60' })
  }
})
