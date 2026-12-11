import { DatabaseSync } from 'node:sqlite'

import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { GOOGLE_REVIEWS } from '../shared/community'
import type { GoogleReview } from '../shared/types'
import { ensureSchema } from './db'
import type { AppContext, Env } from './env'
import { reviews } from './routes/reviews'
import { reviewsAdmin } from './routes/reviews-admin'
import {
  diagnostics,
  emptyState,
  maybeSyncGoogleReviews,
  memberReviews,
  readReviewsState,
  reviewsData,
  syncGate,
  syncGoogleReviews,
} from './services/google-reviews'
import { sqliteD1 } from './test-d1'

/** A places response with two reviews, one of them unrated. */
const PLACES_OK = {
  status: 'OK',
  result: {
    rating: 4.8,
    user_ratings_total: 176,
    url: 'https://maps.google.com/?cid=1',
    reviews: [
      {
        author_name: 'Aisha K',
        rating: 5,
        text: 'Wadi Shawka at sunrise, brilliant guides.',
        relative_time_description: 'a week ago',
        profile_photo_url: 'https://lh3.googleusercontent.com/a/photo',
        time: 1795000000,
      },
      { author_name: 'Tom B', text: 'Great group.' },
    ],
  },
}

async function freshDb() {
  const sqlite = new DatabaseSync(':memory:')
  const db = sqliteD1(sqlite)
  await ensureSchema(db)
  return { sqlite, db }
}

const env = (overrides: Partial<Env> = {}) =>
  ({ GOOGLE_PLACES_API_KEY: 'test-key', ...overrides }) as unknown as Env

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Google reviews sync', () => {
  it('serves a registered member review when there is no Google snapshot', async () => {
    const { db } = await freshDb()
    await db
      .prepare(`INSERT INTO hikers (sub, name, home_base, level, registration_complete, created_at, updated_at) VALUES ('member-1', 'Member One', 'Dubai', 'regular', 1, 1, 1)`)
      .run()
    await db
      .prepare(`INSERT INTO trails (id, name, region, distance_km, created_by, created_at, updated_at) VALUES ('trail-1', 'Wadi Walk', 'Hatta', 10, 'member-1', 1, 1)`)
      .run()
    await db
      .prepare(`INSERT INTO trips (id, trail_id, organizer_sub, title, meet_at, created_at, updated_at) VALUES ('trip-1', 'trail-1', 'member-1', 'Morning walk', 1000, 1, 1)`)
      .run()
    await db
      .prepare(
        `INSERT INTO hike_reviews (id, trip_id, trail_id, hiker_sub, difficulty_rating, condition_rating, review_text, created_at, updated_at)
         VALUES ('rev-1', 'trip-1', 'trail-1', 'member-1', 4, 5, 'Great walk with friendly guides.', 1700000000000, 1700000000000)`,
      )
      .run()
    const view = reviewsData(emptyState(), await memberReviews(db))
    expect(view.live).toBe(false)
    expect(view.reviews).toHaveLength(1)
    expect(view.reviews[0]).toMatchObject({ name: 'Member One', rating: 5, text: 'Great walk with friendly guides. — Wadi Walk' })
    expect(view.reviews[0].createdAt).toBe(1700000000)
  })

  it('stores a snapshot and serves it as live data', async () => {
    const { db } = await freshDb()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(PLACES_OK)))

    const result = await syncGoogleReviews(env(), db)
    expect(result.ok).toBe(true)

    const state = await readReviewsState(db)
    expect(state.snapshot?.reviews).toHaveLength(2)
    expect(state.snapshot?.total).toBe(176)
    expect(state.consecutiveFailures).toBe(0)

    const view = reviewsData(state)
    expect(view.live).toBe(true)
    expect(view.rating).toBe(4.8)
    expect(view.reviews.map((r: GoogleReview) => r.name)).toEqual(['Aisha K', 'Tom B'])
    // The unrated review falls back to the listing rating rather than zero stars.
    expect(view.reviews[1].rating).toBe(GOOGLE_REVIEWS.rating)
    expect(view.syncedAt).toBe((state.snapshot?.fetchedAt ?? 0) * 1000)
  })

  it('keeps the last good snapshot when Google fails', async () => {
    const { db } = await freshDb()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(PLACES_OK)))
    await syncGoogleReviews(env(), db)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ status: 'REQUEST_DENIED', error_message: 'The provided API key is invalid.' })),
    )
    const failed = await syncGoogleReviews(env(), db)
    expect(failed.ok).toBe(false)
    if (failed.ok || failed.skipped) throw new Error('expected a failure')
    expect(failed.error).toContain('invalid')

    const state = await readReviewsState(db)
    expect(state.snapshot?.reviews).toHaveLength(2)
    expect(state.lastError).toContain('invalid')
    expect(state.consecutiveFailures).toBe(1)
    expect(state.lastApiStatus).toBe('REQUEST_DENIED')
    // The public page still shows the previous reviews.
    expect(reviewsData(state).live).toBe(true)
  })

  it('treats an empty review list as a failure so the page is not blanked', async () => {
    const { db } = await freshDb()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'OK', result: { rating: 5, reviews: [] } })))
    const result = await syncGoogleReviews(env(), db)
    expect(result.ok).toBe(false)
    const state = await readReviewsState(db)
    expect(state.snapshot).toBeNull()
    expect(state.lastError).toContain('no reviews')
  })

  it('reports the missing key instead of calling Google', async () => {
    const { db } = await freshDb()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const result = await syncGoogleReviews(env({ GOOGLE_PLACES_API_KEY: undefined }), db)
    expect(result.ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()

    const health = diagnostics(env({ GOOGLE_PLACES_API_KEY: undefined }), emptyState())
    expect(health.configured).toBe(false)
    expect(health.cache.live).toBe(false)
    expect(health.placeId).toBe('ChIJfTXlXiQRH2MRU-vG2oxxVDk')
  })

  it('waits a day between syncs, and only an hour after a failure', () => {
    const now = Date.now()
    const fresh = { ...emptyState(), lastAttemptAt: now - 60 * 60_000 }
    expect(syncGate(fresh, now)).toEqual({ due: false, reason: '1320 minutes until the next attempt' })

    const dayOld = { ...emptyState(), lastAttemptAt: now - 24 * 60 * 60_000 }
    expect(syncGate(dayOld, now).due).toBe(true)

    const failedRecently = { ...emptyState(), lastAttemptAt: now - 2 * 60 * 60_000, lastError: 'boom' }
    expect(syncGate(failedRecently, now).due).toBe(true)
  })

  it('refreshes the snapshot from the reviews page only once the day has passed', async () => {
    const { db } = await freshDb()
    const fetchMock = vi.fn(async () => Response.json(PLACES_OK))
    vi.stubGlobal('fetch', fetchMock)

    // The page hands over the state it read for the response, so the gate is the
    // stored last attempt rather than anything held in memory.
    await maybeSyncGoogleReviews(env(), db, await readReviewsState(db))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const first = await readReviewsState(db)

    // The state the next page view reads is the one just written: not due.
    await maybeSyncGoogleReviews(env(), db, await readReviewsState(db))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(await readReviewsState(db)).toEqual(first)
  })

  it('survives a corrupt state row', async () => {
    const { sqlite, db } = await freshDb()
    ;(sqlite.prepare(`INSERT INTO community_meta (key, value) VALUES ('google_reviews_state_v1', ?)`) as unknown as {
      run(...values: unknown[]): unknown
    }).run('{not json')
    const state = await readReviewsState(db)
    expect(state).toEqual(emptyState())
    expect(reviewsData(state).live).toBe(false)
  })
})

describe('GET /api/reviews', () => {
  it('serves the cached snapshot without calling Google', async () => {
    const { sqlite, db } = await freshDb()
    const fetchedAt = Math.floor(Date.now() / 1000) - 3600
    ;(
      sqlite.prepare(`INSERT INTO community_meta (key, value) VALUES ('google_reviews_state_v1', ?)`) as unknown as {
        run(...values: unknown[]): unknown
      }
    ).run(
        JSON.stringify({
          snapshot: {
            rating: 4.9,
            total: 180,
            listingUrl: 'https://maps.google.com/?cid=1',
            fetchedAt,
            reviews: [{ name: 'Aisha K', rating: 5, text: 'Brilliant.' }],
          },
          lastSuccessAt: fetchedAt * 1000,
          lastAttemptAt: fetchedAt * 1000,
          attempts: 3,
        }),
      )

    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const app = new Hono<AppContext>()
    app.route('/api/reviews', reviews)

    const res = await app.request('/api/reviews', {}, { DB: db } as unknown as Env, {
      waitUntil: () => {},
      passThroughOnException: () => {},
    } as unknown as ExecutionContext)

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('max-age=300')
    const body = (await res.json()) as { live: boolean; rating: number; reviews: unknown[] }
    expect(body.live).toBe(true)
    expect(body.rating).toBe(4.9)
    expect(body.reviews).toHaveLength(1)
    // No key on this deployment, so the route must not reach out at all.
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('reviews admin diagnostics', () => {
  it('refuses anyone without an admin session', async () => {
    const { db } = await freshDb()
    const app = new Hono<AppContext>()
    app.use('*', async (c, next) => {
      // The real API middleware sets this; unsigned-in means no user.
      c.set('db', db)
      await next()
    })
    app.route('/api/admin/reviews', reviewsAdmin)

    const res = await app.request('/api/admin/reviews', {}, {} as Env, {
      waitUntil: () => {},
      passThroughOnException: () => {},
    } as unknown as ExecutionContext)
    expect(res.status).toBe(403)
  })
})
