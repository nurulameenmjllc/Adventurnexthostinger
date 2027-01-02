import { Hono, type Handler } from 'hono'

import { isAdminUser, isMasterAdmin, adminGuard, adminManager, recordAudit } from '../admin'
import { leaderRoleFor } from '../leader'
import { isAllowedOriginRequest } from '../cors'
import { privateJson } from '../auth'
import { ARCHIVE_SELECT, archivePage, buildArchive, yearIn, type ArchiveRow } from '../archive'
import { TRIP_SELECT, id, mapRef, mapTrip, notGeneratedTripSql, now } from '../db'
import { gearLabel, normalizeGear, parseGear } from '../../shared/gear'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'
import {
  PACES,
  RECURRENCES,
  RSVP_PLACE_STATUSES,
  RSVP_STATUSES,
  TRIP_CATEGORIES,
  GATE_CHOICES,
  type AscentClaimStatus,
  type Pace,
  type RsvpStatus,
  type GateStatus,
  type HikeClosing,
  type HikeOutcome,
  type TripStatus,
  type Trip,
  type TripCategory,
  type TripRecurrence,
  type TripScope,
  type TripJuniorSupervision,
  type JuniorSupervisionMode,
  type TripJuniorParticipant,
} from '../../shared/types'
import {
  acceptedRecipients,
  broadcastTripCancelled,
  broadcastTripChanged,
  notifyCancelled,
  notifyCheckedIn,
  notifyClosingFollowUp,
  notifyJoinDecision,
  notifyLeft,
  notifyOrganiser,
  notifyPromoted,
  whenPhrase,
  type TripChangeLine,
} from '../notify'
import { tripChecklist, type ChecklistRow } from '../checklist'
import { alertLeaderOfMissingEmergency } from '../safety'
import { ensureAlleventsPastHikes } from '../seed'
import { normalizeWhatsAppInvite } from '../../shared/whatsapp'
import { purgeHomeCache } from './community'
import { approvedAlternativeFor, effectiveJuniorStatus, hasSignedJuniorConsent, loadFreshJunior, loadJunior, juniorDisplayName, notifyParentOfJuniorJoin, sendAlternativeConsentEmail } from '../junior'
import {
  JUNIOR_ADULTS_ONLY_MESSAGE,
  JUNIOR_NOT_APPROVED_MESSAGE,
  JUNIOR_PARENT_ACCOMPANY_MESSAGE,
  JUNIOR_SUPERVISION_NOT_APPROVED_MESSAGE,
  ageYearsAt,
  isUnder18,
} from '../../shared/junior'
import { advanceWaitlist } from '../waitlist'
import { loadTripHeat } from '../heat'
import { syncMemberHall } from '../hall'
import { recalculatePassportAwards } from '../passport'
import { createNotification, upsertRequestNotification } from '../notifications-helper'
import { notifyAdminsAttendanceRequest, notifyMemberAttendanceDecision } from '../notify'
import { notifyHikeLeaders } from '../leader'
import { publishRealtime } from '../freebuff-realtime-server'
import type { Env } from '../env'
export const trips = new Hono<AppContext>()

/** Dropouts closer to the start than this are emailed to the organiser at once. */
const DROPOUT_ALERT_WINDOW_MS = 24 * 60 * 60 * 1000

// `pending` is written by the join flow and read back from existing rows, so the
// sanitiser accepts it even though the organiser never picks it.
const RSVP_KEYS = new Set<string>([...RSVP_STATUSES.map((s) => s.key), 'pending'])
/**
 * The one attendance control: `PATCH /:id/attendees/:sub`. A place decision
 * (accepted, rejected, cancelled, waiting) and a meeting-point result are
 * two forms of the same request, so they can never disagree. A place
 * decision keeps any meeting-point result; a result sets its status too.
 */
const PLACE_KEYS = new Set<string>(RSVP_PLACE_STATUSES.map((s) => s.key))
const GATE_ERROR = 'Choose a place (Accepted, Rejected, Cancelled or Waiting), or a meeting-point result (Present and cleared, Present – equipment issue, Not present, or Refused for safety).'
/** Meeting-point result -> (attendee status, fine-grained result). One map, shared with the page. */
const GATE_MAP = new Map(GATE_CHOICES.map((choice) => [choice.key, choice]))
const rsvpStatus = (value: unknown): RsvpStatus =>
  typeof value === 'string' && RSVP_KEYS.has(value) ? (value as RsvpStatus) : 'accepted'

/** Only accepted and checked-in hikers count towards the group. */
const ACTIVE_RSVP = `r.status IN ('accepted', 'checked_in')`

/** The same rule in JavaScript, so no route has to spell out the pair again. */
const holdsPlaceStatus = (status: string | null | undefined) => status === 'accepted' || status === 'checked_in'

/** A trip's capacity as a number, or null when it has no limit. */
const capacityOf = (value: unknown) => (value === null || value === undefined ? null : Number(value))

/** Tell every open hike page that one RSVP changed. No-op without realtime.
 *  Node hosts (Hostinger) have no Durable Object, so they publish through
 *  the in-process hub instead (freebuff-realtime-server fallback). */
async function announceRsvp(env: Env, db: D1Database, tripId: string, userId: string, status: string) {
  if (!env.REALTIME && !env.REALTIME_HUB) return
  const goingCount = await db
    .prepare(`SELECT COUNT(*) AS n FROM rsvps r WHERE r.trip_id = ? AND ${ACTIVE_RSVP}`)
    .bind(tripId)
    .first<{ n: number }>()
  const going = Number(goingCount?.n ?? 0)
  await publishRealtime(env, {
    room: `trip:${tripId}`,
    event: 'rsvp_update',
    data: { tripId, userId, status, goingCount: going },
  })
  // The schedule page watches one shared room for every hike row, so it holds
  // one poll instead of one per trip. It gets the count only, never the member.
  try {
    await publishRealtime(env, {
      room: 'schedule',
      event: 'rsvp_update',
      data: { tripId, goingCount: going },
    })
  } catch (error) {
    console.error('[trips] schedule realtime notice failed', error)
  }
}

/**
 * A notification must never delay or fail the RSVP it describes: the write has
 * already happened, so a slow inbox provider is not the hiker's problem.
 */
function notifyLater(c: { executionCtx: { waitUntil(promise: Promise<unknown>): void } }, work: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(work.catch((error) => console.error('[trips] notification failed', error)))
  } catch (error) {
    console.error('[trips] could not schedule a notification', error)
  }
}

const PAST_HIKE_RUNS = new WeakMap<D1Database, Promise<void>>()

/**
 * The AllEvents import is a one-time repair, but its version-guarded passes still
 * cost several reads and writes. Running it before the schedule response is what
 * made GET /api/trips take seconds on a populated database, so it is handed to
 * waitUntil instead. A resolved promise stays in the WeakMap: the maintenance is
 * done for this database in this isolate, and a failed run is forgotten so the
 * next request can retry it.
 */
function maintainPastHikesOffRequest(
  c: { executionCtx: { waitUntil(promise: Promise<unknown>): void } },
  db: D1Database,
) {
  let run = PAST_HIKE_RUNS.get(db)
  if (!run) {
    run = ensureAlleventsPastHikes(db).catch((error) => {
      PAST_HIKE_RUNS.delete(db)
      console.error('[trips] historical hike maintenance failed', error)
    })
    PAST_HIKE_RUNS.set(db, run)
  }
  try {
    c.executionCtx.waitUntil(run)
  } catch {
    // Hono tests have no execution context; the work is already guarded and caught.
    void run
  }
}

const TRIP_SCOPES: TripScope[] = ['upcoming', 'going', 'past']
const MAX_PAGE_SIZE = 100

/** The difficulty buttons on the schedule, and the values the list accepts. */
const DIFFICULTY_FILTERS = ['easy', 'moderate', 'hard'] as const
type DifficultyFilter = (typeof DIFFICULTY_FILTERS)[number]

function pageNumber(value: string | undefined): number {
  const parsed = Math.floor(Number(value))
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 10_000) : 1
}

function pageSizeNumber(value: string | undefined, fallback: number): number {
  const parsed = Math.floor(Number(value))
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, MAX_PAGE_SIZE) : fallback
}

/** The gate fields for one hike, loaded once for bulk checks. */
async function loadTripGateFields(db: D1Database, tripId: string) {
  const trip = await db
    .prepare(`SELECT id, under_18, supervision, min_age, max_age FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null }>()
  return trip ?? { id: tripId }
}

/**
 * Approval turned off: every request waiting on the organiser is answered at
 * once — a place if the group has room, otherwise the waitlist, the same rule
 * an explicit Accept follows. Returns who moved, so each hiker hears once.
 */
async function resolvePendingRequests(
  db: D1Database,
  tripId: string,
  capacity: number | null,
): Promise<{ hikerSub: string; status: 'accepted' | 'waiting' }[]> {
  const rows = await db
    .prepare(`SELECT hiker_sub FROM rsvps WHERE trip_id = ? AND status = 'pending' ORDER BY created_at ASC`)
    .bind(tripId)
    .all<{ hiker_sub: string }>()
  const pending = rows.results ?? []
  if (!pending.length) return []
  // A junior the gate would refuse stays pending: approval being turned off
  // must not hand a place to a hiker who has no parent or approved alternative.
  const blocked = new Set<string>()
  const gateTrip = await loadTripGateFields(db, tripId)
  for (const row of pending) {
    if (await juniorJoinBlock(db, row.hiker_sub, gateTrip)) blocked.add(row.hiker_sub)
  }
  const eligible = pending.filter((row) => !blocked.has(row.hiker_sub))
  // Places already taken or held for a live waitlist offer. Counting both
  // keeps approval from handing out a place a waiting hiker is deciding on.
  const reserved = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM rsvps
       WHERE trip_id = ?
         AND (status IN ('accepted', 'checked_in')
           OR (status = 'waiting' AND offer_expires_at IS NOT NULL AND offer_expires_at > ?))`,
    )
    .bind(tripId, now())
    .first<{ n: number }>()
  let places = Number(reserved?.n ?? 0)
  const decided: { hikerSub: string; status: 'accepted' | 'waiting' }[] = []
  await db.batch(
    eligible.map((row) => {
      const status = capacity && places + 1 > capacity ? 'waiting' : 'accepted'
      if (status === 'accepted') places++
      decided.push({ hikerSub: row.hiker_sub, status })
      return db
        .prepare(`UPDATE rsvps SET status = ? WHERE trip_id = ? AND hiker_sub = ? AND status = 'pending'`)
        .bind(status, tripId, row.hiker_sub)
    }),
  )
  return decided
}

/** A place when the group has room, otherwise the waitlist. */
async function newPlaceStatus(
  db: D1Database,
  tripId: string,
  capacity: number | null,
  excludeSub?: string,
): Promise<RsvpStatus> {
  if (!capacity) return 'accepted'
  // A live offer already holds a place, so a new arrival queues behind it.
  // `excludeSub` lets an organiser accept the hiker who owns that offer.
  const reserved = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM rsvps
       WHERE trip_id = ?
         AND (status IN ('accepted', 'checked_in')
           OR (status = 'waiting' AND offer_expires_at IS NOT NULL AND offer_expires_at > ? AND hiker_sub != ?))`,
    )
    .bind(tripId, now(), excludeSub ?? '')
    .first<{ n: number }>()
  return Number(reserved?.n ?? 0) + 1 > capacity ? 'waiting' : 'accepted'
}

const clampNum = (value: unknown, max: number) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.min(Math.max(n, 0), max)
}

/**
 * The viewer's own "I Was on This Hike" marks. The marks read carries no trip
 * list: the UNION ALL this replaced doubled the IN list to twice the page size
 * in binds (102 at 50 rows) and D1 rejected the query. A member's marks are
 * few, and the hiker_sub index serves the read, so trip ids are matched in
 * memory instead.
 */
async function markedTripIds(db: D1Database, viewer: string): Promise<Set<string>> {
  const rows = await db.prepare(`SELECT trip_id FROM hike_attendance WHERE hiker_sub = ?`).bind(viewer).all<{ trip_id: string }>()
  return new Set((rows.results ?? []).map((row) => row.trip_id))
}

/**
 * The scheduled end used to decide whether a hike can be marked attended:
 * the stored end, or the same backfill the lists apply (trail duration,
 * defaulting to two hours). Passing this time alone never completes a hike;
 * the organiser or an admin still has to mark it completed by hand.
 */
async function attendanceEndAt(db: D1Database, tripId: string, meetAt: number, endsAt: number | null): Promise<number> {
  if (endsAt != null) return endsAt
  const row = await db
    .prepare(`SELECT t.duration_min FROM trips p LEFT JOIN trails t ON t.id = p.trail_id WHERE p.id = ?`)
    .bind(tripId)
    .first<{ duration_min: number | null }>()
  const durationMs = row?.duration_min ? Number(row.duration_min) * 60_000 : 7_200_000
  return meetAt + durationMs
}

/**
 * Whether "I Was on This Hike" is open for a hike: officially completed by
 * the organiser or an admin, scheduled end now past, and not cancelled or
 * postponed. The frontend hides the button on the same fields; this check is
 * what actually gates the API.
 */

/**
 * Delete the RSVPs that stop meaning anything once the hike has started: a
 * waitlist place nobody can be promoted into, and unanswered join requests the
 * organiser can no longer act on. Running it on every hike read also clears
 * out requests left behind before this cleanup existed.
 */
async function expirePastRsvps(db: D1Database, tripId: string) {
  await db
    .prepare(
      `DELETE FROM rsvps
        WHERE trip_id = ? AND status IN ('waiting', 'pending')
          AND EXISTS (SELECT 1 FROM trips WHERE id = ? AND meet_at <= ?)`,
    )
    .bind(tripId, tripId, now())
    .run()
}

/**
 * Free the carpool seats a person was holding and those a driver was offering.
 * A rider leaving the hike (or losing their place) must not stay assigned to a
 * car, and a driver who leaves must not stay the driver of riders who still
 * need a seat. Both cleanups also clear the person's own offer and need, so a
 * cancelled or departed row cannot keep appearing in the carpool lists.
 */

/** The child-safety supervision mode stored on a hike, with the legacy
 *  under_18 policy read through it. NULL and 'allowed' are legacy-unknown:
 *  they can never mean "a Junior Hiker may attend alone". */
export function juniorSupervisionMode(trip: { under_18?: string | null; supervision?: string | null }): JuniorSupervisionMode {
  // Adults-only wins over everything: a hike that says no Junior Hikers
  // never becomes open to them because a supervision value was also sent.
  if (trip.under_18 === 'not_allowed') return 'adults_only'
  const stored = trip.supervision ?? null
  if (stored === 'parent_mandatory' || stored === 'alternative_supervision') return stored
  const policy = trip.under_18 ?? null
  if (policy === 'parent_accompanying') return 'parent_mandatory'
  if (policy === 'supervised') return 'alternative_supervision'
  return 'legacy_unknown'
}

async function guardianHoldsPlace(db: D1Database, tripId: string, guardianSub: string | null): Promise<boolean> {
  if (!guardianSub) return false
  const rsvp = await db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, guardianSub)
    .first<{ status: string }>()
  return holdsPlaceStatus(rsvp?.status)
}

/** Server-side Junior Hiker gate. Returns an error payload or null when the
 *  hiker may join. Applied before every place is held: join, waitlist claim,
 *  organiser promotion and organiser roster acceptance. A direct API call
 *  gets the same answer.
 *
 *  Order matters: age limits, then the hike's child-safety mode, then
 *  approved status with signed general consent, then supervision — a parent
 *  or guardian registered for the same hike, or a fully approved hike-specific
 *  alternative with specific parent consent. Signed consent alone never
 *  allows a Junior Hiker to attend without a parent or guardian. */

/** When a parent/guardian leaves a hike, any Junior Hiker on that hike whose
 *  only supervision route was that guardian loses the place at once. A junior
 *  with an approved hike-specific alternative keeps theirs. */
export async function cancelDependentJuniors(db: D1Database, tripId: string, guardianSub: string): Promise<void> {
  const juniors = (
    await db
      .prepare(
        `SELECT h.sub AS sub FROM hikers h
         JOIN rsvps r ON r.hiker_sub = h.sub AND r.trip_id = ?
         WHERE h.parent_sub = ? AND r.status IN ('accepted','checked_in','pending','waiting')`,
      )
      .bind(tripId, guardianSub)
      .all<{ sub: string }>()
  ).results ?? []
  for (const junior of juniors) {
    const fresh = await loadFreshJunior(db, junior.sub)
    if (!fresh || !isUnder18(fresh.date_of_birth)) continue
    if (await approvedAlternativeFor(db, tripId, junior.sub)) continue
    await db
      .prepare(
        `UPDATE rsvps SET status = 'cancelled', offer_expires_at = NULL
         WHERE trip_id = ? AND hiker_sub = ? AND status IN ('accepted','checked_in','pending','waiting')`,
      )
      .bind(tripId, junior.sub)
      .run()
    await recordAudit(db, {
      actor: { sub: guardianSub } as never,
      action: 'junior.supervision_lost',
      targetType: 'trip',
      targetId: tripId,
      targetLabel: String(tripId),
      details: { juniorSub: junior.sub, reason: 'accompanying_parent_left' },
    })
  }
}

/** One supervision decision for a junior on one hike. The join gate and the
 *  two read builders all call this, so the rules live in one place. */
export interface JuniorSupervisionDecision {
  mode: JuniorSupervisionMode
  approved: boolean
  consentValid: boolean
  parentRegistered: boolean
  alternativeApproved: boolean
  blockReason: string | null
  blockError: string | null
}

export async function juniorSupervisionDecision(
  db: D1Database,
  tripId: string,
  junior: { sub: string; date_of_birth: string | null; parent_sub: string | null; junior_status: string | null },
  mode: JuniorSupervisionMode,
): Promise<JuniorSupervisionDecision> {
  const approved = effectiveJuniorStatus(junior as never) === 'approved'
  const consentValid = approved && (await hasSignedJuniorConsent(db, junior.sub))
  const parentRegistered = await guardianHoldsPlace(db, tripId, junior.parent_sub)
  const alternativeApproved = Boolean(await approvedAlternativeFor(db, tripId, junior.sub))
  let blockReason: string | null = null
  let blockError: string | null = null
  if (mode === 'adults_only') {
    blockReason = JUNIOR_ADULTS_ONLY_MESSAGE
    blockError = 'adults_only'
  } else if (!consentValid) {
    blockReason = JUNIOR_NOT_APPROVED_MESSAGE
    blockError = 'junior_not_approved'
  } else if (mode === 'legacy_unknown' || mode === 'parent_mandatory') {
    if (!parentRegistered) {
      blockReason = JUNIOR_PARENT_ACCOMPANY_MESSAGE
      blockError = 'guardian_not_accompanying'
    }
  } else if (mode === 'alternative_supervision') {
    if (!parentRegistered && !alternativeApproved) {
      blockReason = JUNIOR_SUPERVISION_NOT_APPROVED_MESSAGE
      blockError = 'supervision_not_approved'
    }
  }
  return { mode, approved, consentValid, parentRegistered, alternativeApproved, blockReason, blockError }
}

export async function juniorJoinBlock(
  db: D1Database,
  hikerSub: string,
  trip: { id: string; under_18?: string | null; supervision?: string | null; min_age?: number | null; max_age?: number | null },
  options: { pastRecord?: boolean } = {},
): Promise<{ error: string; message: string; status: number } | null> {
  const fresh = await loadFreshJunior(db, hikerSub)
  if (!fresh) return { error: 'registration_incomplete', message: 'Complete your member registration before joining a hike.', status: 403 }
  const age = ageYearsAt(fresh.date_of_birth)
  const under18 = isUnder18(fresh.date_of_birth)

  if (trip.min_age != null && age !== null && age < Number(trip.min_age)) {
    return { error: 'age_restriction', message: `This hike is for participants aged ${Number(trip.min_age)} and above.`, status: 403 }
  }
  if (trip.max_age != null && age !== null && age > Number(trip.max_age)) {
    return { error: 'age_restriction', message: `This hike is for participants aged ${Number(trip.max_age)} and under.`, status: 403 }
  }
  if (!under18) return null

  const mode = juniorSupervisionMode(trip)
  const decision = await juniorSupervisionDecision(db, trip.id, fresh, mode)
  if (!decision.blockReason) return null
  // Past-hike records (attendance mark, claim) do not re-prove supervision:
  // the RSVP is gone or never existed. Only adults-only and a missing general
  // consent block a record.
  if (options.pastRecord && decision.blockError !== 'adults_only' && decision.blockError !== 'junior_not_approved') {
    return null
  }
  return { error: decision.blockError ?? 'junior_not_approved', message: decision.blockReason, status: 403 }
}

/** Gate for a past-hike record (attendance mark or claim). Reuses the join
 *  gate with the supervision half relaxed, so a junior with no signed general
 *  consent, or on an adults-only hike, cannot create a record. */
export async function juniorRecordBlock(
  db: D1Database,
  hikerSub: string,
  trip: { id: string; under_18?: string | null; supervision?: string | null; min_age?: number | null; max_age?: number | null },
) {
  return juniorJoinBlock(db, hikerSub, trip, { pastRecord: true })
}

/** The supervision wording an organiser sees: what the hike asks for and what is missing. */
function juniorSupervisionSummary(trip: { under_18?: string | null; supervision?: string | null }): {
  mode: JuniorSupervisionMode
  effectiveRoute: 'parent_accompanying' | 'alternative' | 'blocked'
  blockReason: string | null
} {
  const mode = juniorSupervisionMode(trip)
  if (mode === 'adults_only') return { mode, effectiveRoute: 'blocked', blockReason: JUNIOR_ADULTS_ONLY_MESSAGE }
  if (mode === 'alternative_supervision') {
    return { mode, effectiveRoute: 'blocked', blockReason: JUNIOR_SUPERVISION_NOT_APPROVED_MESSAGE }
  }
  return { mode, effectiveRoute: 'parent_accompanying', blockReason: JUNIOR_PARENT_ACCOMPANY_MESSAGE }
}


type AltSupervisionRow = {
  id: string; trip_id: string; reason: string; supervisor_name: string; supervisor_role: string | null
  age_appropriateness: string; status: string; proposed_by: string; organiser_approved_by: string | null
  organiser_approved_at: number | null; created_at: number; updated_at: number; expires_at: number | null
}

function altStatusOf(row: AltSupervisionRow | null, at = now()): 'none' | 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'revoked' | 'expired' {
  if (!row) return 'none'
  if (row.status === 'approved' && row.expires_at != null && Number(row.expires_at) <= at) return 'expired'
  const known = ['pending', 'approved', 'rejected', 'withdrawn', 'revoked'] as const
  return (known as readonly string[]).includes(row.status) ? (row.status as typeof known[number]) : 'pending'
}

async function loadAlternative(db: D1Database, tripId: string): Promise<AltSupervisionRow | null> {
  return db.prepare(`SELECT * FROM junior_alternative_supervision WHERE trip_id = ?`).bind(tripId).first<AltSupervisionRow>()
}

async function buildJuniorSupervision(
  db: D1Database,
  tripId: string,
  tripRow: Record<string, unknown>,
  viewer: string,
  env: Env,
  viewerUser: { sub: string; email?: string | null } | null,
) {
  const mode = juniorSupervisionMode({ under_18: (tripRow.under_18 as string | null) ?? null, supervision: (tripRow.supervision as string | null) ?? null })
  const privileged = String(tripRow.organizer_sub) === viewer || isAdminUser(env, viewerUser as never)
  const arrangement = privileged ? await loadAlternative(db, tripId) : null
  const status = altStatusOf(arrangement)
  const organiserApproved = status === 'approved'
  const consentRow = privileged && arrangement
    ? await db.prepare(`SELECT hiker_sub FROM junior_alternative_consents WHERE trip_id = ? AND withdrawn_at IS NULL`).bind(tripId).all<{ hiker_sub: string }>()
    : null
  const juniorCount = consentRow ? new Set((consentRow.results ?? []).map((r) => String(r.hiker_sub))).size : 0
  const summary = juniorSupervisionSummary({ under_18: (tripRow.under_18 as string | null) ?? null, supervision: (tripRow.supervision as string | null) ?? null })
  // Viewer-is-junior state is safe for anyone: it is only about the viewer.
  const viewerRow = await loadFreshJunior(db, viewer)
  let mine: TripJuniorSupervision['mine'] = null
  if (viewerRow && isUnder18(viewerRow.date_of_birth)) {
    const decision = await juniorSupervisionDecision(db, tripId, viewerRow, mode)
    mine = {
      isJunior: true,
      approved: decision.approved,
      consentValid: decision.consentValid,
      parentRegistered: decision.parentRegistered,
      alternativeApproved: decision.alternativeApproved,
      blockReason: decision.blockReason,
    }
  }
  return {
    mode,
    effectiveRoute: mine?.blockReason ? 'blocked' : summary.effectiveRoute,
    blockReason: mine ? mine.blockReason : summary.blockReason,
    alternative: {
      id: arrangement?.id ?? null,
      status,
      supervisorName: arrangement?.supervisor_name ?? null,
      parentConsentSigned: juniorCount > 0,
      organiserApproved,
      juniorCount,
      expiresAt: arrangement?.expires_at == null ? null : Number(arrangement.expires_at),
    },
    mine,
    alternativeRecord: arrangement
      ? {
          id: arrangement.id,
          tripId,
          status,
          reason: arrangement.reason,
          supervisorName: arrangement.supervisor_name,
          supervisorRole: arrangement.supervisor_role,
          ageAppropriateness: arrangement.age_appropriateness,
          parentConsentSigned: juniorCount > 0,
          organiserApproved,
          proposedBy: arrangement.proposed_by,
          createdAt: Number(arrangement.created_at),
          updatedAt: Number(arrangement.updated_at),
          expiresAt: arrangement.expires_at == null ? null : Number(arrangement.expires_at),
          juniorCount,
        }
      : null,
  }
}

async function buildJuniorParticipants(db: D1Database, tripId: string, tripRow: Record<string, unknown>) {
  const rows = (
    await db
      .prepare(
        `SELECT h.sub, h.name, h.date_of_birth, h.junior_status, h.parent_sub, h.guardian_name, r.status AS rsvp_status
         FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
         WHERE r.trip_id = ? AND r.status IN ('accepted','checked_in','pending','waiting')`,
      )
      .bind(tripId)
      .all<Record<string, unknown>>()
  ).results ?? []
  const mode = juniorSupervisionMode({ under_18: (tripRow.under_18 as string | null) ?? null, supervision: (tripRow.supervision as string | null) ?? null })
  const out: TripJuniorParticipant[] = []
  for (const row of rows) {
    if (!isUnder18((row.date_of_birth as string | null) ?? null)) continue
    const sub = String(row.sub)
    const fresh = (await loadFreshJunior(db, sub)) ?? (row as never)
    const status = effectiveJuniorStatus(fresh as never)
    const decision = await juniorSupervisionDecision(db, tripId, fresh as never, mode)
    const parentRegistered = decision.parentRegistered
    let route: TripJuniorParticipant['route'] = 'blocked'
    let blockReason: string | null = decision.blockReason ?? JUNIOR_PARENT_ACCOMPANY_MESSAGE
    if (!decision.blockReason) {
      route = parentRegistered ? 'parent_accompanying' : 'alternative'
      blockReason = null
    }
    out.push({
      sub,
      name: juniorDisplayName(fresh as never),
      status,
      parentName: (row.guardian_name as string | null) ?? null,
      parentRegistered,
      route,
      blockReason,
    })
  }
  return out
}

function altText(value: unknown, max: number): string | null {
  if (value == null) return null
  const textValue = String(value).trim().slice(0, max)
  return textValue || null
}

async function requireTripManager(db: D1Database, env: Env, viewerSub: string, viewerUser: unknown, tripId: string) {
  const trip = await db.prepare(`SELECT * FROM trips WHERE id = ?`).bind(tripId).first<Record<string, unknown>>()
  if (!trip) return null
  if (String(trip.organizer_sub) !== viewerSub && !isAdminUser(env, viewerUser as never)) return null
  return trip
}


/** Organiser/admin: propose or replace the hike-specific alternative record. */
trips.post('/:id/alternative-supervision', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await requireTripManager(db, c.env, user.sub, user, tripId)
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (!isAllowedOriginRequest(c.req.raw, c.env)) return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  const mode = juniorSupervisionMode({ under_18: (trip.under_18 as string | null) ?? null, supervision: (trip.supervision as string | null) ?? null })
  if (mode !== 'alternative_supervision') {
    return c.json({ error: 'supervision_mode', message: 'This hike is set to Parent/Legal Guardian Accompaniment Mandatory. Change the supervision setting before proposing an alternative.' }, 409)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const reason = altText(body.reason, 1000)
  const supervisorName = altText(body.supervisorName, 120)
  const supervisorRole = altText(body.supervisorRole, 120)
  const ageAppropriateness = altText(body.ageAppropriateness, 1000)
  const supervisorSub = altText(body.supervisorSub, 120)
  const confirmAppropriate = body.confirmAppropriate === true
  if (!reason) return c.json({ error: 'A clear reason is required.' }, 400)
  if (!supervisorName) return c.json({ error: 'Name the designated responsible adult.' }, 400)
  if (!ageAppropriateness) return c.json({ error: 'Confirm why the arrangement is appropriate for the age and activity.' }, 400)
  if (!confirmAppropriate) return c.json({ error: 'Confirm the arrangement is appropriate for the child age and this activity.' }, 400)
  const t = now()
  const existing = await loadAlternative(db, tripId)
  const version = Number(trip.supervision_version ?? 0) + 1
  if (existing) {
    await db.prepare(`UPDATE trips SET supervision_version = ?, updated_at = ? WHERE id = ?`).bind(version, t, tripId).run()
    await db.prepare(
      `UPDATE junior_alternative_supervision SET reason = ?, supervisor_sub = ?, supervisor_name = ?, supervisor_role = ?, age_appropriateness = ?, status = 'pending', proposed_by = ?, organiser_approved_by = NULL, organiser_approved_at = NULL, updated_at = ? WHERE id = ?`,
    ).bind(reason, supervisorSub, supervisorName, supervisorRole, ageAppropriateness, user.sub, t, existing.id).run()
    await db.prepare(`UPDATE junior_alternative_consents SET withdrawn_at = ? WHERE trip_id = ? AND withdrawn_at IS NULL`).bind(t, tripId).run()
  } else {
    const arrangementId = id()
    await db.prepare(`UPDATE trips SET supervision_version = ?, updated_at = ? WHERE id = ?`).bind(version, t, tripId).run()
    await db.prepare(
      `INSERT INTO junior_alternative_supervision (id, trip_id, reason, supervisor_sub, supervisor_name, supervisor_role, age_appropriateness, status, proposed_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    ).bind(arrangementId, tripId, reason, supervisorSub, supervisorName, supervisorRole, ageAppropriateness, user.sub, t, t).run()
  }
  // Tokens go to every approved Junior Hiker who could use this route on
  // this hike: those with an RSVP row here, and any approved junior whose
  // guardian has asked this organiser before is covered by the explicit
  // consent-link resend. RSVP juniors are the ready audience.
  const juniorSubs = (
    await db.prepare(`SELECT h.sub FROM hikers h JOIN rsvps r ON r.hiker_sub = h.sub WHERE r.trip_id = ?`).bind(tripId).all<{ sub: string }>()
  ).results ?? []
  for (const { sub } of juniorSubs) {
    const junior = await loadFreshJunior(db, sub)
    if (!junior || !isUnder18(junior.date_of_birth) || !junior.guardian_email) continue
    await sendAlternativeConsentEmail(c as never, db, { tripId, tripTitle: String(trip.title ?? ''), junior })
  }
  await recordAudit(db, {
    actor: user,
    action: 'junior.alternative_proposed',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: String(trip.title ?? ''),
    details: { supervisorName, supervisorSub, reason, supervisionVersion: version },
  })
  notifyLater(c, notifyAlternativeParents(db, tripId, String(trip.title ?? ''), juniorSubs.map((r) => r.sub)))
  return privateJson(c, { ok: true, status: 'pending', supervisionVersion: version })
})

async function notifyAlternativeParents(
  db: D1Database,
  tripId: string,
  tripTitle: string,
  juniorSubs: string[],
) {
  for (const sub of juniorSubs) {
    const junior = await loadFreshJunior(db, sub)
    if (!junior || !isUnder18(junior.date_of_birth)) continue
    if (!junior.parent_sub) continue
    const name = juniorDisplayName(junior)
    await createNotification(db, {
      recipientSub: junior.parent_sub, recipientRole: 'member', type: 'junior_alternative_proposed',
      title: 'Alternative supervision proposed for this hike',
      body: `An alternative supervision arrangement was proposed for ${name} on "${tripTitle}". It is not approved until you sign specific consent for this hike and the organiser approves it.`,
      link: `/schedule/${encodeURIComponent(tripId)}`,
    })
  }
}

/** Organiser/admin: approve (after parent consent) or reject/revoke the record. */
trips.patch('/:id/alternative-supervision', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await requireTripManager(db, c.env, user.sub, user, tripId)
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (!isAllowedOriginRequest(c.req.raw, c.env)) return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const action = String(body.action ?? '')
  const arrangement = await loadAlternative(db, tripId)
  if (!arrangement) return c.json({ error: 'No alternative supervision record for this hike.' }, 404)
  const t = now()
  if (action === 'approve') {
    const consent = await db.prepare(`SELECT id FROM junior_alternative_consents WHERE trip_id = ? AND arrangement_id = ? AND arrangement_version = ? AND withdrawn_at IS NULL LIMIT 1`).bind(tripId, arrangement.id, Number(trip.supervision_version ?? 0)).first()
    if (!consent) return c.json({ error: 'parent_consent_required', message: 'A parent or legal guardian must sign specific consent for this hike before the organiser can approve the arrangement.' }, 409)
    await db.prepare(`UPDATE junior_alternative_supervision SET status = 'approved', organiser_approved_by = ?, organiser_approved_at = ?, updated_at = ? WHERE id = ?`).bind(user.sub, t, t, arrangement.id).run()
    await recordAudit(db, { actor: user, action: 'junior.alternative_approved', targetType: 'trip', targetId: tripId, targetLabel: String(trip.title ?? ''), details: { supervisorName: arrangement.supervisor_name } })
    // notify parents with consent
    const consents = (await db.prepare(`SELECT hiker_sub, parent_sub FROM junior_alternative_consents WHERE trip_id = ? AND withdrawn_at IS NULL`).bind(tripId).all<{ hiker_sub: string; parent_sub: string | null }>()).results ?? []
    for (const row of consents) {
      if (!row.parent_sub) continue
      const junior = await loadJunior(db, row.hiker_sub)
      await createNotification(db, { recipientSub: row.parent_sub, recipientRole: 'member', type: 'junior_alternative_approved', title: 'Alternative supervision approved', body: `The alternative supervision arrangement for ${junior ? juniorDisplayName(junior) : 'your Junior Hiker'} on "${String(trip.title ?? '')}" is approved for this hike only.`, link: `/schedule/${encodeURIComponent(tripId)}` })
    }
    return privateJson(c, { ok: true, status: 'approved' })
  }
  if (action === 'reject' || action === 'revoke') {
    const status = action === 'reject' ? 'rejected' : 'revoked'
    await db.prepare(`UPDATE junior_alternative_supervision SET status = ?, updated_at = ? WHERE id = ?`).bind(status, t, arrangement.id).run()
    await db.prepare(`UPDATE junior_alternative_consents SET withdrawn_at = ? WHERE trip_id = ? AND withdrawn_at IS NULL`).bind(t, tripId).run()
    await recordAudit(db, { actor: user, action: action === 'reject' ? 'junior.alternative_rejected' : 'junior.alternative_revoked', targetType: 'trip', targetId: tripId, targetLabel: String(trip.title ?? ''), details: {} })
    return privateJson(c, { ok: true, status })
  }
  return c.json({ error: 'Unknown action.' }, 400)
})

/** Organiser/admin: (re)send the hike-specific parent consent link for one junior. */
trips.post('/:id/alternative-supervision/consent-link', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await requireTripManager(db, c.env, user.sub, user, tripId)
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (!isAllowedOriginRequest(c.req.raw, c.env)) return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const juniorSub = altText(body.hikerSub, 120)
  if (!juniorSub) return c.json({ error: 'hikerSub is required.' }, 400)
  const arrangement = await loadAlternative(db, tripId)
  if (!arrangement) return c.json({ error: 'No alternative supervision record for this hike.' }, 404)
  const junior = await loadFreshJunior(db, juniorSub)
  if (!junior || !isUnder18(junior.date_of_birth) || !junior.guardian_email) return c.json({ error: 'That Junior Hiker has no guardian email on record.' }, 400)
  const result = await sendAlternativeConsentEmail(c as never, db, { tripId, tripTitle: String(trip.title ?? ''), junior })
  // Mail off: hand the link to the organiser so it can still be passed on.
  // Mail on: keep the link out of the response, as before.
  const link = result.reason === 'not_configured' ? result.link : undefined
  return privateJson(c, { ok: true, sent: result.sent, reason: result.reason, link })
})

async function clearCarpoolForLeaving(db: D1Database, tripId: string, sub: string) {
  await db
    .prepare(
      `UPDATE rsvps SET ride_driver_sub = NULL
        WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub != ?`,
    )
    .bind(tripId, sub, sub)
    .run()
  await db
    .prepare(
      `UPDATE rsvps SET offer_ride = NULL, ride_seats = 0, need_ride = 0,
         ride_pickup = NULL, ride_driver_sub = NULL
        WHERE trip_id = ? AND hiker_sub = ?`,
    )
    .bind(tripId, sub)
    .run()
}

/** Take one rider out of a car (or off a driver who is leaving the list). */
async function clearRideAssignment(db: D1Database, tripId: string, riderSub: string) {
  await db
    .prepare(`UPDATE rsvps SET ride_driver_sub = NULL WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, riderSub)
    .run()
}

/** Tell a rider in the app when a seat decision changes for them. Best effort. */
async function notifyCarpoolSeat(db: D1Database, tripId: string, riderSub: string, driverSub: string | null, driverName?: string | null) {
  const trip = await db
    .prepare(`SELECT title FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ title: string | null }>()
  const title = trip?.title ?? 'the hike'
  await createNotification(db, {
    recipientSub: riderSub,
    recipientRole: 'hiker',
    type: driverSub ? 'ride_assigned' : 'ride_unassigned',
    title: driverSub ? 'You have a ride' : 'Ride change',
    body: driverSub
      ? `You are riding with ${driverName ?? 'your driver'} to ${title}. Check the Carpooling section on the hike page for details.`
      : `You no longer have a driver assigned for ${title}. Check the Carpooling section on the hike page.`,
    link: `/schedule/${encodeURIComponent(tripId)}`,
  })
}

trips.get('/', async (c) => {
  const db = c.get('db')
  // Historical imports are maintenance, not a prerequisite for this page. Keep
  // them out of the request's critical path and let the schedule render from
  // whatever the database already holds.
  maintainPastHikesOffRequest(c, db)
  const viewer = c.get('user').sub
  const requestedScope = c.req.query('scope')
  const scope = TRIP_SCOPES.includes(requestedScope as TripScope) ? (requestedScope as TripScope) : 'upcoming'
  const trailId = c.req.query('trailId')
  const category = c.req.query('category')
  const validCategory = category && TRIP_CATEGORIES.some((c) => c.key === category) ? category : null
  const requestedDifficulty = c.req.query('difficulty')
  // Only the levels the schedule offers are accepted: a stray value filters
  // nothing instead of quietly returning an empty list.
  const difficulty = DIFFICULTY_FILTERS.includes(requestedDifficulty as DifficultyFilter)
    ? (requestedDifficulty as DifficultyFilter)
    : null
  const requestedYear = Number(c.req.query('year'))
  const year = Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2100 ? requestedYear : null
  const page = pageNumber(c.req.query('page'))
  const pageSize = pageSizeNumber(c.req.query('pageSize'), scope === 'past' ? 50 : MAX_PAGE_SIZE)
  // The schedule search box sends its text as `q`. Match it against the hike
  // title, its notes, its meeting point and its trail name.
  const q = (c.req.query('q') ?? '').trim().slice(0, 100)
  const t = now()

  const applySearch = (parts: string[], values: unknown[]) => {
    if (!q) return
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    parts.push(
      `(p.title LIKE ? ESCAPE '\\' OR p.details LIKE ? ESCAPE '\\' OR p.meeting_point LIKE ? ESCAPE '\\' OR p.trail_id IN (SELECT id FROM trails WHERE name LIKE ? ESCAPE '\\'))`,
    )
    values.push(like, like, like, like)
  }

  // Placeholders are historical only: they are read as archive records, never as
  // rows on a list, so every list built here leaves them out.
  // Difficulty is a property of the trail, and the count queries read trips
  // alone, so this is a subquery rather than a join on trails. "Hard" covers
  // expert too: those trails have no button of their own, and a hike filtered
  // out of every level would simply disappear from the schedule.
  const applyDifficulty = (parts: string[], values: unknown[]) => {
    if (difficulty === 'hard') {
      parts.push(`p.trail_id IN (SELECT id FROM trails WHERE difficulty IN ('hard', 'expert'))`)
    } else if (difficulty) {
      parts.push(`p.trail_id IN (SELECT id FROM trails WHERE difficulty = ?)`)
      values.push(difficulty)
    }
  }

  const baseFilters = () => {
    const parts: string[] = [notGeneratedTripSql('p')]
    const values: unknown[] = []
    if (trailId) {
      parts.push(`p.trail_id = ?`)
      values.push(trailId)
    }
    if (validCategory) {
      parts.push(`p.category = ?`)
      values.push(validCategory)
    }
    applyDifficulty(parts, values)
    applySearch(parts, values)
    return { parts, values }
  }

  // The tab counts are shown next to every tab, so the filters live in one place
  // and each scope can be counted without loading its list. The Past list is read
  // as an archive of entries below, so only these two scopes are built here.
  const scopeWhere = (s: 'upcoming' | 'going') => {
    const { parts, values } = baseFilters()
    if (s === 'going') {
      parts.push(`p.meet_at >= ? AND EXISTS(SELECT 1 FROM rsvps r WHERE r.trip_id = p.id AND r.hiker_sub = ?)`)
      values.push(t, viewer)
    } else {
      parts.push(`p.meet_at >= ? AND p.status = 'open'`)
      values.push(t)
    }
    return { where: parts.join(' AND '), binds: values }
  }

  // The archive keeps every past date, placeholders included, so the Past tab
  // and the year picker describe the club's record from 2019 onwards.
  const archiveFilters = () => {
    const parts: string[] = [`p.meet_at < ?`]
    const values: unknown[] = [t]
    if (trailId) {
      parts.push(`p.trail_id = ?`)
      values.push(trailId)
    }
    if (validCategory) {
      parts.push(`p.category = ?`)
      values.push(validCategory)
    }
    applyDifficulty(parts, values)
    applySearch(parts, values)
    return { where: parts.join(' AND '), binds: values }
  }

  const withEndTime = (trip: Trip): Trip => {
    if (trip.endsAt != null || trip.meetAt == null) return trip
    // Backfill default end time: start + trail duration (in ms)
    const durationMs = trip.trail?.durationMin ? trip.trail.durationMin * 60 * 1000 : 7200000 /* 2 hours */
    return { ...trip, endsAt: trip.meetAt + durationMs }
  }

  if (scope === 'past') {
    // The archive is read as entries: real hikes, plus one collapsed record per
    // trail and weekday for the placeholders. One read covers the whole category
    // so the year picker and the grouping both see every past date.
    const archiveF = archiveFilters()
    const rowsResult = await db
      .prepare(`${ARCHIVE_SELECT} WHERE ${archiveF.where}`)
      .bind(...archiveF.binds)
      .all()
    const archive = (rowsResult.results ?? []) as unknown as ArchiveRow[]
    const yearOf = (row: ArchiveRow) => yearIn(Number(row.meet_at), row.timezone)
    const years = [...new Set(archive.map(yearOf))].sort((a, b) => b - a)
    // Both the badge and the pager count entries: a season of weekly placeholders
    // is one "Historical record" entry, not one per date.
    const allEntries = buildArchive(archive).entries
    const inYear = year === null ? archive : archive.filter((row) => yearOf(row) === year)
    const entries = year === null ? allEntries : buildArchive(inYear).entries
    const { slice: pageEntries, total, hasMore } = archivePage(entries, page, pageSize)
    const tripIds = pageEntries.flatMap((entry) => (entry.kind === 'trip' ? [entry.key] : []))

    const upcomingF = scopeWhere('upcoming')
    const goingF = scopeWhere('going')
    const [tripRows, upcomingCount, goingCount] = await db.batch([
      tripIds.length
        ? db
            .prepare(`${TRIP_SELECT} WHERE p.id IN (${tripIds.map(() => '?').join(', ')})`)
            .bind(viewer, viewer, ...tripIds)
        : db.prepare('SELECT 1'),
      db.prepare(`SELECT COUNT(*) AS n FROM trips p WHERE ${upcomingF.where}`).bind(...upcomingF.binds),
      db.prepare(`SELECT COUNT(*) AS n FROM trips p WHERE ${goingF.where}`).bind(...goingF.binds),
    ])
    const byId = new Map(
      ((tripRows?.results ?? []) as Record<string, unknown>[]).map((row) => {
        const trip = withEndTime(mapTrip(row))
        return [trip.id, trip] as const
      }),
    )
    const items: Trip[] = []
    for (const id of tripIds) {
      const trip = byId.get(id)
      if (trip) items.push(trip)
    }
    if (items.length) {
      const ids = items.map((trip) => trip.id)
      const [claimRows, markedTrips, verificationRows] = await Promise.all([
        db
          .prepare(
            `SELECT trip_id, status FROM ascent_claims WHERE hiker_sub = ? AND request_type IN ('hike_credit', 'attendance_verification') AND trip_id IN (${ids.map(() => '?').join(', ')}) ORDER BY created_at ASC`,
          )
          .bind(viewer, ...ids)
          .all<{ trip_id: string; status: string }>(),
        markedTripIds(db, viewer),
        db
          .prepare(
            `SELECT trip_id, status, note FROM ascent_claims WHERE hiker_sub = ? AND request_type = 'attendance_verification' AND trip_id IN (${ids.map(() => '?').join(', ')}) ORDER BY created_at ASC`,
          )
          .bind(viewer, ...ids)
          .all<{ trip_id: string; status: string; note: string | null }>(),
      ])
      // `myClaim` must always be sent: an earlier request (or a pending one)
      // must not look like a click that did nothing.
      const claimByTrip = new Map(
        (claimRows.results ?? []).map((row) => [row.trip_id, row.status as AscentClaimStatus]),
      )
      const verificationByTrip = new Map(
        (verificationRows.results ?? []).map((row) => [row.trip_id, { status: row.status, note: row.note }]),
      )
      for (const trip of items) {
        trip.myClaim = claimByTrip.get(trip.id) ?? null
        trip.myAttendance = markedTrips.has(trip.id)
        const verification = verificationByTrip.get(trip.id)
        const vStatus = verification?.status
        trip.myAttendanceVerification = vStatus
          ? (vStatus === 'accepted' || vStatus === 'approved'
              ? 'approved'
              : vStatus === 'rejected' || vStatus === 'revoked'
                ? 'rejected'
                : 'pending')
          : null
        trip.myAttendanceVerificationReason =
          verification && (vStatus === 'rejected' || vStatus === 'revoked') ? verification.note ?? null : null
      }
    }
    const countOf = (result: { results: unknown[] } | undefined) =>
      Number((result?.results[0] as { n?: number } | undefined)?.n ?? 0)

    return privateJson(c, {
      items,
      records: pageEntries.flatMap((entry) => (entry.kind === 'record' ? [entry.record] : [])),
      order: pageEntries.map((entry) => ({
        kind: entry.kind,
        key: entry.key,
        ...(entry.kind === 'record' && entry.earlier ? { earlier: true } : {}),
      })),
      counts: { upcoming: countOf(upcomingCount), going: countOf(goingCount), past: allEntries.length },
      total,
      page,
      pageSize,
      hasMore,
      years,
    })
  }

  const filters = scopeWhere(scope)
  const offset = (page - 1) * pageSize
  const archiveF = archiveFilters()
  const countScopes = ['upcoming', 'going'] as const
  const results = await db.batch([
    db
      .prepare(`${TRIP_SELECT} WHERE ${filters.where} ORDER BY p.meet_at ASC LIMIT ? OFFSET ?`)
      .bind(viewer, viewer, ...filters.binds, pageSize, offset),
    db.prepare(`SELECT COUNT(*) AS n FROM trips p WHERE ${filters.where}`).bind(...filters.binds),
    ...countScopes.map((s) => {
      const f = scopeWhere(s)
      return db.prepare(`SELECT COUNT(*) AS n FROM trips p WHERE ${f.where}`).bind(...f.binds)
    }),
    // The Past badge describes the whole archive and counts what its pager
    // counts — one entry per past hike. It reads a count rather than every past
    // row, so the tab badge does not cost an archive on this page.
    db.prepare(`SELECT COUNT(*) AS n FROM trips p WHERE ${archiveF.where}`).bind(...archiveF.binds),
  ])
  const count = (index: number) => Number((results[index]?.results[0] as { n?: number } | undefined)?.n ?? 0)
  const items = ((results[0]?.results ?? []) as Record<string, unknown>[]).map((row) => withEndTime(mapTrip(row)))
  // One read covers the viewer's RSVP on every row, so the list can show a
  // pending request without carrying that status in TRIP_SELECT itself.
  if (items.length) {
    const ids = items.map((trip) => trip.id)
    const [rsvpRows, markedTrips] = await Promise.all([
      db
        .prepare(
          `SELECT trip_id, status FROM rsvps WHERE hiker_sub = ? AND trip_id IN (${ids.map(() => '?').join(', ')})`,
        )
        .bind(viewer, ...ids)
        .all<{ trip_id: string; status: string }>(),
      markedTripIds(db, viewer),
    ])
    const statusByTrip = new Map(
      (rsvpRows.results ?? []).map((row) => [row.trip_id, rsvpStatus(row.status)]),
    )
    for (const trip of items) {
      trip.myRsvpStatus = statusByTrip.get(trip.id) ?? null
      trip.myAttendance = markedTrips.has(trip.id)
    }
  }
  const pastEntries = count(4)
  return privateJson(c, {
    items,
    records: [],
    order: items.map((trip) => ({ kind: 'trip' as const, key: trip.id })),
    counts: { upcoming: count(2), going: count(3), past: pastEntries },
    total: count(1),
    page,
    pageSize,
    hasMore: offset + items.length < count(1),
    years: [],
  })
})

trips.get('/:id', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const tripId = c.req.param('id')
  // No Join requests card on a hike that is already over.
  await expirePastRsvps(db, tripId)
  const [row, attendees] = await db.batch([
    db.prepare(`${TRIP_SELECT} WHERE p.id = ?`).bind(viewer, viewer, tripId),
    db
      .prepare(
        `SELECT h.*, r.note AS rsvp_note, r.status AS rsvp_status, r.offer_expires_at, r.gate_status
         FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
         WHERE r.trip_id = ? ORDER BY r.created_at ASC`,
      )
      .bind(tripId),
  ])
  // Only a hike with someone waiting needs the offer/expiry pass. Reading it on
  // every page would add four statements to a hike with an empty waitlist.
  let attendeeRows = attendees.results as Record<string, unknown>[]
  if (attendeeRows.some((r) => rsvpStatus(r.rsvp_status) === 'waiting')) {
    await advanceWaitlist(c.env, db, tripId, (promise) => notifyLater(c, promise))
    const refreshed = await db
      .prepare(
        `SELECT h.*, r.note AS rsvp_note, r.status AS rsvp_status, r.offer_expires_at, r.gate_status
         FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
         WHERE r.trip_id = ? ORDER BY r.created_at ASC`,
      )
      .bind(tripId)
      .all<Record<string, unknown>>()
    attendeeRows = (refreshed.results as Record<string, unknown>[]) ?? attendeeRows
  }
  let photosRows: Record<string, unknown>[] = []
  let posterRow: Record<string, unknown> | null = null
  try {
    const [pr, po] = await db.batch([
      db
        .prepare(
          `SELECT id, caption, uploader_sub, created_at FROM trip_photos
           WHERE trip_id = ? AND is_poster = 0 ORDER BY created_at DESC`,
        )
        .bind(tripId),
      db
        .prepare(`SELECT id, created_at FROM trip_photos WHERE trip_id = ? AND is_poster = 1 ORDER BY created_at DESC LIMIT 1`)
        .bind(tripId),
    ])
    photosRows = pr.results as Record<string, unknown>[]
    posterRow = (po.results[0] as Record<string, unknown> | undefined) ?? null
  } catch (error) {
    console.error('[trips] could not load hike photos', error)
    photosRows = []
  }
  // Load tagged hikers per photo.
  const photoIds = photosRows.map((r) => r.id as string)
  let tagsByPhoto: Record<string, { sub: string; name: string }[]> = {}
  if (photoIds.length) {
    try {
      const tr = await db
        .prepare(
          `SELECT t.photo_id, h.sub, h.name FROM trip_photo_tags t JOIN hikers h ON h.sub = t.hiker_sub
           WHERE t.photo_id IN (${photoIds.map(() => '?').join(',')})`,
        )
        .bind(...photoIds)
        .all<{ photo_id: string; sub: string; name: string }>()
      for (const r of tr.results ?? []) {
        if (!tagsByPhoto[r.photo_id]) tagsByPhoto[r.photo_id] = []
        tagsByPhoto[r.photo_id].push({ sub: r.sub, name: r.name })
      }
    } catch (error) {
      console.error('[trips] could not load photo tags', error)
    }
  }
  const tripRow = row.results[0]
  if (!tripRow) return c.json({ error: 'Not found.' }, 404)
  const trip = mapTrip(tripRow as Record<string, unknown>)
  // Opening a hike the viewer is signed up for carries the same risk as joining
  // it, so a missing emergency contact alerts the leader here too. The alert rows
  // in safety_alerts keep the join and the visit from emailing twice.
  if (!trip.isOrganizer && trip.isGoing && trip.meetAt > now()) {
    notifyLater(c, alertLeaderOfMissingEmergency(c.env, db, { tripId, hikerSub: viewer }))
  }
  const going = attendeeRows
  const organizerRsvpRow = going.find((r) => r.sub === trip.organizer.sub)
  const organizerHasRsvpRow = Boolean(organizerRsvpRow)
  const organizer = await db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(trip.organizer.sub).first<Record<string, unknown>>()
  const admin = isAdminUser(c.env, c.get('user'))
  const canAddPhoto = admin || trip.isOrganizer || trip.isGoing
  // Pending requests and rejected/refused hikers are between the hiker and the
  // organiser. One list drives the roster, the notes and the readiness badge,
  // so they cannot leak through a side door that forgot the filter. The
  // organiser and admins still see every row.
  const privilegedView = admin || trip.isOrganizer
  const visibleAttendees = going.filter((r) => {
    if (privilegedView) return true
    const status = rsvpStatus(r.rsvp_status)
    return status !== 'pending' && status !== 'rejected' && r.gate_status !== 'refused'
  })
  // A hike created by a repeating plan carries a series id; the other dates in
  // the plan are what makes it a series, so the page can show them together.
  const seriesRows = trip.seriesId
    ? (
        await db
          .prepare(`SELECT id, meet_at, status FROM trips WHERE series_id = ? ORDER BY meet_at ASC`)
          .bind(trip.seriesId)
          .all<{ id: string; meet_at: number; status: TripStatus }>()
      ).results ?? []
    : []
  const claimRows = await db
    .prepare(
      `SELECT c.hiker_sub AS sub, c.hiker_sub, c.status, c.created_at AS claim_created_at, c.reviewed_at, c.reviewed_by,
              h.name, h.hue, h.picture, h.avatar_key
       FROM ascent_claims c JOIN hikers h ON h.sub = c.hiker_sub
       WHERE c.trip_id = ? AND (c.request_type IN ('hike_credit', 'attendance_verification') OR c.request_type IS NULL) ORDER BY c.created_at ASC`,
    )
    .bind(tripId)
    .all()
  const claimList = (claimRows.results as Record<string, unknown>[]) ?? []
  const myClaimRows = claimList.filter((row) => row.hiker_sub === viewer)
  const myClaimRow = myClaimRows[myClaimRows.length - 1]
  // "I Was on This Hike" marks. The viewer's own mark always rides along; the
  // full list (members and times) is only built for an admin or the organiser
  // and stays null for everyone else.
  const marksAdmin = admin || trip.isOrganizer
  const markRows = await db
    .prepare(
      marksAdmin
        ? `SELECT a.hiker_sub AS sub, a.hiker_sub, a.created_at AS attendance_created_at,
                  h.name, h.hue, h.picture, h.avatar_key
           FROM hike_attendance a JOIN hikers h ON h.sub = a.hiker_sub
           WHERE a.trip_id = ? ORDER BY a.created_at ASC`
        : `SELECT a.hiker_sub AS sub, a.hiker_sub, a.created_at AS attendance_created_at
           FROM hike_attendance a
           WHERE a.trip_id = ? AND a.hiker_sub = ?`,
    )
    .bind(...(marksAdmin ? [tripId] : [tripId, viewer]))
    .all()
  const markList = (markRows.results as Record<string, unknown>[]) ?? []
  const myAttendance = markList.some((row) => row.hiker_sub === viewer)
  const myAttendanceVerificationRow = await db
    .prepare(
      `SELECT status, note FROM ascent_claims
       WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification'
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(tripId, viewer)
    .first<{ status: string; note: string | null }>()
  const myAttendanceVerification = myAttendanceVerificationRow
    ? (myAttendanceVerificationRow.status === 'accepted' || myAttendanceVerificationRow.status === 'approved'
        ? 'approved'
        : myAttendanceVerificationRow.status === 'rejected' || myAttendanceVerificationRow.status === 'revoked'
          ? 'rejected'
          : 'pending')
    : null
  const myAttendanceVerificationReason =
    myAttendanceVerificationRow &&
    (myAttendanceVerificationRow.status === 'rejected' || myAttendanceVerificationRow.status === 'revoked')
      ? myAttendanceVerificationRow.note ?? null
      : null
  const photos = photosRows.map((r) => ({
    id: r.id as string,
    src: `/api/gallery/file/${encodeURIComponent(r.id as string)}`,
    static: false,
    caption: (r.caption as string | null) ?? null,
    createdAt: Number(r.created_at),
    createdBy: (r.uploader_sub as string | null) ?? null,
    tripId,
    tripTitle: trip.title,
    tagged: tagsByPhoto[r.id as string] ?? [],
  }))
  // The viewer's own row, so the page knows a waiting place from no RSVP at all.
  const myRsvpRow = going.find((r) => r.sub === viewer)
  const waitingSubs = going
    .filter((r) => rsvpStatus(r.rsvp_status) === 'waiting')
    .map((r) => String(r.sub))
  const myWaitlistIndex = waitingSubs.indexOf(viewer)
  const myWaitlistPosition = myWaitlistIndex >= 0 ? myWaitlistIndex + 1 : null
  const myWaitlistOfferExpiresAt =
    myRsvpRow?.offer_expires_at == null ? null : Number(myRsvpRow.offer_expires_at)
  const myChecklistStatus = myRsvpRow ? rsvpStatus(myRsvpRow.rsvp_status) : null
  const viewerJoined = myChecklistStatus === 'accepted' || myChecklistStatus === 'checked_in'

  // The organiser's pre-hike check: everyone going needs an emergency contact
  // and medical notes before the group sets off. A stored organiser RSVP is
  // authoritative (including an explicit No or cancelled row); only a legacy
  // hike with no organiser RSVP row keeps the old attending assumption.
  // The pre-hike checklist an organiser works through before the group sets off.
  // It reuses the rows already loaded, and carries names and missing items only.
  // One build serves both readers: the organiser and master admin see it whole,
  // and a joined member sees only their own missing items below.
  const canSeeChecklist = trip.isOrganizer || admin
  const needsChecklist = canSeeChecklist || viewerJoined
  let juniorParticipants: TripJuniorParticipant[] | null = null
  let supervisionForChecklist: TripJuniorParticipant[] | undefined
  if (needsChecklist) {
    juniorParticipants = canSeeChecklist
      ? await buildJuniorParticipants(db, tripId, tripRow as Record<string, unknown>)
      : null
    supervisionForChecklist = juniorParticipants ?? await buildJuniorParticipants(db, tripId, tripRow as Record<string, unknown>)
  }
  const checklistRows = [
    ...(!organizerHasRsvpRow && organizer ? [{ ...organizer, rsvp_status: 'accepted' }] : []),
    ...visibleAttendees,
  ] as unknown as ChecklistRow[]
  const fullChecklist = needsChecklist
    ? tripChecklist(checklistRows, { requiredGear: trip.requiredGear, supervision: supervisionForChecklist })
    : null
  const checklist = canSeeChecklist ? fullChecklist : null
  // The top-of-page badge counts only emergency contact and medical notes. It
  // is stricter than the full checklist, so it is limited to master admin.
  const readiness =
    trip.isOrganizer || isMasterAdmin(c.env, c.get('user')) ? (fullChecklist?.readiness ?? null) : null
  const myChecklist =
    !canSeeChecklist && viewerJoined && fullChecklist
      ? { missing: fullChecklist.gaps.find((gap) => gap.sub === viewer)?.missing ?? [] }
      : null

  return privateJson(c, {
    trip,
    readiness,
    attendees: [
      ...(!organizerHasRsvpRow && organizer
        ? [{ ...mapRef(organizer), rsvpStatus: 'accepted' as RsvpStatus, note: null, offerExpiresAt: null }]
        : []),
      ...visibleAttendees.map((r) => ({
        ...mapRef(r),
        rsvpStatus: rsvpStatus(r.rsvp_status),
        note: (r.rsvp_note as string | null) ?? null,
        offerExpiresAt: r.offer_expires_at == null ? null : Number(r.offer_expires_at),
        gateStatus: (r.gate_status as GateStatus | null | undefined) ?? null,
      })),
    ],
    myRsvpStatus: myRsvpRow ? rsvpStatus(myRsvpRow.rsvp_status) : null,
    juniorSupervision: await buildJuniorSupervision(db, tripId, tripRow as Record<string, unknown>, viewer, c.env, c.get('user')),
    juniorParticipants,
    checklist,
    myChecklist,
    closing: (trip.isOrganizer || admin)
      ? await (async () => {
          const closingRow = await db.prepare(`SELECT * FROM hike_closings WHERE trip_id = ?`).bind(tripId).first<Record<string, unknown>>()
          return closingRow ? mapClosing(closingRow) : null
        })()
      : null,
    myWaitlistPosition,
    myWaitlistOfferExpiresAt,
    notes: visibleAttendees.map((r) => ({ sub: r.sub as string, note: (r.rsvp_note as string | null) ?? '' })),
    myClaim: (myClaimRow?.status as AscentClaimStatus | undefined) ?? null,
    myAttendance,
    myAttendanceVerification,
    myAttendanceVerificationReason,
    attendance: marksAdmin
      ? markList.map((row) => ({
          hiker: mapRef(row),
          createdAt: Number(row.attendance_created_at),
        }))
      : null,
    claims: admin
      ? claimList.map((row) => ({
          hiker: mapRef(row),
          status: row.status as AscentClaimStatus,
          createdAt: Number(row.claim_created_at),
          reviewedAt: row.reviewed_at == null ? null : Number(row.reviewed_at),
          reviewedBy: (row.reviewed_by as string | null) ?? null,
        }))
      : null,
    photos,
    canAddPhoto,
    // The shareable flyer for this hike. One at a time: posting a new one
    // replaces it.
    poster: posterRow
      ? {
          id: posterRow.id as string,
          src: `/api/gallery/file/${encodeURIComponent(posterRow.id as string)}`,
          createdAt: Number(posterRow.created_at),
        }
      : null,
    canManagePoster: admin || trip.isOrganizer,
    seriesEvents: seriesRows.map((row) => ({ id: row.id, meetAt: Number(row.meet_at), status: row.status })),
  })
})

/**
 * The organiser marks the whole group back safely. This is the end-of-hike
 * check-in; it is deliberately separate from `checked_in`, which is attendance
 * at the start and is set through the roster.
 */
trips.post('/:id/check-in', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await db
    .prepare(`SELECT organizer_sub, status, safe_at FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ organizer_sub: string; status: string; safe_at: number | null }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.organizer_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or an admin can check the group back.' }, 403)
  }
  if (trip.status !== 'open') return c.json({ error: 'closed', message: 'This hike is no longer active.' }, 409)
  const at = now()
  await db
    .prepare(`UPDATE trips SET safe_at = COALESCE(safe_at, ?), updated_at = ? WHERE id = ?`)
    .bind(at, at, tripId)
    .run()
  return privateJson(c, { ok: true, safeAt: trip.safe_at == null ? at : Number(trip.safe_at) })
})

/** Everyone expected, including a person the leader later marks as not present. */
export const MANIFEST_SQL = `
  SELECT h.sub, h.name, h.phone, h.mobile_number, h.whatsapp_number, h.gender, h.emergency_name, h.emergency_phone, h.emergency_relation,
         h.blood_type, h.medical_notes, h.gear, r.status, r.gate_status
  FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
  WHERE r.trip_id = ? AND (
    r.status IN ('accepted', 'checked_in', 'no_show')
    OR (r.status = 'rejected' AND r.gate_status = 'refused')
  )
  ORDER BY h.name COLLATE NOCASE
`

/**
 * The hike-day manifest: who is coming and how to reach them. This is the only
 * place emergency and medical details leave the registration record, so it is
 * limited to the leader of that hike and the master admin — not every admin, and
 * never a member who is merely attending.
 */
trips.get('/:id/manifest', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await db
    .prepare(
      `SELECT p.id, p.organizer_sub, p.title, p.meet_at, p.meeting_point, p.timezone, p.required_gear, t.name AS trail_name
       FROM trips p LEFT JOIN trails t ON t.id = p.trail_id WHERE p.id = ?`,
    )
    .bind(tripId)
    .first<{
      id: string
      organizer_sub: string
      title: string
      meet_at: number
      meeting_point: string | null
      timezone: string | null
      required_gear: string | null
      trail_name: string | null
    }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  const master = isMasterAdmin(c.env, user)
  if (trip.organizer_sub !== user.sub && !master) {
    return c.json({ error: 'forbidden', message: 'Only the leader of this hike can open the manifest.' }, 403)
  }

  const rows = await db.prepare(MANIFEST_SQL).bind(tripId).all<Record<string, unknown>>()
  const requiredGear = parseGear(trip.required_gear)
  const equipmentRows =
    (
      await db
        .prepare(
          `SELECT hiker_sub, item, status, remarks FROM trip_equipment_checks
           WHERE trip_id = ? AND status IN ('missing', 'not_suitable', 'pending')
           ORDER BY item`,
        )
        .bind(tripId)
        .all<{ hiker_sub: string; item: string; status: string; remarks: string | null }>()
    ).results ?? []
  const equipmentBySub = new Map<string, { label: string; status: 'missing' | 'not_suitable' | 'pending'; remarks: string | null }[]>()
  for (const row of equipmentRows) {
    const label = gearLabel(row.item)
    const issues = equipmentBySub.get(row.hiker_sub) ?? []
    issues.push({ label, status: row.status as 'missing' | 'not_suitable' | 'pending', remarks: row.remarks ?? null })
    equipmentBySub.set(row.hiker_sub, issues)
  }
  return privateJson(c, {
    trip: {
      title: trip.title,
      trailName: trip.trail_name,
      meetAt: Number(trip.meet_at),
      meetingPoint: trip.meeting_point,
      timezone: trip.timezone,
      requiredGear,
    },
    people: (rows.results ?? []).map((row) => ({
      name: String(row.name),
      phone: (row.phone as string | null) ?? null,
      mobileNumber: ((row.mobile_number as string | null) ?? (row.phone as string | null) ?? null),
      whatsappNumber: ((row.whatsapp_number as string | null) ?? (row.phone as string | null) ?? null),
      // Gender is not a safety field, so it is only sent to the master admin.
      gender: master && (row.gender === 'male' || row.gender === 'female') ? row.gender : null,
      emergencyName: (row.emergency_name as string | null) ?? null,
      emergencyPhone: (row.emergency_phone as string | null) ?? null,
      emergencyRelation: (row.emergency_relation as string | null) ?? null,
      bloodType: (row.blood_type as string | null) ?? null,
      medicalNotes: (row.medical_notes as string | null) ?? null,
      // Gear from the registration checklist; parse JSON array of GearKey values.
      gear: parseGear(row.gear as string | null),
      gateStatus:
        row.gate_status === 'cleared' || row.gate_status === 'equipment_issue' || row.gate_status === 'refused'
          ? row.gate_status
          : null,
      equipmentIssues: equipmentBySub.get(String(row.sub)) ?? [],
      status:
        row.status === 'checked_in'
          ? 'checked_in'
          : row.status === 'no_show'
            ? 'no_show'
            : row.status === 'rejected' && row.gate_status === 'refused'
              ? 'rejected'
              : 'accepted',
    })),
  })
})

/** Posters are flyers, so they are bigger than a normal upload but not huge. */
const POSTER_MAX_BYTES = 12 * 1024 * 1024

async function postersFor(db: D1Database, tripId: string) {
  const rows = await db
    .prepare(`SELECT id, object_key FROM trip_photos WHERE trip_id = ? AND is_poster = 1`)
    .bind(tripId)
    .all<{ id: string; object_key: string }>()
  return rows.results ?? []
}

/**
 * Replaces the hike's poster. Only the organiser (or an admin) may post one, and
 * the previous flyer is deleted from storage so the trip never collects extras.
 */
trips.put('/:id/poster', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await db
    .prepare(`SELECT id, organizer_sub FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; organizer_sub: string }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.organizer_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or an admin can post a poster.' }, 403)
  }
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Poster uploads need R2 storage named FILES.' }, 503)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size < 1) return c.json({ error: 'Choose a poster image to upload.' }, 400)
  if (!file.type.startsWith('image/')) return c.json({ error: 'Please upload an image file.' }, 400)
  if (file.size > POSTER_MAX_BYTES) return c.json({ error: 'Poster is too large (max 12 MB).' }, 400)

  const old = await postersFor(db, tripId)
  const posterId = id()
  const key = `trips/${tripId}/poster-${posterId}`
  const body = await readImageUpload(file)
  await bucket.put(key, body, { httpMetadata: { contentType: file.type } })
  const t = now()
  await db.batch([
    ...old.map((row) => db.prepare(`DELETE FROM trip_photos WHERE id = ?`).bind(row.id)),
    db
      .prepare(
        `INSERT INTO trip_photos (id, trip_id, object_key, caption, uploader_sub, created_at, is_poster)
         VALUES (?, ?, ?, NULL, ?, ?, 1)`,
      )
      .bind(posterId, tripId, key, user.sub, t),
  ])
  for (const row of old) {
    try {
      await bucket.delete(row.object_key)
    } catch (error) {
      console.error('[trips] could not delete the old poster', error)
    }
  }
  return c.json({ poster: { id: posterId, src: `/api/gallery/file/${encodeURIComponent(posterId)}`, createdAt: t } }, 201)
})

trips.delete('/:id/poster', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await db
    .prepare(`SELECT id, organizer_sub FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; organizer_sub: string }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.organizer_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or an admin can remove the poster.' }, 403)
  }
  const old = await postersFor(db, tripId)
  if (old.length) {
    await db.batch(old.map((row) => db.prepare(`DELETE FROM trip_photos WHERE id = ?`).bind(row.id)))
    for (const row of old) {
      try {
        await c.env.FILES?.delete(row.object_key)
      } catch (error) {
        console.error('[trips] could not delete the poster', error)
      }
    }
  }
  return privateJson(c, { ok: true })
})

export type TripInput = {
  trailId?: string | null
  category?: string
  title?: string
  meetAt?: number | string
  endsAt: number | string
  whatsappUrl?: string | null
  meetingPoint?: string | null
  pace?: string
  capacity?: number | string | null
  under18?: string | null
  /** 'parent_mandatory' (default) or 'alternative_supervision'. The legacy
   *  `under18` value, when also sent, must agree with this choice. */
  supervision?: string | null
  minAge?: number | string | null
  maxAge?: number | string | null
  approvalRequired?: boolean
  /** Organiser-defined sunrise classification. Only a hike the organiser
   *  flags here counts toward Sunrise Explorer; an early start never does. */
  isSunriseHike?: boolean
  requiredGear?: string[]
  details?: string | null
  recurrence?: string
  repeatUntil?: number | string | null
  timezone?: string | null
  hostSub?: string
  leadSub?: string
}

/** An IANA zone the server recognises, or null for "whatever the device uses". */
function zoneValue(value: unknown): string | null {
  const zone = typeof value === 'string' ? value.trim().slice(0, 64) : ''
  if (!zone) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    return null
  }
}

/** How many events one repeating plan may create at once. */
const MAX_OCCURRENCES = 26

/** Same day and time, `months` calendar months later (clamped to month end). */
function addMonths(from: number, months: number): number {
  const base = new Date(from)
  const cursor = new Date(from)
  cursor.setUTCDate(1)
  cursor.setUTCMonth(base.getUTCMonth() + months)
  const daysInMonth = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate()
  cursor.setUTCDate(Math.min(base.getUTCDate(), daysInMonth))
  return cursor.getTime()
}

const DAY_MS = 86_400_000

/** Event timestamps for a repeating plan, first one included. */
function occurrences(first: number, recurrence: TripRecurrence, until: number | null): number[] {
  if (recurrence === 'none' || !until) return [first]
  const step = recurrence === 'weekly' ? 7 : recurrence === 'biweekly' ? 14 : 0
  const dates: number[] = [first]
  for (let i = 1; i < MAX_OCCURRENCES; i++) {
    const next = step ? first + i * step * DAY_MS : addMonths(first, i)
    if (!(next > first) || next > until) break
    dates.push(next)
  }
  return dates
}

/**
 * A WhatsApp group invite. Bare links are accepted and normalised to https;
 * only whatsapp.com / wa.me hosts are kept so nothing else can be posted.
 */
function whatsappLink(value: unknown): string | null {
  return normalizeWhatsAppInvite(value)
}



/** Last event date from the form, widened to the end of that day. */
function endOfDay(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = Date.parse(`${value}T00:00:00Z`)
    return Number.isFinite(parsed) ? parsed + DAY_MS + 12 * 3_600_000 : null
  }
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * `allowUnset` is for edits: a plan that predates the under-18 choice keeps its
 * empty value instead of being written as adults-only behind the organiser's back.
 * New plans (no argument) still default to adults-only.
 */
function ageLimit(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(120, Math.round(n)))
}

export function cleanTrip(input: TripInput, { allowUnset = false }: { allowUnset?: boolean } = {}) {
  const pace: Pace = PACES.some((p) => p.key === input.pace) ? (input.pace as Pace) : 'steady'
  const recurrence: TripRecurrence = RECURRENCES.some((r) => r.key === input.recurrence) ? (input.recurrence as TripRecurrence) : 'none'
  const category: TripCategory = TRIP_CATEGORIES.some((c) => c.key === input.category) ? (input.category as TripCategory) : 'hike'
  return {
    category,
    recurrence,
    repeatUntil: endOfDay(input.repeatUntil),
    timezone: zoneValue(input.timezone),
    trailId: input.trailId?.trim() || null,
    title: input.title?.trim().slice(0, 120) ?? '',
    meetAt: Math.round(clampNum(input.meetAt, 4_102_444_800_000)),
    endsAt: Math.round(Number(input.endsAt)),
    whatsappUrl: whatsappLink(input.whatsappUrl),
    meetingPoint: input.meetingPoint?.trim().slice(0, 160) || null,
    pace,
    capacity: input.capacity === null || input.capacity === undefined || Number(input.capacity) <= 0 ? null : Math.round(clampNum(input.capacity, 200)),
    // Adults only unless the organiser explicitly opted in.
    // The legacy 'allowed' value never means a Junior Hiker may attend alone,
    // so it is never stored as a welcome: it reads as unset (or adults only
    // on a new plan). The supervision choice below is the real rule.
    under18:
      input.under18 === 'parent_accompanying' || input.under18 === 'supervised'
        ? input.under18
        : input.under18 === 'not_allowed' || !allowUnset
          ? 'not_allowed'
          : null,
    supervision: supervisionValue(input.supervision, input.under18, allowUnset),
    minAge: ageLimit(input.minAge),
    maxAge: ageLimit(input.maxAge),
    requiredGear: JSON.stringify(normalizeGear(input.requiredGear)),
    // Approval is a hike-only policy. The form hides the choice elsewhere, but a
    // direct API write must not turn it on for an urban hike or a social event.
    approvalRequired: category === 'hike' && input.approvalRequired === true ? 1 : 0,
    isSunriseHike: category === 'hike' && input.isSunriseHike === true ? 1 : 0,
    details: input.details?.trim().slice(0, 5000) || null,
    hostSub: input.hostSub?.trim() || null,
    leadSub: input.leadSub?.trim() || null,
  }
}

/**
 * Rows created before the under-18 choice was introduced still carry the stale
 * default the old form wrote ("allowed"), even though nobody ever opted in. They
 * already read as unset on every page, but they are still wrong at the source, and
 * any re-import or direct DB read would re-surface that assumption. This is the
 * one repair that touches only that stale default. Rows that already say
 * "allowed" or "not_allowed" are left alone.
 */
/** Normalises the organiser's supervision choice. A missing or unrecognised
 *  value falls back to 'parent_mandatory' on a new plan, and stays unset on
 *  an edit so renaming a hike cannot change its child-safety rule. The legacy
 *  value is read through it only when nothing clearer was sent. */
export function supervisionValue(value: unknown, legacyPolicy: unknown, allowUnset: boolean): string | null {
  if (value === 'alternative_supervision') return 'alternative_supervision'
  if (value === 'parent_mandatory') return 'parent_mandatory'
  if (legacyPolicy === 'supervised') return 'alternative_supervision'
  if (legacyPolicy === 'parent_accompanying') return 'parent_mandatory'
  if (legacyPolicy === 'not_allowed') return null
  return allowUnset ? null : 'parent_mandatory'
}

export async function resetStaleUnder18Defaults(db: D1Database): Promise<number> {
  const result = await db
    .prepare(`UPDATE trips SET under_18 = 'parent_accompanying', supervision = 'parent_mandatory', updated_at = ? WHERE under_18 = 'allowed'`)
    .bind(now())
    .run()
  return Number(result.meta.changes ?? 0)
}

trips.post('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can plan hikes for now.' }, 403)
  const owner = user.sub
  const raw = await c.req.json<TripInput>().catch(() => ({}) as TripInput)
  const body = cleanTrip(raw)
  if (typeof raw.whatsappUrl === 'string' && raw.whatsappUrl.trim() && !body.whatsappUrl) {
    return c.json({ error: 'Paste the WhatsApp group invite link, e.g. https://chat.whatsapp.com/…' }, 400)
  }
  if (body.minAge !== null && body.maxAge !== null && body.minAge > body.maxAge) return c.json({ error: 'Minimum age cannot be above maximum age.' }, 400)
  if ((body.supervision === 'parent_mandatory' && (raw.under18 === 'supervised' || raw.supervision === 'adults_only')) ||
      (body.supervision === 'alternative_supervision' && raw.under18 === 'parent_accompanying')) {
    return c.json({ error: 'Choose one supervision rule only: parent/guardian mandatory, or alternative supervision with approval.', message: 'The under-18 policy and the supervision setting disagree.' }, 400)
  }
  if (!body.title) return c.json({ error: 'Give your hike a title.' }, 400)
  if (!body.meetAt) return c.json({ error: 'Choose a date and time.' }, 400)
  if (!body.endsAt) return c.json({ error: 'Choose when the hike ends.' }, 400)
  if (body.endsAt && body.endsAt <= body.meetAt) return c.json({ error: 'The hike should end after it starts.' }, 400)
  if (body.trailId) {
    const trail = await db.prepare(`SELECT id FROM trails WHERE id = ?`).bind(body.trailId).first()
    if (!trail) return c.json({ error: 'That trail no longer exists.' }, 400)
  }
  if (body.recurrence !== 'none') {
    if (!body.repeatUntil) return c.json({ error: 'Choose the date of the last event in the series.' }, 400)
    if (body.repeatUntil <= body.meetAt) return c.json({ error: 'The series should end after the first event.' }, 400)
  }
  const dates = occurrences(body.meetAt, body.recurrence, body.repeatUntil)
  const seriesId = dates.length > 1 ? id() : null
  const t = now()
  // A repeating plan keeps the same length, so the finish moves with each event.
  const length = body.endsAt - body.meetAt
  const created = dates.map((meetAt) => ({ id: id(), meetAt, endsAt: meetAt + length }))
  await db.batch(
    created.map((trip) =>
      db
        .prepare(
          `INSERT INTO trips (id, trail_id, organizer_sub, host_sub, lead_sub, title, category, meet_at, ends_at, whatsapp_url, meeting_point, pace, capacity, under_18, supervision, supervision_version, min_age, max_age, approval_required, is_sunrise_hike, required_gear, details, status, timezone, series_id, recurrence, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
        )
        .bind(
          trip.id,
          body.trailId ?? '',
          owner,
          body.hostSub,
        body.leadSub,
          body.title,
          body.category,
          trip.meetAt,
          trip.endsAt,
          body.whatsappUrl,
          body.meetingPoint,
          body.pace,
          body.capacity,
          body.under18,
          body.supervision,
          body.minAge,
          body.maxAge,
          body.approvalRequired,
          body.isSunriseHike,
          body.requiredGear,
          body.details,
          body.timezone,
          seriesId,
          seriesId ? body.recurrence : 'none',
          t,
          t,
        ),
    ),
  )
  // The new hike belongs on the home page now, not a minute from now.
  await purgeHomeCache(c.req.raw)
  const row = await db.prepare(`${TRIP_SELECT} WHERE p.id = ?`).bind(owner, owner, created[0].id).first()
  return privateJson(c, { trip: mapTrip(row as Record<string, unknown>), count: created.length, seriesId }, 201)
})

// Generate historical past hikes - admin only. Registered at the plain action
// path and at the documented /:action/generate-historical-past-hikes pattern.
const generateHistoricalPastHikes: Handler<AppContext> = async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user || !user.sub) return c.json({ error: 'forbidden', message: 'User not authenticated.' }, 403)
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can generate historical past hikes.' }, 403)

  // Everything is copied from the hike the community account already has.
  // Generated rows share the same title, so they must be excluded: otherwise a
  // second run would copy the first run's organiser instead of the community's.
  const source = await db
    .prepare(`SELECT * FROM trips WHERE title = ? AND id NOT LIKE 'historical-past-%' ORDER BY meet_at DESC LIMIT 1`)
    .bind('Wadi Shawkha Dam Hike - RAK')
    .first<Record<string, unknown>>()
  if (!source) {
    return c.json({ error: 'not_found', message: 'The Wadi Shawkha Dam Hike - RAK source hike is missing.' }, 404)
  }

  const trailId = String(source.trail_id ?? '').trim()
  // The placeholder stands in for the trail on each of its dates, so it is named
  // after the trail — never after the source hike, whose own title can differ
  // from the trail it was filed under (and would then drift with every run).
  const trail = trailId ? await db.prepare(`SELECT name FROM trails WHERE id = ?`).bind(trailId).first<{ name: string }>() : null
  const title = trail?.name?.trim() || String(source.title)
  // Past hikes belong to the group profile that organised them, not to the
  // admin who happened to click the generator.
  const organizerSub = String(source.organizer_sub)
  const sourceMeetAt = Number(source.meet_at)
  // Keep the source hike's length and clock time on every generated date.
  const length = Math.max(60 * 60 * 1000, Number(source.ends_at ?? 0) - sourceMeetAt)
  const timeOfDay = ((sourceMeetAt % 86_400_000) + 86_400_000) % 86_400_000
  const timezone = (source.timezone as string | null) ?? null
  const meetAtFor = (day: string) => Date.parse(`${day}T00:00:00Z`) + timeOfDay

  const pad = (n: number) => String(n).padStart(2, '0')
  const dayKey = (ms: number) => {
    const d = new Date(ms)
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  }

  // Which past days already have a hike, so a second run adds nothing.
  const existing = await db
    .prepare(`SELECT meet_at FROM trips WHERE category = 'hike' AND meet_at < ?`)
    .bind(Date.now())
    .all<{ meet_at: number }>()
  const taken = new Set((existing.results ?? []).map((row) => dayKey(Number(row.meet_at))))

  // Rows created before this fix were credited to the signed-in admin. They are
  // not part of `planned` (their days are taken), so correct them here too.
  const corrected = await db
    .prepare(`UPDATE trips SET organizer_sub = ? WHERE id LIKE 'historical-past-%' AND organizer_sub <> ?`)
    .bind(organizerSub, organizerSub)
    .run()
  const correctedRecords = Number(corrected.meta?.changes ?? 0)

  const days: string[] = []
  const addWeekdays = (start: string, end: string, weekDay: number) => {
    const endMs = Date.parse(`${end}T00:00:00Z`)
    for (let ms = Date.parse(`${start}T00:00:00Z`); ms <= endMs; ms += 86_400_000) {
      if (new Date(ms).getUTCDay() === weekDay) days.push(dayKey(ms))
    }
  }
  // Every Friday from 02 Oct 2019 to the end of 2021, then every Sunday since.
  addWeekdays('2019-10-02', '2021-12-31', 5)
  addWeekdays('2022-01-01', dayKey(Date.now()), 0)

  const t = now()
  const planned = days.filter((day) => !taken.has(day))
  const statements = planned.map((day) => {
    const tripId = `historical-past-${day}`
    const meetAt = meetAtFor(day)
    return db
      .prepare(
        `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, whatsapp_url, meeting_point, pace, capacity, details, status, timezone, series_id, recurrence, provenance, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'hike', ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL, 'none', 'generated', ?, ?)`,
      )
      .bind(
        tripId,
        trailId,
        organizerSub,
        title,
        meetAt,
        meetAt + length,
        (source.whatsapp_url as string | null) ?? null,
        (source.meeting_point as string | null) ?? null,
        (source.pace as string | null) ?? 'steady',
        source.capacity === null || source.capacity === undefined ? null : Number(source.capacity),
        `Historical past hike generated from ${title}.`,
        timezone,
        t,
        t,
      )
  })

  let createdCount = 0
  let failedCount = 0
  for (let i = 0; i < statements.length; i += 40) {
    const chunk = statements.slice(i, i + 40)
    try {
      await db.batch(chunk)
      createdCount += chunk.length
    } catch (error) {
      console.error('[historical-past-hikes] Batch insert failed:', error)
      failedCount += chunk.length
    }
  }

  try {
    await purgeHomeCache(c.req.raw)
  } catch {
    // The cache expires on its own.
  }

  return c.json({
    success: true,
    totalQualifying: days.length,
    existingRecordsSkipped: days.length - planned.length,
    newRecordsCreated: createdCount,
    correctedRecords,
    organizerSub,
    failedRecords: failedCount,
    createdDates: planned.slice(0, createdCount),
    sourceTemplate: title,
  })
}

trips.post('/generate-historical-past-hikes', generateHistoricalPastHikes)
trips.post('/:action/generate-historical-past-hikes', generateHistoricalPastHikes)

trips.patch('/:id', async (c) => {
  const db = c.get('db')
  const owner = c.get('user').sub
  const tripId = c.req.param('id')
  const existing = await db.prepare(`SELECT * FROM trips WHERE id = ?`).bind(tripId).first<Record<string, unknown>>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  // Admins can step in and fix a hike, e.g. its maximum number of hikers.
  if (existing.organizer_sub !== owner && !isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'Only the organiser can edit this hike.' }, 403)
  }
  const input = await c.req.json<TripInput>()
  const existingTrailId = String(existing.trail_id ?? '').trim() || null
  const merged = cleanTrip({
    trailId: input.trailId === undefined ? existingTrailId : input.trailId,
    category: input.category === undefined ? ((existing.category as string | null) ?? undefined) : input.category,
    title: input.title ?? (existing.title as string),
    meetAt: input.meetAt ?? Number(existing.meet_at),
    endsAt: input.endsAt !== undefined ? Number(input.endsAt) : (existing.ends_at as number),
    whatsappUrl: input.whatsappUrl === undefined ? (existing.whatsapp_url as string | null) : input.whatsappUrl,
    meetingPoint: input.meetingPoint === undefined ? (existing.meeting_point as string | null) : input.meetingPoint,
    pace: input.pace ?? (existing.pace as string),
    capacity: input.capacity === undefined ? (existing.capacity as number | null) : input.capacity,
    under18: input.under18 === undefined ? (existing.under_18 as string | null) : input.under18,
    supervision: input.supervision === undefined ? (existing.supervision as string | null) : input.supervision,
    minAge: input.minAge === undefined ? (existing.min_age as number | null) : input.minAge,
    maxAge: input.maxAge === undefined ? (existing.max_age as number | null) : input.maxAge,
    approvalRequired: input.approvalRequired === undefined ? Boolean(existing.approval_required) : input.approvalRequired,
    isSunriseHike: input.isSunriseHike === undefined ? Boolean(existing.is_sunrise_hike) : input.isSunriseHike,
    requiredGear: input.requiredGear === undefined ? parseGear(existing.required_gear) : input.requiredGear,
    details: input.details === undefined ? (existing.details as string | null) : input.details,
    timezone: input.timezone === undefined ? (existing.timezone as string | null) : input.timezone,
    hostSub: input.hostSub === undefined ? ((existing.host_sub as string | null) ?? undefined) : input.hostSub,
    leadSub: input.leadSub === undefined ? ((existing.lead_sub as string | null) ?? undefined) : input.leadSub,
  }, { allowUnset: true })
  if (merged.minAge !== null && merged.maxAge !== null && merged.minAge > merged.maxAge) return c.json({ error: 'Minimum age cannot be above maximum age.' }, 400)
  // The supervision rule and the legacy under-18 value must not disagree.
  if ((merged.supervision === 'parent_mandatory' && merged.under18 === 'supervised') ||
      (merged.supervision === 'alternative_supervision' && merged.under18 === 'parent_accompanying')) {
    return c.json({ error: 'Choose one supervision rule only: parent/guardian mandatory, or alternative supervision with approval.', message: 'The under-18 policy and the supervision setting disagree.' }, 400)
  }
  const supervisionChanged =
    (merged.supervision ?? null) !== ((existing.supervision as string | null) ?? null) ||
    (merged.under18 ?? null) !== ((existing.under_18 as string | null) ?? null)
  const nextSupervisionVersion = supervisionChanged
    ? Number(existing.supervision_version ?? 0) + 1
    : Number(existing.supervision_version ?? 0)
  const scheduleChanged =
    merged.meetAt !== Number(existing.meet_at) || merged.endsAt !== Number(existing.ends_at ?? 0)
  const materialChanged =
    supervisionChanged || scheduleChanged || merged.trailId !== existingTrailId
  if (materialChanged) {
    // A new date, trail or supervision rule must not inherit consents signed
    // for the old arrangement: the approved record is revoked and specific
    // consents are withdrawn until re-done for this hike as changed.
    const revokedAlt = await db.prepare(`SELECT id FROM junior_alternative_supervision WHERE trip_id = ? AND status = 'approved'`).bind(tripId).first<{ id: string }>()
    if (revokedAlt) {
      await db.prepare(`UPDATE junior_alternative_supervision SET status = 'revoked', updated_at = ? WHERE trip_id = ? AND status = 'approved'`).bind(now(), tripId).run()
      await db.prepare(`UPDATE junior_alternative_consents SET withdrawn_at = ? WHERE trip_id = ? AND withdrawn_at IS NULL`).bind(now(), tripId).run()
      await recordAudit(db, {
        actor: c.get('user'),
        action: 'junior.alternative_revoked',
        targetType: 'trip', targetId: tripId, targetLabel: String(existing.title ?? ''),
        details: { reason: 'material_change' },
      })
    }
  }
  if (!merged.title || !merged.meetAt || !merged.endsAt) return c.json({ error: 'Title, date, and end time are required.' }, 400)
  if (merged.endsAt && merged.endsAt <= merged.meetAt) return c.json({ error: 'The hike should end after it starts.' }, 400)
  // Only check the trail exists when the organiser linked one and changed it.
  // Removing the trail, or editing another field on a hike whose old trail was
  // deleted, must not block the save.
  if (merged.trailId && merged.trailId !== existingTrailId) {
    const trailExists = await db.prepare(`SELECT id FROM trails WHERE id = ?`).bind(merged.trailId).first()
    if (!trailExists) return c.json({ error: 'That trail no longer exists.' }, 400)
  }
  if (typeof input.whatsappUrl === 'string' && input.whatsappUrl.trim() && !merged.whatsappUrl) {
    return c.json({ error: 'Paste the WhatsApp group invite link, e.g. https://chat.whatsapp.com/…' }, 400)
  }
  // Moving a hike starts a fresh safety cycle (scheduleChanged above): an old safe check-in, overdue alert or completed marker must not cover the new date.
  await db
    .prepare(`UPDATE trips SET trail_id = ?, title = ?, category = ?, meet_at = ?, ends_at = ?, whatsapp_url = ?, meeting_point = ?, pace = ?, capacity = ?, under_18 = ?, supervision = ?, supervision_version = ?, min_age = ?, max_age = ?, approval_required = ?, is_sunrise_hike = ?, required_gear = ?, details = ?, timezone = ?, host_sub = ?, lead_sub = ?, safe_at = ?, overdue_alerted_at = ?, completed_at = ?, updated_at = ? WHERE id = ?`)
    .bind(merged.trailId ?? '', merged.title, merged.category, merged.meetAt, merged.endsAt, merged.whatsappUrl, merged.meetingPoint, merged.pace, merged.capacity, merged.under18, merged.supervision, nextSupervisionVersion, merged.minAge, merged.maxAge, merged.approvalRequired, merged.isSunriseHike, merged.requiredGear, merged.details, merged.timezone, merged.hostSub, merged.leadSub, scheduleChanged ? null : (existing.safe_at ?? null), scheduleChanged ? null : (existing.overdue_alerted_at ?? null), scheduleChanged ? null : (existing.completed_at ?? null), now(), tripId)
    .run()
  // Turning approval off must not strand the people who already asked: answer
  // each of them now, and tell them, so no request waits on a prompt that will
  // never come.
  if (Boolean(existing.approval_required) && !merged.approvalRequired) {
    const decided = await resolvePendingRequests(db, tripId, capacityOf(merged.capacity))
    for (const entry of decided) {
      notifyLater(c, notifyJoinDecision(c.env, db, { tripId, hikerSub: entry.hikerSub, status: entry.status }))
    }
  }
  // A changed title, date or category changes what the home page lists.
  await purgeHomeCache(c.req.raw)
  // Everyone going is told what the organiser moved. Only the things a hiker
  // plans around count: capacity, pace and category do not change what they do.
  const changes: TripChangeLine[] = []
  if (merged.meetAt !== Number(existing.meet_at) || merged.endsAt !== Number(existing.ends_at ?? 0)) {
    changes.push({ label: 'New date and time', value: whenPhrase(merged.meetAt, merged.timezone) })
  }
  if ((merged.meetingPoint ?? '') !== ((existing.meeting_point as string | null) ?? '')) {
    changes.push({ label: 'New meeting point', value: merged.meetingPoint ?? 'not set — check the hike page' })
  }
  if (merged.title !== existing.title) {
    changes.push({ label: 'New title', value: merged.title })
  }
  if (merged.trailId !== existingTrailId) {
    changes.push({ label: 'New trail', value: merged.trailId ? 'the organiser changed the trail — open the hike to see it' : 'the organiser removed the trail link' })
  }
  if ((merged.details ?? '') !== ((existing.details as string | null) ?? '')) {
    changes.push({ label: 'Hike details updated', value: 'the organiser edited the notes — open the hike to read them' })
  }
  // Audit every stored field that changed. `changes` above is the narrower
  // list hikers are notified about; capacity, gear and policy edits still
  // belong in the audit trail even though they do not change the plan.
  const editedFields: string[] = []
  if (merged.trailId !== existingTrailId) editedFields.push('trailId')
  if (merged.title !== existing.title) editedFields.push('title')
  if (merged.category !== existing.category) editedFields.push('category')
  if (merged.meetAt !== Number(existing.meet_at)) editedFields.push('meetAt')
  if (merged.endsAt !== Number(existing.ends_at ?? 0)) editedFields.push('endsAt')
  if ((merged.whatsappUrl ?? '') !== ((existing.whatsapp_url as string | null) ?? '')) editedFields.push('whatsappUrl')
  if ((merged.meetingPoint ?? '') !== ((existing.meeting_point as string | null) ?? '')) editedFields.push('meetingPoint')
  if (merged.pace !== existing.pace) editedFields.push('pace')
  if ((merged.capacity ?? null) !== ((existing.capacity as number | null) ?? null)) editedFields.push('capacity')
  if ((merged.under18 ?? null) !== ((existing.under_18 as string | null) ?? null)) editedFields.push('under18')
  if ((merged.supervision ?? null) !== ((existing.supervision as string | null) ?? null)) editedFields.push('supervision')
  if (Boolean(merged.approvalRequired) !== Boolean(existing.approval_required)) editedFields.push('approvalRequired')
  const mergedGear = [...merged.requiredGear].sort().join('\u0000')
  const existingGear = [...parseGear(existing.required_gear)].sort().join('\u0000')
  if (mergedGear !== existingGear) editedFields.push('requiredGear')
  if ((merged.details ?? '') !== ((existing.details as string | null) ?? '')) editedFields.push('details')
  if ((merged.timezone ?? '') !== ((existing.timezone as string | null) ?? '')) editedFields.push('timezone')
  if (editedFields.length) {
    await recordAudit(db, {
      actor: c.get('user'),
      action: 'trip.edit',
      targetType: 'trip',
      targetId: tripId,
      targetLabel: String(existing.title ?? ''),
      details: {
        fields: editedFields,
        changes: changes,
        previousTitle: existing.title,
        newTitle: merged.title,
      },
    })
    notifyLater(c, broadcastTripChanged(c.env, db, { tripId, changes }))
  } else {
    notifyLater(c, broadcastTripChanged(c.env, db, { tripId, changes }))
  }
  if (materialChanged || changes.length) {
    // Parents/guardians of Junior Hikers on this hike are told of a material change too;
    // an alternative consent signed for the old plan no longer applies.
    notifyLater(c, (async () => {
      const juniors = (await db.prepare(`SELECT h.sub FROM hikers h JOIN rsvps r ON r.hiker_sub = h.sub WHERE r.trip_id = ? AND h.parent_sub IS NOT NULL`).bind(tripId).all<{ sub: string }>()).results ?? []
      for (const { sub } of juniors) {
        const junior = await loadFreshJunior(db, sub)
        if (!junior || !isUnder18(junior.date_of_birth) || !junior.parent_sub) continue
        await createNotification(db, {
          recipientSub: junior.parent_sub, recipientRole: 'member', type: 'junior_trip_changed',
          title: 'Junior Hiker hike changed',
          body: `${juniorDisplayName(junior)} is on "${String(merged.title ?? existing.title ?? '')}", which was materially changed. Please check the supervision arrangement for ${juniorDisplayName(junior)} still applies.`,
          link: `/schedule/${encodeURIComponent(tripId)}`,
        })
      }
    })())
  }
  const row = await db.prepare(`${TRIP_SELECT} WHERE p.id = ?`).bind(owner, owner, tripId).first()
  return privateJson(c, { trip: mapTrip(row as Record<string, unknown>) })
})

/**
 * Mark a hike completed, or reopen it. Only the organiser or an admin. A hike
 * cannot be completed before its scheduled end has passed, and completing
 * never happens on its own just because time passed. Reopening clears only
 * the completed marker: attendance rows are kept, so nobody's mark is lost,
 * and the button simply hides again until the hike is completed once more.
 */
trips.post('/:id/complete', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const body = await c.req.json<{ completed?: boolean }>().catch(() => ({}) as { completed?: boolean })
  const trip = await db
    .prepare(`SELECT id, organizer_sub, title, status, meet_at, ends_at, completed_at FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; organizer_sub: string; title: string; status: string; meet_at: number; ends_at: number | null; completed_at: number | null }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.organizer_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or an admin can mark this hike completed.' }, 403)
  }
  if (trip.status !== 'open') return c.json({ error: 'closed', message: 'This hike is no longer active.' }, 409)
  const at = now()
  const completed = body.completed !== false
  if (completed) {
    const endAt = await attendanceEndAt(db, tripId, Number(trip.meet_at), trip.ends_at == null ? null : Number(trip.ends_at))
    if (endAt > at) return c.json({ error: 'This hike has not finished yet.' }, 409)
  }
  await db
    .prepare(`UPDATE trips SET completed_at = ?, updated_at = ? WHERE id = ?`)
    .bind(completed ? (trip.completed_at == null ? at : Number(trip.completed_at)) : null, at, tripId)
    .run()
  await recordAudit(db, {
    actor: user,
    action: completed ? 'trip.completed' : 'trip.reopened',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
  })
  await purgeHomeCache(c.req.raw)
  return privateJson(c, { ok: true, completedAt: completed ? (trip.completed_at == null ? at : Number(trip.completed_at)) : null })
})

/**
 * A hiker asks to be credited for a past group hike. The request stays pending
 * until the master admin accepts it; only then does the ascent reach their
 * profile, because accepting is what writes the logbook entry.
 *
 * This is the credit route, separate from the "I Was on This Hike" mark, and it
 * is deliberately not gated on the hike being completed: imported past hikes
 * are never completed, so a gate would leave them with no way to be credited.
 */
trips.post('/:id/claim', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const tripId = c.req.param('id')
  const trip = await db
    .prepare(`SELECT id, title, organizer_sub, meet_at, status, under_18, supervision, min_age, max_age FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; title: string; organizer_sub: string; meet_at: number; status: string; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (Number(trip.meet_at) >= now()) return c.json({ error: 'This hike has not happened yet.' }, 400)
  if (trip.organizer_sub === viewer) return c.json({ error: 'You organised this hike, so it is already yours.' }, 400)
  if (trip.status !== 'open') return c.json({ error: 'This hike was cancelled.' }, 409)
  const recordBlock = await juniorRecordBlock(db, viewer, trip)
  if (recordBlock) {
    return c.json({ error: recordBlock.error, message: recordBlock.message }, recordBlock.status as 403)
  }

  const logged = await db
    .prepare(`SELECT 1 AS ok FROM logs WHERE trip_id = ? AND hiker_sub = ? LIMIT 1`)
    .bind(tripId, viewer)
    .first<{ ok: number }>()
  if (logged) return c.json({ error: 'This hike is already on your profile.' }, 409)

  // Migrate any pending hike_credit requests for this trip/hiker to attendance_verification,
  // but only when no active attendance_verification row already exists for the same trip/hiker.
  await db.prepare(`
    UPDATE ascent_claims SET request_type = 'attendance_verification'
    WHERE request_type = 'hike_credit' AND trip_id = ? AND hiker_sub = ? AND status = 'pending'
      AND NOT EXISTS (
        SELECT 1 FROM ascent_claims AS o
        WHERE o.trip_id = ascent_claims.trip_id
          AND o.hiker_sub = ascent_claims.hiker_sub
          AND o.request_type = 'attendance_verification'
          AND o.status IN ('pending', 'accepted', 'approved')
      )
  `)
    .bind(tripId, viewer)
    .run()

  const existing = await db
    .prepare(
      `SELECT status FROM ascent_claims
       WHERE trip_id = ? AND hiker_sub = ? AND request_type IN ('hike_credit', 'attendance_verification')
         AND status IN ('pending', 'accepted', 'approved')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(tripId, viewer)
    .first<{ status: string }>()
  if (existing) {
    return c.json(
      {
        error:
          existing.status === 'accepted' || existing.status === 'approved'
            ? 'The admin already accepted this hike.'
            : 'Your request is already waiting.',
      },
      409,
    )
  }

  const at = now()
  await db
    .prepare(
      `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
       VALUES (?, ?, ?, 'attendance_verification', 'pending', NULL, ?, NULL, NULL)
       ON CONFLICT(trip_id, hiker_sub, request_type) WHERE status IN ('pending', 'accepted', 'approved')
       DO UPDATE SET status = 'pending', note = NULL, created_at = excluded.created_at, reviewed_at = NULL, reviewed_by = NULL`,
    )
    .bind(id(), tripId, viewer, at)
    .run()
  const claim = await db
    .prepare(
      `SELECT id FROM ascent_claims
       WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification' AND status = 'pending'
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(tripId, viewer)
    .first<{ id: string }>()
  const hiker = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(viewer).first<{ name: string }>()
  if (claim) {
    await upsertRequestNotification(db, {
      requestType: 'attendance_verification',
      requestId: claim.id,
      type: 'attendance_verification_request',
      title: 'New attendance verification request',
      body: `${hiker?.name ?? 'A member'} asked to verify attendance for "${trip.title}".`,
      status: 'pending',
      createdAt: at,
    })
  }
  return privateJson(c, { ok: true, status: 'pending' as AscentClaimStatus })
})

async function refreshMemberAwards(db: D1Database, sub: string, reviewer: string, at: number) {
  try {
    await syncMemberHall(db, sub, reviewer)
  } catch (error) {
    console.error('[trips] Hall refresh after self-confirmed attendance failed', error)
  }
  try {
    await recalculatePassportAwards(db, sub, 'Attendance self-confirmed', at)
  } catch (error) {
    console.error('[trips] Passport refresh after self-confirmed attendance failed', error)
  }
}

/**
 * "I Was on This Hike": any signed-in member confirms their own participation
 * on a hike that has moved into Past Hikes (meet_at has passed). It writes the
 * same hike_attendance row used by the organiser and admin attendance controls.
 * One row per member per hike, so a second tap keeps the first time. The
 * past-hike test matches the Past Hikes list (meet_at has passed), and no
 * RSVP, registration, attendance or membership rule limits it. Joining never
 * marks it, and marking it never changes an RSVP or an admin record.
 */
trips.post('/:id/attendance', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const viewer = user.sub
  const tripId = c.req.param('id')
  const trip = await db
    .prepare(`SELECT id, title, meet_at, organizer_sub, under_18, supervision, min_age, max_age, status, completed_at FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; title: string; meet_at: number; organizer_sub: string; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null; status: string; completed_at: number | null }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (Number(trip.meet_at) >= now()) return c.json({ error: 'This hike has not happened yet.' }, 409)

  // If already verified (leader or admin), report as attended.
  const existingAttendance = await db
    .prepare(`SELECT 1 AS ok FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, viewer)
    .first<{ ok: number }>()
  if (existingAttendance) {
    // A past hike that was never marked completed only counts through an
    // accepted attendance_verification row. A direct self-confirmation from an
    // admin or the organiser made before this fix has none, so repair it here.
    if (trip.completed_at == null && (trip.organizer_sub === viewer || isAdminUser(c.env, user))) {
      const repairReviewer = user.email?.trim().toLowerCase() || viewer
      const repairAt = now()
      const repairResult = await db
        .prepare(
          `INSERT OR IGNORE INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
           VALUES (?, ?, ?, 'attendance_verification', 'accepted', 'Self-confirmed attendance', ?, ?, ?)`,
        )
        .bind(id(), tripId, viewer, repairAt, repairAt, repairReviewer)
        .run()
      if (Number(repairResult.meta.changes ?? 0) === 1) {
        await refreshMemberAwards(db, viewer, repairReviewer, repairAt)
      }
    }
    return privateJson(c, { ok: true, myAttendance: true, verificationStatus: 'approved' as const })
  }

  // Admins, Master Admins and the hike organiser confirm themselves directly.
  // Regular members still go through admin verification below.
  const isOrganizer = trip.organizer_sub === viewer
  const canSelfConfirmDirectly = isOrganizer || isAdminUser(c.env, user)
  if (canSelfConfirmDirectly) {
    const recordBlock = await juniorRecordBlock(db, viewer, trip)
    if (recordBlock) {
      return c.json({ error: recordBlock.error, message: recordBlock.message }, recordBlock.status as 403)
    }
    const at = now()
    const reviewer = user.email?.trim().toLowerCase() || viewer
    // Any old pending request for this privileged member is settled now.
    const pendingRequests = await db
      .prepare(
        `SELECT id FROM ascent_claims
         WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification' AND status = 'pending'`,
      )
      .bind(tripId, viewer)
      .all<{ id: string }>()
    if ((pendingRequests.results ?? []).length) {
      await db
        .prepare(
          `UPDATE ascent_claims SET status = 'accepted', note = ?, reviewed_at = ?, reviewed_by = ?
           WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification' AND status = 'pending'`,
        )
        .bind('Self-confirmed attendance', at, reviewer, tripId, viewer)
        .run()
      for (const row of pendingRequests.results ?? []) {
        await upsertRequestNotification(db, {
          requestType: 'attendance_verification',
          requestId: row.id,
          type: 'attendance_verification_request',
          status: 'approved',
          title: 'Attendance verification approved',
          body: `"${trip.title}" attendance was self-confirmed by ${reviewer}.`,
        })
      }
    }
    await db
      .prepare(`INSERT OR IGNORE INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`)
      .bind(id(), tripId, viewer, at)
      .run()
    // A past hike that was never marked completed counts only through an
    // accepted attendance_verification row (see approvedAttendanceTripSql).
    // Without it the direct self-confirmation stays out of the hike count.
    if (trip.completed_at == null) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
           VALUES (?, ?, ?, 'attendance_verification', 'accepted', 'Self-confirmed attendance', ?, ?, ?)`,
        )
        .bind(id(), tripId, viewer, at, at, reviewer)
        .run()
    }
    const existingStatus = await db
      .prepare(`SELECT status, note, source FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(tripId, viewer)
      .first<{ status: string; note: string | null; source: string | null }>()
    const leaderPresent = isCountingMark(existingStatus) && !isAdminVerifiedMark(existingStatus)
    if (!leaderPresent) {
      await db
        .prepare(
          `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
           VALUES (?, ?, 'present', ?, ?, ?, ?, 'self_confirmed')
           ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET status = 'present', note = excluded.note,
             recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at,
             updated_at = excluded.updated_at, source = 'self_confirmed'`,
        )
        .bind(tripId, viewer, 'Self-confirmed attendance', reviewer, at, at)
        .run()
    }
    await refreshMemberAwards(db, viewer, reviewer, at)
    await recordAudit(db, {
      actor: user as never,
      action: 'trip.attendance_self_confirmed',
      targetType: 'trip',
      targetId: tripId,
      targetLabel: trip.title,
      details: { hikerSub: viewer, role: isOrganizer ? 'organizer' : 'admin' },
    })
    return privateJson(c, { ok: true, myAttendance: true, verificationStatus: 'approved' as const })
  }

  // Check for an active verification request. Rejected and revoked rows stay
  // as history, so a resubmission adds a new pending row beside them.
  const existingRequest = await db
    .prepare(
      `SELECT id, status FROM ascent_claims
       WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification'
         AND status IN ('pending', 'accepted', 'approved')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(tripId, viewer)
    .first<{ id: string; status: string }>()
  if (existingRequest) {
    if (existingRequest.status === 'pending') {
      return privateJson(c, { ok: true, myAttendance: false, verificationStatus: 'pending' as const })
    }
    return privateJson(c, { ok: true, myAttendance: true, verificationStatus: 'approved' as const })
  }

  // Junior record block check.
  const recordBlock = await juniorRecordBlock(db, viewer, trip)
  if (recordBlock) {
    return c.json({ error: recordBlock.error, message: recordBlock.message }, recordBlock.status as 403)
  }

  const at = now()
  const requestId = id()
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
       VALUES (?, ?, ?, 'attendance_verification', 'pending', NULL, ?, NULL, NULL)`,
    )
    .bind(requestId, tripId, viewer, at)
    .run()
  if (Number(inserted.meta.changes ?? 0) !== 1) {
    return privateJson(c, { ok: true, myAttendance: false, verificationStatus: 'pending' as const })
  }
  const hiker = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(viewer).first<{ name: string }>()
  await upsertRequestNotification(db, {
    requestType: 'attendance_verification',
    requestId,
    type: 'attendance_verification_request',
    title: 'New attendance verification request',
    body: `${hiker?.name ?? 'A member'} asked to verify attendance for a hike.`,
    status: 'pending',
    createdAt: at,
  })
  notifyLater(
    c,
    notifyAdminsAttendanceRequest(c.env, db, {
      requestId,
      tripId,
      hikerSub: viewer,
      origin: c.env.APP_ORIGIN,
    }),
  )
  return privateJson(c, { ok: true, myAttendance: false, verificationStatus: 'pending' as const })
})


/**
 * Cancel your own "I Was on This Hike" confirmation. The hiker is always the
 * signed-in viewer, so no request can remove another member's mark. Only the
 * viewer's hike_attendance row is deleted; RSVPs, the hike and every other
 * attendance record stay untouched. The same past-hike rule as confirming
 * applies, and cancelling again is harmless.
 *
 * A hike leader's verified present or late mark is kept. That verified record
 * is the source of truth for the leader dashboard, Passport and attendance
 * counts, so the hiker cannot remove it from this self-service button.
 */
trips.delete('/:id/attendance', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const tripId = c.req.param('id')
  const trip = await db
    .prepare(`SELECT id, meet_at FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; meet_at: number }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (Number(trip.meet_at) >= now()) return c.json({ error: 'This hike has not happened yet.' }, 409)
  // Verified attendance (leader or admin) cannot be cancelled by the member.
  const verified = await db
    .prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, viewer)
    .first<{ status: string }>()
  if (verified && (verified.status === 'present' || verified.status === 'late')) {
    return c.json(
      {
        error: 'leader_verified',
        message: 'Your attendance was confirmed by the hike leader and cannot be cancelled here.',
      },
      409,
    )
  }
  // Cancel pending verification request and its shared admin notification.
  await db
    .prepare(
      `DELETE FROM notifications
       WHERE request_type = 'attendance_verification'
         AND request_id IN (
           SELECT id FROM ascent_claims
           WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification' AND status = 'pending'
         )`,
    )
    .bind(tripId, viewer)
    .run()
  await db
    .prepare(`DELETE FROM ascent_claims WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification' AND status = 'pending'`)
    .bind(tripId, viewer)
    .run()
  // Remove self-service attendance mark (but not leader-verified).
  await db
    .prepare(`DELETE FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, viewer)
    .run()
  return privateJson(c, { ok: true, myAttendance: false })
})


export type AttendanceVerificationDecision =
  | { ok: true; status: 'accepted' | 'rejected'; reviewedAt: number; reviewedBy: string }
  | { ok: false; httpStatus: number; error: string; message?: string }

/**
 * Admin or Master Admin decides a member's "I Was on This Hike" verification
 * request. On approval, writes the verified attendance to hike_attendance and
 * trip_attendance_status (present), so the hike counts toward Passport and
 * badges according to existing rules. Leader-verified records are never
 * overwritten.
 */
export async function decideAttendanceVerification(
  db: D1Database,
  env: Env,
  user: { sub: string; email?: string | null },
  tripId: string,
  targetSub: string,
  decision: 'accepted' | 'rejected',
  reason?: string | null,
): Promise<AttendanceVerificationDecision> {
  const trip = await db
    .prepare(`SELECT id, title, under_18, supervision, min_age, max_age FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; title: string; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null }>()
  if (!trip) return { ok: false, httpStatus: 404, error: 'Not found.' }
  // Prefer the existing attendance_verification row when a legacy pending
  // hike_credit row collides with it. Rewriting the legacy row's request_type
  // would violate the active-request unique index.
  let request = await db
    .prepare(
      `SELECT id, status, request_type FROM ascent_claims
       WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification'
         AND status IN ('pending', 'accepted', 'approved')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(tripId, targetSub)
    .first<{ id: string; status: string; request_type: string }>()
  if (!request) {
    request = await db
      .prepare(
        `SELECT id, status, request_type FROM ascent_claims
         WHERE trip_id = ? AND hiker_sub = ? AND request_type IN ('hike_credit', 'attendance_verification')
         ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 1`,
      )
      .bind(tripId, targetSub)
      .first<{ id: string; status: string; request_type: string }>()
  }
  if (!request) return { ok: false, httpStatus: 404, error: 'That hiker has not requested this hike.' }
  if (request.status !== 'pending') {
    const pastStatus =
      request.status === 'accepted' || request.status === 'approved'
        ? 'approved'
        : request.status === 'revoked'
          ? 'revoked'
          : 'rejected'
    return {
      ok: false,
      httpStatus: 409,
      error: 'already_reviewed',
      message: `This request was already ${pastStatus}.`,
    }
  }
  const trimmedReason = typeof reason === 'string' ? reason.trim().slice(0, 500) || null : null
  if (decision === 'accepted') {
    const recordBlock = await juniorRecordBlock(db, targetSub, trip)
    if (recordBlock) {
      return { ok: false, httpStatus: recordBlock.status as number, error: recordBlock.error, message: recordBlock.message }
    }
  }

  const at = now()
  const reviewer = user.email?.trim().toLowerCase() || user.sub
  const changed =
    request.request_type === 'attendance_verification'
      ? await db
          .prepare(`UPDATE ascent_claims SET status = ?, note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND request_type = 'attendance_verification' AND status = 'pending'`)
          .bind(decision, decision === 'rejected' ? trimmedReason : null, at, reviewer, request.id)
          .run()
      : await db
          .prepare(`UPDATE ascent_claims SET request_type = 'attendance_verification', status = ?, note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND request_type = 'hike_credit' AND status = 'pending'`)
          .bind(decision, decision === 'rejected' ? trimmedReason : null, at, reviewer, request.id)
          .run()
  if (Number(changed.meta.changes ?? 0) !== 1) {
    return { ok: false, httpStatus: 409, error: 'already_reviewed', message: 'Another Admin already reviewed this request.' }
  }

  if (decision === 'accepted') {
    // Write verified attendance to hike_attendance (INSERT OR IGNORE to prevent duplicates)
    await db
      .prepare(`INSERT OR IGNORE INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`)
      .bind(id(), tripId, targetSub, at)
      .run()
    // Write the present mark as admin-verified, but NEVER overwrite a
    // leader-verified Present or Late. A non-attendance mark (for example Not
    // arrived from an earlier correction) is replaced by the admin approval.
    const existingStatus = await db
      .prepare(`SELECT status, note, source FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(tripId, targetSub)
      .first<{ status: string; note: string | null; source: string | null }>()
    const leaderPresent = isCountingMark(existingStatus) && !isAdminVerifiedMark(existingStatus)
    if (!leaderPresent) {
      await db
        .prepare(
          `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
           VALUES (?, ?, 'present', ?, ?, ?, ?, 'attendance_verification')
           ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET status = 'present', note = excluded.note,
             recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at,
             updated_at = excluded.updated_at, source = 'attendance_verification'`,
        )
        .bind(tripId, targetSub, 'Admin-verified attendance', reviewer, at, at)
        .run()
    }
    // Approval is a verified attendance change, so refresh Hall recognitions
    // and Passport awards the same way as a leader mark or a correction. This
    // runs after the request and attendance are saved, so a derived-award
    // failure must not turn the saved approval into a 500 error.
    try {
      await syncMemberHall(db, targetSub, reviewer)
    } catch (error) {
      console.error('[trips] Hall refresh after attendance approval failed', error)
    }
    try {
      await recalculatePassportAwards(db, targetSub, 'Attendance verification approved', at)
    } catch (error) {
      console.error('[trips] Passport refresh after attendance approval failed', error)
    }
  }

  const approved = decision === 'accepted'
  const reasonSuffix = trimmedReason ? ` Reason: ${trimmedReason}` : ''
  await upsertRequestNotification(db, {
    requestType: 'attendance_verification',
    requestId: request.id,
    type: 'attendance_verification_request',
    status: approved ? 'approved' : 'rejected',
    title: approved ? 'Attendance verification approved' : 'Attendance verification rejected',
    body: `"${trip.title}" attendance was ${approved ? 'approved' : 'rejected'} by ${reviewer}.${approved ? '' : reasonSuffix}`,
  })
  await createNotification(db, {
    recipientSub: targetSub,
    recipientRole: 'member',
    type: approved ? 'attendance_verified' : 'attendance_rejected',
    title: approved ? 'Attendance verified' : 'Attendance not verified',
    body: approved
      ? `Your attendance for "${trip.title}" has been verified.`
      : `Your attendance request for "${trip.title}" was not approved.${reasonSuffix}`,
    link: `/schedule/${encodeURIComponent(tripId)}`,
  })
  try {
    await notifyMemberAttendanceDecision(env, db, {
      tripId,
      hikerSub: targetSub,
      approved,
      reason: trimmedReason,
      origin: env.APP_ORIGIN,
    })
  } catch (error) {
    console.error('[trips] attendance decision email failed', error)
  }
  await recordAudit(db, {
    actor: user as never,
    action: approved ? 'trip.attendance_verified' : 'trip.attendance_rejected',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { hikerSub: targetSub, reviewer, ...(trimmedReason ? { reason: trimmedReason } : {}) },
  })
  return { ok: true, status: decision, reviewedAt: at, reviewedBy: reviewer }
}

export type AttendanceVerificationChange =
  | { action: 'revoke'; reason: string }
  | { action: 'correct'; reason: string; status: string }

export type AttendanceVerificationChangeResult =
  | {
      ok: true
      status: 'revoked' | 'corrected'
      reviewedAt: number
      reviewedBy: string
      attendance: 'removed' | 'kept_leader_verified' | 'corrected'
      badgesRevoked: string[]
      hallAwardsRevoked: string[]
    }
  | { ok: false; httpStatus: number; error: string; message?: string }

const VERIFICATION_ATTENDANCE_STATUSES = ['present', 'late', 'not_arrived', 'withdrawn'] as const

/** True when the current attendance mark came from an admin attendance verification. */
function isAdminVerifiedMark(row: { note: string | null; source: string | null } | null | undefined): boolean {
  if (!row) return false
  if (row.source === 'attendance_verification') return true
  return !row.source && row.note === 'Admin-verified attendance'
}

function isCountingMark(row: { status: string } | null | undefined): boolean {
  return Boolean(row && (row.status === 'present' || row.status === 'late'))
}

/**
 * Admin or Master Admin revokes or corrects an approved "I Was on This Hike"
 * verification. A reason is required and saved with the audit entry. Revoking
 * removes the admin-verified attendance mark unless a hike leader recorded it.
 * Correcting sets the chosen attendance status. Passport awards and Hall of
 * Fame recognitions are recalculated from the corrected records.
 */
export async function changeAttendanceVerification(
  db: D1Database,
  _env: Env,
  user: { sub: string; email?: string | null },
  requestId: string,
  input: AttendanceVerificationChange,
): Promise<AttendanceVerificationChangeResult> {
  const reason = input.reason.trim().slice(0, 500)
  if (!reason) {
    return { ok: false, httpStatus: 400, error: 'reason_required', message: 'Give a short reason for this change.' }
  }
  if (input.action === 'correct' && !(VERIFICATION_ATTENDANCE_STATUSES as readonly string[]).includes(input.status)) {
    return {
      ok: false,
      httpStatus: 400,
      error: 'invalid_status',
      message: 'Choose Present, Late, Not arrived or Withdrawn.',
    }
  }
  const request = await db
    .prepare(`SELECT id, trip_id, hiker_sub, status FROM ascent_claims WHERE id = ? AND request_type IN ('hike_credit', 'attendance_verification')`)
    .bind(requestId)
    .first<{ id: string; trip_id: string; hiker_sub: string; status: string }>()
  if (!request) {
    return { ok: false, httpStatus: 404, error: 'not_found', message: 'That request was not found.' }
  }
  if (request.status !== 'accepted' && request.status !== 'approved') {
    return {
      ok: false,
      httpStatus: 409,
      error: 'not_approved',
      message: 'Only an approved attendance verification can be revoked or corrected.',
    }
  }
  const trip = await db
    .prepare(`SELECT id, title FROM trips WHERE id = ?`)
    .bind(request.trip_id)
    .first<{ id: string; title: string }>()
  if (!trip) return { ok: false, httpStatus: 404, error: 'Not found.' }

  const at = now()
  const reviewer = user.email?.trim().toLowerCase() || user.sub
  const targetStatus = input.action === 'correct' ? (input.status as (typeof VERIFICATION_ATTENDANCE_STATUSES)[number]) : null
  const mark = await db
    .prepare(`SELECT status, note, source FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(request.trip_id, request.hiker_sub)
    .first<{ status: string; note: string | null; source: string | null }>()
  const adminMark = isAdminVerifiedMark(mark)
  const leaderVerified = Boolean(mark && isCountingMark(mark) && !adminMark)
  if (input.action === 'correct' && leaderVerified) {
    return {
      ok: false,
      httpStatus: 409,
      error: 'leader_verified',
      message: 'The hike leader recorded this attendance mark. Change it with the leader attendance controls.',
    }
  }

  const nextClaimStatus = input.action === 'revoke' || targetStatus === 'not_arrived' || targetStatus === 'withdrawn'
    ? 'revoked'
    : 'accepted'
  const changed = await db
    .prepare(
      `UPDATE ascent_claims SET request_type = 'attendance_verification', status = ?, note = ?, reviewed_at = ?, reviewed_by = ?
       WHERE id = ? AND request_type IN ('hike_credit', 'attendance_verification') AND status IN ('accepted', 'approved')`,
    )
    .bind(nextClaimStatus, reason, at, reviewer, request.id)
    .run()
  if (Number(changed.meta.changes ?? 0) !== 1) {
    return { ok: false, httpStatus: 409, error: 'already_reviewed', message: 'Another Admin changed this request.' }
  }

  let outcome: 'removed' | 'kept_leader_verified' | 'corrected' = 'corrected'
  if (input.action === 'revoke') {
    if (adminMark && isCountingMark(mark)) {
      await db
        .prepare(
          `DELETE FROM trip_attendance_status
           WHERE trip_id = ? AND hiker_sub = ?
             AND (source = 'attendance_verification' OR (source IS NULL AND note = 'Admin-verified attendance'))`,
        )
        .bind(request.trip_id, request.hiker_sub)
        .run()
      await db
        .prepare(`DELETE FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`)
        .bind(request.trip_id, request.hiker_sub)
        .run()
      await db
        .prepare(
          `INSERT INTO trip_attendance_changes (id, trip_id, hiker_sub, from_status, to_status, reason, changed_by, changed_at)
           VALUES (?, ?, ?, ?, 'revoked', ?, ?, ?)`,
        )
        .bind(id(), request.trip_id, request.hiker_sub, mark?.status ?? null, reason, reviewer, at)
        .run()
      outcome = 'removed'
    } else if (leaderVerified) {
      outcome = 'kept_leader_verified'
    } else if (mark && adminMark) {
      await db
        .prepare(`UPDATE trip_attendance_status SET note = ?, updated_at = ? WHERE trip_id = ? AND hiker_sub = ?`)
        .bind(reason, at, request.trip_id, request.hiker_sub)
        .run()
    }
  } else if (targetStatus) {
    const counting = targetStatus === 'present' || targetStatus === 'late'
    await db
      .prepare(
        `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
         VALUES (?, ?, ?, 'Admin-verified attendance', ?, ?, ?, 'attendance_verification')
         ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET status = excluded.status, note = excluded.note,
           recorded_by = excluded.recorded_by, updated_at = excluded.updated_at, source = 'attendance_verification'`,
      )
      .bind(request.trip_id, request.hiker_sub, targetStatus, reviewer, at, at)
      .run()
    if (counting) {
      await db
        .prepare(`INSERT OR IGNORE INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`)
        .bind(id(), request.trip_id, request.hiker_sub, at)
        .run()
    } else {
      await db
        .prepare(`DELETE FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`)
        .bind(request.trip_id, request.hiker_sub)
        .run()
    }
    await db
      .prepare(
        `INSERT INTO trip_attendance_changes (id, trip_id, hiker_sub, from_status, to_status, reason, changed_by, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id(), request.trip_id, request.hiker_sub, mark?.status ?? null, targetStatus, reason, reviewer, at)
      .run()
    outcome = 'corrected'
  }

  let hall: { created: string[]; revoked: string[] } = { created: [], revoked: [] }
  try {
    hall = await syncMemberHall(db, request.hiker_sub, reviewer)
  } catch (error) {
    console.error('[trips] Hall refresh after attendance change failed', error)
  }
  let badges: { revoked: string[]; restored: string[] } = { revoked: [], restored: [] }
  try {
    badges = await recalculatePassportAwards(
      db,
      request.hiker_sub,
      `Attendance verification ${input.action === 'revoke' ? 'revoked' : `corrected to ${targetStatus}`}: ${reason}`,
      at,
    )
  } catch (error) {
    console.error('[trips] Passport refresh after attendance change failed', error)
  }
  const revokedFinal = nextClaimStatus === 'revoked'
  await upsertRequestNotification(db, {
    requestType: 'attendance_verification',
    requestId: request.id,
    type: 'attendance_verification_request',
    status: revokedFinal ? 'rejected' : 'approved',
    title: revokedFinal ? 'Attendance verification revoked' : 'Attendance verification corrected',
    body:
      input.action === 'revoke'
        ? `"${trip.title}" attendance verification was revoked by ${reviewer}: ${reason}`
        : `"${trip.title}" attendance was corrected to ${targetStatus} by ${reviewer}: ${reason}`,
  })
  await createNotification(db, {
    recipientSub: request.hiker_sub,
    recipientRole: 'member',
    type: revokedFinal ? 'attendance_rejected' : 'attendance_verified',
    title: revokedFinal ? 'Attendance verification revoked' : 'Attendance record corrected',
    body:
      input.action === 'revoke'
        ? `Your verified attendance for "${trip.title}" was revoked by an admin: ${reason}`
        : `Your attendance for "${trip.title}" was corrected to ${targetStatus}: ${reason}`,
    link: `/schedule/${encodeURIComponent(request.trip_id)}`,
  })
  await recordAudit(db, {
    actor: user as never,
    action: input.action === 'revoke' ? 'trip.attendance_verification_revoked' : 'trip.attendance_verification_corrected',
    targetType: 'trip',
    targetId: request.trip_id,
    targetLabel: trip.title,
    details: {
      requestId: request.id,
      hikerSub: request.hiker_sub,
      reviewer,
      reason,
      previousAttendanceStatus: mark?.status ?? null,
      attendanceStatus:
        input.action === 'revoke'
          ? outcome === 'kept_leader_verified'
            ? mark?.status ?? null
            : null
          : targetStatus,
      attendanceOutcome: outcome,
      badgesRevoked: badges.revoked,
      badgesRestored: badges.restored,
      hallAwardsRevoked: hall.revoked,
      hallAwardsCreated: hall.created,
    },
  })
  return {
    ok: true,
    status: input.action === 'revoke' ? 'revoked' : 'corrected',
    reviewedAt: at,
    reviewedBy: reviewer,
    attendance: outcome,
    badgesRevoked: badges.revoked,
    hallAwardsRevoked: hall.revoked,
  }
}

/** Admin or Master Admin accepts or rejects a hiker's past-hike request. */
trips.patch('/:id/claims/:sub', async (c) => {
  const denied = adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const tripId = c.req.param('id')
  const target = c.req.param('sub')
  const body = await c.req
    .json<{ status?: string }>()
    .catch(() => ({}) as { status?: string })
  if (body.status !== 'accepted' && body.status !== 'rejected') {
    return c.json({ error: 'Choose accepted or rejected.' }, 400)
  }
  const result = await decideAttendanceVerification(db, c.env, c.get('user'), tripId, target, body.status)
  if (!result.ok) return c.json({ error: result.error, ...(result.message ? { message: result.message } : {}) }, result.httpStatus as 400)
  return privateJson(c, { ok: true, status: result.status, reviewedAt: result.reviewedAt, reviewedBy: result.reviewedBy })
})

trips.post('/:id/join', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const tripId = c.req.param('id')
  const trip = await db.prepare(`SELECT * FROM trips WHERE id = ?`).bind(tripId).first<Record<string, unknown>>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.status !== 'open') return c.json({ error: 'This hike has been cancelled.' }, 409)
  if (trip.organizer_sub === viewer) return c.json({ error: 'You are already organising this hike.' }, 400)
  // The member registration carries the phone, emergency and medical details a
  // hike leader needs, so no one joins a group hike without it.
  const profile = await db
    .prepare(`SELECT registration_complete, name FROM hikers WHERE sub = ?`)
    .bind(viewer)
    .first<{ registration_complete: number; name: string | null }>()
  if (!profile || !Number(profile.registration_complete)) {
    return c.json(
      {
        error: 'registration_incomplete',
        message: 'Complete your member registration before joining a hike.',
      },
      403,
    )
  }
  if (Number(trip.meet_at) < now()) return c.json({ error: 'This hike has already happened.' }, 409)
  const body = (await c.req.json<{ note?: string; offer_ride?: string; need_ride?: number; gearConfirmed?: boolean; heatAcknowledged?: boolean }>().catch(() => ({}))) as {
    note?: string
    offer_ride?: string
    need_ride?: number
    gearConfirmed?: boolean
    heatAcknowledged?: boolean
  }
  // The organiser can make gear mandatory. The browser checks the boxes, but
  // the place is only taken when the request itself confirms the list.
  const requiredGear = parseGear(trip.required_gear)
  if (requiredGear.length && body.gearConfirmed !== true) {
    const labels = requiredGear.map(gearLabel)
    return c.json(
      {
        error: 'gear_confirmation_required',
        message: `Confirm you are bringing: ${labels.join(', ')}.`,
        requiredGear,
      },
      400,
    )
  }
  
  // Junior Hiker gate: age eligibility, signed parental consent, and the
  // hike's accompaniment rule. This runs on the server for every join, so a
  // direct API call cannot bypass it.
  const juniorBlock = await juniorJoinBlock(db, viewer, { id: String(trip.id), under_18: (trip.under_18 as string | null) ?? null, supervision: (trip.supervision as string | null) ?? null, min_age: (trip.min_age as number | null) ?? null, max_age: (trip.max_age as number | null) ?? null })
  if (juniorBlock) {
    return c.json({ error: juniorBlock.error, message: juniorBlock.message }, juniorBlock.status as 403)
  }

  const existing = await db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, viewer)
    .first<{ status: string }>()
  const held = existing ? rsvpStatus(existing.status) : null
  const holdsPlace = holdsPlaceStatus(held)
  // A new sign-up on an extreme-heat day has to see the forecast first. The
  // page already shows it, but the request itself must confirm the member read
  // it, so a stale tab or a direct POST cannot skip the warning.
  const alreadyOnList =
    existing !== null &&
    existing !== undefined &&
    ['accepted', 'checked_in', 'pending', 'waiting'].includes(String(existing.status))
  if (!alreadyOnList && body.heatAcknowledged !== true) {
    const heat = await loadTripHeat(db, tripId)
    if (heat) {
      const atStart = heat.forecast.atStartC === null
        ? ''
        : ` (about ${heat.forecast.atStartC}°C at the ${heat.forecast.clock} start)`
      return c.json(
        {
          error: 'extreme_heat',
          message: `Extreme heat forecast: ${heat.forecast.maxC}°C on ${heat.forecast.dayLabel}${atStart}. Carry 3–4 litres of water per person and be ready to turn back. Confirm you understand to join.`,
          forecast: {
            maxC: heat.forecast.maxC,
            dayLabel: heat.forecast.dayLabel,
            atStartC: heat.forecast.atStartC,
            clock: heat.forecast.clock,
          },
        },
        409,
      )
    }
  }
  const capacity = capacityOf(trip.capacity)
  // Someone who already holds a place keeps it, so re-opening a full hike cannot
  // demote an accepted hiker. Otherwise approval collects a request, and a hike
  // without it takes a place — or the waitlist when the group is already full.
  const needsApproval = Boolean(trip.approval_required)
  const joinStatus: RsvpStatus = holdsPlace
    ? (held as RsvpStatus)
    : needsApproval
      ? 'pending'
      : await newPlaceStatus(db, tripId, capacity)
  const note = body.note?.trim().slice(0, 200) || null
  const offerRide = body.offer_ride || null
  const needRide = body.need_ride !== undefined ? Number(body.need_ride) : null
  await db
    .prepare(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, note, offer_ride, need_ride, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET
         note = excluded.note,
         offer_ride = excluded.offer_ride,
         need_ride = excluded.need_ride,
         status = excluded.status,
         offer_expires_at = CASE WHEN excluded.status = 'waiting' THEN offer_expires_at ELSE NULL END`,
    )
    .bind(id(), tripId, viewer, note, offerRide, needRide, now(), joinStatus)
    .run()
  // A Junior Hiker's parent/guardian member is told about the request/registration.
  {
    const juniorRow = await loadFreshJunior(db, viewer)
    if (juniorRow && isUnder18(juniorRow.date_of_birth)) {
      notifyLater(c, notifyParentOfJuniorJoin(db, juniorRow, { kind: joinStatus === 'pending' ? 'requested' : 'registered', tripTitle: String(trip.title ?? ''), tripId }))
    }
  }
  // The organiser has to know a request is waiting; the hike page is where they
  // accept or decline it. Only a new request notifies, so re-joining cannot spam.
  if (joinStatus === 'pending' && held !== 'pending') {
    notifyLater(
      c,
      createNotification(db, {
        recipientSub: String(trip.organizer_sub),
        recipientRole: 'organiser',
        type: 'join_request',
        title: 'New join request',
        body: `${profile.name ?? 'A hiker'} asked to join ${String(trip.title)}. Approve or decline it on the hike page.`,
        link: `/schedule/${tripId}`,
      }),
    )
    const rsvpRow = await db
      .prepare(`SELECT id FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(tripId, viewer)
      .first<{ id: string }>()
    await upsertRequestNotification(db, {
      requestType: 'join_request',
      requestId: rsvpRow?.id ?? `${tripId}:${viewer}`,
      type: 'join_request',
      status: 'pending',
      title: 'New hike join request',
      body: `${profile.name ?? 'A member'} asked to join "${String(trip.title)}".`,
    })
  }
  // Broadcast the RSVP update in real time so all connected clients see the
  // new going_count / is_going without a page refresh.
  await announceRsvp(c.env, db, tripId, viewer, joinStatus)
  // Joining a hike or queueing for it changes what the cached home page says
  // about its places, so the next reader rebuilds it.
  await purgeHomeCache(c.req.raw)
  // Count real trip signups anonymously. Only first-time joins count.
  if (!existing && c.env.DB) {
    try {
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
      await c.env.DB.prepare(
        `INSERT INTO homepage_funnel_daily (day, event, count) VALUES (?, 'trip_signup', 1)
         ON CONFLICT(day, event) DO UPDATE SET count = count + 1`,
      )
        .bind(day)
        .run()
    } catch (error) {
      console.error('[homepage-funnel] could not count trip signup', error)
    }
  }
  // The leader has to know before the hike if they cannot reach anyone for
  // someone who just joined. Only a first join alerts, so a re-join cannot spam.
  if (!existing) {
    notifyLater(c, alertLeaderOfMissingEmergency(c.env, db, { tripId, hikerSub: viewer }))
  }
  // Joins and waitlist entries are not emailed to the organiser: the single
  // pre-hike roster summary in roster.ts covers who is going and who is waiting.
  const row = await db.prepare(`${TRIP_SELECT} WHERE p.id = ?`).bind(viewer, viewer, tripId).first()
  // The client needs its own new status to say "request sent" or "you're in".
  return privateJson(c, { trip: { ...mapTrip(row as Record<string, unknown>), myRsvpStatus: joinStatus } })
})

// POST /:id/creator-rsvp - creator/admin records their own participation.
// Used when an Admin creates a hike and selects "Yes, I will attend".
// Uses the same RSVP mechanism as /join but bypasses the organizer check.
// Accepts status: 'accepted' (create) or 'cancelled' (cancel own RSVP if source = creator_attendance)
trips.post('/:id/creator-rsvp', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const viewer = user.sub
  const tripId = c.req.param('id')
  const trip = await db.prepare(`SELECT * FROM trips WHERE id = ?`).bind(tripId).first<Record<string, unknown>>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  // The hike organiser and any Admin or Master Admin may record their own
  // attendance while creating or editing a hike. The write always uses the
  // signed-in viewer, never another hiker's sub.
  if (trip.organizer_sub !== viewer && !isAdminUser(c.env, user)) {
    return c.json({ error: 'Only the organiser or an admin can use this endpoint.' }, 403)
  }
  if (trip.status !== 'open') return c.json({ error: 'This hike has been cancelled.' }, 409)
  const body = (await c.req.json<{ status?: string }>().catch(() => ({}))) as { status?: string }
  const status = body.status ?? 'accepted'
  // If the admin wants to cancel their own RSVP
  if (status === 'cancelled') {
    const leaderMark = await db
      .prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(tripId, viewer)
      .first<{ status: string }>()
    if (leaderMark && (leaderMark.status === 'present' || leaderMark.status === 'late')) {
      return c.json(
        {
          error: 'leader_verified',
          message: 'Your attendance was confirmed by the hike leader and cannot be cancelled here.',
        },
        409,
      )
    }
    const existing = await db
      .prepare(`SELECT source FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(tripId, viewer)
      .first<{ source: string | null }>()
    if (existing && existing.source !== 'creator_attendance') {
      return c.json({ ok: false, message: 'No RSVP found to cancel. Attendance may have been set outside this feature.' }, 404)
    }
    if (existing) {
      await db
        .prepare(`UPDATE rsvps SET status = 'cancelled', offer_expires_at = NULL WHERE trip_id = ? AND hiker_sub = ?`)
        .bind(tripId, viewer)
        .run()
    } else {
      // A creator who chose No on a new hike has no RSVP yet. Store an explicit
      // cancelled creator row so counts and lists do not fall back to assuming
      // the organiser is attending.
      await db
        .prepare(
          `INSERT INTO rsvps (id, trip_id, hiker_sub, note, offer_ride, need_ride, created_at, status, source)
           VALUES (?, ?, ?, NULL, NULL, NULL, ?, 'cancelled', 'creator_attendance')`,
        )
        .bind(id(), tripId, viewer, now())
        .run()
    }
    await announceRsvp(c.env, db, tripId, viewer, 'cancelled')
    await purgeHomeCache(c.req.raw)
    return c.json({ ok: true })
  }
  // Create or update the RSVP with source tracking. An existing creator
  // attendance row is updated, and the viewer's own cancelled or waiting row
  // becomes accepted again. Another accepted RSVP, and every other member's
  // RSVP, stays exactly as it is.
  await db
    .prepare(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, note, offer_ride, need_ride, created_at, status, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET
         status = 'accepted',
         source = CASE WHEN rsvps.source = 'creator_attendance' THEN 'creator_attendance' ELSE rsvps.source END
       WHERE rsvps.source = 'creator_attendance' OR rsvps.status NOT IN ('accepted', 'checked_in')`,
    )
    .bind(id(), tripId, viewer, null, null, null, now(), 'accepted', 'creator_attendance')
    .run()
  await announceRsvp(c.env, db, tripId, viewer, 'accepted')
  await purgeHomeCache(c.req.raw)
  return c.json({ ok: true })
})
trips.get('/:id/ride-offers', async (c) => {
  const db = c.get('db')
  const tripId = c.req.param('id')
  // Check trip exists first
  if (!await db.prepare(`SELECT 1 FROM trips WHERE id = ?`).bind(tripId).first()) return c.json({ error: 'Not found.' }, 404)
  // Fetch all RSVPs with offer_ride or need_ride, joined with hiker info
  const rows = await db
    .prepare(
      `SELECT r.hiker_sub, h.name, h.hue, h.avatar_key, h.picture, r.offer_ride, r.ride_seats,
              r.need_ride, r.ride_pickup, r.ride_driver_sub, r.created_at
       FROM rsvps r
       LEFT JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ?
         AND (r.offer_ride IS NOT NULL OR r.ride_seats > 0 OR r.need_ride > 0 OR r.ride_pickup IS NOT NULL)
         AND r.status IN ('accepted', 'checked_in')`,
    )
    .bind(tripId)
    .all()
  const driverSubs = new Set(
    (rows.results ?? []).filter((r: any) => Number(r.ride_seats ?? 0) > 0).map((r: any) => r.hiker_sub),
  )
  const offers = (rows.results ?? []).map((r: any) => ({
    sub: r.hiker_sub,
    name: r.name ?? 'Hiker',
    hue: r.hue ?? 140,
    avatarKey: r.avatar_key ?? null,
    picture: r.picture ?? null,
    offerRide: r.offer_ride || null,
    seats: Number(r.ride_seats ?? 0),
    needRide: Number(r.need_ride ?? 0),
    pickup: r.ride_pickup || null,
    driverSub: r.ride_driver_sub && driverSubs.has(r.ride_driver_sub) ? r.ride_driver_sub : null,
    createdAt: r.created_at,
  }))
  // The viewer's own row is in `offers` when they have an offer or a need, so the
  // page can pick it out by sub; no second query or extra response fields needed.
  return privateJson(c, { offers })
})

// POST /:id/ride-offer - update ride offer/need on the current user's RSVP
trips.post('/:id/ride-offer', async (c) => {
  const db = c.get('db')
  const tripId = c.req.param('id')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const body = await c.req.json<{ offer_ride?: string; need_ride?: number; seats?: number; pickup?: string }>().catch(() => ({})) as {
    offer_ride?: string
    need_ride?: number
    seats?: number
    pickup?: string
  }
  const offerRide = body.offer_ride?.trim().slice(0, 200) || null
  const pickup = body.pickup?.trim().slice(0, 200) || null
  // Keep seat counts whole and non-negative; a car with more than 8 spare seats
  // is not what this list is for.
  const seats = Number.isFinite(body.seats) && Number(body.seats) > 0 ? Math.min(8, Math.floor(Number(body.seats))) : 0
  const needRide = Number.isFinite(body.need_ride) && Number(body.need_ride) > 0 ? Math.min(8, Math.floor(Number(body.need_ride))) : 0
  // Trip existence check
  if (!await db.prepare(`SELECT 1 FROM trips WHERE id = ?`).bind(tripId).first()) return c.json({ error: 'Not found.' }, 404)
  // Only users who have actually joined can offer/need a ride: a cancelled,
  // rejected or waitlisted RSVP is not a place on the hike.
  const existing = await db
    .prepare(`SELECT status, ride_driver_sub FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, user.sub)
    .first<{ status: string; ride_driver_sub: string | null }>()
  if (!holdsPlaceStatus(existing?.status)) {
    return c.json(
      {
        error: 'not_going',
        message: existing
          ? 'You are no longer going on this hike, so your carpool details cannot be saved.'
          : 'Join this hike first, then you can offer or ask for a ride.',
      },
      403,
    )
  }
  // A driver cannot shrink the car below the people already assigned to it.
  const assigned = await db
    .prepare(
      `SELECT COALESCE(SUM(need_ride), 0) AS n FROM rsvps
       WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub != ? AND status IN ('accepted', 'checked_in')`,
    )
    .bind(tripId, user.sub, user.sub)
    .first<{ n: number }>()
  if (seats < Number(assigned?.n ?? 0)) {
    return c.json(
      {
        error: 'seats_in_use',
        message: `You already have ${Number(assigned?.n ?? 0)} seat${Number(assigned?.n ?? 0) === 1 ? '' : 's'} assigned. Unassign someone before reducing the car.`,
      },
      409,
    )
  }
  // One way at a time: a person either drives or needs a ride, so switching
  // to driving drops any old driver. The notice below covers only a dead car.
  if (seats > 0 && existing?.ride_driver_sub) await clearRideAssignment(db, tripId, user.sub)
  // A rider changing their seat count cannot overflow the car they are in.
  if (needRide > 0 && seats === 0 && existing?.ride_driver_sub) {
    const driver = await db
      .prepare(`SELECT ride_seats FROM rsvps WHERE trip_id = ? AND hiker_sub = ? AND status IN ('accepted', 'checked_in')`)
      .bind(tripId, existing.ride_driver_sub)
      .first<{ ride_seats: number | null }>()
    const others = await db
      .prepare(
        `SELECT COALESCE(SUM(need_ride), 0) AS n FROM rsvps
         WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub != ? AND status IN ('accepted', 'checked_in')`,
      )
      .bind(tripId, existing.ride_driver_sub, user.sub)
      .first<{ n: number }>()
    if (!driver || Number(driver.ride_seats ?? 0) < 1) {
      // The driver is gone or withdrew every seat: this rider becomes
      // unassigned instead of being kept on a car that no longer exists.
      await clearRideAssignment(db, tripId, user.sub)
      notifyLater(c, notifyCarpoolSeat(db, tripId, user.sub, null))
    } else if (needRide + Number(others?.n ?? 0) > Number(driver.ride_seats ?? 0)) {
      return c.json(
        { error: 'seats_full', message: 'That car does not have enough spare seats for this change. Ask the organiser to reassign you.' },
        409,
      )
    }
  }
  await db
    .prepare(
      `UPDATE rsvps SET offer_ride = ?, ride_seats = ?, need_ride = ?, ride_pickup = ?,
         ride_driver_sub = CASE WHEN ? = 0 THEN NULL ELSE ride_driver_sub END
       WHERE trip_id = ? AND hiker_sub = ?`,
    )
    .bind(offerRide, seats, needRide, pickup, needRide, tripId, user.sub)
    .run()
  await announceRsvp(c.env, db, tripId, user.sub, "carpool")
  return privateJson(c, { success: true })
})

// PATCH /:id/ride-assignment - organiser pairs a rider with a driver's car
trips.patch('/:id/ride-assignment', async (c) => {
  const db = c.get('db')
  const tripId = c.req.param('id')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const trip = await db
    .prepare(`SELECT organizer_sub FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ organizer_sub: string }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.organizer_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or an admin can assign carpool seats.' }, 403)
  }
  const body = (await c.req.json<{ riderSub?: string; driverSub?: string | null }>().catch(() => ({}))) as {
    riderSub?: string
    driverSub?: string | null
  }
  const riderSub = body.riderSub?.trim()
  if (!riderSub) return c.json({ error: 'Choose the rider to assign.' }, 400)
  const rider = await db
    .prepare(
      `SELECT r.hiker_sub, r.need_ride, h.name FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ? AND r.hiker_sub = ? AND r.status IN ('accepted', 'checked_in')`,
    )
    .bind(tripId, riderSub)
    .first<{ hiker_sub: string; need_ride: number; name: string }>()
  if (!rider || Number(rider.need_ride ?? 0) < 1) {
    return c.json({ error: 'not_a_rider', message: 'That hiker is not looking for a ride.' }, 400)
  }
  const driverSub = body.driverSub?.trim() || null
  if (!driverSub) {
    await clearRideAssignment(db, tripId, riderSub)
    notifyLater(c, notifyCarpoolSeat(db, tripId, riderSub, null))
    await announceRsvp(c.env, db, tripId, riderSub, "carpool")
    return privateJson(c, { ok: true, driverSub: null })
  }
  if (driverSub === riderSub) {
    return c.json({ error: 'same_hiker', message: 'A rider cannot drive themselves.' }, 400)
  }
  const driver = await db
    .prepare(
      `SELECT h.name, r.ride_seats FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ? AND r.hiker_sub = ? AND r.status IN ('accepted', 'checked_in')`,
    )
    .bind(tripId, driverSub)
    .first<{ name: string; ride_seats: number | null }>()
  if (!driver || Number(driver.ride_seats ?? 0) < 1) {
    return c.json({ error: 'not_a_driver', message: 'That hiker is not offering seats.' }, 400)
  }
  // One guarded statement: the seat is taken only if it is still free at the
  // moment of the write. Two organisers cannot overbook the same car.
  const placed = await db
    .prepare(
      `UPDATE rsvps SET ride_driver_sub = ?
       WHERE trip_id = ? AND hiker_sub = ? AND status IN ('accepted', 'checked_in')
         AND need_ride <= (SELECT COALESCE(ride_seats, 0) FROM rsvps WHERE trip_id = ? AND hiker_sub = ?)
                       - (SELECT COALESCE(SUM(need_ride), 0) FROM rsvps
                          WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub <> ?)`,
    )
    .bind(driverSub, tripId, riderSub, tripId, driverSub, tripId, driverSub, riderSub)
    .run()
  if (Number(placed.meta.changes ?? 0) !== 1) {
    const used = await db
      .prepare(
        `SELECT COALESCE(SUM(need_ride), 0) AS n FROM rsvps
         WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub != ? AND status IN ('accepted', 'checked_in')`,
      )
      .bind(tripId, driverSub, riderSub)
      .first<{ n: number }>()
    return c.json(
      {
        error: 'seats_full',
        message: `${driver.name} has ${Number(driver.ride_seats ?? 0)} seat${Number(driver.ride_seats ?? 0) === 1 ? '' : 's'} and ${Number(used?.n ?? 0)} already assigned.`,
      },
      409,
    )
  }
  notifyLater(c, notifyCarpoolSeat(db, tripId, riderSub, driverSub, driver.name))
  await announceRsvp(c.env, db, tripId, riderSub, "carpool")
  return privateJson(c, { ok: true, driverSub })
})


trips.patch('/:id/attendees/:sub', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const target = c.req.param('sub')
  const trip = await db
    .prepare(`SELECT id, organizer_sub, title, capacity, status, under_18, supervision, min_age, max_age FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; organizer_sub: string; title: string; capacity: number | null; status: string; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  // The organiser and admins as before, plus a hike leader the master admin
  // assigned to this hike. The Junior gate below still runs for every caller.
  if (!(await leaderRoleFor(db, c.env, user, trip))) {
    return c.json({ error: 'forbidden', message: 'Only the organiser, an assigned leader or an admin can change attendance.' }, 403)
  }
  const body = await c.req
    .json<{ status?: string; gate?: string }>()
    .catch(() => ({}) as { status?: string; gate?: string })
  const gateResult = body.gate ? GATE_MAP.get(body.gate as (typeof GATE_CHOICES)[number]['key']) : undefined
  if (!PLACE_KEYS.has(body.status ?? '') && !gateResult) {
    return c.json({ error: GATE_ERROR }, 400)
  }
  const current = await db
    .prepare(`SELECT id, status, gate_status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, target)
    .first<{ id: string; status: string; gate_status: string | null }>()
  if (!current) return c.json({ error: 'That hiker has not joined this hike.' }, 404)
  const prevGateStatus = (current.gate_status as GateStatus | null | undefined) ?? null
  // Approving a request gives a place, not a free pass past capacity: if the
  // group is already full the hiker joins the waitlist instead.
  const capacity = capacityOf(trip.capacity)
  const holdsPlace = holdsPlaceStatus(current.status)
  const currentStatus = current.status
  // Presence is a place, so the Junior gate runs for a meeting-point result
  // that records presence, and for every place decision. A decision that
  // removes a place stays open, so a leader can always take someone off.
  const gatesPlace = gateResult ? gateResult.status === 'accepted' || gateResult.status === 'checked_in' : body.status === 'accepted'
  if (gatesPlace) {
    const rosterBlock = await juniorJoinBlock(db, target, { id: tripId, under_18: trip.under_18, supervision: trip.supervision, min_age: trip.min_age, max_age: trip.max_age })
    if (rosterBlock) {
      return c.json({ error: rosterBlock.error, message: rosterBlock.message }, rosterBlock.status as 403)
    }
  }
  // The meeting-point check only runs on a hike that is still open.
  if (gateResult && trip.status !== 'open') {
    return c.json({ error: 'closed', message: 'This hike is no longer active, so the meeting-point check is closed.' }, 409)
  }
  // Approving a request gives a place, not a free pass past capacity: if the
  // group is already full the hiker joins the waitlist instead.
  let nextStatus: RsvpStatus
  let nextGateStatus: GateStatus | null
  if (gateResult) {
    nextStatus = gateResult.status
    nextGateStatus = gateResult.gateStatus
  } else if (body.status === 'accepted' && !holdsPlace) {
    nextStatus = await newPlaceStatus(db, tripId, capacity, target)
    // A place decision never clears a meeting-point result.
    nextGateStatus = prevGateStatus
  } else {
    nextStatus = body.status as RsvpStatus
    nextGateStatus = prevGateStatus
  }
  const result = await db
    .prepare(`UPDATE rsvps SET status = ?, gate_status = ?, offer_expires_at = NULL WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(nextStatus, nextGateStatus, tripId, target)
    .run()
  // Losing the place frees the person's seats too: a cancelled, rejected,
  // no-show or waiting rider must not stay assigned, and a driver who loses
  // their place stops being a driver for the riders still going.
  if (Number(result.meta.changes ?? 0) === 0) return c.json({ error: 'That hiker has not joined this hike.' }, 404)
  // Every change is an operational record: who, when, the old and new
  // status, and (for a meeting-point result) the old and new result. A
  // refusal for safety reasons stays traceable here.
  if (currentStatus !== nextStatus || prevGateStatus !== nextGateStatus) {
    await recordAudit(db, {
      actor: user,
      action: gateResult ? 'trip.gate_marked' : 'trip.attendee_status',
      targetType: 'trip',
      targetId: tripId,
      targetLabel: String(trip.title ?? tripId),
      details: {
        hikerSub: target,
        ...(gateResult ? { gate: body.gate } : {}),
        from: currentStatus,
        to: nextStatus,
        gateFrom: prevGateStatus,
        gateTo: nextGateStatus,
      },
    })
  }
  if (!holdsPlaceStatus(nextStatus)) await clearCarpoolForLeaving(db, tripId, target)
  // The hiker asked to join and the organiser has answered. One email per
  // decision, including an approval that lands on the waitlist because the hike
  // filled up in the meantime.
  if (
    currentStatus === 'pending' &&
    (nextStatus === 'accepted' || nextStatus === 'waiting' || nextStatus === 'rejected')
  ) {
    if (target !== user.sub) {
      notifyLater(c, notifyJoinDecision(c.env, db, { tripId, hikerSub: target, status: nextStatus }))
    }
    const decisionStatus = nextStatus === 'rejected' ? 'rejected' : 'approved'
    const hikerName = (await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(target).first<{ name: string }>())?.name ?? 'A member'
    await upsertRequestNotification(db, {
      requestType: 'join_request',
      requestId: current.id ?? `${tripId}:${target}`,
      type: 'join_request',
      status: decisionStatus,
      title: decisionStatus === 'approved' ? 'Hike join request approved' : 'Hike join request rejected',
      body: `${hikerName}'s request to join "${trip.title}" was ${decisionStatus} by ${user.email?.trim().toLowerCase() || user.sub}.`,
    })
  }
  // A check-in (from a meeting-point result) is the one change worth telling
  // the hiker about: it is their record of being on the hike.
  if (nextStatus === 'checked_in' && target !== user.sub) {
    notifyLater(c, notifyCheckedIn(c.env, db, { tripId, hikerSub: target }))
  }
  // Cancelling, rejecting or no-showing gives up a place, so the first hiker on
  // the waitlist is offered it with a claim window. Marking someone 'waiting'
  // frees nothing.
  if (!holdsPlaceStatus(nextStatus) && nextStatus !== 'waiting') {
    await advanceWaitlist(c.env, db, tripId, (promise) => notifyLater(c, promise))
    // The organiser made this change, so only the hiker needs telling — and only
    // when their place is actually cancelled. Rejections and no-shows are not
    // news the hiker should receive by email.
    if (nextStatus === 'cancelled' && target !== user.sub) {
      notifyLater(c, notifyCancelled(c.env, db, { tripId, hikerSub: target }))
    }
    // A cancellation changes the group the leader is accountable for, so the
    // organiser and the assigned leaders hear about it once.
    if (nextStatus === 'cancelled' && target !== user.sub) {
      const leaving = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(target).first<{ name: string }>()
      notifyLater(
        c,
        notifyHikeLeaders(db, {
          tripId,
          title: 'Participant cancelled',
          body: `${leaving?.name ?? 'A participant'} cancelled a place on "${String(trip.title ?? 'your hike')}".`,
          excludeSub: user.sub,
        }),
      )
    }
  }
  // The roster is part of the home page's going counts, and a freed place may
  // have moved the waitlist, so the shared copy goes with it.
  // Broadcast the RSVP update in real time so all connected clients see the
  // new going_count / is_going without a page refresh.
  await announceRsvp(c.env, db, tripId, target, nextStatus)
  await purgeHomeCache(c.req.raw)
  return privateJson(c, { ok: true, status: nextStatus, gateStatus: nextGateStatus })
})


function mapClosing(row: Record<string, unknown>): HikeClosing {
  return {
    tripId: String(row.trip_id),
    allAccounted: Number(row.all_accounted) === 1,
    accountedNote: (row.accounted_note as string | null) ?? null,
    outcome: row.outcome === 'stopped_early' ? 'stopped_early' : 'completed',
    incidents: Number(row.incidents) === 1,
    incidentNotes: (row.incident_notes as string | null) ?? null,
    followUp: Number(row.follow_up) === 1,
    followUpNotes: (row.follow_up_notes as string | null) ?? null,
    closedAt: Number(row.closed_at),
    updatedAt: Number(row.updated_at),
  }
}

/**
 * The leader confirms how the day ended. Notes are required where the answer
 * needs an explanation, so a "no" cannot be saved with no record of what
 * happened or what is still to be done.
 */
trips.put('/:id/closing', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await db
    .prepare(`SELECT organizer_sub, status, meet_at FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ organizer_sub: string; status: string; meet_at: number }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.organizer_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or an admin can close this hike.' }, 403)
  }
  if (trip.status !== 'open') {
    return c.json({ error: 'closed', message: 'This hike is cancelled or postponed, so it cannot be closed.' }, 409)
  }
  if (Number(trip.meet_at) > now()) {
    return c.json({ error: 'too_early', message: 'The closing checklist opens once the hike has started.' }, 409)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const allAccounted = body.allAccounted === true
  const outcome: HikeOutcome = body.outcome === 'stopped_early' ? 'stopped_early' : 'completed'
  if (body.outcome !== 'completed' && body.outcome !== 'stopped_early') {
    return c.json({ error: 'Say whether the hike was completed or stopped early.' }, 400)
  }
  const incidents = body.incidents === true
  const followUp = body.followUp === true
  const incidentNotes = String(body.incidentNotes ?? '').trim().slice(0, 2000) || null
  const followUpNotes = String(body.followUpNotes ?? '').trim().slice(0, 2000) || null
  const accountedNote = String(body.accountedNote ?? '').trim().slice(0, 2000) || null
  if (!allAccounted && !accountedNote) {
    return c.json({ error: 'Explain who is not accounted for and what you did.', field: 'accountedNote' }, 400)
  }
  if (incidents && !incidentNotes) {
    return c.json({ error: 'Write what happened and what you did about it.' }, 400)
  }
  if (followUp && !followUpNotes) {
    return c.json({ error: 'Write the follow-up action that is still needed.' }, 400)
  }
  const t = now()
  const existing = await db.prepare(`SELECT closed_at FROM hike_closings WHERE trip_id = ?`).bind(tripId).first<{ closed_at: number }>()
  await db
    .prepare(
      `INSERT INTO hike_closings (trip_id, leader_sub, all_accounted, accounted_note, outcome, incidents, incident_notes, follow_up, follow_up_notes, closed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id) DO UPDATE SET
         leader_sub = excluded.leader_sub,
         all_accounted = excluded.all_accounted,
         accounted_note = excluded.accounted_note,
         outcome = excluded.outcome,
         incidents = excluded.incidents,
         incident_notes = excluded.incident_notes,
         follow_up = excluded.follow_up,
         follow_up_notes = excluded.follow_up_notes,
         updated_at = excluded.updated_at`,
    )
    .bind(tripId, user.sub, allAccounted ? 1 : 0, accountedNote, outcome, incidents ? 1 : 0, incidentNotes, followUp ? 1 : 0, followUpNotes, existing?.closed_at ?? t, t)
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'trip.closing_saved',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: String(tripId),
    details: { allAccounted, outcome, incidents, followUp, accountedNote: accountedNote ?? undefined },
  })
  // A follow-up action is easy to forget after the hike. Remind the organiser
  // with the same text they saved. The reminder runs after the save, so a
  // failed reminder can never undo it. A repeat save sends no new reminder.
  if (followUp && followUpNotes && !existing) {
    notifyLater(c, notifyClosingFollowUp(c.env, db, { tripId, followUpNotes }))
  }
  const row = await db.prepare(`SELECT * FROM hike_closings WHERE trip_id = ?`).bind(tripId).first<Record<string, unknown>>()
  return privateJson(c, { closing: row ? mapClosing(row) : null })
})

trips.delete('/:id/join', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const tripId = c.req.param('id')
  const leaderMark = await db
    .prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, viewer)
    .first<{ status: string }>()
  if (leaderMark && (leaderMark.status === 'present' || leaderMark.status === 'late')) {
    return c.json(
      {
        error: 'leader_verified',
        message: 'Your attendance was confirmed by the hike leader and your place cannot be cancelled here.',
      },
      409,
    )
  }
  await cancelDependentJuniors(db, tripId, viewer)
  const trip = await db.prepare(`SELECT meet_at FROM trips WHERE id = ?`).bind(tripId).first<{ meet_at: number }>()
  const removed = await db
    .prepare(`DELETE FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, viewer)
    .run()
  if (Number(removed.meta.changes ?? 0) > 0) await clearCarpoolForLeaving(db, tripId, viewer)
  // Dropping out frees a place; the first hiker on the waitlist is offered it
  // with a claim window rather than being promoted silently.
  if (Number(removed.meta.changes ?? 0) > 0) {
    await advanceWaitlist(c.env, db, tripId, (promise) => notifyLater(c, promise))
    // Broadcast the RSVP update in real time so all connected clients see the
    // new going_count / is_going without a page refresh.
    await announceRsvp(c.env, db, tripId, viewer, 'left')
    // The place this hiker gave up, and the one the waitlist just took, are on
    // the cached home page until it is dropped.
    await purgeHomeCache(c.req.raw)
    // The hiker gets a record of what they gave up. The organiser hears about the
    // dropout only when it is close to the hike — any earlier and the single
    // pre-hike roster summary covers it. Both sends are best-effort.
    notifyLater(c, notifyLeft(c.env, db, { tripId, hikerSub: viewer }))
    const meetAt = Number(trip?.meet_at ?? 0)
    if (meetAt > now() && meetAt - now() <= DROPOUT_ALERT_WINDOW_MS) {
      notifyLater(c, notifyOrganiser(c.env, db, { tripId, hikerSub: viewer }))
    }
  }
  const row = await db.prepare(`${TRIP_SELECT} WHERE p.id = ?`).bind(viewer, viewer, tripId).first()
  if (!row) return c.json({ error: 'Not found.' }, 404)
  return privateJson(c, { trip: mapTrip(row as Record<string, unknown>) })
})


trips.post('/:id/waitlist/claim', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const tripId = c.req.param('id')
  const rsvp = await db
    .prepare(`SELECT status, offer_expires_at FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, viewer)
    .first<{ status: string; offer_expires_at: number | null }>()
  if (!rsvp || rsvp.status !== 'waiting' || rsvp.offer_expires_at == null) {
    return c.json({ error: 'no_offer', message: 'No place is being held for you.' }, 409)
  }
  const at = now()
  if (Number(rsvp.offer_expires_at) <= at) {
    // This also hands the place to the next waiting hiker.
    await advanceWaitlist(c.env, db, tripId, (promise) => notifyLater(c, promise), at)
    return c.json({ error: 'offer_expired', message: 'That offer has expired. The next hiker has been offered the place.' }, 409)
  }
  const trip = await db
    .prepare(`SELECT id, capacity, status, meet_at, under_18, supervision, min_age, max_age FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; capacity: number | null; status: string; meet_at: number; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null }>()
  if (!trip || trip.status !== 'open' || Number(trip.meet_at) <= at) {
    return c.json({ error: 'closed', message: 'This hike is no longer taking hikers.' }, 409)
  }
  const claimBlock = await juniorJoinBlock(db, viewer, trip)
  if (claimBlock) {
    return c.json({ error: claimBlock.error, message: claimBlock.message }, claimBlock.status as 403)
  }
  const capacity = capacityOf(trip.capacity)
  if (capacity) {
    const going = await db
      .prepare(`SELECT COUNT(*) AS n FROM rsvps r WHERE r.trip_id = ? AND ${ACTIVE_RSVP}`)
      .bind(tripId)
      .first<{ n: number }>()
    if (Number(going?.n ?? 0) >= capacity) {
      await db
        .prepare(`UPDATE rsvps SET offer_expires_at = NULL WHERE trip_id = ? AND hiker_sub = ? AND status = 'waiting'`)
        .bind(tripId, viewer)
        .run()
      return c.json({ error: 'hike_full', message: 'That place has already been taken.' }, 409)
    }
  }
  const claimed = await db
    .prepare(
      `UPDATE rsvps SET status = 'accepted', offer_expires_at = NULL
       WHERE trip_id = ? AND hiker_sub = ? AND status = 'waiting' AND offer_expires_at = ?`,
    )
    .bind(tripId, viewer, rsvp.offer_expires_at)
    .run()
  if (Number(claimed.meta.changes ?? 0) === 0) {
    return c.json({ error: 'offer_changed', message: 'That offer is no longer available.' }, 409)
  }
  await purgeHomeCache(c.req.raw)
  notifyLater(c, notifyPromoted(c.env, db, { tripId, hikerSub: viewer }))
  return privateJson(c, { ok: true, status: 'accepted' })
})

trips.post('/:id/photos', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await db.prepare(`SELECT id, title, organizer_sub FROM trips WHERE id = ?`).bind(tripId).first<{ id: string; title: string; organizer_sub: string }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  const admin = isAdminUser(c.env, user)
  const joined = await db.prepare(`SELECT 1 AS ok FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`).bind(tripId, user.sub).first()
  const canAdd = admin || trip.organizer_sub === user.sub || Boolean(joined)
  if (!canAdd) return c.json({ error: 'forbidden', message: 'Only hikers who joined this hike can add photos.' }, 403)
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Photo uploads need R2 storage named FILES.' }, 503)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size < 1) return c.json({ error: 'Choose a photo to upload.' }, 400)
  if (!file.type.startsWith('image/')) return c.json({ error: 'Please upload an image file.' }, 400)
  if (file.size > 12 * 1024 * 1024) return c.json({ error: 'Photo is too large (max 12 MB).' }, 400)
  const captionRaw = form.get('caption')
  const caption = typeof captionRaw === 'string' && captionRaw.trim() ? captionRaw.trim().slice(0, 160) : null
  const taggedRaw = form.get('tagged')
  const taggedSubs = typeof taggedRaw === 'string' ? taggedRaw.split(',').map((s) => s.trim()).filter(Boolean) : []
  const photoId = id()
  const key = `trips/${tripId}/${photoId}`
  const body = await readImageUpload(file)
  await bucket.put(key, body, { httpMetadata: { contentType: file.type } })
  const t = now()
  await db
    .prepare(`INSERT INTO trip_photos (id, trip_id, object_key, caption, uploader_sub, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(photoId, tripId, key, caption, user.sub, t)
    .run()
  if (taggedSubs.length) {
    await db.batch(
      taggedSubs.map((sub) =>
        db.prepare(`INSERT OR IGNORE INTO trip_photo_tags (photo_id, hiker_sub) VALUES (?, ?)`).bind(photoId, sub),
      ),
    )
  }
  const tagged = taggedSubs.length
    ? await db
        .prepare(`SELECT h.sub, h.name FROM hikers h WHERE h.sub IN (${taggedSubs.map(() => '?').join(',')})`)
        .bind(...taggedSubs)
        .all<{ sub: string; name: string }>()
    : { results: [] }
  return c.json({
    photo: {
      id: photoId,
      src: `/api/gallery/file/${encodeURIComponent(photoId)}`,
      static: false,
      caption,
      createdAt: t,
      createdBy: user.sub,
      tripId,
      tripTitle: trip.title,
      tagged: (tagged.results ?? []).map((r) => ({ sub: r.sub, name: r.name })),
    },
  }, 201)
})

trips.delete('/:id', async (c) => {
  const db = c.get('db')
  const owner = c.get('user').sub
  const tripId = c.req.param('id')
  const existing = await db
    .prepare(
      `SELECT organizer_sub, title, meet_at, timezone, meeting_point, status, provenance FROM trips WHERE id = ?`,
    )
    .bind(tripId)
    .first<{
      organizer_sub: string
      title: string
      meet_at: number
      timezone: string | null
      meeting_point: string | null
      status: string
      provenance: string | null
    }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  // Only the Master Admin can delete a hike, regardless of provenance or
  // organiser. Frontend controls only visibility; this is the real gate.
  if (!isMasterAdmin(c.env, c.get('user'))) {
    return c.json({ error: 'Only the Master Admin can delete hikes.' }, 403)
  }
  // The roster goes with the trip row, so collect who to tell before deleting.
  // A hike that already happened is history, not a cancellation to announce.
  const cancelledNotice =
    existing.status === 'open' && Number(existing.meet_at) > now()
      ? {
          tripId,
          tripTitle: existing.title,
          meetAt: Number(existing.meet_at),
          timezone: existing.timezone,
          meetingPoint: existing.meeting_point,
          recipients: await acceptedRecipients(db, tripId),
        }
      : null
  const posterRows = await postersFor(db, tripId)
  const juniorParentRows = (
    await db.prepare(`SELECT DISTINCT h.parent_sub AS parent_sub, h.sub AS junior_sub FROM hikers h JOIN rsvps r ON r.hiker_sub = h.sub WHERE r.trip_id = ? AND h.parent_sub IS NOT NULL`).bind(tripId).all()
  ).results ?? []

  // Cancel carpool offers and requests before deleting the trip
  const affectedRiders = await db.prepare(`SELECT DISTINCT r.hiker_sub FROM rsvps r WHERE r.trip_id = ? AND r.ride_driver_sub IS NOT NULL`).bind(tripId).all<{ hiker_sub: string }>()
  const affectedDrivers = await db.prepare(`SELECT DISTINCT driver_sub FROM trip_ride_offers WHERE trip_id = ? AND status <> 'cancelled'`).bind(tripId).all<{ driver_sub: string }>()
  const reason = 'Hike has been cancelled.'
  await db.prepare(`UPDATE trip_ride_offers SET status = 'cancelled', cancel_reason = ?, cancelled_at = ?, updated_at = ? WHERE trip_id = ? AND status <> 'cancelled'`).bind(reason, now(), now(), tripId).run()
  await db.prepare(`UPDATE trip_ride_requests SET status = 'cancelled', decided_by = ?, decided_at = ?, updated_at = ? WHERE trip_id = ? AND status IN ('pending','confirmed','waitlisted')`).bind(owner, now(), now(), tripId).run()
  await db.batch([
    db.prepare(`DELETE FROM rsvps WHERE trip_id = ?`).bind(tripId),
    db.prepare(`DELETE FROM hike_attendance WHERE trip_id = ?`).bind(tripId),
    db.prepare(`DELETE FROM hike_closings WHERE trip_id = ?`).bind(tripId),
    db.prepare(`DELETE FROM junior_alternative_supervision WHERE trip_id = ?`).bind(tripId),
    db.prepare(`DELETE FROM junior_alternative_consents WHERE trip_id = ?`).bind(tripId),
    db.prepare(`DELETE FROM junior_alternative_tokens WHERE trip_id = ?`).bind(tripId),
    ...posterRows.map((row) => db.prepare(`DELETE FROM trip_photos WHERE id = ?`).bind(row.id)),
    db.prepare(`DELETE FROM trips WHERE id = ?`).bind(tripId),
  ])
  // Cancelling and deleting are this one route, so one purge covers both: the
  // cached page would otherwise keep advertising a hike that is off.
  await purgeHomeCache(c.req.raw)
  for (const row of posterRows) {
    try {
      await c.env.FILES?.delete(row.object_key)
    } catch (error) {
      console.error('[trips] could not delete the poster', error)
    }
  }
  if (cancelledNotice && cancelledNotice.recipients.length) {
    notifyLater(c, broadcastTripCancelled(c.env, db, cancelledNotice))
  }
  for (const row of juniorParentRows as { parent_sub: string; junior_sub: string }[]) {


  // Notify affected carpool passengers

  for (const rider of affectedRiders.results ?? []) {

    await createNotification(db, {

      recipientSub: String(rider.hiker_sub),

      recipientRole: 'member',

      type: 'carpool_cancelled',

      title: 'Your ride was cancelled',

      body: `The associated hike "${existing.title}" has been cancelled. Your ride arrangement is no longer available. Please check your upcoming activities.`,

      link: '/schedule',

    })

  }

  // Notify affected carpool drivers

  for (const driver of affectedDrivers.results ?? []) {

    await createNotification(db, {

      recipientSub: String(driver.driver_sub),

      recipientRole: 'member',

      type: 'carpool_driver_cancelled',

      title: 'Your ride was cancelled',

      body: `The associated hike "${existing.title}" has been cancelled. Your ride offer has been automatically cancelled.`,

      link: '/schedule',

    })

  }

  // Notify admin/master admin about carpool auto-cancellation

  await notifyHikeLeaders(db, {

    tripId,

    title: 'Hike cancelled and carpool auto-cancelled',

    body: `The hike "${existing.title}" has been cancelled. All associated carpool offers and ride requests have been automatically cancelled. Affected members have been notified.`,

    excludeSub: owner,

    type: 'trip_cancelled_carpool',

  })
    const junior = await loadFreshJunior(db, row.junior_sub)
    notifyLater(c, createNotification(db, {
      recipientSub: row.parent_sub, recipientRole: 'member', type: 'junior_trip_cancelled',
      title: 'Junior Hiker hike cancelled',
      body: `${junior ? juniorDisplayName(junior) : 'Your Junior Hiker'} will not attend "${existing.title}" because the hike was cancelled.`,
      link: '/schedule',
    }))
  }
  // Record audit entry for the trip deletion
  await recordAudit(db, {
    actor: c.get('user'),
    action: 'trip.delete',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: existing.title,
    details: {
      organiser: existing.organizer_sub,
      provenance: existing.provenance,
      status: existing.status,
      meetAt: existing.meet_at,
    },
  })
  return privateJson(c, { ok: true })
})

/** GET /api/trips/:id/waitlist – get waiting list for a trip (organiser only) */
trips.get('/:id/waitlist', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await db.prepare(`SELECT organizer_sub FROM trips WHERE id = ?`).bind(tripId).first<{ organizer_sub: string }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.organizer_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser can see the waitlist.' }, 403)
  }
  const rows = await db
    .prepare(`SELECT r.id, r.status, r.note, h.sub, h.name, h.hue, h.picture
       FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ? AND r.status = 'waiting'
       ORDER BY r.created_at ASC`)
    .bind(tripId)
    .all<{ id: string; status: string; note: string; sub: string; name: string; hue: number; picture: string | null }>()
  const waiting = (rows.results ?? []).map((r) => ({
    id: r.id,
    hikerSub: r.sub,
    status: r.status,
    note: r.note,
    name: r.name,
    hue: r.hue,
    picture: r.picture,
  }))
  return privateJson(c, { waiting })
})

/** Promote the first person from waiting to accepted when someone drops out.
 * Body: { hikerSub: string }
 * Only the organiser (or admin) may promote.
 */
adminManager.post('/:tripId/promote-waiting', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('tripId')
  const body = await c.req.json<{ hikerSub?: string }>().catch(() => ({}) as { hikerSub?: string })
  const hikerSub = body?.hikerSub
  if (!hikerSub) return c.json({ error: 'hikerSub is required.' }, 400)

  const trip = await db
    .prepare(`SELECT organizer_sub, capacity, under_18, supervision, min_age, max_age FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ organizer_sub: string; capacity: number | null; under_18: string | null; supervision: string | null; min_age: number | null; max_age: number | null }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  if (trip.organizer_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser can promote from waiting.' }, 403)
  }

  // Only a hiker actually on this waitlist can be promoted; otherwise a typo
  // would rewrite a cancelled or rejected RSVP straight to accepted.
  const waiting = await db
    .prepare(`SELECT hiker_sub FROM rsvps WHERE trip_id = ? AND hiker_sub = ? AND status = 'waiting'`)
    .bind(tripId, hikerSub)
    .first<{ hiker_sub: string }>()
  if (!waiting) return c.json({ error: 'not_waiting', message: 'That hiker is not on the waitlist.' }, 409)

  const promoteBlock = await juniorJoinBlock(db, hikerSub, { id: tripId, under_18: trip.under_18, supervision: trip.supervision, min_age: trip.min_age, max_age: trip.max_age })
  if (promoteBlock) {
    return c.json({ error: promoteBlock.error, message: promoteBlock.message }, promoteBlock.status as 403)
  }

  // Promotion never overfills the hike. Other hikers' live offers hold their
  // places too, but this hiker's own offer is not a reason to block them.
  if (trip.capacity != null) {
    const reserved = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM rsvps
         WHERE trip_id = ?
           AND (status IN ('accepted', 'checked_in')
             OR (status = 'waiting' AND offer_expires_at IS NOT NULL AND offer_expires_at > ? AND hiker_sub != ?))`,
      )
      .bind(tripId, now(), hikerSub)
      .first<{ n: number }>()
    if (Number(reserved?.n ?? 0) >= Number(trip.capacity)) {
      return c.json({ error: 'hike_full', message: 'A place has to open up before the waitlist moves.' }, 409)
    }
  }

  await db
    .prepare(`UPDATE rsvps SET status = 'accepted', offer_expires_at = NULL WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, hikerSub)
    .run()
  // The going count moved for every visitor, not only for the hiker promoted.
  await purgeHomeCache(c.req.raw)
  notifyLater(c, notifyPromoted(c.env, db, { tripId, hikerSub }))

  // Everything still waiting keeps its join order, so the next name is simply
  // the earliest one left.
  const nextWaiting = await db
    .prepare(`SELECT hiker_sub FROM rsvps WHERE trip_id = ? AND status = 'waiting' ORDER BY created_at ASC LIMIT 1`)
    .bind(tripId)
    .first<{ hiker_sub: string }>()

  return privateJson(c, { ok: true, promoted: hikerSub, nextWaiting: nextWaiting?.hiker_sub ?? null })
})
