import { Hono } from 'hono'

import { isAdminUser } from '../admin'
import { privateJson } from '../auth'
import type { AppContext } from '../env'
import {
  diagnostics,
  readReviewsState,
  syncGoogleReviews,
} from '../services/google-reviews'

/**
 * Admin health for the Google reviews sync. Mounted under the authenticated API
 * next to the other admin routers; every route is admin-gated because a forced
 * sync spends a billed Google call.
 */
export const reviewsAdmin = new Hono<AppContext>()

reviewsAdmin.use('*', async (c, next) => {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only admins can see review diagnostics.' }, 403)
  }
  await next()
})

reviewsAdmin.get('/', async (c) => {
  const state = await readReviewsState(c.get('db'))
  return privateJson(c, diagnostics(c.env, state))
})

/** Force a sync now, e.g. straight after pasting the API key. */
reviewsAdmin.post('/sync', async (c) => {
  if (!c.env.GOOGLE_PLACES_API_KEY?.trim()) {
    return c.json(
      {
        error: 'not_configured',
        message: 'Set GOOGLE_PLACES_API_KEY in the deployment secrets, then deploy again.',
      },
      400,
    )
  }

  const db = c.get('db')
  const result = await syncGoogleReviews(c.env, db)
  const state = await readReviewsState(db)
  return privateJson(c, {
    ok: result.ok,
    error: result.ok || result.skipped ? null : result.error,
    diagnostics: diagnostics(c.env, state),
  })
})
