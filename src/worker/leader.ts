import type { FreebuffUser } from '@freebuff/auth'

import { isAdminUser, isMasterAdmin } from './admin'
import type { Env } from './env'
import { createNotification } from './notifications-helper'

/**
 * Who may operate one hike in the Hike Leader Dashboard.
 *
 * One decision, used by every read and write in routes/leader.ts and by the
 * existing attendance roster write in routes/trips.ts, so a hidden button and
 * the API can never disagree.
 *
 *   master    — the master admin, every hike.
 *   organiser — the member who created the hike.
 *   leader    — a member the master admin assigned to this hike.
 *   admin     — a stored or deployment admin, for the same operational work.
 *
 * It grants operational access only. It never grants a place on the hike, an
 * attendance record, or the right to verify a completion.
 */
export type LeaderRole = 'master' | 'organiser' | 'leader' | 'admin'

export interface LeaderTripRef {
  id: string
  organizer_sub: string
}

export async function leaderRoleFor(
  db: D1Database,
  env: Env,
  user: Pick<FreebuffUser, 'sub' | 'email'> | null | undefined,
  trip: LeaderTripRef,
): Promise<LeaderRole | null> {
  if (!user) return null
  if (isMasterAdmin(env, user)) return 'master'
  if (trip.organizer_sub === user.sub) return 'organiser'
  const grant = await db
    .prepare(`SELECT 1 AS ok FROM hike_leader_access WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(trip.id, user.sub)
    .first<{ ok: number }>()
  if (grant) return 'leader'
  if (isAdminUser(env, user)) return 'admin'
  return null
}

/** Marking a past hike completed, and verifying a report, stay with the organiser. */
export function canCloseHike(role: LeaderRole | null): boolean {
  return role === 'master' || role === 'organiser' || role === 'admin'
}

/** An equipment exception needs the organiser, never a plain leader. */
export function canApproveEquipmentException(role: LeaderRole | null): boolean {
  return canCloseHike(role)
}

/** Deciding a Junior Hiker supervision record stays with the organiser. */
export function canDecideSupervision(role: LeaderRole | null): boolean {
  return canCloseHike(role)
}

/**
 * Tell the organiser and the assigned leaders about an operational change.
 * The actor is left out, so nobody is notified about their own action.
 */
export async function notifyHikeLeaders(
  db: D1Database,
  input: { tripId: string; title: string; body: string; excludeSub?: string | null; type?: string },
): Promise<void> {
  const trip = await db
    .prepare(`SELECT organizer_sub, title FROM trips WHERE id = ?`)
    .bind(input.tripId)
    .first<{ organizer_sub: string; title: string }>()
  if (!trip) return
  const recipients = new Set<string>([String(trip.organizer_sub)])
  const rows = await db
    .prepare(`SELECT hiker_sub FROM hike_leader_access WHERE trip_id = ?`)
    .bind(input.tripId)
    .all<{ hiker_sub: string }>()
  for (const row of rows.results ?? []) recipients.add(String(row.hiker_sub))
  if (input.excludeSub) recipients.delete(input.excludeSub)
  for (const recipient of recipients) {
    await createNotification(db, {
      recipientSub: recipient,
      recipientRole: 'member',
      type: input.type ?? 'leader_alert',
      title: input.title,
      body: input.body,
      link: `/leader/${encodeURIComponent(input.tripId)}`,
    }).catch(() => undefined)
  }
}
