import { Hono, type Context } from 'hono'

import { isMasterAdmin } from '../admin'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { id, now } from '../db'
import type { AppContext } from '../env'
import { syncMemberHall } from '../hall'
import { canApproveEquipmentException, canCloseHike, canDecideSupervision, leaderRoleFor, type LeaderRole } from '../leader'
import { createNotification } from '../notifications-helper'
import { effectiveJuniorStatus, hasSignedJuniorConsent, loadFreshJunior } from '../junior'
import { juniorSupervisionDecision, juniorSupervisionMode } from './trips'
import { GEAR_ITEMS, parseGear } from '../../shared/gear'
import { ageYearsAt, isUnder18 } from '../../shared/junior'
import {
  BRIEFING_ITEMS,
  EQUIPMENT_STATUSES,
  INCIDENT_CATEGORIES,
  NOTE_KINDS,
  OPERATION_KINDS,
  type EquipmentStatus,
  type LeaderBriefing,
  type LeaderCarpool,
  type LeaderCounts,
  type LeaderDashboard,
  type LeaderEmergencyPerson,
  type LeaderAttendanceStatus,
  type LeaderAttendanceSummary,
  type LeaderEquipmentRow,
  type LeaderHikeSummary,
  type LeaderIncident,
  type LeaderNote,
  type LeaderReadinessRow,
  type LeaderJunior,
  type LeaderOperation,
  type LeaderParticipant,
  type LeaderReport,
} from '../../shared/leader'

export const leaderRoutes = new Hono<AppContext>()

const LIVE_STATUS = new Set(['accepted', 'checked_in', 'pending', 'waiting'])
const CONFIRMED_STATUS = new Set(['accepted', 'checked_in'])
const LIVE = `r.status IN ('accepted','checked_in','pending','waiting')`
const CONFIRMED = `r.status IN ('accepted','checked_in')`

interface TripRow {
  id: string
  organizer_sub: string
  title: string
  category: string
  status: string
  meet_at: number
  ends_at: number | null
  timezone: string | null
  meeting_point: string | null
  required_gear: string | null
  under_18: string | null
  supervision: string | null
  completed_at: number | null
  safe_at: number | null
  trail_name: string | null
  trail_region: string | null
  distance_km: number | null
  elevation_m: number | null
  difficulty: string | null
}

const TRIP_COLUMNS = `
  p.id, p.organizer_sub, p.title, p.category, p.status, p.meet_at, p.ends_at, p.timezone,
  p.meeting_point, p.required_gear, p.under_18, p.supervision, p.completed_at, p.safe_at,
  t.name AS trail_name, t.region AS trail_region, t.distance_km, t.elevation_m, t.difficulty`

const TRIP_FROM = `FROM trips p LEFT JOIN trails t ON t.id = p.trail_id`

async function loadTrip(db: D1Database, tripId: string): Promise<TripRow | null> {
  return (
    (await db.prepare(`SELECT ${TRIP_COLUMNS} ${TRIP_FROM} WHERE p.id = ?`).bind(tripId).first<TripRow>()) ?? null
  )
}

function gearLabel(key: string): string {
  return GEAR_ITEMS.find((item) => item.key === key)?.label ?? key
}

function hikeBase(trip: TripRow, role: LeaderRole) {
  return {
    id: trip.id,
    title: trip.title,
    meetAt: Number(trip.meet_at),
    endsAt: trip.ends_at == null ? null : Number(trip.ends_at),
    timezone: trip.timezone,
    status: trip.status,
    category: trip.category,
    meetingPoint: trip.meeting_point,
    trailName: trip.trail_name,
    trailRegion: trip.trail_region,
    distanceKm: trip.distance_km == null ? null : Number(trip.distance_km),
    elevationM: trip.elevation_m == null ? null : Number(trip.elevation_m),
    difficulty: trip.difficulty,
    completedAt: trip.completed_at == null ? null : Number(trip.completed_at),
    safeAt: trip.safe_at == null ? null : Number(trip.safe_at),
    role,
  }
}

/** The hikes this member may operate: their own, plus every hike they were assigned. */
leaderRoutes.get('/hikes', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const master = isMasterAdmin(c.env, user)
  const rows = (
    master
      ? await db
          .prepare(`SELECT ${TRIP_COLUMNS} ${TRIP_FROM} ORDER BY p.meet_at DESC LIMIT 120`)
          .all<TripRow>()
      : await db
          .prepare(
            `SELECT ${TRIP_COLUMNS} ${TRIP_FROM}
             WHERE p.organizer_sub = ? OR p.id IN (SELECT trip_id FROM hike_leader_access WHERE hiker_sub = ?)
             ORDER BY p.meet_at DESC LIMIT 120`,
          )
          .bind(user.sub, user.sub)
          .all<TripRow>()
  ).results ?? []

  const hikes: LeaderHikeSummary[] = []
  for (const trip of rows) {
    const role = await leaderRoleFor(db, c.env, user, trip)
    if (!role) continue
    const counts = await db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN ${LIVE} THEN 1 ELSE 0 END), 0) AS registered,
           COALESCE(SUM(CASE WHEN ${CONFIRMED} THEN 1 ELSE 0 END), 0) AS confirmed,
           COALESCE(SUM(CASE WHEN r.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending
         FROM rsvps r WHERE r.trip_id = ?`,
      )
      .bind(trip.id)
      .first<{ registered: number; confirmed: number; pending: number }>()
    const attended = await db
      .prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = ?`)
      .bind(trip.id)
      .first<{ n: number }>()
    hikes.push({
      ...hikeBase(trip, role),
      counts: {
        registered: Number(counts?.registered ?? 0),
        confirmed: Number(counts?.confirmed ?? 0),
        pending: Number(counts?.pending ?? 0),
        attended: Number(attended?.n ?? 0),
      },
    })
  }
  return privateJson(c, { hikes })
})

leaderRoutes.get('/hikes/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('id')
  const trip = await loadTrip(db, tripId)
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  const role = await leaderRoleFor(db, c.env, user, trip)
  if (!role) {
    return c.json(
      { error: 'forbidden', message: 'Only an assigned leader, the organiser or the master admin can open this dashboard.' },
      403,
    )
  }
  const dashboard = await dashboardFor(db, trip, role)
  // Reading the emergency section is an operational act. Log it, at most once an
  // hour per leader and hike, so the audit log stays readable.
  const recent = await db
    .prepare(
      `SELECT 1 AS ok FROM audit_log WHERE actor_sub = ? AND action = 'leader.emergency_viewed' AND target_id = ? AND created_at > ? LIMIT 1`,
    )
    .bind(user.sub, tripId, now() - 3_600_000)
    .first<{ ok: number }>()
  if (!recent) {
    await recordAudit(db, {
      actor: user,
      action: 'leader.emergency_viewed',
      targetType: 'trip',
      targetId: tripId,
      targetLabel: trip.title,
      details: { role },
    })
  }
  return privateJson(c, dashboard)
})

async function dashboardFor(db: D1Database, trip: TripRow, role: LeaderRole): Promise<LeaderDashboard> {
  const rows =
    (
      await db
        .prepare(
          `SELECT h.sub, h.name, h.picture, h.avatar_key, h.hue, h.membership_number,
                  h.mobile_number, h.phone, h.whatsapp_number, h.email, h.date_of_birth,
                  h.junior_status, h.junior_approved_at, h.junior_withdrawn_at,
                  h.parent_sub, h.guardian_name, h.guardian_relationship, h.guardian_email, h.guardian_mobile,
                  h.gear, h.emergency_name, h.emergency_relation, h.emergency_phone,
                  h.blood_type, h.medical_notes, h.allergies, h.medications,
                  r.status, r.note, r.offer_ride, r.need_ride, r.ride_seats,
                  r.ride_pickup, r.ride_driver_sub,
                  (SELECT a.created_at FROM hike_attendance a WHERE a.trip_id = r.trip_id AND a.hiker_sub = h.sub) AS attendance_at
           FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
           WHERE r.trip_id = ?
           ORDER BY h.name COLLATE NOCASE`,
        )
        .bind(trip.id)
        .all<Record<string, unknown>>()
    ).results ?? []

  const attendanceRows =
    (
      await db
        .prepare(
          `SELECT s.hiker_sub, s.status, s.note, s.recorded_at, h.name AS by_name
           FROM trip_attendance_status s LEFT JOIN hikers h ON h.sub = s.recorded_by
           WHERE s.trip_id = ?`,
        )
        .bind(trip.id)
        .all<{ hiker_sub: string; status: string; note: string | null; recorded_at: number; by_name: string | null }>()
    ).results ?? []
  const attendanceBySub = new Map(attendanceRows.map((row) => [String(row.hiker_sub), row]))

  const rowBySub = new Map(rows.map((row) => [String(row.sub), row]))
  const nameBySub = new Map(rows.map((row) => [String(row.sub), String(row.name)]))
  const participants: LeaderParticipant[] = rows.map((row) => {
    const sub = String(row.sub)
    return {
      sub,
      name: String(row.name),
      picture: (row.picture as string | null) ?? null,
      avatarKey: (row.avatar_key as string | null) ?? null,
      hue: Number(row.hue ?? 0),
      membershipNumber: (row.membership_number as string | null) ?? null,
      mobileNumber: ((row.mobile_number as string | null) ?? (row.phone as string | null)) ?? null,
      whatsappNumber: ((row.whatsapp_number as string | null) ?? (row.phone as string | null)) ?? null,
      email: (row.email as string | null) ?? null,
      status: String(row.status ?? ''),
      attendanceMarkedAt: row.attendance_at == null ? null : Number(row.attendance_at),
      attendance: (() => {
        const found = attendanceBySub.get(sub)
        return {
          status: (found?.status as LeaderAttendanceStatus | undefined) ?? null,
          at: found ? Number(found.recorded_at) : null,
          by: found?.by_name ?? null,
          note: found?.note ?? null,
        }
      })(),
      note: (row.note as string | null) ?? null,
      isJunior: isUnder18((row.date_of_birth as string | null) ?? null),
      age: ageYearsAt((row.date_of_birth as string | null) ?? null),
      gear: parseGear(row.gear as string | null),
      duplicated: false,
      carpool: {
        isDriver: (row.offer_ride as string | null) != null || Number(row.ride_seats ?? 0) > 0,
        seats: Number(row.ride_seats ?? 0),
        offer: (row.offer_ride as string | null) ?? null,
        needsRide: Number(row.need_ride ?? 0),
        pickup: (row.ride_pickup as string | null) ?? null,
        driverSub: (row.ride_driver_sub as string | null) ?? null,
        driverName: row.ride_driver_sub == null ? null : nameBySub.get(String(row.ride_driver_sub)) ?? null,
      },
    }
  })

  // The unique index stops a second RSVP now; this still flags a legacy pair.
  const seen = new Set<string>()
  for (const participant of participants) {
    if (seen.has(participant.sub)) participant.duplicated = true
    seen.add(participant.sub)
  }

  // Junior supervision uses the same decision the join gate makes, so the
  // dashboard can never report something the backend would refuse.
  const mode = juniorSupervisionMode({ under_18: trip.under_18, supervision: trip.supervision })
  const alternative = await db
    .prepare(`SELECT supervisor_name, status, expires_at FROM junior_alternative_supervision WHERE trip_id = ?`)
    .bind(trip.id)
    .first<{ supervisor_name: string | null; status: string; expires_at: number | null }>()
  const confirmations =
    (
      await db
        .prepare(`SELECT hiker_sub, confirmed_at, note FROM trip_junior_confirmations WHERE trip_id = ?`)
        .bind(trip.id)
        .all<{ hiker_sub: string; confirmed_at: number; note: string | null }>()
    ).results ?? []
  const confirmationBySub = new Map(confirmations.map((row) => [String(row.hiker_sub), row]))
  const juniors: LeaderJunior[] = []
  for (const participant of participants.filter((entry) => entry.isJunior)) {
    const fresh = await loadFreshJunior(db, participant.sub)
    if (!fresh) continue
    const decision = await juniorSupervisionDecision(db, trip.id, fresh as never, mode)
    const approved = effectiveJuniorStatus(fresh as never) === 'approved'
    const consentSigned = approved && (await hasSignedJuniorConsent(db, participant.sub))
    const parentSub = (fresh.parent_sub as string | null) ?? null
    const parentOnHike = parentSub
      ? participants.some(
          (entry) => entry.sub === parentSub && (entry.status === 'accepted' || entry.status === 'checked_in'),
        )
      : false
    let route = 'blocked'
    if (!decision.blockReason) route = decision.parentRegistered ? 'parent_accompanying' : 'alternative'
    juniors.push({
      sub: participant.sub,
      name: participant.name,
      age: participant.age,
      guardianName: (fresh.guardian_name as string | null) ?? null,
      guardianRelationship: (fresh.guardian_relationship as string | null) ?? null,
      guardianEmail: (fresh.guardian_email as string | null) ?? null,
      guardianMobile: (fresh.guardian_mobile as string | null) ?? null,
      consentApproved: approved,
      consentSigned,
      parentSub,
      parentName: parentSub ? nameBySub.get(parentSub) ?? null : null,
      parentOnHike,
      alternativeSupervisor: alternative?.supervisor_name ?? null,
      alternativeApproved: decision.alternativeApproved,
      route,
      blockReason: decision.blockReason,
      tone: decision.blockReason ? 'critical' : 'ok',
      supervisionConfirmed: confirmationBySub.has(participant.sub),
      supervisionConfirmedAt: confirmationBySub.get(participant.sub)
        ? Number(confirmationBySub.get(participant.sub)!.confirmed_at)
        : null,
      supervisionNote: confirmationBySub.get(participant.sub)?.note ?? null,
    })
  }

  // Emergency details come from the member's own registration record. They are
  // never copied, and this payload is only sent to an operational role.
  const emergency: LeaderEmergencyPerson[] = participants
    .filter((entry) => LIVE_STATUS.has(entry.status))
    .map((entry) => {
      const row = rowBySub.get(entry.sub) ?? {}
      return {
        sub: entry.sub,
        name: entry.name,
        emergencyName: (row.emergency_name as string | null) ?? null,
        emergencyRelation: (row.emergency_relation as string | null) ?? null,
        emergencyPhone: (row.emergency_phone as string | null) ?? null,
        bloodType: (row.blood_type as string | null) ?? null,
        medicalNotes: (row.medical_notes as string | null) ?? null,
        allergies: (row.allergies as string | null) ?? null,
        medications: (row.medications as string | null) ?? null,
      }
    })

  const carpool: LeaderCarpool = { drivers: [], unassigned: [], seatsOffered: 0, seatsTaken: 0, seatsRemaining: 0 }
  const live = participants.filter((entry) => LIVE_STATUS.has(entry.status))
  for (const participant of live) {
    if (participant.carpool.isDriver) {
      carpool.drivers.push({
        sub: participant.sub,
        name: participant.name,
        offer: participant.carpool.offer,
        seats: participant.carpool.seats,
        riders: participants
          .filter((rider) => rider.carpool.driverSub === participant.sub)
          .map((rider) => ({ sub: rider.sub, name: rider.name, pickup: rider.carpool.pickup })),
        overbooked: false,
      })
      carpool.seatsOffered += participant.carpool.seats
    }
    if (participant.carpool.driverSub) carpool.seatsTaken += participant.carpool.needsRide
    if (participant.carpool.needsRide > 0 && !participant.carpool.driverSub) {
      carpool.unassigned.push({
        sub: participant.sub,
        name: participant.name,
        needsRide: participant.carpool.needsRide,
        pickup: participant.carpool.pickup,
      })
    }
  }
  carpool.seatsRemaining = Math.max(0, carpool.seatsOffered - carpool.seatsTaken)
  for (const driver of carpool.drivers) {
    driver.overbooked = driver.riders.reduce((sum, rider) => {
      const found = participants.find((entry) => entry.sub === rider.sub)
      return sum + (found?.carpool.needsRide ?? 1)
    }, 0) > driver.seats
  }

  // Smart Carpooling adds the request flow and the ride history. These counts
  // come from the same tables the member board reads.
  const rideCounts = await db
    .prepare(
      `SELECT SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) AS waitlisted
       FROM trip_ride_requests WHERE trip_id = ?`,
    )
    .bind(trip.id)
    .first<{ pending: number | null; waitlisted: number | null }>()
  const cancelledOffers = await db
    .prepare(`SELECT COUNT(*) AS n FROM trip_ride_offers WHERE trip_id = ? AND status = 'cancelled'`)
    .bind(trip.id)
    .first<{ n: number }>()
  carpool.pendingRequests = Number(rideCounts?.pending ?? 0)
  carpool.waitlisted = Number(rideCounts?.waitlisted ?? 0)
  carpool.cancelledOffers = Number(cancelledOffers?.n ?? 0)
  const pickups = new Map<string, number>()
  for (const participant of live) {
    if (!participant.carpool.pickup) continue
    pickups.set(participant.carpool.pickup, (pickups.get(participant.carpool.pickup) ?? 0) + participant.carpool.needsRide)
  }
  carpool.pickups = [...pickups.entries()]
    .map(([place, count]) => ({ place, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)

  const requiredGear = parseGear(trip.required_gear)
  const checkRows =
    (
      await db
        .prepare(`SELECT hiker_sub, item, status, note, remarks FROM trip_equipment_checks WHERE trip_id = ?`)
        .bind(trip.id)
        .all<{ hiker_sub: string; item: string; status: string; note: string | null; remarks: string | null }>()
    ).results ?? []
  const checkMap = new Map(checkRows.map((row) => [`${row.hiker_sub}:${row.item}`, row]))
  const equipmentRows: LeaderEquipmentRow[] = participants
    .filter((entry) => CONFIRMED_STATUS.has(entry.status) || entry.status === 'pending')
    .map((entry) => {
      const items = requiredGear.map((key) => {
        const found = checkMap.get(`${entry.sub}:${key}`)
        return {
          item: key,
          label: gearLabel(key),
          status: (found?.status as EquipmentStatus | undefined) ?? 'not_checked',
          note: found?.note ?? null,
          remarks: found?.remarks ?? null,
        }
      })
      return {
        sub: entry.sub,
        name: entry.name,
        items,
        missing: items.filter((item) => item.status === 'missing').map((item) => item.label),
        notSuitable: items.filter((item) => item.status === 'not_suitable').map((item) => item.label),
        unchecked: items.filter((item) => item.status === 'not_checked' || item.status === 'pending').length,
      }
    })
  const equipment = {
    rows: equipmentRows,
    summary: {
      checked: equipmentRows.filter(
        (row) => row.items.length > 0 && row.unchecked === 0 && row.missing.length === 0 && row.notSuitable.length === 0,
      ).length,
      missing: equipmentRows.filter((row) => row.missing.length > 0).length,
      unchecked: equipmentRows.filter((row) => row.unchecked > 0).length,
    },
  }

  const briefingRows =
    (
      await db
        .prepare(`SELECT item, done_at FROM trip_briefing WHERE trip_id = ?`)
        .bind(trip.id)
        .all<{ item: string; done_at: number }>()
    ).results ?? []
  const briefing: LeaderBriefing[] = BRIEFING_ITEMS.map((entry) => {
    const found = briefingRows.find((row) => row.item === entry.key)
    return { key: entry.key, label: entry.label, done: Boolean(found), doneAt: found ? Number(found.done_at) : null }
  })

  const operations: LeaderOperation[] =
    (
      (
        await db
          .prepare(
            `SELECT o.id, o.kind, o.note, o.created_at, o.created_by, h.name AS by_name
             FROM trip_operations o LEFT JOIN hikers h ON h.sub = o.created_by
             WHERE o.trip_id = ? ORDER BY o.created_at DESC LIMIT 100`,
          )
          .bind(trip.id)
          .all<Record<string, unknown>>()
      ).results ?? []
    ).map((row) => ({
      id: String(row.id),
      kind: String(row.kind),
      note: (row.note as string | null) ?? null,
      createdAt: Number(row.created_at),
      bySub: String(row.created_by),
      byName: (row.by_name as string | null) ?? null,
    }))

  const reportRow = await db
    .prepare(`SELECT * FROM trip_reports WHERE trip_id = ?`)
    .bind(trip.id)
    .first<Record<string, unknown>>()
  const report: LeaderReport | null = reportRow
    ? {
        headcount: reportRow.headcount == null ? null : Number(reportRow.headcount),
        withdrawn: reportRow.withdrawn == null ? null : Number(reportRow.withdrawn),
        incidents: Number(reportRow.incidents ?? 0) === 1,
        incidentsNote: (reportRow.incidents_note as string | null) ?? null,
        lostGear: (reportRow.lost_gear as string | null) ?? null,
        observations: (reportRow.observations as string | null) ?? null,
        status: String(reportRow.status ?? 'draft') as LeaderReport['status'],
        submittedAt: Number(reportRow.submitted_at ?? 0),
        submittedBy: String(reportRow.submitted_by ?? ''),
        verifiedAt: reportRow.verified_at == null ? null : Number(reportRow.verified_at),
      }
    : null

  const incidentRows =
    (
      await db
        .prepare(
          `SELECT i.*, h.name AS created_name FROM trip_incidents i
           LEFT JOIN hikers h ON h.sub = i.created_by
           WHERE i.trip_id = ? ORDER BY i.occurred_at DESC LIMIT 100`,
        )
        .bind(trip.id)
        .all<Record<string, unknown>>()
    ).results ?? []
  const incidents: LeaderIncident[] = incidentRows.map((row) => ({
    id: String(row.id),
    category: String(row.category),
    description: String(row.description),
    people: (row.people as string | null) ?? null,
    immediateAction: (row.immediate_action as string | null) ?? null,
    escalation: (row.escalation as string | null) ?? null,
    followUp: (row.follow_up as string | null) ?? null,
    occurredAt: Number(row.occurred_at),
    photoUrl: row.photo_key
      ? `/api/leader/hikes/${encodeURIComponent(trip.id)}/incidents/${encodeURIComponent(String(row.id))}/photo`
      : null,
    createdAt: Number(row.created_at),
    createdBy: String(row.created_by),
    createdByName: (row.created_name as string | null) ?? null,
  }))

  const noteRows =
    (
      await db
        .prepare(
          `SELECT n.*, h.name AS created_name, p.name AS participant_name
           FROM trip_notes n LEFT JOIN hikers h ON h.sub = n.created_by
           LEFT JOIN hikers p ON p.sub = n.participant_sub
           WHERE n.trip_id = ? ORDER BY n.created_at DESC LIMIT 100`,
        )
        .bind(trip.id)
        .all<Record<string, unknown>>()
    ).results ?? []
  const notes: LeaderNote[] = noteRows.map((row) => ({
    id: String(row.id),
    kind: String(row.kind),
    body: String(row.body),
    participantSub: (row.participant_sub as string | null) ?? null,
    participantName: (row.participant_name as string | null) ?? null,
    createdAt: Number(row.created_at),
    createdBy: String(row.created_by),
    createdByName: (row.created_name as string | null) ?? null,
  }))

  const leaders: LeaderDashboard['leaders'] = []
  const organiser = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(trip.organizer_sub).first<{ name: string }>()
  if (organiser) leaders.push({ sub: trip.organizer_sub, name: organiser.name, role: 'organiser' })
  const granted =
    (
      await db
        .prepare(
          `SELECT a.hiker_sub, h.name FROM hike_leader_access a LEFT JOIN hikers h ON h.sub = a.hiker_sub
           WHERE a.trip_id = ? ORDER BY h.name COLLATE NOCASE`,
        )
        .bind(trip.id)
        .all<{ hiker_sub: string; name: string | null }>()
    ).results ?? []
  for (const row of granted) leaders.push({ sub: row.hiker_sub, name: row.name ?? row.hiker_sub, role: 'leader' })

  const attendanceSummary: LeaderAttendanceSummary = {
    present: participants.filter((entry) => entry.attendance.status === 'present').length,
    late: participants.filter((entry) => entry.attendance.status === 'late').length,
    notArrived: participants.filter((entry) => entry.attendance.status === 'not_arrived').length,
    withdrawn: participants.filter((entry) => entry.attendance.status === 'withdrawn').length,
    pending: participants.filter(
      (entry) =>
        CONFIRMED_STATUS.has(entry.status) &&
        entry.attendance.status == null &&
        entry.attendanceMarkedAt == null,
    ).length,
    selfMarked: participants.filter((entry) => entry.attendanceMarkedAt != null && entry.attendance.status == null).length,
  }

  // Readiness is a list of named checks, never one invented score. Each row
  // says exactly what is missing, and the hike's tone is the worst of them.
  const juniorBySub = new Map(juniors.map((junior) => [junior.sub, junior]))
  const equipmentBySub = new Map(equipmentRows.map((row) => [row.sub, row]))
  const readiness: LeaderReadinessRow[] = participants
    .filter((entry) => LIVE_STATUS.has(entry.status) || entry.attendance.status != null)
    .map((entry) => {
      const issues: LeaderReadinessRow['issues'] = []
      if (entry.status === 'pending' || entry.status === 'waiting') {
        issues.push({ label: 'Place not confirmed yet', tone: 'attention' })
      }
      if (entry.attendance.status === 'withdrawn') {
        issues.push({ label: 'Withdrawn from this hike', tone: 'na' })
      }
      if (entry.attendance.status === 'not_arrived') {
        issues.push({ label: 'Not arrived at the meeting point', tone: 'critical' })
      }
      if (CONFIRMED_STATUS.has(entry.status) && entry.attendance.status == null) {
        issues.push({ label: 'Attendance not recorded', tone: 'attention' })
      }
      const emergencyRow = rowBySub.get(entry.sub)
      if (!emergencyRow?.emergency_name || !emergencyRow?.emergency_phone) {
        issues.push({ label: 'Emergency contact missing', tone: 'critical' })
      }
      if (entry.carpool.needsRide > 0 && !entry.carpool.driverSub) {
        issues.push({ label: 'Needs a ride, not assigned', tone: 'attention' })
      }
      const junior = juniorBySub.get(entry.sub)
      if (junior) {
        if (junior.tone === 'critical') {
          issues.push({ label: junior.blockReason ?? 'Junior supervision not cleared', tone: 'critical' })
        } else if (!junior.supervisionConfirmed) {
          issues.push({ label: 'Supervision not confirmed by the leader', tone: 'attention' })
        }
      }
      const gear = equipmentBySub.get(entry.sub)
      if (gear) {
        if (gear.missing.length > 0) issues.push({ label: `Missing: ${gear.missing.join(', ')}`, tone: 'critical' })
        if (gear.notSuitable.length > 0) issues.push({ label: `Not suitable: ${gear.notSuitable.join(', ')}`, tone: 'critical' })
        if (gear.unchecked > 0) issues.push({ label: `${gear.unchecked} equipment item(s) not checked`, tone: 'attention' })
      }
      const tone = issues.some((issue) => issue.tone === 'critical')
        ? 'critical'
        : issues.some((issue) => issue.tone === 'attention')
          ? 'attention'
          : issues.length > 0
            ? 'na'
            : 'ok'
      return { sub: entry.sub, name: entry.name, tone, issues }
    })

  const counts: LeaderCounts = {
    registered: live.length,
    confirmed: participants.filter((entry) => CONFIRMED_STATUS.has(entry.status)).length,
    pending: participants.filter((entry) => entry.status === 'pending').length,
    attended: participants.filter((entry) => entry.attendanceMarkedAt != null || entry.status === 'checked_in').length,
    juniors: juniors.length,
    juniorProblems: juniors.filter((junior) => junior.tone === 'critical').length,
    equipmentMissing: equipment.summary.missing,
    equipmentUnchecked: equipment.summary.unchecked,
    equipmentChecked: equipment.summary.checked,
    carpoolUnassigned: carpool.unassigned.length,
    carpoolRequests: live.filter((entry) => entry.carpool.needsRide > 0).length,
    notArrived: attendanceSummary.notArrived,
    withdrawn: attendanceSummary.withdrawn,
    attendancePending: attendanceSummary.pending,
    outstandingActions: 0,
  }

  const outstanding: string[] = []
  if (counts.pending > 0) {
    outstanding.push(`${counts.pending} join request${counts.pending === 1 ? '' : 's'} waiting for a decision`)
  }
  for (const junior of juniors.filter((entry) => entry.tone === 'critical')) {
    outstanding.push(`${junior.name}: ${junior.blockReason}`)
  }
  if (equipment.summary.missing > 0) {
    outstanding.push(`${equipment.summary.missing} participant${equipment.summary.missing === 1 ? '' : 's'} with missing mandatory equipment`)
  }
  if (equipment.summary.unchecked > 0) {
    outstanding.push(`${equipment.summary.unchecked} participant${equipment.summary.unchecked === 1 ? '' : 's'} with equipment not checked`)
  }
  if (carpool.unassigned.length > 0) {
    outstanding.push(`${carpool.unassigned.length} participant${carpool.unassigned.length === 1 ? '' : 's'} still need a ride`)
  }
  if (attendanceSummary.pending > 0) {
    outstanding.push(`${attendanceSummary.pending} confirmed participant${attendanceSummary.pending === 1 ? '' : 's'} without an attendance mark`)
  }
  if (attendanceSummary.notArrived > 0) {
    outstanding.push(`${attendanceSummary.notArrived} participant${attendanceSummary.notArrived === 1 ? '' : 's'} marked not arrived`)
  }
  const unconfirmedJuniors = juniors.filter((junior) => junior.tone !== 'critical' && !junior.supervisionConfirmed).length
  if (unconfirmedJuniors > 0) {
    outstanding.push(`${unconfirmedJuniors} Junior Hiker supervision arrangement${unconfirmedJuniors === 1 ? '' : 's'} not confirmed`)
  }
  const briefingLeft = briefing.filter((entry) => !entry.done).length
  if (briefingLeft > 0) {
    outstanding.push(`${briefingLeft} pre-departure check${briefingLeft === 1 ? '' : 's'} not confirmed`)
  }
  counts.outstandingActions = outstanding.length

  return {
    hike: hikeBase(trip, role),
    requiredGear: requiredGear.map((key) => ({ key, label: gearLabel(key) })),
    leaders,
    participants,
    juniors,
    emergency,
    carpool,
    equipment,
    briefing,
    operations,
    incidents,
    notes,
    readiness,
    attendanceSummary,
    report,
    permissions: {
      canVerifyCompletion: canCloseHike(role),
      canApproveException: canApproveEquipmentException(role),
      canDecideSupervision: canDecideSupervision(role),
      canSeeEmergency: true,
      canExportSummary: canCloseHike(role),
    },
    counts,
    outstanding,
  }
}

/** Resolve the caller's role once. Every write below is guarded by this. */
async function guarded(c: Context<AppContext>, tripId: string) {
  const db = c.get('db')
  const user = c.get('user')
  const trip = await loadTrip(db, tripId)
  if (!trip) return { denied: c.json({ error: 'Not found.' }, 404) as Response } as const
  const role = await leaderRoleFor(db, c.env, user, trip)
  if (!role) {
    return {
      denied: c.json(
        { error: 'forbidden', message: 'Only an assigned leader, the organiser or the master admin can do this.' },
        403,
      ) as Response,
    } as const
  }
  return { db, user, trip, role } as const
}

/** Equipment: one result per participant and mandatory item, replaced not added. */
leaderRoutes.post('/hikes/:id/equipment', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const hikerSub = typeof body.hikerSub === 'string' ? body.hikerSub.trim() : ''
  const item = typeof body.item === 'string' ? body.item.trim() : ''
  const status = String(body.status ?? '') as EquipmentStatus
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) || null : null
  const remarks = typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 300) || null : null
  if (!hikerSub || !item) return c.json({ error: 'Choose a participant and an equipment item.' }, 400)
  if (!EQUIPMENT_STATUSES.includes(status)) {
    return c.json({ error: 'Choose a valid equipment result.' }, 400)
  }
  // "Not applicable" is an exception to the hike's own list, so it stays with
  // the organiser. A leader records what they saw.
  if (status === 'not_applicable' && !canApproveEquipmentException(role)) {
    return c.json({ error: 'exception_forbidden', message: 'Only the organiser can mark an item not applicable.' }, 403)
  }
  if (!(parseGear(trip.required_gear) as string[]).includes(item)) {
    return c.json({ error: 'That item is not on this hike’s mandatory equipment list.' }, 400)
  }
  const attends = await db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, hikerSub)
    .first<{ status: string }>()
  if (!attends) return c.json({ error: 'That hiker has not joined this hike.' }, 404)
  // A leader records what they see. Only the organiser may authorise an exception.
  if (note && !canApproveEquipmentException(role)) {
    return c.json({ error: 'exception_forbidden', message: 'Only the organiser can record an equipment exception.' }, 403)
  }
  await db
    .prepare(
      `INSERT INTO trip_equipment_checks (trip_id, hiker_sub, item, status, note, remarks, checked_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id, hiker_sub, item) DO UPDATE SET status = excluded.status, note = excluded.note,
         remarks = excluded.remarks, checked_by = excluded.checked_by, updated_at = excluded.updated_at`,
    )
    .bind(tripId, hikerSub, item, status, note, remarks, user.sub, now())
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'leader.equipment_checked',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { hikerSub, item, status, note, remarks },
  })
  return privateJson(c, { ok: true })
})

/* -------------------------------------------------------------------------- */
/* Attendance                                                                  */
/* -------------------------------------------------------------------------- */

const ATTENDANCE_STATUSES: LeaderAttendanceStatus[] = ['present', 'late', 'not_arrived', 'withdrawn']

/** A present mark also writes the existing attendance row; any other mark
 *  removes it, so a "not arrived" never counts as an attended hike. */
async function recordAttendance(
  db: D1Database,
  trip: TripRow,
  user: { sub: string },
  input: { hikerSub: string; status: LeaderAttendanceStatus; note?: string | null; reason?: string | null },
): Promise<{ ok: true } | { error: string; message: string; status: number }> {
  const previous = await db
    .prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(trip.id, input.hikerSub)
    .first<{ status: string }>()
  if (previous && previous.status !== input.status && !input.reason) {
    return { error: 'reason_required', message: 'Give a short reason for correcting an attendance mark.', status: 400 }
  }
  const present = input.status === 'present' || input.status === 'late'
  const at = now()
  if (present) {
    await db
      .prepare(`INSERT OR IGNORE INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`)
      .bind(id(), trip.id, input.hikerSub, at)
      .run()
    await db
      .prepare(`UPDATE rsvps SET status = 'checked_in' WHERE trip_id = ? AND hiker_sub = ? AND status IN ('accepted','pending','waiting','checked_in')`)
      .bind(trip.id, input.hikerSub)
      .run()
  } else {
    await db.prepare(`DELETE FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`).bind(trip.id, input.hikerSub).run()
    // Leave No Trace: a verified contribution needs the attendance mark. If
    // the mark is removed (not arrived / withdrawn), the contribution goes
    // with it, so a badge can never be earned from a day the member missed.
    await db.prepare(`DELETE FROM env_contributions WHERE trip_id = ? AND hiker_sub = ?`).bind(trip.id, input.hikerSub).run().catch(() => undefined)
  }
  await db
    .prepare(
      `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET status = excluded.status, note = excluded.note,
         recorded_by = excluded.recorded_by, updated_at = excluded.updated_at`,
    )
    .bind(trip.id, input.hikerSub, input.status, input.note ?? null, user.sub, at, at)
    .run()
  await db
    .prepare(
      `INSERT INTO trip_attendance_changes (id, trip_id, hiker_sub, from_status, to_status, reason, changed_by, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id(), trip.id, input.hikerSub, previous?.status ?? null, input.status, input.reason ?? null, user.sub, at)
    .run()
  // A verified attendance mark is the only trigger for a hike milestone. The
  // Hall of Fame recalculates here, so a new 100th hike is found at once and a
  // corrected mark removes what it no longer supports.
  await syncMemberHall(db, input.hikerSub, user.sub)
  return { ok: true }
}

/** A Junior Hiker is never checked in while supervision is not cleared. */
async function juniorAttendanceBlock(db: D1Database, trip: TripRow, hikerSub: string): Promise<string | null> {
  const junior = await loadFreshJunior(db, hikerSub)
  if (!junior || !isUnder18(junior.date_of_birth)) return null
  const mode = juniorSupervisionMode({ under_18: trip.under_18, supervision: trip.supervision })
  const decision = await juniorSupervisionDecision(db, trip.id, junior as never, mode)
  return decision.blockReason ?? null
}

leaderRoutes.post('/hikes/:id/attendance', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const hikerSub = typeof body.hikerSub === 'string' ? body.hikerSub.trim() : ''
  const status = String(body.status ?? '') as LeaderAttendanceStatus
  if (!hikerSub) return c.json({ error: 'Choose a participant.' }, 400)
  if (!ATTENDANCE_STATUSES.includes(status)) return c.json({ error: 'Choose Present, Late, Not arrived or Withdrawn.' }, 400)
  const onHike = await db
    .prepare(`SELECT 1 AS ok FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, hikerSub)
    .first<{ ok: number }>()
  if (!onHike) return c.json({ error: 'That member is not on this hike.' }, 404)
  if (status === 'present' || status === 'late') {
    const block = await juniorAttendanceBlock(db, trip, hikerSub)
    if (block) return c.json({ error: 'junior_blocked', message: block }, 409)
  }
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) || null : null
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null
  const result = await recordAttendance(db, trip, user, { hikerSub, status, note, reason })
  if ('error' in result) return c.json({ error: result.error, message: result.message }, result.status as 400)
  await recordAudit(db, {
    actor: user,
    action: 'leader.attendance_recorded',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { hikerSub, status, note, reason },
  })
  return privateJson(c, { ok: true, status })
})

/** A participant shows a short code from their own phone; the leader types it
 *  in. The code is single use, expires, and only its hash is stored. */
leaderRoutes.post('/hikes/:id/checkin', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
  if (code.length < 6) return c.json({ error: 'Enter the check-in code shown on the participant’s phone.' }, 400)
  const hash = await hashCode(code)
  const row = await db
    .prepare(
      `SELECT hiker_sub, expires_at, used_at FROM trip_checkin_codes
       WHERE trip_id = ? AND code_hash = ?`,
    )
    .bind(tripId, hash)
    .first<{ hiker_sub: string; expires_at: number; used_at: number | null }>()
  if (!row) return c.json({ error: 'not_found', message: 'That code is not valid for this hike.' }, 404)
  if (row.used_at != null) return c.json({ error: 'used', message: 'That code was already used.' }, 409)
  if (Number(row.expires_at) < now()) return c.json({ error: 'expired', message: 'That code has expired. Ask for a new one.' }, 409)
  const block = await juniorAttendanceBlock(db, trip, String(row.hiker_sub))
  if (block) return c.json({ error: 'junior_blocked', message: block }, 409)
  const result = await recordAttendance(db, trip, user, { hikerSub: String(row.hiker_sub), status: 'present' })
  if ('error' in result) return c.json({ error: result.error, message: result.message }, result.status as 400)
  await db.prepare(`UPDATE trip_checkin_codes SET used_at = ? WHERE trip_id = ? AND hiker_sub = ?`).bind(now(), tripId, row.hiker_sub).run()
  const hiker = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(row.hiker_sub).first<{ name: string }>()
  await recordAudit(db, {
    actor: user,
    action: 'leader.checkin_code_used',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { hikerSub: row.hiker_sub },
  })
  return privateJson(c, { ok: true, name: hiker?.name ?? 'Participant' })
})

/** Any member with a place on the hike can show a code. It is theirs alone. */
leaderRoutes.get('/my-checkin-code/:tripId', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const tripId = c.req.param('tripId')
  const rsvp = await db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, user.sub)
    .first<{ status: string }>()
  if (!rsvp || !['accepted', 'checked_in', 'pending', 'waiting'].includes(rsvp.status)) {
    return c.json({ error: 'forbidden', message: 'You do not have a place on this hike.' }, 403)
  }
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  const code = Array.from(bytes, (value) => value.toString(36).toUpperCase().padStart(2, '0')).join('').slice(0, 8)
  const hash = await hashCode(code)
  const expiresAt = now() + 12 * 3_600_000
  await db
    .prepare(
      `INSERT INTO trip_checkin_codes (trip_id, hiker_sub, code_hash, created_at, expires_at, used_at)
       VALUES (?, ?, ?, ?, ?, NULL)
       ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET code_hash = excluded.code_hash,
         created_at = excluded.created_at, expires_at = excluded.expires_at, used_at = NULL`,
    )
    .bind(tripId, user.sub, hash, now(), expiresAt)
    .run()
  return privateJson(c, { code, expiresAt })
})

/* -------------------------------------------------------------------------- */
/* Junior supervision confirmation                                             */
/* -------------------------------------------------------------------------- */

leaderRoutes.post('/hikes/:id/juniors/confirm', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const hikerSub = typeof body.hikerSub === 'string' ? body.hikerSub.trim() : ''
  if (!hikerSub) return c.json({ error: 'Choose a Junior Hiker.' }, 400)
  const onHike = await db
    .prepare(`SELECT 1 AS ok FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, hikerSub)
    .first<{ ok: number }>()
  if (!onHike) return c.json({ error: 'That Junior Hiker is not on this hike.' }, 404)
  const block = await juniorAttendanceBlock(db, trip, hikerSub)
  if (block) {
    return c.json(
      { error: 'junior_blocked', message: `Supervision is not cleared, so it cannot be confirmed. ${block}` },
      409,
    )
  }
  const confirmed = body.confirmed !== false
  if (confirmed) {
    await db
      .prepare(
        `INSERT INTO trip_junior_confirmations (trip_id, hiker_sub, confirmed_by, confirmed_at, note)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET confirmed_by = excluded.confirmed_by,
           confirmed_at = excluded.confirmed_at, note = excluded.note`,
      )
      .bind(tripId, hikerSub, user.sub, now(), typeof body.note === 'string' ? body.note.trim().slice(0, 300) || null : null)
      .run()
  } else {
    await db.prepare(`DELETE FROM trip_junior_confirmations WHERE trip_id = ? AND hiker_sub = ?`).bind(tripId, hikerSub).run()
  }
  await recordAudit(db, {
    actor: user,
    action: confirmed ? 'leader.junior_supervision_confirmed' : 'leader.junior_supervision_reopened',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { hikerSub },
  })
  return privateJson(c, { ok: true, confirmed })
})

/* -------------------------------------------------------------------------- */
/* Notes and handover                                                          */
/* -------------------------------------------------------------------------- */

leaderRoutes.post('/hikes/:id/notes', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const kind = String(body.kind ?? '')
  if (!NOTE_KINDS.some((entry) => entry.kind === kind)) return c.json({ error: 'Choose a note type.' }, 400)
  const text = typeof body.body === 'string' ? body.body.trim().slice(0, 2000) : ''
  if (!text) return c.json({ error: 'Write the note first.' }, 400)
  const participantSub = typeof body.participantSub === 'string' ? body.participantSub.trim() || null : null
  if (participantSub) {
    const onHike = await db
      .prepare(`SELECT 1 AS ok FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(tripId, participantSub)
      .first<{ ok: number }>()
    if (!onHike) return c.json({ error: 'That member is not on this hike.' }, 400)
  }
  const noteId = id()
  await db
    .prepare(`INSERT INTO trip_notes (id, trip_id, kind, body, participant_sub, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(noteId, tripId, kind, text, participantSub, user.sub, now())
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'leader.note_added',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { kind, participantSub },
  })
  return privateJson(c, { ok: true, id: noteId })
})

/* -------------------------------------------------------------------------- */
/* Incidents                                                                   */
/* -------------------------------------------------------------------------- */

leaderRoutes.post('/hikes/:id/incidents', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const contentType = c.req.header('content-type') ?? ''
  let fields: Record<string, unknown> = {}
  let photo: File | null = null
  if (contentType.includes('multipart/form-data')) {
    const form = await c.req.formData()
    for (const [key, value] of form.entries()) {
      if (value instanceof File) {
        if (key === 'photo' && value.size > 0) photo = value
      } else {
        fields[key] = value
      }
    }
  } else {
    fields = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  }
  const category = String(fields.category ?? '')
  if (!INCIDENT_CATEGORIES.includes(category as never)) return c.json({ error: 'Choose an incident category.' }, 400)
  const description = typeof fields.description === 'string' ? fields.description.trim().slice(0, 4000) : ''
  if (!description) return c.json({ error: 'Describe what happened.' }, 400)
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) || null : null)
  const occurredAt = Number(fields.occurredAt)
  const incidentId = id()
  let photoKey: string | null = null
  let photoType: string | null = null
  if (photo) {
    const allowed = ['image/jpeg', 'image/png', 'image/webp']
    if (!allowed.includes(photo.type)) return c.json({ error: 'Attach a JPG, PNG or WebP photograph.' }, 400)
    if (photo.size > 8 * 1024 * 1024) return c.json({ error: 'That photograph is larger than 8 MB.' }, 400)
    if (!c.env.FILES) return c.json({ error: 'Photo storage is not available.' }, 503)
    photoKey = `leader-incidents/${tripId}/${incidentId}`
    photoType = photo.type
    await c.env.FILES.put(photoKey, photo.stream(), { httpMetadata: { contentType: photo.type } })
  }
  const at = now()
  await db
    .prepare(
      `INSERT INTO trip_incidents (id, trip_id, category, description, people, immediate_action, escalation, follow_up,
         occurred_at, photo_key, photo_type, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      incidentId,
      tripId,
      category,
      description,
      text(fields.people, 1000),
      text(fields.immediateAction, 2000),
      text(fields.escalation, 1000),
      text(fields.followUp, 2000),
      Number.isFinite(occurredAt) && occurredAt > 0 ? occurredAt : at,
      photoKey,
      photoType,
      user.sub,
      at,
      at,
    )
    .run()

  // The organiser and the other leaders need to know at once. The person who
  // wrote the report does not get a copy of their own report.
  const recipients = new Set<string>([trip.organizer_sub])
  const granted = await db
    .prepare(`SELECT hiker_sub FROM hike_leader_access WHERE trip_id = ?`)
    .bind(tripId)
    .all<{ hiker_sub: string }>()
  for (const row of granted.results ?? []) recipients.add(String(row.hiker_sub))
  recipients.delete(user.sub)
  for (const recipient of recipients) {
    await createNotification(db, {
      recipientSub: recipient,
      recipientRole: 'member',
      type: 'leader_incident',
      title: `Incident reported on ${trip.title}`,
      body: `${category}: ${description.slice(0, 160)}`,
      link: `/leader/${encodeURIComponent(tripId)}`,
    }).catch(() => undefined)
  }
  await recordAudit(db, {
    actor: user,
    action: 'leader.incident_reported',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { category, incidentId, photo: Boolean(photoKey) },
  })
  return privateJson(c, { ok: true, id: incidentId }, 201)
})

leaderRoutes.get('/hikes/:id/incidents/:incidentId/photo', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db } = context
  const row = await db
    .prepare(`SELECT photo_key, photo_type FROM trip_incidents WHERE id = ? AND trip_id = ?`)
    .bind(c.req.param('incidentId'), tripId)
    .first<{ photo_key: string | null; photo_type: string | null }>()
  if (!row?.photo_key || !c.env.FILES) return c.json({ error: 'Not found.' }, 404)
  const object = await c.env.FILES.get(row.photo_key)
  if (!object) return c.json({ error: 'Not found.' }, 404)
  const headers = new Headers()
  headers.set('Content-Type', row.photo_type ?? object.httpMetadata?.contentType ?? 'image/jpeg')
  headers.set('Cache-Control', 'private, no-store')
  return new Response(object.body, { headers })
})

/* -------------------------------------------------------------------------- */
/* Post-hike summary export                                                    */
/* -------------------------------------------------------------------------- */

leaderRoutes.get('/hikes/:id/summary.csv', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  if (!canCloseHike(role)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or the master admin can export the summary.' }, 403)
  }
  const dashboard = await dashboardFor(db, trip, role)
  const rows: string[][] = [
    ['Hike', trip.title],
    ['Date', new Date(Number(trip.meet_at)).toISOString()],
    ['Registered', String(dashboard.counts.registered)],
    ['Confirmed', String(dashboard.counts.confirmed)],
    ['Present', String(dashboard.attendanceSummary.present + dashboard.attendanceSummary.late)],
    ['Late', String(dashboard.attendanceSummary.late)],
    ['Not arrived', String(dashboard.attendanceSummary.notArrived)],
    ['Withdrawn', String(dashboard.attendanceSummary.withdrawn)],
    ['Attendance not recorded', String(dashboard.attendanceSummary.pending)],
    ['Junior Hikers', String(dashboard.counts.juniors)],
    ['Junior supervision problems', String(dashboard.counts.juniorProblems)],
    ['Equipment fully checked', String(dashboard.equipment.summary.checked)],
    ['Equipment missing', String(dashboard.equipment.summary.missing)],
    ['Seats offered', String(dashboard.carpool.seatsOffered)],
    ['Seats taken', String(dashboard.carpool.seatsTaken)],
    ['Waiting for a ride', String(dashboard.carpool.unassigned.length)],
    ['Incidents', String(dashboard.incidents.length)],
    ['Report status', dashboard.report?.status ?? 'not submitted'],
    ['Post-hike notes', dashboard.report?.observations ?? ''],
  ]
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`
  const csv = rows.map((row) => row.map(escape).join(',')).join('\r\n')
  await recordAudit(db, {
    actor: user,
    action: 'leader.summary_exported',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
  })
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="hike-summary-${tripId}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
})

async function hashCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Briefing: one tick row per hike and item, set or cleared. */
leaderRoutes.post('/hikes/:id/briefing', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const item = typeof body.item === 'string' ? body.item.trim() : ''
  if (!BRIEFING_ITEMS.some((entry) => entry.key === item)) return c.json({ error: 'Unknown checklist item.' }, 400)
  const done = body.done !== false
  if (done) {
    await db
      .prepare(
        `INSERT INTO trip_briefing (trip_id, item, done_by, done_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(trip_id, item) DO UPDATE SET done_by = excluded.done_by, done_at = excluded.done_at`,
      )
      .bind(tripId, item, user.sub, now())
      .run()
  } else {
    await db.prepare(`DELETE FROM trip_briefing WHERE trip_id = ? AND item = ?`).bind(tripId, item).run()
  }
  await recordAudit(db, {
    actor: user,
    action: done ? 'leader.briefing_confirmed' : 'leader.briefing_reopened',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { item },
  })
  return privateJson(c, { ok: true, item, done })
})

/** A timestamped operational update typed by the leader. Nothing is inferred. */
leaderRoutes.post('/hikes/:id/operations', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const kind = String(body.kind ?? '')
  const known = OPERATION_KINDS.find((entry) => entry.kind === kind)
  if (!known) return c.json({ error: 'Choose an update type.' }, 400)
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null
  if (known.needsNote && !note) return c.json({ error: 'Add a short note for this update.' }, 400)
  const subjectSub = typeof body.subjectSub === 'string' ? body.subjectSub.trim() || null : null
  if (subjectSub) {
    const onHike = await db
      .prepare(`SELECT 1 AS ok FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(tripId, subjectSub)
      .first<{ ok: number }>()
    if (!onHike) return c.json({ error: 'That member is not on this hike.' }, 400)
  }
  const operationId = id()
  await db
    .prepare(
      `INSERT INTO trip_operations (id, trip_id, kind, note, subject_sub, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(operationId, tripId, kind, note, subjectSub, user.sub, now())
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'leader.operation',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { kind, note, subjectSub },
  })
  return privateJson(c, { ok: true, id: operationId })
})

/** The leader's post-hike report. Submitting it never completes the hike. */
leaderRoutes.put('/hikes/:id/report', async (c) => {
  const tripId = c.req.param('id')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const numberOrNull = (value: unknown) => {
    const parsed = Math.floor(Number(value))
    return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, 10_000) : null
  }
  const text = (value: unknown, max: number) =>
    typeof value === 'string' ? value.trim().slice(0, max) || null : null
  const incidents = body.incidents === true
  const incidentsNote = text(body.incidentsNote, 2000)
  if (incidents && !incidentsNote) return c.json({ error: 'Describe the incident or safety concern.' }, 400)
  const status = body.status === 'verified' ? 'verified' : 'submitted'
  if (status === 'verified' && !canCloseHike(role)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or the master admin can verify a report.' }, 403)
  }
  const t = now()
  await db
    .prepare(
      `INSERT INTO trip_reports (trip_id, headcount, withdrawn, incidents, incidents_note, lost_gear, observations, status, submitted_by, submitted_at, verified_by, verified_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id) DO UPDATE SET headcount = excluded.headcount, withdrawn = excluded.withdrawn,
         incidents = excluded.incidents, incidents_note = excluded.incidents_note, lost_gear = excluded.lost_gear,
         observations = excluded.observations, status = excluded.status, submitted_by = excluded.submitted_by,
         submitted_at = excluded.submitted_at, verified_by = excluded.verified_by, verified_at = excluded.verified_at,
         updated_at = excluded.updated_at`,
    )
    .bind(
      tripId,
      numberOrNull(body.headcount),
      numberOrNull(body.withdrawn),
      incidents ? 1 : 0,
      incidentsNote,
      text(body.lostGear, 1000),
      text(body.observations, 2000),
      status,
      user.sub,
      t,
      status === 'verified' ? user.sub : null,
      status === 'verified' ? t : null,
      t,
    )
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'leader.report_submitted',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { status, headcount: numberOrNull(body.headcount), incidents },
  })
  return privateJson(c, { ok: true, status })
})

/** Master admin: who is assigned to a hike. */
leaderRoutes.get('/admin/leaders', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden' }, 403)
  const db = c.get('db')
  const tripId = (c.req.query('tripId') ?? '').trim()
  if (!tripId) return c.json({ error: 'tripId is required.' }, 400)
  const rows =
    (
      await db
        .prepare(
          `SELECT a.hiker_sub, h.name, h.membership_number, a.created_at
           FROM hike_leader_access a LEFT JOIN hikers h ON h.sub = a.hiker_sub
           WHERE a.trip_id = ? ORDER BY h.name COLLATE NOCASE`,
        )
        .bind(tripId)
        .all<Record<string, unknown>>()
    ).results ?? []
  return privateJson(c, {
    leaders: rows.map((row) => ({
      sub: String(row.hiker_sub),
      name: (row.name as string | null) ?? String(row.hiker_sub),
      membershipNumber: (row.membership_number as string | null) ?? null,
      grantedAt: Number(row.created_at),
    })),
  })
})

leaderRoutes.post('/admin/leaders', async (c) => {
  const user = c.get('user')
  if (!isMasterAdmin(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  const db = c.get('db')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const tripId = typeof body.tripId === 'string' ? body.tripId.trim() : ''
  const hikerSub = typeof body.hikerSub === 'string' ? body.hikerSub.trim() : ''
  if (!tripId || !hikerSub) return c.json({ error: 'Choose a hike and a member.' }, 400)
  const trip = await loadTrip(db, tripId)
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  const hiker = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(hikerSub).first<{ name: string }>()
  if (!hiker) return c.json({ error: 'That member does not exist.' }, 404)
  await db
    .prepare(
      `INSERT INTO hike_leader_access (trip_id, hiker_sub, granted_by, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(trip_id, hiker_sub) DO NOTHING`,
    )
    .bind(tripId, hikerSub, user.sub, now())
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'leader.access_granted',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { hikerSub, name: hiker.name },
  })
  return privateJson(c, { ok: true })
})

leaderRoutes.delete('/admin/leaders', async (c) => {
  const user = c.get('user')
  if (!isMasterAdmin(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  const db = c.get('db')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const tripId = typeof body.tripId === 'string' ? body.tripId.trim() : ''
  const hikerSub = typeof body.hikerSub === 'string' ? body.hikerSub.trim() : ''
  if (!tripId || !hikerSub) return c.json({ error: 'Choose a hike and a member.' }, 400)
  await db
    .prepare(`DELETE FROM hike_leader_access WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, hikerSub)
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'leader.access_revoked',
    targetType: 'trip',
    targetId: tripId,
    details: { hikerSub },
  })
  return privateJson(c, { ok: true })
})

leaderRoutes.get('/admin/reports', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden' }, 403)
  const db = c.get('db')
  const rows =
    (
      await db
        .prepare(
          `SELECT r.trip_id, p.title, p.meet_at, r.headcount, r.withdrawn, r.incidents, r.status, r.submitted_at,
                  h.name AS submitted_name
           FROM trip_reports r LEFT JOIN trips p ON p.id = r.trip_id LEFT JOIN hikers h ON h.sub = r.submitted_by
           ORDER BY r.submitted_at DESC LIMIT 100`,
        )
        .all<Record<string, unknown>>()
    ).results ?? []
  return privateJson(c, {
    reports: rows.map((row) => ({
      tripId: String(row.trip_id),
      title: (row.title as string | null) ?? String(row.trip_id),
      meetAt: row.meet_at == null ? null : Number(row.meet_at),
      headcount: row.headcount == null ? null : Number(row.headcount),
      withdrawn: row.withdrawn == null ? null : Number(row.withdrawn),
      incidents: Number(row.incidents ?? 0) === 1,
      status: String(row.status ?? 'submitted'),
      submittedAt: Number(row.submitted_at ?? 0),
      submittedBy: (row.submitted_name as string | null) ?? null,
    })),
  })
})
