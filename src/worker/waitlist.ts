import type { Env } from './env'
import { notifyPromoted, notifyWaitlistOfferExpired } from './notify'
import { juniorJoinBlock } from './routes/trips'

/** How long a hiker has to claim a freed place before it moves on.
 *  Retained for backward compatibility with offers created by the previous
 *  offer/claim implementation. New promotions do not use this window. */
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
 *
 * Retained for backward compatibility with offers created by the previous
 * offer/claim implementation.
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
 * Promote the next eligible waiting hiker to confirmed status. The RSVP is
 * updated directly from 'waiting' to 'accepted' and the offer/expiry fields
 * are cleared. No claim action or expiry window is required.
 *
 * Returns the promoted hiker's sub, or null if no promotion was made.
 */
export async function offerNextWaiting(
  db: D1Database,
  tripId: string,
  at = Date.now(),
): Promise<{ hikerSub: string } | null> {
  const trip = await db
    .prepare(`SELECT capacity, meet_at, status, under_18, supervision, min_age, max_age FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ capacity: number | null; meet_at: number; status: string; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null }>()
  if (!trip || trip.status !== 'open') return null
  const capacity = trip.capacity == null ? null : Number(trip.capacity)
  if (!capacity) return null
  const meetAt = Number(trip.meet_at)
  if (meetAt <= at) return null

  // Count accepted + checked_in to determine if there is room.
  const reserved = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM rsvps
       WHERE trip_id = ?
         AND status IN ('accepted', 'checked_in')`,
    )
    .bind(tripId)
    .first<{ n: number }>()
  if (Number(reserved?.n ?? 0) >= capacity) return null

  // Gather waiting hikers: those without an offer (new system) and those with
  // expired offers (from the previous offer/claim implementation).
  const waitingNoOffer = (
    await db
      .prepare(
        `SELECT hiker_sub FROM rsvps
         WHERE trip_id = ? AND status = 'waiting' AND offer_expires_at IS NULL
         ORDER BY created_at ASC LIMIT 50`,
      )
      .bind(tripId)
      .all<{ hiker_sub: string }>()
  ).results ?? []

  const waitingExpiredOffer = (
    await db
      .prepare(
        `SELECT hiker_sub FROM rsvps
         WHERE trip_id = ? AND status = 'waiting' AND offer_expires_at IS NOT NULL AND offer_expires_at <= ?
         ORDER BY created_at ASC LIMIT 50`,
      )
      .bind(tripId, at)
      .all<{ hiker_sub: string }>()
  ).results ?? []

  // Also consider waiting hikers with live (unexpired) offers from the old
  // system — these should be promoted too since we no longer require claims.
  const waitingLiveOffer = (
    await db
      .prepare(
        `SELECT hiker_sub FROM rsvps
         WHERE trip_id = ? AND status = 'waiting' AND offer_expires_at IS NOT NULL AND offer_expires_at > ?
         ORDER BY created_at ASC LIMIT 50`,
      )
      .bind(tripId, at)
      .all<{ hiker_sub: string }>()
  ).results ?? []

  const allWaiting = [...waitingNoOffer, ...waitingExpiredOffer, ...waitingLiveOffer]

  // Deduplicate by hiker_sub (a hiker appears in only one list, but be safe).
  const seen = new Set<string>()
  const uniqueWaiting = allWaiting.filter((w) => {
    if (seen.has(w.hiker_sub)) return false
    seen.add(w.hiker_sub)
    return true
  })

  let next: { hiker_sub: string } | null = null
  for (const candidate of uniqueWaiting) {
    // A junior whose consent is missing, withdrawn or suspended (or whose
    // hike no longer allows juniors) is skipped, never promoted.
    if (!(await juniorJoinBlock(db, candidate.hiker_sub, { id: tripId, under_18: trip.under_18, supervision: trip.supervision, min_age: trip.min_age, max_age: trip.max_age }))) {
      next = candidate
      break
    }
  }
  if (!next) return null

  // Auto-confirm: directly update status from 'waiting' to 'accepted' and clear
  // offer/expiry fields. The WHERE clause ensures atomicity — only one isolate
  // can flip the row.
  const result = await db
    .prepare(
      `UPDATE rsvps SET status = 'accepted', offer_expires_at = NULL
       WHERE trip_id = ? AND hiker_sub = ? AND status = 'waiting'`,
    )
    .bind(tripId, next.hiker_sub)
    .run()
  if (Number(result.meta.changes ?? 0) === 0) return null
  return { hikerSub: next.hiker_sub }
}

/**
 * Expire old offers and auto-confirm waiting hikers until the hike is full
 * again or nobody is waiting. Notifications are scheduled, never awaited,
 * by the caller.
 */
export async function advanceWaitlist(
  env: Env,
  db: D1Database,
  tripId: string,
  schedule: ScheduleWork,
  at = Date.now(),
): Promise<void> {
  // Clean up expired offers from the previous offer/claim implementation.
  for (const hikerSub of await expireWaitlistOffers(db, tripId, at)) {
    schedule(notifyWaitlistOfferExpired(env, db, { tripId, hikerSub }))
  }
  // Auto-confirm waiting hikers until the hike is full or nobody is waiting.
  // A small bound keeps a corrupt queue from looping forever.
  for (let i = 0; i < 50; i++) {
    const promoted = await offerNextWaiting(db, tripId, at)
    if (!promoted) break
    schedule(notifyPromoted(env, db, { tripId, hikerSub: promoted.hikerSub }))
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
