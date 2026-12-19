import type { Env } from './env'
import { notifyWaitlistOffer, notifyWaitlistOfferExpired } from './notify'
import { juniorJoinBlock } from './routes/trips'

/** How long a hiker has to claim a freed place before it moves on. */
export const WAITLIST_CLAIM_WINDOW_MS = 24 * 60 * 60 * 1000

export interface WaitlistOffer {
  hikerSub: string
  expiresAt: number
}

export type ScheduleWork = (promise: Promise<unknown>) => void

/**
 * Cancel offers whose window has passed. Only the caller that actually flips
 * the row reports it, so two isolates sweeping at once cannot both notify the
 * hiker. A cancelled offer leaves the waitlist; the hiker can join again.
 */
export async function expireWaitlistOffers(
  db: D1Database,
  tripId: string,
  at = Date.now(),
): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT hiker_sub FROM rsvps
       WHERE trip_id = ? AND status = 'waiting'
         AND offer_expires_at IS NOT NULL AND offer_expires_at <= ?`,
    )
    .bind(tripId, at)
    .all<{ hiker_sub: string }>()
  const expired: string[] = []
  for (const row of rows.results ?? []) {
    const result = await db
      .prepare(
        `UPDATE rsvps SET status = 'cancelled', offer_expires_at = NULL
         WHERE trip_id = ? AND hiker_sub = ? AND status = 'waiting'
           AND offer_expires_at IS NOT NULL AND offer_expires_at <= ?`,
      )
      .bind(tripId, row.hiker_sub, at)
      .run()
    if (Number(result.meta.changes ?? 0) > 0) expired.push(row.hiker_sub)
  }
  return expired
}

/**
 * Reserve one free place for the earliest waiting hiker who has not already
 * been offered one. The RSVP stays `waiting` and `offer_expires_at` is the only
 * marker, so the roster and the going count keep treating the place as free
 * until the hiker claims it.
 */
export async function offerNextWaiting(
  db: D1Database,
  tripId: string,
  at = Date.now(),
): Promise<WaitlistOffer | null> {
  const trip = await db
    .prepare(`SELECT capacity, meet_at, status, under_18, supervision, min_age, max_age FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ capacity: number | null; meet_at: number; status: string; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null }>()
  if (!trip || trip.status !== 'open') return null
  const capacity = trip.capacity == null ? null : Number(trip.capacity)
  if (!capacity) return null
  const meetAt = Number(trip.meet_at)
  if (meetAt <= at) return null

  // An offer holds the place it was made for. Counting both taken places and
  // live offers is what stops a new joiner taking the place out from under the
  // hiker who is deciding.
  const reserved = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM rsvps
       WHERE trip_id = ?
         AND (status IN ('accepted', 'checked_in')
           OR (status = 'waiting' AND offer_expires_at IS NOT NULL AND offer_expires_at > ?))`,
    )
    .bind(tripId, at)
    .first<{ n: number }>()
  if (Number(reserved?.n ?? 0) >= capacity) return null

  const waiting = (
    await db
      .prepare(
        `SELECT hiker_sub FROM rsvps
         WHERE trip_id = ? AND status = 'waiting' AND offer_expires_at IS NULL
         ORDER BY created_at ASC LIMIT 50`,
      )
      .bind(tripId)
      .all<{ hiker_sub: string }>()
  ).results ?? []
  let next: { hiker_sub: string } | null = null
  for (const candidate of waiting) {
    // A junior whose consent is missing, withdrawn or suspended (or whose
    // hike no longer allows juniors) is skipped, never offered the place.
    if (!(await juniorJoinBlock(db, candidate.hiker_sub, { id: tripId, under_18: trip.under_18, supervision: trip.supervision, min_age: trip.min_age, max_age: trip.max_age }))) {
      next = candidate
      break
    }
  }
  if (!next) return null

  // Do not offer a place that would expire after the hike has started.
  const expiresAt = Math.min(at + WAITLIST_CLAIM_WINDOW_MS, meetAt)
  if (expiresAt <= at) return null

  const result = await db
    .prepare(
      `UPDATE rsvps SET offer_expires_at = ?
       WHERE trip_id = ? AND hiker_sub = ? AND status = 'waiting' AND offer_expires_at IS NULL`,
    )
    .bind(expiresAt, tripId, next.hiker_sub)
    .run()
  if (Number(result.meta.changes ?? 0) === 0) return null
  return { hikerSub: next.hiker_sub, expiresAt }
}

/**
 * Expire old offers and hand out every free place, one hiker at a time, until
 * the hike is full again or nobody is waiting. Notifications are scheduled,
 * never awaited, by the caller.
 */
export async function advanceWaitlist(
  env: Env,
  db: D1Database,
  tripId: string,
  schedule: ScheduleWork,
  at = Date.now(),
): Promise<void> {
  for (const hikerSub of await expireWaitlistOffers(db, tripId, at)) {
    schedule(notifyWaitlistOfferExpired(env, db, { tripId, hikerSub }))
  }
  // A small bound keeps a corrupt queue from looping forever.
  for (let i = 0; i < 50; i++) {
    const offer = await offerNextWaiting(db, tripId, at)
    if (!offer) break
    schedule(notifyWaitlistOffer(env, db, { tripId, hikerSub: offer.hikerSub, expiresAt: offer.expiresAt }))
  }
}

/** The cron/traffic sweep: find every trip with an expired offer and advance it. */
export async function sweepWaitlistOffers(
  env: Env,
  db: D1Database,
  schedule: ScheduleWork,
  at = Date.now(),
): Promise<void> {
  const rows = await db
    .prepare(
      `SELECT DISTINCT trip_id FROM rsvps
       WHERE status = 'waiting' AND offer_expires_at IS NOT NULL AND offer_expires_at <= ?
       LIMIT 100`,
    )
    .bind(at)
    .all<{ trip_id: string }>()
  for (const row of rows.results ?? []) {
    await advanceWaitlist(env, db, row.trip_id, schedule, at)
  }
}

/**
 * The traffic-driven fallback for hosts whose cron trigger never fires. It is
 * throttled per isolate; the DB updates themselves are guarded, so two isolates
 * cannot hand the same place to two people.
 */
const TRAFFIC_SWEEP_MS = 5 * 60 * 1000
let lastTrafficSweep = 0

export async function maybeSweepWaitlistOffers(
  env: Env,
  db: D1Database,
  schedule: ScheduleWork,
  at = Date.now(),
): Promise<void> {
  if (at - lastTrafficSweep < TRAFFIC_SWEEP_MS) return
  lastTrafficSweep = at
  await sweepWaitlistOffers(env, db, schedule, at)
}
