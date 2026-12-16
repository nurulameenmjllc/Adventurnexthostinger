import type { HallCategoryKey } from '../shared/hall-of-fame'
import { hallReference } from '../shared/hall-of-fame'
import { isUnder18 } from '../shared/junior'
import { createNotification } from './notifications-helper'

/**
 * HALL OF FAME — verification and recalculation.
 *
 * The only source for a hiking milestone is a verified attendance mark on a
 * hike that is not cancelled. One hike counts once, whatever else the RSVP,
 * the logbook or a duplicate row says. Cancelled, postponed, no-show and
 * unmarked hikes never count.
 */

export interface VerifiedHike {
  tripId: string
  meetAt: number
  trailId: string | null
}

export interface HallCounts {
  hikes: number
  firstHikeAt: number | null
  hikeDates: number[]
  trails: number
  trailDates: number[]
  ledHikes: number
  ledDates: number[]
  ramblerEditions: number
}

/** The hikes a member actually attended, each counted once. */
export async function verifiedHikes(db: D1Database, memberSub: string): Promise<VerifiedHike[]> {
  const rows =
    (
      await db
        .prepare(
          `SELECT tr.id AS trip_id, tr.meet_at, tr.trail_id
           FROM trip_attendance_status s
           JOIN trips tr ON tr.id = s.trip_id
           WHERE s.hiker_sub = ?
             AND s.status IN ('present', 'late')
             AND tr.status != 'cancelled'
           GROUP BY tr.id
           ORDER BY tr.meet_at ASC`,
        )
        .bind(memberSub)
        .all<{ trip_id: string; meet_at: number; trail_id: string | null }>()
    ).results ?? []
  return rows.map((row) => ({ tripId: String(row.trip_id), meetAt: Number(row.meet_at), trailId: row.trail_id }))
}

/** A hike counts for a leader only when the day was closed as completed. */
export async function ledHikes(db: D1Database, memberSub: string): Promise<number[]> {
  const rows =
    (
      await db
        .prepare(
          `SELECT tr.meet_at
           FROM trips tr
           JOIN hike_closings c ON c.trip_id = tr.id
           WHERE tr.organizer_sub = ? AND tr.status != 'cancelled' AND c.outcome = 'completed'
           GROUP BY tr.id
           ORDER BY tr.meet_at ASC`,
        )
        .bind(memberSub)
        .all<{ meet_at: number }>()
    ).results ?? []
  return rows.map((row) => Number(row.meet_at))
}

export async function ramblerEditions(db: D1Database, memberSub: string, publicOnly = true): Promise<number> {
  const row = await db
    .prepare(
      publicOnly
        ? `SELECT COUNT(*) AS n FROM rambler_finishers f
       JOIN rambler_editions e ON e.id = f.edition_id
       JOIN hikers h ON h.sub = f.hiker_sub
       WHERE f.hiker_sub = ? AND f.revoked_at IS NULL AND e.published = 1
         AND (h.junior_status = 'adult'
           OR ((h.junior_status IS NULL OR h.junior_status NOT IN ('pending_parent_approval','pending_verification','approved','rejected','consent_withdrawn','suspended','admin_override'))
               AND NOT (date(h.date_of_birth) IS NOT NULL AND date(h.date_of_birth) = h.date_of_birth AND date(h.date_of_birth, '+18 years') > date('now')))
           OR (h.junior_status IN ('pending_parent_approval','pending_verification','approved','rejected','consent_withdrawn','suspended','admin_override')
               AND date(h.date_of_birth) IS NOT NULL AND date(h.date_of_birth) = h.date_of_birth AND date(h.date_of_birth, '+18 years') <= date('now')))`
        : `SELECT COUNT(*) AS n FROM rambler_finishers f
       JOIN rambler_editions e ON e.id = f.edition_id
       WHERE f.hiker_sub = ? AND f.revoked_at IS NULL`,
    )
    .bind(memberSub)
    .first<{ n: number }>()
  return Number(row?.n ?? 0)
}

/** Everything the Hall of Fame needs about one member, from existing records. */
export async function hallCounts(db: D1Database, memberSub: string, publicOnly = true): Promise<HallCounts> {
  const hikes = await verifiedHikes(db, memberSub)
  const hikeDates = hikes.map((hike) => hike.meetAt)
  const trailFirst = new Map<string, number>()
  for (const hike of hikes) {
    if (!hike.trailId) continue
    if (!trailFirst.has(hike.trailId)) trailFirst.set(hike.trailId, hike.meetAt)
  }
  const trailDates = [...trailFirst.values()].sort((a, b) => a - b)
  const ledDates = await ledHikes(db, memberSub)
  return {
    hikes: hikes.length,
    firstHikeAt: hikeDates[0] ?? null,
    hikeDates,
    trails: trailDates.length,
    trailDates,
    ledHikes: ledDates.length,
    ledDates,
    ramblerEditions: await ramblerEditions(db, memberSub, publicOnly),
  }
}

/** True when the member is a Junior Hiker today. Their awards stay private. */
export async function isJuniorMember(db: D1Database, memberSub: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT date_of_birth FROM hikers WHERE sub = ?`)
    .bind(memberSub)
    .first<{ date_of_birth: string | null }>()
  return isUnder18(row?.date_of_birth ?? null)
}

async function recordEvent(db: D1Database, actorSub: string, action: string, targetId: string, detail?: string | null) {
  await db
    .prepare(`INSERT INTO hall_events (id, actor_sub, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, 'recognition', ?, ?, ?)`)
    .bind(crypto.randomUUID(), actorSub, action, targetId, detail ?? null, Date.now())
    .run()
}

/**
 * Recalculate one member's calculated awards. An award is created once. If a
 * corrected record drops the member below a step, the award is revoked, not
 * deleted, so the history and the reason stay.
 */
export async function syncMemberHall(
  db: D1Database,
  memberSub: string,
  actorSub = 'system:recalculate',
): Promise<{ created: string[]; revoked: string[] }> {
  const counts = await hallCounts(db, memberSub)
  const junior = await isJuniorMember(db, memberSub)
  const milestones =
    (
      await db
        .prepare(`SELECT key, category, label, threshold FROM hall_milestones WHERE active = 1 ORDER BY sort ASC`)
        .all<{ key: string; category: string; label: string; threshold: number }>()
    ).results ?? []

  const measure: Record<string, { count: number; dates: number[] }> = {
    hikes: { count: counts.hikes, dates: counts.hikeDates },
    leaders: { count: counts.ledHikes, dates: counts.ledDates },
    explorers: { count: counts.trails, dates: counts.trailDates },
  }

  const created: string[] = []
  const revoked: string[] = []
  for (const milestone of milestones) {
    const data = measure[milestone.category]
    if (!data) continue
    const reached = data.count >= Number(milestone.threshold)
    const existing = await db
      .prepare(`SELECT id, status FROM hall_recognitions WHERE member_sub = ? AND category = ? AND award_key = ?`)
      .bind(memberSub, milestone.category, milestone.key)
      .first<{ id: string; status: string }>()

    if (!reached) {
      if (existing && existing.status !== 'revoked') {
        await db
          .prepare(`UPDATE hall_recognitions SET status = 'revoked', note = ?, updated_at = ? WHERE id = ?`)
          .bind(`Verified count is now ${data.count}, below ${milestone.threshold}.`, Date.now(), existing.id)
          .run()
        await recordEvent(db, actorSub, 'revoked', existing.id, `${milestone.label}: verified count ${data.count}`)
        revoked.push(milestone.key)
      }
      continue
    }

    if (existing) {
      // A member back above the line after a correction gets the award again.
      if (existing.status === 'revoked') {
        await db.prepare(`UPDATE hall_recognitions SET status = ?, note = NULL, updated_at = ? WHERE id = ?`).bind('hidden', Date.now(), existing.id).run()
        await recordEvent(db, actorSub, 'restored', existing.id, `${milestone.label}: verified count ${data.count}`)
        created.push(milestone.key)
      }
      continue
    }

    const achievedAt = data.dates[Number(milestone.threshold) - 1] ?? Date.now()
    const id = crypto.randomUUID()
    const reference = hallReference(milestone.category as HallCategoryKey, new Date(achievedAt).getUTCFullYear(), `${memberSub}-${milestone.key}`)
    await db
      .prepare(
        `INSERT INTO hall_recognitions (id, member_sub, category, award_key, title, achieved_at, verified_by, verified_at,
           status, reference, note, hike_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        memberSub,
        milestone.category,
        milestone.key,
        milestone.label,
        achievedAt,
        'verified attendance',
        Date.now(),
        // A new award waits for the member's own choice before it appears on
        // the wall. A Junior Hiker's award stays private in every case.
        'hidden',
        reference,
        junior ? 'Junior Hiker: private until a parent or guardian allows it.' : null,
        counts.hikes,
        Date.now(),
        Date.now(),
      )
      .run()
    await recordEvent(db, actorSub, 'awarded', id, `${milestone.label} with ${data.count} verified`)
    created.push(milestone.key)
    if (!junior) {
      await createNotification(db, {
        recipientSub: memberSub,
        recipientRole: 'member',
        type: 'hall_award',
        title: `Hall of Fame: ${milestone.label}`,
        body: `You reached ${milestone.label}. You can now publish it in the Hall of Fame.`,
        link: '/hall-of-fame',
      }).catch(() => undefined)
    }
  }
  return { created, revoked }
}

/** Recalculate every member who has a verified hike. Used by the admin button. */
export async function syncAllHall(db: D1Database, actorSub: string): Promise<{ members: number; created: number; revoked: number }> {
  const rows =
    (
      await db
        .prepare(`SELECT DISTINCT hiker_sub FROM trip_attendance_status WHERE status IN ('present', 'late')`)
        .all<{ hiker_sub: string }>()
    ).results ?? []
  const organisers =
    (
      await db
        .prepare(`SELECT DISTINCT organizer_sub AS hiker_sub FROM trips WHERE status != 'cancelled'`)
        .all<{ hiker_sub: string }>()
    ).results ?? []
  const subs = new Set([...rows.map((row) => String(row.hiker_sub)), ...organisers.map((row) => String(row.hiker_sub))])
  let created = 0
  let revoked = 0
  for (const sub of subs) {
    const result = await syncMemberHall(db, sub, actorSub)
    created += result.created.length
    revoked += result.revoked.length
  }
  return { members: subs.size, created, revoked }
}
