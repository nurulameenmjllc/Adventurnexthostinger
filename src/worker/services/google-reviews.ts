import { GOOGLE_REVIEWS } from '../../shared/community'
import type { GoogleReview, ReviewsData, ReviewsDiagnostics } from '../../shared/types'
import { ensureSchema } from '../db'
import type { Env } from '../env'

/**
 * Google reviews.
 *
 * The Places Details endpoint is called once a day and the answer is kept in
 * `community_meta`, so a page view costs one D1 row read instead of a billed
 * Google request, and a Google outage cannot blank the page: the last good
 * snapshot keeps being served until a newer one arrives.
 *
 * Everything here is defensive on purpose. A missing key, a revoked key, a
 * changed place id or a Google 500 all leave the site working; the admin
 * diagnostics panel is where those states become visible.
 */

const META_KEY = 'google_reviews_state_v1'
const DEFAULT_PLACE_ID = 'ChIJfTXlXiQRH2MRU-vG2oxxVDk'
const PLACES_ENDPOINT = 'https://maps.googleapis.com/maps/api/place/details/json'

/** A daily refresh with an hour of slack, so a slightly late visit still counts. */
export const SYNC_INTERVAL_MS = 23 * 60 * 60_000
/** After a failure, wait an hour before spending another paid call. */
export const RETRY_FLOOR_MS = 60 * 60_000
const REQUEST_TIMEOUT_MS = 10_000

/**
 * Places Details returns at most five reviews per call. Showing more needs the
 * Business Profile API, which is OAuth-based and out of scope here; the
 * diagnostics panel says so rather than pretending the list is complete.
 */
const MAX_REVIEWS = 5

export interface GoogleReviewsSnapshot {
  rating: number
  total: number
  listingUrl: string
  reviews: GoogleReview[]
  /** Seconds, matching the rest of the schema's timestamps. */
  fetchedAt: number
}

export interface GoogleReviewsState {
  snapshot: GoogleReviewsSnapshot | null
  lastAttemptAt: number | null
  lastSuccessAt: number | null
  lastError: string | null
  lastHttpStatus: number | null
  lastApiStatus: string | null
  lastDurationMs: number | null
  /** Lifetime for this database, not per process. */
  attempts: number
  consecutiveFailures: number
}

export type SyncOutcome =
  | { ok: true; state: GoogleReviewsState; reviewCount: number }
  | { ok: false; skipped: true; state: GoogleReviewsState }
  | { ok: false; skipped: false; state: GoogleReviewsState; error: string }

const PLACES_NOTE =
  'Google Places Details returns up to five reviews per call. More than that needs the Business Profile API.'

export function emptyState(): GoogleReviewsState {
  return {
    snapshot: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastHttpStatus: null,
    lastApiStatus: null,
    lastDurationMs: null,
    attempts: 0,
    consecutiveFailures: 0,
  }
}

const finiteNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const text = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : null
}

function parseSnapshot(value: unknown): GoogleReviewsSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const fetchedAt = finiteNumber(raw.fetchedAt)
  if (!fetchedAt) return null
  const reviews = Array.isArray(raw.reviews)
    ? raw.reviews
        .map((item): GoogleReview | null => {
          if (!item || typeof item !== 'object') return null
          const row = item as Record<string, unknown>
          const name = text(row.name, 200)
          if (!name) return null
          const rating = finiteNumber(row.rating)
          return {
            name,
            rating: rating === null ? GOOGLE_REVIEWS.rating : Math.min(5, Math.max(1, Math.round(rating))),
            text: text(row.text, 5000) ?? '',
            ...(text(row.timeDescription, 80) ? { timeDescription: text(row.timeDescription, 80) as string } : {}),
            ...(text(row.profilePhotoUrl, 2000) ? { profilePhotoUrl: text(row.profilePhotoUrl, 2000) as string } : {}),
            ...(finiteNumber(row.createdAt) ? { createdAt: finiteNumber(row.createdAt) as number } : {}),
          }
        })
        .filter((item): item is GoogleReview => item !== null)
        .slice(0, MAX_REVIEWS)
    : []
  return {
    rating: finiteNumber(raw.rating) ?? GOOGLE_REVIEWS.rating,
    total: finiteNumber(raw.total) ?? GOOGLE_REVIEWS.total,
    listingUrl: text(raw.listingUrl, 2000) ?? GOOGLE_REVIEWS.listingUrl,
    reviews,
    fetchedAt,
  }
}

export function parseState(raw: string | null | undefined): GoogleReviewsState {
  if (!raw) return emptyState()
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return emptyState()
    return {
      snapshot: parseSnapshot(parsed.snapshot),
      lastAttemptAt: finiteNumber(parsed.lastAttemptAt),
      lastSuccessAt: finiteNumber(parsed.lastSuccessAt),
      lastError: text(parsed.lastError, 500),
      lastHttpStatus: finiteNumber(parsed.lastHttpStatus),
      lastApiStatus: text(parsed.lastApiStatus, 40),
      lastDurationMs: finiteNumber(parsed.lastDurationMs),
      attempts: Math.max(0, Math.floor(finiteNumber(parsed.attempts) ?? 0)),
      consecutiveFailures: Math.max(0, Math.floor(finiteNumber(parsed.consecutiveFailures) ?? 0)),
    }
  } catch {
    // A hand-edited or half-written row must not take the page down.
    return emptyState()
  }
}

/** The stored state, or an empty one when the table or row is not there yet. */
export async function readReviewsState(db: D1Database): Promise<GoogleReviewsState> {
  try {
    const row = await db
      .prepare(`SELECT value FROM community_meta WHERE key = ?`)
      .bind(META_KEY)
      .first<{ value: string }>()
    return parseState(row?.value)
  } catch (error) {
    console.warn('[google-reviews] could not read the cached state', error)
    return emptyState()
  }
}

async function writeReviewsState(db: D1Database, state: GoogleReviewsState): Promise<void> {
  await db
    .prepare(
      `INSERT INTO community_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .bind(META_KEY, JSON.stringify(state))
    .run()
}

/** What the public page shows: the snapshot when there is one, copy otherwise. */
export function reviewsData(state: GoogleReviewsState, memberReviews: GoogleReview[] = []): ReviewsData {
  const snapshot = state.snapshot
  if (!snapshot || !snapshot.reviews.length) {
    // No live Google snapshot: the public page shows reviews from registered
    // members. The Google rating and total stay, because they describe the
    // listing those members write for.
    return {
      live: false,
      rating: snapshot?.rating ?? GOOGLE_REVIEWS.rating,
      total: snapshot?.total ?? GOOGLE_REVIEWS.total,
      listingUrl: snapshot?.listingUrl ?? GOOGLE_REVIEWS.listingUrl,
      writeReviewUrl: GOOGLE_REVIEWS.writeReviewUrl,
      reviews: memberReviews,
      syncedAt: snapshot ? snapshot.fetchedAt * 1000 : null,
    }
  }
  return {
    live: true,
    rating: snapshot.rating,
    total: snapshot.total,
    listingUrl: snapshot.listingUrl,
    writeReviewUrl: GOOGLE_REVIEWS.writeReviewUrl,
    reviews: snapshot.reviews,
    syncedAt: snapshot.fetchedAt * 1000,
  }
}

const MEMBER_REVIEW_LIMIT = 12

interface MemberReviewRow {
  hiker_name: string | null
  difficulty_rating: number | null
  condition_rating: number | null
  review_text: string | null
  created_at: number | null
  trail_name: string | null
}

/**
 * Written reviews from registered members.
 *
 * A member review shows on the public Reviews page only when the member wrote
 * a short text and gave a condition rating: the condition is what the hike
 * was like on the day. The star rating is the average of the difficulty and
 * condition ratings, so only a real rating becomes stars.
 */
export async function memberReviews(db: D1Database): Promise<GoogleReview[]> {
  try {
    await ensureSchema(db)
    const rows = await db
      .prepare(
        `SELECT h.name AS hiker_name, r.difficulty_rating, r.condition_rating, r.review_text, r.created_at, t.name AS trail_name
         FROM hike_reviews r
         JOIN hikers h ON h.sub = r.hiker_sub
         LEFT JOIN trails t ON t.id = r.trail_id`,
      )
      .all<MemberReviewRow>()
    return (rows.results ?? [])
      .map((row): GoogleReview | null => {
        const name = text(row.hiker_name, 200)
        const body = text(row.review_text, 5000)
        if (!name || !body) return null
        const ratings = [row.difficulty_rating, row.condition_rating].filter(
          (value): value is number => typeof value === 'number' && value > 0,
        )
        if (!ratings.length) return null
        const rating = Math.min(5, Math.max(1, Math.round(ratings.reduce((sum, value) => sum + value, 0) / ratings.length)))
        const trail = text(row.trail_name, 200)
        return {
          name,
          rating,
          text: trail ? `${body} — ${trail}` : body,
          ...(typeof row.created_at === 'number' ? { createdAt: Math.floor(row.created_at / 1000) } : {}),
        }
      })
      .filter((review): review is GoogleReview => review !== null)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, MEMBER_REVIEW_LIMIT)
  } catch (error) {
    console.warn('[reviews] could not read member reviews', error)
    return []
  }
}

export function placeIdFor(env: Env): string {
  return env.GOOGLE_PLACE_ID?.trim() || DEFAULT_PLACE_ID
}

type FetchOutcome =
  | { ok: true; rating: number; total: number; listingUrl: string; reviews: GoogleReview[] }
  | { ok: false; error: string; httpStatus: number | null; apiStatus: string | null }

/** One call to Places Details. Never throws: every failure comes back as data. */
async function fetchPlaces(placeId: string, key: string): Promise<FetchOutcome> {
  const url = new URL(PLACES_ENDPOINT)
  url.searchParams.set('place_id', placeId)
  url.searchParams.set('fields', 'rating,user_ratings_total,reviews,url')
  url.searchParams.set('reviews_sort', 'newest')
  url.searchParams.set('reviews_no_translations', 'true')
  url.searchParams.set('key', key)

  let response: Response
  try {
    response = await fetch(url.toString(), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    return {
      ok: false,
      error: `Could not reach Google: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500),
      httpStatus: null,
      apiStatus: null,
    }
  }

  if (!response.ok) {
    return {
      ok: false,
      error: `Google answered HTTP ${response.status}.`,
      httpStatus: response.status,
      apiStatus: null,
    }
  }

  let body: {
    status?: string
    error_message?: string
    result?: {
      rating?: number
      user_ratings_total?: number
      url?: string
      reviews?: Array<{
        author_name?: string
        rating?: number
        text?: string
        relative_time_description?: string
        profile_photo_url?: string
        time?: number
      }>
    }
  }
  try {
    body = (await response.json()) as typeof body
  } catch {
    return {
      ok: false,
      error: 'Google answered with something that is not JSON.',
      httpStatus: response.status,
      apiStatus: null,
    }
  }

  if (body.status !== 'OK' || !body.result) {
    return {
      ok: false,
      error: (body.error_message || `Places API status ${body.status ?? 'unknown'}`).slice(0, 500),
      httpStatus: response.status,
      apiStatus: body.status ? String(body.status).slice(0, 40) : null,
    }
  }

  const result = body.result
  const reviews: GoogleReview[] = (result.reviews ?? [])
    .filter((r) => r.author_name && (r.text || r.rating))
    .slice(0, MAX_REVIEWS)
    .map((r) => ({
      name: (r.author_name as string).slice(0, 200),
      rating:
        typeof r.rating === 'number'
          ? Math.min(5, Math.max(1, Math.round(r.rating)))
          : GOOGLE_REVIEWS.rating,
      text: typeof r.text === 'string' ? r.text.slice(0, 5000) : '',
      ...(r.relative_time_description ? { timeDescription: String(r.relative_time_description).slice(0, 80) } : {}),
      ...(r.profile_photo_url ? { profilePhotoUrl: String(r.profile_photo_url).slice(0, 2000) } : {}),
      ...(typeof r.time === 'number' ? { createdAt: Math.floor(r.time) } : {}),
    }))

  return {
    ok: true,
    rating: typeof result.rating === 'number' ? result.rating : GOOGLE_REVIEWS.rating,
    total: typeof result.user_ratings_total === 'number' ? result.user_ratings_total : GOOGLE_REVIEWS.total,
    listingUrl: typeof result.url === 'string' && result.url ? result.url : GOOGLE_REVIEWS.listingUrl,
    reviews,
  }
}

/** Whether a sync is allowed right now, and why not when it is not. */
export function syncGate(state: GoogleReviewsState, nowMs = Date.now()): { due: boolean; reason?: string } {
  if (!state.lastAttemptAt) return { due: true }
  const wait = state.lastError ? RETRY_FLOOR_MS : SYNC_INTERVAL_MS
  const remaining = state.lastAttemptAt + wait - nowMs
  if (remaining <= 0) return { due: true }
  return { due: false, reason: `${Math.ceil(remaining / 60_000)} minutes until the next attempt` }
}

export async function syncGoogleReviews(env: Env, db: D1Database): Promise<SyncOutcome> {
  const key = env.GOOGLE_PLACES_API_KEY?.trim()
  const state = await readReviewsState(db)
  if (!key) {
    return { ok: false, skipped: false, state, error: 'GOOGLE_PLACES_API_KEY is not set on this deployment.' }
  }

  const placeId = placeIdFor(env)
  const startedAt = Date.now()
  const outcome = await fetchPlaces(placeId, key)
  const finishedAt = Date.now()
  const next: GoogleReviewsState = {
    ...state,
    lastAttemptAt: finishedAt,
    lastDurationMs: finishedAt - startedAt,
    attempts: state.attempts + 1,
  }

  if (!outcome.ok) {
    next.lastError = outcome.error
    next.lastHttpStatus = outcome.httpStatus
    next.lastApiStatus = outcome.apiStatus
    next.consecutiveFailures = state.consecutiveFailures + 1
    try {
      await writeReviewsState(db, next)
    } catch (error) {
      console.error('[google-reviews] could not store the failure', error)
    }
    console.warn('[google-reviews] sync failed', outcome.error)
    return { ok: false, skipped: false, state: next, error: outcome.error }
  }

  // An empty result would replace a good list with nothing, so it is a failure:
  // the place id is right but Google returned no reviews, which usually means a
  // key restriction or a listing change rather than a listing with no reviews.
  if (!outcome.reviews.length) {
    next.lastError = 'Google returned no reviews for this place id.'
    next.lastHttpStatus = 200
    next.lastApiStatus = 'OK'
    next.consecutiveFailures = state.consecutiveFailures + 1
    try {
      await writeReviewsState(db, next)
    } catch (error) {
      console.error('[google-reviews] could not store the empty result', error)
    }
    return { ok: false, skipped: false, state: next, error: next.lastError }
  }

  next.snapshot = {
    rating: outcome.rating,
    total: outcome.total,
    listingUrl: outcome.listingUrl,
    reviews: outcome.reviews,
    fetchedAt: Math.floor(finishedAt / 1000),
  }
  next.lastSuccessAt = finishedAt
  next.lastError = null
  next.lastHttpStatus = 200
  next.lastApiStatus = 'OK'
  next.consecutiveFailures = 0

  try {
    await writeReviewsState(db, next)
  } catch (error) {
    console.error('[google-reviews] could not store the new snapshot', error)
  }
  return { ok: true, state: next, reviewCount: outcome.reviews.length }
}

/**
 * The one refresh path: the reviews page calls this with the state it has just
 * read for the response, so a page view costs no extra query and the billed
 * Places call happens at most once a day however often the page is opened.
 */
export async function maybeSyncGoogleReviews(env: Env, db: D1Database, state: GoogleReviewsState): Promise<void> {
  if (!env.GOOGLE_PLACES_API_KEY?.trim()) return
  if (!syncGate(state, Date.now()).due) return

  try {
    await syncGoogleReviews(env, db)
  } catch (error) {
    // A background sync must never affect the page that woke it.
    console.error('[google-reviews] background sync failed', error)
  }
}

export function diagnostics(env: Env, state: GoogleReviewsState, nowMs = Date.now()): ReviewsDiagnostics {
  const fetchedAt = state.snapshot?.fetchedAt ?? null
  const stale = Boolean(fetchedAt && nowMs - fetchedAt * 1000 > 2 * 24 * 60 * 60_000)
  const wait = state.lastError ? RETRY_FLOOR_MS : SYNC_INTERVAL_MS
  return {
    configured: Boolean(env.GOOGLE_PLACES_API_KEY?.trim()),
    placeId: placeIdFor(env),
    usingDefaultPlaceId: !env.GOOGLE_PLACE_ID?.trim(),
    cache: {
      live: Boolean(state.snapshot?.reviews.length),
      reviews: state.snapshot?.reviews.length ?? 0,
      rating: state.snapshot?.rating ?? GOOGLE_REVIEWS.rating,
      total: state.snapshot?.total ?? GOOGLE_REVIEWS.total,
      fetchedAt: fetchedAt === null ? null : fetchedAt * 1000,
      ageHours: fetchedAt === null ? null : Math.max(0, Math.round((nowMs - fetchedAt * 1000) / 3_600_000)),
    },
    lastAttemptAt: state.lastAttemptAt,
    lastSuccessAt: state.lastSuccessAt,
    lastError: state.lastError,
    lastHttpStatus: state.lastHttpStatus,
    lastApiStatus: state.lastApiStatus,
    lastDurationMs: state.lastDurationMs,
    attempts: state.attempts,
    consecutiveFailures: state.consecutiveFailures,
    nextSyncDueAt: state.lastAttemptAt === null ? nowMs : state.lastAttemptAt + wait,
    syncIntervalHours: Math.round(SYNC_INTERVAL_MS / 3_600_000),
    retryFloorMinutes: Math.round(RETRY_FLOOR_MS / 60_000),
    stale,
    api: 'places-details',
    note: PLACES_NOTE,
  }
}

export { DEFAULT_PLACE_ID }
