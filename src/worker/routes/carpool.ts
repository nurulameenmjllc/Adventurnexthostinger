import { Hono, type Context } from 'hono'

import { isAdminUser, isMasterAdmin, masterEmails } from '../admin'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { id, now } from '../db'
import type { AppContext } from '../env'
import { canCloseHike, leaderRoleFor, notifyHikeLeaders, type LeaderRole } from '../leader'
import { publishRealtime } from '../freebuff-realtime-server'
import { loadFreshJunior } from '../junior'
import { createNotification } from '../notifications-helper'
import { isUnder18 } from '../../shared/junior'
import {
  CARPOOL_MAX_SEATS,
  mapLink,
  type CarpoolBoard,
  type CarpoolBookingMode,
  type CarpoolDirection,
  type CarpoolOffer,
  type CarpoolPassenger,
  type CarpoolSettings,
  type RideRequestStatus,
} from '../../shared/carpool'

/**
 * SMART CARPOOLING.
 *
 * The seat truth is the existing `rsvps` row: `ride_seats` for a driver and
 * `ride_driver_sub` + `need_ride` for a passenger. This route adds the ride
 * details, the request flow, the waitlist and the history around it. It never
 * keeps a second seat count, so the hike page, the leader dashboard and this
 * board cannot disagree.
 */
/** Trim and bound a text field; null when empty. */
function text(value: unknown, max: number): string | null {
  return typeof value === 'string' ? value.trim().slice(0, max) || null : null
}

export const carpoolRoutes = new Hono<AppContext>()

interface CarpoolTrip {
  id: string
  organizer_sub: string
  title: string
  status: string
  meet_at: number
  meeting_point: string | null
  under_18: string | null
  supervision: string | null
  series_id: string | null
}

const HOLDING = `status IN ('accepted','checked_in')`

/** A meeting point must be a public place. Home addresses are refused. */
function looksLikeHomeAddress(place: string): boolean {
  return /\b(house|villa|apartment|apartment no|flat|building no|my home|home address)\b/i.test(place)
}

/** Same pair, for queries that alias rsvps as r. */
const HOLDING_R = `r.status IN ('accepted','checked_in')`

async function loadTrip(db: D1Database, tripId: string): Promise<CarpoolTrip | null> {
  return (
    (await db
      .prepare(`SELECT id, organizer_sub, title, status, meet_at, meeting_point, under_18, supervision, series_id FROM trips WHERE id = ?`)
      .bind(tripId)
      .first<CarpoolTrip>()) ?? null
  )
}

async function settingsFor(db: D1Database, tripId: string): Promise<CarpoolSettings> {
  const row = await db.prepare(`SELECT * FROM trip_carpool_settings WHERE trip_id = ?`).bind(tripId).first<Record<string, unknown>>()
  return {
    enabled: Number(row?.enabled ?? 1) === 1,
    bookingMode: String(row?.booking_mode ?? 'driver_approval') as CarpoolBookingMode,
    maxSeats: Number(row?.max_seats ?? 6),
    bookingDeadline: row?.booking_deadline == null ? null : Number(row.booking_deadline),
    allowWaitlist: Number(row?.allow_waitlist ?? 1) === 1,
    requirePickup: Number(row?.require_pickup ?? 0) === 1,
  }
}

/** Why the board is closed, or null when a member can act on it. */
function closedReason(trip: CarpoolTrip, settings: CarpoolSettings): string | null {
  if (!settings.enabled) return 'Carpooling is turned off for this hike.'
  if (trip.status !== 'open') return 'This hike is no longer open, so carpooling is closed.'
  const deadline = settings.bookingDeadline ?? Number(trip.meet_at)
  if (Date.now() > deadline) return 'The carpool booking deadline has passed.'
  return null
}

/** One atomic seat allocation. The guard is in the SQL, so two requests for the
 *  last seat cannot both succeed. */
async function allocateSeat(
  db: D1Database,
  tripId: string,
  passengerSub: string,
  driverSub: string,
  seats: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE rsvps SET ride_driver_sub = ?, need_ride = ?
       WHERE trip_id = ? AND hiker_sub = ? AND ${HOLDING}
         AND ? <= (SELECT COALESCE(ride_seats, 0) FROM rsvps WHERE trip_id = ? AND hiker_sub = ?)
                - (SELECT COALESCE(SUM(need_ride), 0) FROM rsvps
                   WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub <> ?)`,
    )
    .bind(driverSub, seats, tripId, passengerSub, seats, tripId, driverSub, tripId, driverSub, passengerSub)
    .run()
  return Number(result.meta.changes ?? 0) === 1
}

async function releaseSeat(db: D1Database, tripId: string, passengerSub: string): Promise<void> {
  await db.prepare(`UPDATE rsvps SET ride_driver_sub = NULL WHERE trip_id = ? AND hiker_sub = ?`).bind(tripId, passengerSub).run()
}

/** A Junior Hiker rides with their parent, or with an approved supervisor. */
async function juniorRideBlock(
  db: D1Database,
  trip: CarpoolTrip,
  passengerSub: string,
  driverSub: string,
): Promise<string | null> {
  const junior = await loadFreshJunior(db, passengerSub)
  if (!junior || !isUnder18(junior.date_of_birth)) return null
  const parentSub = (junior.parent_sub as string | null) ?? null
  if (parentSub) {
    const parentInCar = await db
      .prepare(`SELECT 1 AS ok FROM rsvps WHERE trip_id = ? AND hiker_sub = ? AND ride_driver_sub = ? AND ${HOLDING}`)
      .bind(trip.id, parentSub, driverSub)
      .first<{ ok: number }>()
    if (parentInCar) return null
  }
  const alternative = await db
    .prepare(
      `SELECT 1 AS ok FROM junior_alternative_supervision
       WHERE trip_id = ? AND status = 'approved' AND (expires_at IS NULL OR expires_at > ?)`,
    )
    .bind(trip.id, now())
    .first<{ ok: number }>()
  if (alternative) return null
  return 'A Junior Hiker can only ride with their parent or guardian, or with an approved alternative supervisor for this hike.'
}

/** Tell open hike pages that the carpool board changed. Best effort only.
 *  One notice with event rsvp_update refreshes trip, ride offers, carpool
 *  and manifest queries on every viewer. Node hosts use the in-hub fallback. */
async function announceCarpool(c: Context<AppContext>, tripId: string) {
  if (!c.env.REALTIME && !c.env.REALTIME_HUB) return
  await publishRealtime(c.env, {
    room: `trip:${tripId}`,
    event: 'rsvp_update',
    data: { tripId, kind: 'carpool' },
  }).catch(() => undefined)
}

async function notify(db: D1Database, recipientSub: string, type: string, title: string, body: string, tripId: string) {
  await createNotification(db, {
    recipientSub,
    recipientRole: 'member',
    type,
    title,
    body,
    link: `/schedule/${encodeURIComponent(tripId)}`,
  }).catch(() => undefined)
}

async function logEvent(db: D1Database, tripId: string, offerId: string | null, actorSub: string, action: string, detail?: string | null) {
  await db
    .prepare(`INSERT INTO trip_ride_events (id, trip_id, offer_id, actor_sub, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(id(), tripId, offerId, actorSub, action, detail ?? null, now())
    .run()
}

/* -------------------------------------------------------------------------- */
/* The board                                                                   */
/* -------------------------------------------------------------------------- */

async function boardFor(db: D1Database, trip: CarpoolTrip, viewer: string, role: LeaderRole | null): Promise<CarpoolBoard> {
  const settings = await settingsFor(db, trip.id)
  const closed = closedReason(trip, settings)

  const offerRows =
    (
      await db
        .prepare(
          `SELECT o.*, h.name AS driver_name, h.membership_number, h.picture, h.hue,
                  r.status AS driver_rsvp_status
           FROM trip_ride_offers o LEFT JOIN hikers h ON h.sub = o.driver_sub
           LEFT JOIN rsvps r ON r.trip_id = o.trip_id AND r.hiker_sub = o.driver_sub
           WHERE o.trip_id = ? AND o.status <> 'cancelled'
           ORDER BY o.created_at ASC`,
        )
        .bind(trip.id)
        .all<Record<string, unknown>>()
    ).results ?? []

  const stops =
    (
      await db
        .prepare(
          `SELECT s.* FROM trip_ride_stops s JOIN trip_ride_offers o ON o.id = s.offer_id
           WHERE o.trip_id = ? ORDER BY s.sort ASC`,
        )
        .bind(trip.id)
        .all<Record<string, unknown>>()
    ).results ?? []

  // Confirmed passengers come from the existing rsvps assignment, so an
  // organiser assignment made on the hike page shows here at once.
  const assigned =
    (
      await db
        .prepare(
          `SELECT r.hiker_sub, r.need_ride, r.ride_pickup, r.ride_driver_sub, r.note, r.status,
                  h.name, h.membership_number, h.picture, h.hue, h.date_of_birth,
                  h.emergency_name, h.emergency_phone
           FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
           WHERE r.trip_id = ? AND r.ride_driver_sub IS NOT NULL AND ${HOLDING_R}`,
        )
        .bind(trip.id)
        .all<Record<string, unknown>>()
    ).results ?? []

  const requests =
    (
      await db
        .prepare(
          `SELECT q.*, h.name, h.membership_number, h.picture, h.hue, h.date_of_birth
           FROM trip_ride_requests q JOIN hikers h ON h.sub = q.passenger_sub
           WHERE q.trip_id = ? AND q.status IN ('pending','waitlisted')
             AND NOT EXISTS (SELECT 1 FROM rsvps r WHERE r.trip_id = q.trip_id
                             AND r.hiker_sub = q.passenger_sub AND r.ride_driver_sub IS NOT NULL)
           ORDER BY q.created_at ASC`,
        )
        .bind(trip.id)
        .all<Record<string, unknown>>()
    ).results ?? []

  // One mapper for a confirmed traveller: the assigned list and the legacy
  // offers below read the same rsvps columns, so they must shape them alike.
  // Every traveller reads the same hiker columns; only the seat count, the
  // pickup column and the ride state differ between rsvps and requests.
  const passenger = (
    entry: Record<string, unknown>,
    seats: number,
    pickup: string | null,
    status: RideRequestStatus,
    requestId: string | null,
    note: string | null,
    emergency: { name: string | null; phone: string | null } | null = null,
  ): CarpoolPassenger => ({
    sub: String(entry.hiker_sub ?? entry.passenger_sub),
    name: String(entry.name),
    membershipNumber: (entry.membership_number as string | null) ?? null,
    picture: (entry.picture as string | null) ?? null,
    hue: Number(entry.hue ?? 140),
    seats,
    pickup,
    status,
    requestId,
    isJunior: isUnder18((entry.date_of_birth as string | null) ?? null),
    note,
    emergency,
    checkedIn: String(entry.status ?? entry.rsvp_status ?? '') === 'checked_in',
  })
  const confirmedPassenger = (entry: Record<string, unknown>, showEmergency: boolean = false): CarpoolPassenger =>
    passenger(
      entry,
      Number(entry.need_ride ?? 1),
      (entry.ride_pickup as string | null) ?? null,
      'confirmed',
      null,
      (entry.note as string | null) ?? null,
      showEmergency
        ? { name: (entry.emergency_name as string | null) ?? null, phone: (entry.emergency_phone as string | null) ?? null }
        : null,
    )

  const offers: CarpoolOffer[] = offerRows.map((row) => {
    const offerId = String(row.id)
    const driverSub = String(row.driver_sub)
    const passengers: CarpoolPassenger[] = assigned
      .filter((entry) => String(entry.ride_driver_sub) === driverSub)
      .map((entry) => confirmedPassenger(entry, driverSub === viewer))
    const pending: CarpoolPassenger[] = requests
      .filter((entry) => String(entry.offer_id) === offerId && entry.status === 'pending')
      .map((entry) =>
        passenger(entry, Number(entry.seats ?? 1), (entry.pickup as string | null) ?? null, 'pending', String(entry.id), (entry.note as string | null) ?? null),
      )
    const seatsOffered = Number(row.seats ?? 0)
    const seatsConfirmed = passengers.reduce((sum, entry) => sum + entry.seats, 0)
    const seatsPending = pending.reduce((sum, entry) => sum + entry.seats, 0)
    return {
      id: offerId,
      driverSub,
      driverName: (row.driver_name as string | null) ?? 'A member',
      driverMembershipNumber: (row.membership_number as string | null) ?? null,
      driverPicture: (row.picture as string | null) ?? null,
      driverHue: Number(row.hue ?? 140),
      direction: (row.direction as CarpoolDirection) ?? 'both',
      startLocation: String(row.start_location ?? ''),
      meetingPoint: (row.meeting_point as string | null) ?? null,
      departureAt: row.departure_at == null ? null : Number(row.departure_at),
      vehicle: [row.vehicle_make, row.vehicle_model, row.vehicle_colour].filter(Boolean).join(' ') || null,
      seatsOffered,
      seatsConfirmed,
      seatsPending,
      seatsAvailable: Math.max(0, seatsOffered - seatsConfirmed),
      status: String(row.status ?? 'active') as CarpoolOffer['status'],
      note: (row.note as string | null) ?? null,
      stops: stops
        .filter((stop) => String(stop.offer_id) === offerId)
        .map((stop) => ({
          id: String(stop.id),
          name: String(stop.name),
          pickupAt: stop.pickup_at == null ? null : Number(stop.pickup_at),
          note: (stop.note as string | null) ?? null,
        })),
      passengers,
      pending,
      isMine: driverSub === viewer,
      mapUrl: mapLink((row.meeting_point as string | null) ?? (row.start_location as string | null)),
      checkedIn: String(row.driver_rsvp_status ?? '') === 'checked_in',
    }
  })

  // A driver who offered seats on the old form has no offer row yet. Show that
  // offer from the rsvps record, so nothing a member already entered is lost.
  const legacy =
    (
      await db
        .prepare(
          `SELECT r.hiker_sub, r.offer_ride, r.ride_seats, h.name, h.membership_number, h.picture, h.hue
           FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
           WHERE r.trip_id = ? AND r.ride_seats > 0 AND ${HOLDING_R}`,
        )
        .bind(trip.id)
        .all<Record<string, unknown>>()
    ).results ?? []
  for (const row of legacy) {
    const driverSub = String(row.hiker_sub)
    if (offers.some((offer) => offer.driverSub === driverSub)) continue
    const passengers: CarpoolPassenger[] = assigned
      .filter((entry) => String(entry.ride_driver_sub) === driverSub)
      .map((entry) => confirmedPassenger(entry, driverSub === viewer))
    const seatsOffered = Number(row.ride_seats ?? 0)
    const seatsConfirmed = passengers.reduce((sum, entry) => sum + entry.seats, 0)
    offers.push({
      id: `legacy:${driverSub}`,
      driverSub,
      driverName: String(row.name ?? 'A member'),
      driverMembershipNumber: (row.membership_number as string | null) ?? null,
      driverPicture: (row.picture as string | null) ?? null,
      driverHue: Number(row.hue ?? 140),
      direction: 'both',
      startLocation: (row.offer_ride as string | null) ?? 'Starting point not set',
      meetingPoint: trip.meeting_point,
      departureAt: null,
      vehicle: null,
      seatsOffered,
      seatsConfirmed,
      seatsPending: 0,
      seatsAvailable: Math.max(0, seatsOffered - seatsConfirmed),
      status: 'active',
      note: null,
      stops: [],
      passengers,
      pending: [],
      isMine: driverSub === viewer,
      mapUrl: mapLink(trip.meeting_point),
      checkedIn: false,
    })
  }

  const myOffer = offers.find((offer) => offer.driverSub === viewer) ?? null
  const myRequestRow = await db
    .prepare(`SELECT * FROM trip_ride_requests WHERE trip_id = ? AND passenger_sub = ? AND status IN ('pending','confirmed','waitlisted')`)
    .bind(trip.id, viewer)
    .first<Record<string, unknown>>()
  const myOfferForRequest = myRequestRow
    ? offers.find((offer) => offer.id === String(myRequestRow.offer_id)) ?? null
    : null
  // An assignment made on the old organiser panel has no request row. Show it
  // as a confirmed ride, not as "no ride", so the member sees one clear answer.
  const assignedRow = myRequestRow
    ? null
    : await db
        .prepare(`SELECT ride_driver_sub, ride_pickup, need_ride FROM rsvps WHERE trip_id = ? AND hiker_sub = ? AND ride_driver_sub IS NOT NULL AND ${HOLDING}`)
        .bind(trip.id, viewer)
        .first<{ ride_driver_sub: string; ride_pickup: string | null; need_ride: number }>()
  const assignedOffer = assignedRow ? offers.find((offer) => offer.driverSub === assignedRow.ride_driver_sub) ?? null : null
  const myRequest = assignedRow
    ? {
        id: '',
        offerId: assignedOffer?.id ?? '',
        driverName: assignedOffer?.driverName ?? 'A driver',
        status: 'confirmed' as RideRequestStatus,
        seats: Number(assignedRow.need_ride ?? 1),
        pickup: assignedRow.ride_pickup,
        departureAt: assignedOffer?.departureAt ?? null,
        meetingPoint: assignedOffer?.meetingPoint ?? null,
        vehicle: assignedOffer?.vehicle ?? null,
        startLocation: assignedOffer?.startLocation ?? '',
        driverSub: assignedRow.ride_driver_sub,
        direction: (assignedOffer?.direction as CarpoolDirection) ?? 'both',
      }
    : myRequestRow
    ? {
        id: String(myRequestRow.id),
        offerId: String(myRequestRow.offer_id),
        driverName: myOfferForRequest?.driverName ?? 'A driver',
        status: String(myRequestRow.status) as RideRequestStatus,
        seats: Number(myRequestRow.seats ?? 1),
        pickup: (myRequestRow.pickup as string | null) ?? null,
        departureAt: myOfferForRequest?.departureAt ?? null,
        meetingPoint: myOfferForRequest?.meetingPoint ?? null,
        vehicle: myOfferForRequest?.vehicle ?? null,
        startLocation: myOfferForRequest?.startLocation ?? '',
        driverSub: myOfferForRequest?.driverSub ?? '',
        direction: (myRequestRow?.direction as CarpoolDirection) ?? 'both',
      }
    : null

  const riders =
    (
      await db
        .prepare(
          `SELECT r.hiker_sub, r.need_ride, r.ride_pickup, h.name
           FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
           WHERE r.trip_id = ? AND r.need_ride > 0 AND r.ride_driver_sub IS NULL AND ${HOLDING_R}`,
        )
        .bind(trip.id)
        .all<{ hiker_sub: string; need_ride: number; ride_pickup: string | null; name: string }>()
    ).results ?? []
  const requestSubs = new Set(requests.map((row) => String(row.passenger_sub)))
  const needsRide = riders
    .filter((row) => !requestSubs.has(String(row.hiker_sub)))
    .map((row) => ({ sub: String(row.hiker_sub), name: row.name, seats: Number(row.need_ride), pickup: row.ride_pickup }))
  const withTransport = assigned.map((row) => ({
    sub: String(row.hiker_sub),
    name: String(row.name),
    driverName: String(
      offers.find((offer) => offer.driverSub === String(row.ride_driver_sub))?.driverName ??
        assigned.find((entry) => entry.hiker_sub === row.ride_driver_sub)?.name ??
        'A driver',
    ),
    pickup: (row.ride_pickup as string | null) ?? null,
    seats: Number(row.need_ride ?? 1),
    checkedIn: String(row.status ?? '') === 'checked_in',
  }))
  const waitlist = requests
    .filter((row) => row.status === 'waitlisted')
    .map((row) => ({
      sub: String(row.passenger_sub),
      name: String(row.name),
      seats: Number(row.seats ?? 1),
      pickup: (row.pickup as string | null) ?? null,
    }))

  const seatsOffered = offers.reduce((sum, offer) => sum + offer.seatsOffered, 0)
  const seatsConfirmed = offers.reduce((sum, offer) => sum + offer.seatsConfirmed, 0)
  const seatsPending = offers.reduce((sum, offer) => sum + offer.seatsPending, 0)
  const seatsAvailable = offers.reduce((sum, offer) => sum + offer.seatsAvailable, 0)
  const withoutTransport = needsRide.length + waitlist.length
  // Cancellations recorded for this hike (driver-cancelled rides).
  const cancellationRow = await db
    .prepare(`SELECT COUNT(*) AS n FROM trip_ride_events WHERE trip_id = ? AND action = 'offer_cancelled'`)
    .bind(trip.id)
    .first<{ n: number }>()
  const cancellations = Number(cancellationRow?.n ?? 0)
  // Incomplete return: confirmed passengers who need a return ride ('return' or
  // 'both') but whose driver only offers 'outbound', so the return journey is
  // not covered by their confirmed ride.
  const incompleteReturnRow = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM trip_ride_requests q
       JOIN trip_ride_offers o ON o.id = q.offer_id
       WHERE q.trip_id = ? AND q.status = 'confirmed'
         AND (q.direction = 'return' OR q.direction = 'both')
         AND o.direction = 'outbound'`,
    )
    .bind(trip.id)
    .first<{ n: number }>()
  const incompleteReturn = Number(incompleteReturnRow?.n ?? 0)
  // Carpooling is for hikers who hold a place on this hike, not for everyone
  // with a login, so the buttons follow the RSVP.
  const mine = await db
    .prepare(`SELECT 1 AS ok FROM rsvps WHERE trip_id = ? AND hiker_sub = ? AND ${HOLDING}`)
    .bind(trip.id, viewer)
    .first<{ ok: number }>()
  const holdsPlace = mine != null

  return {
    settings,
    offers,
    myOffer,
    myRequest,
    needsRide,
    waitlist,
    withTransport,
    totals: {
      drivers: offers.length,
      seatsOffered,
      seatsConfirmed,
      seatsPending,
      seatsAvailable,
      needsRide: needsRide.length,
      waitlisted: waitlist.length,
      withoutTransport,
      seatsShortfall: Math.max(0, withoutTransport - seatsAvailable),
      cancellations,
      incompleteReturn,
    },
    canManage: role != null,
    canOffer: closed == null && holdsPlace,
    canRequest: closed == null && holdsPlace,
    closedReason: closed,
  }
}

async function guarded(c: Context<AppContext>, tripId: string) {
  const db = c.get('db')
  const user = c.get('user')
  const trip = await loadTrip(db, tripId)
  if (!trip) return { denied: c.json({ error: 'Not found.' }, 404) as Response } as const
  const role = await leaderRoleFor(db, c.env, user, trip)
  return { db, user, trip, role } as const
}

carpoolRoutes.get('/hikes/:tripId', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  return privateJson(c, await boardFor(db, trip, user.sub, role))
})

/* -------------------------------------------------------------------------- */
/* Driver: offer, edit, pause, cancel                                          */
/* -------------------------------------------------------------------------- */

carpoolRoutes.post('/hikes/:tripId/offers', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const settings = await settingsFor(db, tripId)
  const closed = closedReason(trip, settings)
  if (closed) return c.json({ error: 'closed', message: closed }, 409)

  const holds = await db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, user.sub)
    .first<{ status: string }>()
  if (!holds || !['accepted', 'checked_in'].includes(holds.status)) {
    return c.json({ error: 'not_going', message: 'Join this hike before you offer a ride.' }, 403)
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) || null : null)
  const startLocation = text(body.startLocation, 160)
  if (!startLocation) return c.json({ error: 'Add the area you start from.' }, 400)
  const direction = ['outbound', 'return', 'both'].includes(String(body.direction))
    ? String(body.direction)
    : 'both'
  const meetingPoint = text(body.meetingPoint, 160) ?? trip.meeting_point
  const seats = Math.floor(Number(body.seats))
  if (!Number.isFinite(seats) || seats < 1) return c.json({ error: 'Offer at least one passenger seat.' }, 400)
  if (seats > Math.min(settings.maxSeats, CARPOOL_MAX_SEATS)) {
    return c.json({ error: 'seats_limit', message: `This hike allows up to ${Math.min(settings.maxSeats, CARPOOL_MAX_SEATS)} passenger seats.` }, 400)
  }
  const departureAt = Number(body.departureAt)
  if (Number.isFinite(departureAt) && departureAt > 0 && departureAt > Number(trip.meet_at)) {
    return c.json({ error: 'departure_late', message: 'The departure must be before the hike starts.' }, 400)
  }
  const stopsInput = Array.isArray(body.stops) ? body.stops : []
  const stops = stopsInput
    .map((entry) => (typeof entry === 'string' ? { name: entry } : (entry as Record<string, unknown>)))
    .map((entry) => ({
      name: typeof entry.name === 'string' ? entry.name.trim().slice(0, 120) : '',
      pickupAt: Number(entry.pickupAt) > 0 ? Number(entry.pickupAt) : null,
      note: typeof entry.note === 'string' ? entry.note.trim().slice(0, 160) || null : null,
    }))
    .filter((entry) => entry.name)
    .slice(0, 6)
  if (settings.requirePickup && stops.length === 0 && !meetingPoint) {
    return c.json({ error: 'pickup_required', message: 'Add a meeting point or a pickup stop for this hike.' }, 400)
  }
  // A carpool meeting point is a public place. A home address is never stored.
  const addressIn = [meetingPoint, ...stops.map((stop) => stop.name)].find((place) => place && looksLikeHomeAddress(place))
  if (addressIn) {
    return c.json(
      {
        error: 'public_place',
        message: `Use a public place such as a petrol station or a car park, not a home address. "${addressIn}" looks private.`,
      },
      400,
    )
  }

  const existing = await db
    .prepare(`SELECT * FROM trip_ride_offers WHERE trip_id = ? AND driver_sub = ?`)
    .bind(tripId, user.sub)
    .first<Record<string, unknown>>()
  const confirmed = await db
    .prepare(
      `SELECT COALESCE(SUM(need_ride), 0) AS n FROM rsvps
       WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub <> ? AND ${HOLDING}`,
    )
    .bind(tripId, user.sub, user.sub)
    .first<{ n: number }>()
  if (seats < Number(confirmed?.n ?? 0)) {
    return c.json(
      {
        error: 'seats_in_use',
        message: `You already have ${Number(confirmed?.n ?? 0)} confirmed seat(s). Move a passenger before you reduce the car.`,
      },
      409,
    )
  }

  const offerId = existing ? String(existing.id) : id()
  // Read the old stops first, so a changed pickup is not hidden by the rewrite.
  const previousStops =
    (
      await db
        .prepare(`SELECT name, pickup_at FROM trip_ride_stops WHERE offer_id = ? ORDER BY sort ASC`)
        .bind(offerId)
        .all<{ name: string; pickup_at: number | null }>()
    ).results ?? []
  const at = now()
  await db
    .prepare(
      `INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, meeting_point, departure_at,
         vehicle_make, vehicle_model, vehicle_colour, seats, note, status, direction, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
       ON CONFLICT(trip_id, driver_sub) DO UPDATE SET start_location = excluded.start_location,
         meeting_point = excluded.meeting_point, departure_at = excluded.departure_at,
         vehicle_make = excluded.vehicle_make, vehicle_model = excluded.vehicle_model,
         vehicle_colour = excluded.vehicle_colour, seats = excluded.seats, note = excluded.note,
         direction = excluded.direction, status = 'active', cancel_reason = NULL, cancelled_at = NULL, updated_at = excluded.updated_at`,
    )
    .bind(
      offerId,
      tripId,
      user.sub,
      startLocation,
      meetingPoint,
      Number.isFinite(departureAt) && departureAt > 0 ? departureAt : null,
      text(body.vehicleMake, 60),
      text(body.vehicleModel, 60),
      text(body.vehicleColour, 40),
      seats,
      text(body.note, 300),
      direction,
      at,
      at,
    )
    .run()
  // Keep the existing carpool fields in step, so every other screen still reads
  // the same offer from the rsvps row it has always used.
  await db
    .prepare(`UPDATE rsvps SET offer_ride = ?, ride_seats = ?, need_ride = 0, ride_driver_sub = NULL WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(startLocation, seats, tripId, user.sub)
    .run()
  await db.prepare(`DELETE FROM trip_ride_stops WHERE offer_id = ?`).bind(offerId).run()
  for (const [index, stop] of stops.entries()) {
    await db
      .prepare(`INSERT INTO trip_ride_stops (id, offer_id, name, pickup_at, note, sort) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(id(), offerId, stop.name, stop.pickupAt, stop.note, index)
      .run()
  }

  // A confirmed passenger must hear about a change that affects their journey.
  const stopSignature = (list: { name: string; pickupAt?: number | null; pickup_at?: number | null }[]) =>
    list
      .map((stop) => `${stop.name}@${stop.pickupAt ?? stop.pickup_at ?? ''}`)
      .sort()
      .join('|')
  const stopsChanged = stopSignature(previousStops) !== stopSignature(stops)
  const changed =
    existing &&
    (stopsChanged ||
      String(existing.start_location) !== startLocation ||
      String(existing.meeting_point ?? '') !== String(meetingPoint ?? '') ||
      Number(existing.departure_at ?? 0) !== (Number.isFinite(departureAt) && departureAt > 0 ? departureAt : 0) ||
      String(existing.vehicle_make ?? '') !== String(text(body.vehicleMake, 60) ?? '') ||
      String(existing.vehicle_model ?? '') !== String(text(body.vehicleModel, 60) ?? ''))
  if (changed) {
    const riders = await db
      .prepare(`SELECT hiker_sub FROM rsvps WHERE trip_id = ? AND ride_driver_sub = ? AND ${HOLDING}`)
      .bind(tripId, user.sub)
      .all<{ hiker_sub: string }>()
    for (const rider of riders.results ?? []) {
      await notify(
        db,
        String(rider.hiker_sub),
        'carpool_changed',
        'Your ride details changed',
        `${user.email ?? 'Your driver'} updated the ride for "${trip.title}". Check the new departure time and pickup point.`,
        tripId,
      )
    }
  }
  if (!existing) {
    await notifyHikeLeaders(db, {
      tripId,
      title: 'New ride offered',
      body: `A driver offered ${seats} seat(s) for "${trip.title}".`,
      excludeSub: user.sub,
      type: 'carpool_offer',
    })
  }
  await logEvent(db, tripId, offerId, user.sub, existing ? 'offer_updated' : 'offer_created', startLocation)
  await recordAudit(db, {
    actor: user,
    action: existing ? 'carpool.offer_updated' : 'carpool.offer_created',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { seats, startLocation },
  })
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, offerId })
})

carpoolRoutes.post('/hikes/:tripId/offers/pause', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const paused = body.paused !== false
  const offer = await db
    .prepare(`SELECT id FROM trip_ride_offers WHERE trip_id = ? AND driver_sub = ? AND status <> 'cancelled'`)
    .bind(tripId, user.sub)
    .first<{ id: string }>()
  if (!offer) return c.json({ error: 'You have no ride offer on this hike.' }, 404)
  await db
    .prepare(`UPDATE trip_ride_offers SET status = ?, updated_at = ? WHERE id = ?`)
    .bind(paused ? 'paused' : 'active', now(), offer.id)
    .run()
  await logEvent(db, tripId, offer.id, user.sub, paused ? 'offer_paused' : 'offer_resumed')
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, paused })
})

carpoolRoutes.delete('/hikes/:tripId/offers', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
  if (!reason) return c.json({ error: 'Give a short reason for cancelling the ride.' }, 400)
  const offer = await db
    .prepare(`SELECT id FROM trip_ride_offers WHERE trip_id = ? AND driver_sub = ? AND status <> 'cancelled'`)
    .bind(tripId, user.sub)
    .first<{ id: string }>()
  if (!offer) return c.json({ error: 'You have no ride offer on this hike.' }, 404)

  const riders = await db
    .prepare(`SELECT hiker_sub FROM rsvps WHERE trip_id = ? AND ride_driver_sub = ? AND ${HOLDING}`)
    .bind(tripId, user.sub)
    .all<{ hiker_sub: string }>()
  const at = now()
  await db
    .prepare(`UPDATE trip_ride_offers SET status = 'cancelled', cancel_reason = ?, cancelled_at = ?, updated_at = ? WHERE id = ?`)
    .bind(reason, at, at, offer.id)
    .run()
  // Release every seat, but never touch the passengers' hike places.
  await db
    .prepare(`UPDATE rsvps SET ride_driver_sub = NULL WHERE trip_id = ? AND ride_driver_sub = ?`)
    .bind(tripId, user.sub)
    .run()
  await db
    .prepare(`UPDATE trip_ride_requests SET status = 'cancelled', decided_by = ?, decided_at = ?, updated_at = ? WHERE offer_id = ? AND status IN ('pending','confirmed','waitlisted')`)
    .bind(user.sub, at, at, offer.id)
    .run()
  await db.prepare(`UPDATE rsvps SET offer_ride = NULL, ride_seats = 0 WHERE trip_id = ? AND hiker_sub = ?`).bind(tripId, user.sub).run()

  // Notify each passenger their ride was cancelled and they need alternative transport.
  for (const rider of riders.results ?? []) {
    await notify(
      db,
      String(rider.hiker_sub),
      'carpool_cancelled',
      'Your ride was cancelled',
      `The driver cancelled the ride for "${trip.title}". Reason: ${reason}. You now need another way to the meeting point. Your place on the hike is unchanged.`,
      tripId,
    )
  }

  // Notify all other active drivers on this hike that seats are needed.
  const otherDrivers = await db
    .prepare(
      `SELECT DISTINCT driver_sub FROM trip_ride_offers WHERE trip_id = ? AND status <> 'cancelled' AND driver_sub != ?`,
    )
    .bind(tripId, user.sub)
    .all<{ driver_sub: string }>()
  for (const driver of otherDrivers.results ?? []) {
    await notify(db, driver.driver_sub, 'carpool_seats_needed', 'Seats available', `The ride for "${trip.title}" needs seats. Contact the organiser if you can help.`, tripId)
  }

  await notifyHikeLeaders(db, {
    tripId,
    title: 'Driver cancelled a ride',
    body: `A driver cancelled ${(riders.results ?? []).length} confirmed seat(s) for "${trip.title}". Reason: ${reason}.`,
    excludeSub: user.sub,
    type: 'carpool_driver_cancelled',
  })
  await logEvent(db, tripId, offer.id, user.sub, 'offer_cancelled', reason)
  await recordAudit(db, {
    actor: user,
    action: 'carpool.offer_cancelled',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { reason, released: (riders.results ?? []).length },
  })
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, released: (riders.results ?? []).length })
})

/* -------------------------------------------------------------------------- */
/* Passenger: request, change pickup, cancel                                   */
/* -------------------------------------------------------------------------- */

carpoolRoutes.post('/hikes/:tripId/requests', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const settings = await settingsFor(db, tripId)
  const closed = closedReason(trip, settings)
  if (closed) return c.json({ error: 'closed', message: closed }, 409)

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const offerId = typeof body.offerId === 'string' ? body.offerId.trim() : ''
  const seats = Math.max(1, Math.min(CARPOOL_MAX_SEATS, Math.floor(Number(body.seats) || 1)))
  const pickup = typeof body.pickup === 'string' ? body.pickup.trim().slice(0, 160) || null : null
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) || null : null
  if (!offerId) return c.json({ error: 'Choose a ride.' }, 400)

  const holds = await db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, user.sub)
    .first<{ status: string }>()
  if (!holds || !['accepted', 'checked_in'].includes(holds.status)) {
    return c.json({ error: 'not_going', message: 'Join this hike before you ask for a seat.' }, 403)
  }
  const offer = await db
    .prepare(`SELECT * FROM trip_ride_offers WHERE id = ? AND trip_id = ? AND status <> 'cancelled'`)
    .bind(offerId, tripId)
    .first<Record<string, unknown>>()
  if (!offer) return c.json({ error: 'That ride is no longer available.' }, 404)
  if (String(offer.driver_sub) === user.sub) return c.json({ error: 'own_ride', message: 'You cannot book a seat in your own car.' }, 400)
  if (String(offer.status) === 'paused') return c.json({ error: 'paused', message: 'This driver paused new requests.' }, 409)

  const existing = await db
    .prepare(`SELECT id, status FROM trip_ride_requests WHERE trip_id = ? AND passenger_sub = ?`)
    .bind(tripId, user.sub)
    .first<{ id: string; status: string }>()
  if (existing && ['pending', 'confirmed', 'waitlisted'].includes(existing.status)) {
    return c.json({ error: 'duplicate', message: 'You already have a seat request on this hike.' }, 409)
  }

  const confirmed = await db
    .prepare(
      `SELECT COALESCE(SUM(need_ride), 0) AS n FROM rsvps
       WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub <> ? AND ${HOLDING}`,
    )
    .bind(tripId, String(offer.driver_sub), user.sub)
    .first<{ n: number }>()
  const available = Math.max(0, Number(offer.seats ?? 0) - Number(confirmed?.n ?? 0))

  const mode = settings.bookingMode
  const at = now()
  const requestId = existing ? existing.id : id()
  let status: RideRequestStatus
  if (available < seats) {
    if (!settings.allowWaitlist) {
      return c.json({ error: 'seats_full', message: 'That car is full and the waitlist is closed.' }, 409)
    }
    status = 'waitlisted'
  } else if (mode === 'auto') {
    const block = await juniorRideBlock(db, trip, user.sub, String(offer.driver_sub))
    if (block) return c.json({ error: 'junior_blocked', message: block }, 409)
    const allocated = await allocateSeat(db, tripId, user.sub, String(offer.driver_sub), seats)
    // Another member may take the last seat in the same moment. That member
    // waits, unless the hike has no waitlist.
    if (!allocated && !settings.allowWaitlist) {
      return c.json({ error: 'seats_full', message: 'That seat was just taken. Try another ride.' }, 409)
    }
    status = allocated ? 'confirmed' : 'waitlisted'
  } else {
    status = 'pending'
  }

  await db
    .prepare(
      `INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, seats, pickup, note, status, direction, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id, passenger_sub) DO UPDATE SET offer_id = excluded.offer_id, seats = excluded.seats,
         pickup = excluded.pickup, note = excluded.note, status = excluded.status, direction = excluded.direction,
         decided_by = NULL, decided_at = NULL, updated_at = excluded.updated_at`,
    )
    .bind(requestId, tripId, offerId, user.sub, seats, pickup, note, status, typeof body.direction === 'string' && ['outbound', 'return', 'both'].includes(body.direction) ? body.direction : 'both', at, at)
    .run()
  if (status === 'confirmed') {
    await db.prepare(`UPDATE rsvps SET ride_pickup = ? WHERE trip_id = ? AND hiker_sub = ?`).bind(pickup, tripId, user.sub).run()
  }
  await notify(
    db,
    String(offer.driver_sub),
    'carpool_request',
    status === 'confirmed' ? 'A passenger took a seat' : status === 'waitlisted' ? 'A passenger joined your waitlist' : 'New seat request',
    `${seats} seat(s) requested for "${trip.title}"${pickup ? ` from ${pickup}` : ''}.`,
    tripId,
  )
  await notify(
    db,
    user.sub,
    'carpool_request_sent',
    status === 'confirmed' ? 'Seat confirmed' : status === 'waitlisted' ? 'You are on the waitlist' : 'Seat request sent',
    status === 'confirmed'
      ? `Your seat for "${trip.title}" is confirmed.`
      : status === 'waitlisted'
        ? `The car is full. You are on the waitlist for "${trip.title}".`
        : `The driver will answer your request for "${trip.title}".`,
    tripId,
  )
  if (status === 'pending' || status === 'waitlisted') {
    await notifyHikeLeaders(db, {
      tripId,
      title: status === 'pending' ? 'Seat request waiting' : 'Passenger on the waitlist',
      body: `A member asked for ${seats} seat(s) for "${trip.title}".`,
      excludeSub: user.sub,
      type: 'carpool_request',
    })
  }
  await logEvent(db, tripId, offerId, user.sub, `request_${status}`)
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, status, requestId }, 201)
})

carpoolRoutes.post('/hikes/:tripId/requests/:requestId/decide', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const decision = String(body.decision ?? '')
  if (decision !== 'accept' && decision !== 'decline') return c.json({ error: 'Choose accept or decline.' }, 400)
  const request = await db
    .prepare(
      `SELECT q.*, o.driver_sub, o.seats AS offer_seats FROM trip_ride_requests q
       JOIN trip_ride_offers o ON o.id = q.offer_id
       WHERE q.id = ? AND q.trip_id = ?`,
    )
    .bind(c.req.param('requestId'), tripId)
    .first<Record<string, unknown>>()
  if (!request) return c.json({ error: 'Not found.' }, 404)
  const driverSub = String(request.driver_sub)
  const isDriver = driverSub === user.sub
  const isOrganiser = canCloseHike(role)
  if (!isDriver && !isOrganiser) return c.json({ error: 'forbidden', message: 'Only the driver or the organiser can answer this request.' }, 403)
  if (!['pending', 'waitlisted'].includes(String(request.status))) {
    return c.json({ error: 'already_answered', message: 'That request was already answered.' }, 409)
  }
  const passengerSub = String(request.passenger_sub)
  const seats = Number(request.seats ?? 1)
  const at = now()
  if (decision === 'decline') {
    await db
      .prepare(`UPDATE trip_ride_requests SET status = 'declined', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?`)
      .bind(user.sub, at, at, request.id)
      .run()
    await notify(db, passengerSub, 'carpool_declined', 'Seat request declined', `Your seat request for "${trip.title}" was declined. Try another ride.`, tripId)
    await logEvent(db, tripId, String(request.offer_id), user.sub, 'request_declined')
    await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, status: 'declined' })
  }
  const block = await juniorRideBlock(db, trip, passengerSub, driverSub)
  if (block) return c.json({ error: 'junior_blocked', message: block }, 409)
  const allocated = await allocateSeat(db, tripId, passengerSub, driverSub, seats)
  if (!allocated) return c.json({ error: 'seats_full', message: 'That car has no free seat for this request.' }, 409)
  await db
    .prepare(`UPDATE trip_ride_requests SET status = 'confirmed', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?`)
    .bind(user.sub, at, at, request.id)
    .run()
  await db
    .prepare(`UPDATE rsvps SET ride_pickup = COALESCE(?, ride_pickup) WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(request.pickup ?? null, tripId, passengerSub)
    .run()
  await notify(db, passengerSub, 'carpool_confirmed', 'Your seat is confirmed', `Your seat for "${trip.title}" is confirmed.`, tripId)
  await logEvent(db, tripId, String(request.offer_id), user.sub, 'request_confirmed')
  await recordAudit(db, {
    actor: user,
    action: 'carpool.request_confirmed',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { passengerSub, driverSub, seats },
  })
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, status: 'confirmed' })
})

carpoolRoutes.patch('/hikes/:tripId/requests/:requestId', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const pickup = typeof body.pickup === 'string' ? body.pickup.trim().slice(0, 160) || null : null
  const request = await db
    .prepare(`SELECT * FROM trip_ride_requests WHERE id = ? AND trip_id = ?`)
    .bind(c.req.param('requestId'), tripId)
    .first<Record<string, unknown>>()
  if (!request) return c.json({ error: 'Not found.' }, 404)
  if (String(request.passenger_sub) !== user.sub) return c.json({ error: 'forbidden' }, 403)
  if (!['pending', 'confirmed'].includes(String(request.status))) {
    return c.json({ error: 'closed', message: 'That request is no longer active.' }, 409)
  }
  await db
    .prepare(`UPDATE trip_ride_requests SET pickup = ?, updated_at = ? WHERE id = ?`)
    .bind(pickup, now(), request.id)
    .run()
  if (String(request.status) === 'confirmed') {
    await db.prepare(`UPDATE rsvps SET ride_pickup = ? WHERE trip_id = ? AND hiker_sub = ?`).bind(pickup, tripId, user.sub).run()
  }
  const offer = await db.prepare(`SELECT driver_sub FROM trip_ride_offers WHERE id = ?`).bind(request.offer_id).first<{ driver_sub: string }>()
  if (offer) {
    await notify(db, String(offer.driver_sub), 'carpool_pickup_change', 'Pickup change request', `A passenger changed their pickup point for "${trip.title}" to ${pickup ?? 'not set'}.`, tripId)
  }
  await logEvent(db, tripId, String(request.offer_id), user.sub, 'pickup_changed', pickup)
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true })
})

carpoolRoutes.post('/hikes/:tripId/checkin', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user } = context
  // Only members with a place on this hike can check in.
  const rsvp = await db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, user.sub)
    .first<{ status: string }>()
  if (!rsvp || !['accepted', 'checked_in'].includes(rsvp.status)) {
    return c.json({ error: 'not_going', message: 'Join this hike before you check in.' }, 403)
  }
  const at = now()
  await db
    .prepare(`UPDATE rsvps SET status = 'checked_in' WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(tripId, user.sub)
    .run()
  await logEvent(db, tripId, null, user.sub, 'checked_in', 'Arrived at the meeting point')
  // Notify the organiser/leaders.
  await notifyHikeLeaders(db, {
    tripId,
    title: 'Carpool check-in',
    body: `${user.email ?? 'A member'} arrived at the meeting point.`,
    excludeSub: user.sub,
    type: 'carpool_checkin',
  })
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, checkedInAt: at })
})

carpoolRoutes.delete('/hikes/:tripId/requests/:requestId', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  const request = await db
    .prepare(`SELECT * FROM trip_ride_requests WHERE id = ? AND trip_id = ?`)
    .bind(c.req.param('requestId'), tripId)
    .first<Record<string, unknown>>()
  if (!request) return c.json({ error: 'Not found.' }, 404)
  const isPassenger = String(request.passenger_sub) === user.sub
  if (!isPassenger && !canCloseHike(role)) {
    return c.json({ error: 'forbidden', message: 'Only the passenger or the organiser can cancel this seat.' }, 403)
  }
  const at = now()
  await db
    .prepare(`UPDATE trip_ride_requests SET status = 'cancelled', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?`)
    .bind(user.sub, at, at, request.id)
    .run()
  await releaseSeat(db, tripId, String(request.passenger_sub))
  const offer = await db.prepare(`SELECT driver_sub FROM trip_ride_offers WHERE id = ?`).bind(request.offer_id).first<{ driver_sub: string }>()
  if (offer) {
    await notify(db, String(offer.driver_sub), 'carpool_passenger_cancelled', 'A passenger cancelled', `A seat was released on your ride for "${trip.title}".`, tripId)
  }
  // Auto-promote the first waitlisted passenger into the freed seat.
  const promoted = await db
    .prepare(
      `SELECT q.passenger_sub, q.seats, q.direction, q.pickup, q.id AS request_id
       FROM trip_ride_requests q
       WHERE q.offer_id = ? AND q.status = 'waitlisted'
       ORDER BY q.created_at ASC LIMIT 1`,
    )
    .bind(request.offer_id)
    .first<{ passenger_sub: string; seats: number; direction: string; pickup: string | null; request_id: string }>()
  if (promoted) {
    await db
      .prepare(`UPDATE trip_ride_requests SET status = 'confirmed', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?`)
      .bind(user.sub, at, at, promoted.request_id)
      .run()
    await db
      .prepare(`UPDATE rsvps SET ride_driver_sub = ?, ride_pickup = COALESCE(?, ride_pickup) WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(user.sub, promoted.pickup ?? null, tripId, promoted.passenger_sub)
      .run()
    await notify(db, String(promoted.passenger_sub), 'carpool_confirmed', 'Your seat is confirmed', `A seat opened on a ride for "${trip.title}". The organiser automatically confirmed you.`, tripId)
    await logEvent(db, tripId, String(request.offer_id), user.sub, 'waitlist_promoted', `Promoted waitlisted passenger ${promoted.passenger_sub} into the freed seat`)
  }
  if (!promoted) {
    // Tell the first person on the waitlist that a seat may be free.
    const next = await db
      .prepare(`SELECT q.passenger_sub FROM trip_ride_requests q WHERE q.offer_id = ? AND q.status = 'waitlisted' ORDER BY q.created_at ASC LIMIT 1`)
      .bind(request.offer_id)
      .first<{ passenger_sub: string }>()
    if (next) {
      await notify(db, String(next.passenger_sub), 'carpool_seat_free', 'A seat may be free', `A seat opened on a ride for "${trip.title}". Ask the driver for it.`, tripId)
    }
  }
  await logEvent(db, tripId, String(request.offer_id), user.sub, 'request_cancelled')
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true })
})


/* -------------------------------------------------------------------------- */
/* Organiser: move a passenger, settings, concern                              */
/* -------------------------------------------------------------------------- */

carpoolRoutes.patch('/hikes/:tripId/assign', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  if (!canCloseHike(role)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or the master admin can move a passenger.' }, 403)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const passengerSub = typeof body.passengerSub === 'string' ? body.passengerSub.trim() : ''
  const offerId = typeof body.offerId === 'string' ? body.offerId.trim() : ''
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null
  if (!passengerSub) return c.json({ error: 'Choose the passenger.' }, 400)
  const rider = await db
    .prepare(`SELECT need_ride FROM rsvps WHERE trip_id = ? AND hiker_sub = ? AND ${HOLDING}`)
    .bind(tripId, passengerSub)
    .first<{ need_ride: number }>()
  if (!rider) return c.json({ error: 'That member is not on this hike.' }, 404)
  const seats = Math.max(1, Number(rider.need_ride ?? 1))
  if (!offerId) {
    await releaseSeat(db, tripId, passengerSub)
    await db
      .prepare(`UPDATE trip_ride_requests SET status = 'cancelled', decided_by = ?, decided_at = ?, updated_at = ? WHERE trip_id = ? AND passenger_sub = ? AND status IN ('pending','confirmed','waitlisted')`)
      .bind(user.sub, now(), now(), tripId, passengerSub)
      .run()
    await notify(db, passengerSub, 'carpool_unassigned', 'Seat removed', `The organiser removed your seat for "${trip.title}". You need another way to the meeting point.`, tripId)
    await logEvent(db, tripId, null, user.sub, 'assignment_removed', reason)
    await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, offerId: null })
  }
  const offer = await db
    .prepare(`SELECT * FROM trip_ride_offers WHERE id = ? AND trip_id = ? AND status <> 'cancelled'`)
    .bind(offerId, tripId)
    .first<Record<string, unknown>>()
  if (!offer) return c.json({ error: 'That ride is not available.' }, 404)
  const driverSub = String(offer.driver_sub)
  if (driverSub === passengerSub) return c.json({ error: 'own_ride', message: 'A driver cannot be their own passenger.' }, 400)
  const block = await juniorRideBlock(db, trip, passengerSub, driverSub)
  if (block) return c.json({ error: 'junior_blocked', message: block }, 409)
  const allocated = await allocateSeat(db, tripId, passengerSub, driverSub, seats)
  if (!allocated) return c.json({ error: 'seats_full', message: 'That car has no free seat for this passenger.' }, 409)
  await db
    .prepare(
      `INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, seats, pickup, note, status, decided_by, decided_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, 'confirmed', ?, ?, ?, ?)
       ON CONFLICT(trip_id, passenger_sub) DO UPDATE SET offer_id = excluded.offer_id, seats = excluded.seats,
         status = 'confirmed', decided_by = excluded.decided_by, decided_at = excluded.decided_at, updated_at = excluded.updated_at`,
    )
    .bind(id(), tripId, offerId, passengerSub, seats, user.sub, now(), now(), now())
    .run()
  await notify(db, passengerSub, 'carpool_confirmed', 'Your seat is confirmed', `The organiser placed you in a car for "${trip.title}".`, tripId)
  await notify(db, driverSub, 'carpool_passenger_added', 'A passenger was added', `The organiser added a passenger to your ride for "${trip.title}".`, tripId)
  await logEvent(db, tripId, offerId, user.sub, 'assignment_made', reason)
  await recordAudit(db, {
    actor: user,
    action: 'carpool.assignment_changed',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { passengerSub, driverSub, seats, reason },
  })
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true, offerId })
})

carpoolRoutes.patch('/hikes/:tripId/settings', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  if (!canCloseHike(role) && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or the master admin can change carpool settings.' }, 403)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const current = await settingsFor(db, tripId)
  const mode = String(body.bookingMode ?? current.bookingMode)
  if (!['auto', 'driver_approval', 'organiser'].includes(mode)) return c.json({ error: 'Choose a valid booking mode.' }, 400)
  const maxSeats = Math.max(1, Math.min(CARPOOL_MAX_SEATS, Math.floor(Number(body.maxSeats ?? current.maxSeats) || current.maxSeats)))
  const deadline = body.bookingDeadline === null ? null : Number(body.bookingDeadline ?? current.bookingDeadline ?? 0) || null
  await db
    .prepare(
      `INSERT INTO trip_carpool_settings (trip_id, enabled, booking_mode, max_seats, booking_deadline, allow_waitlist, require_pickup, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id) DO UPDATE SET enabled = excluded.enabled, booking_mode = excluded.booking_mode,
         max_seats = excluded.max_seats, booking_deadline = excluded.booking_deadline,
         allow_waitlist = excluded.allow_waitlist, require_pickup = excluded.require_pickup,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(
      tripId,
      body.enabled === undefined ? (current.enabled ? 1 : 0) : body.enabled === false ? 0 : 1,
      mode,
      maxSeats,
      deadline,
      body.allowWaitlist === undefined ? (current.allowWaitlist ? 1 : 0) : body.allowWaitlist === false ? 0 : 1,
      body.requirePickup === undefined ? (current.requirePickup ? 1 : 0) : body.requirePickup === true ? 1 : 0,
      user.sub,
      now(),
    )
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'carpool.settings_updated',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { mode, maxSeats },
  })
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true })
})


carpoolRoutes.post('/hikes/:tripId/concern', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : ''
  if (!message) return c.json({ error: 'Write the concern first.' }, 400)
  await notifyHikeLeaders(db, {
    tripId,
    title: 'Carpool concern reported',
    body: message,
    excludeSub: user.sub,
    type: 'carpool_concern',
  })
  await recordAudit(db, {
    actor: user,
    action: 'carpool.concern_reported',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: trip.title,
    details: { message },
  })
  await announceCarpool(c, tripId)
  return privateJson(c, { ok: true })
})


/** Carpool utilization across the hikes this member operates. */
carpoolRoutes.get('/utilization', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const master = isMasterAdmin(c.env, user)
  const where = master
    ? '1 = 1'
    : `(t.organizer_sub = ? OR t.id IN (SELECT trip_id FROM hike_leader_access WHERE hiker_sub = ?))`
  const binds = master ? [] : [user.sub, user.sub]

  // Per-hike aggregation.
  const hikes = await db
    .prepare(
      `SELECT t.id AS trip_id, t.title AS trip_title, t.meet_at,
              COUNT(DISTINCT CASE WHEN r.ride_seats > 0 THEN r.hiker_sub END) AS drivers,
              COALESCE(SUM(CASE WHEN r.ride_seats > 0 THEN r.ride_seats ELSE 0 END), 0) AS seats_offered,
              COALESCE(SUM(CASE WHEN r.ride_driver_sub IS NOT NULL AND r.need_ride > 0 THEN r.need_ride ELSE 0 END), 0) AS seats_confirmed,
              COALESCE(SUM(CASE WHEN r.need_ride > 0 AND r.ride_driver_sub IS NULL THEN r.need_ride ELSE 0 END), 0) AS seats_needed,
              COUNT(DISTINCT CASE WHEN r.need_ride > 0 THEN r.hiker_sub END) AS passengers
       FROM trips t
       LEFT JOIN rsvps r ON r.trip_id = t.id AND r.status IN ('accepted','checked_in')
       WHERE ${where}
       GROUP BY t.id
       ORDER BY t.meet_at DESC
       LIMIT 50`,
    )
    .bind(...binds)
    .all<Record<string, unknown>>()

  const hikeRows = (hikes.results ?? []).map((row) => ({
    tripId: String(row.trip_id),
    tripTitle: String(row.trip_title),
    meetAt: Number(row.meet_at),
    drivers: Number(row.drivers ?? 0),
    seatsOffered: Number(row.seats_offered ?? 0),
    seatsConfirmed: Number(row.seats_confirmed ?? 0),
    seatsNeeded: Number(row.seats_needed ?? 0),
    passengers: Number(row.passengers ?? 0),
  }))

  // Overall totals.
  let seatsOffered = 0, seatsConfirmed = 0, seatsNeeded = 0, drivers = 0, passengers = 0
  for (const h of hikeRows) {
    seatsOffered += h.seatsOffered
    seatsConfirmed += h.seatsConfirmed
    seatsNeeded += h.seatsNeeded
    drivers += h.drivers
    passengers += h.passengers
  }

  // Pickup zones most used, with driver coverage.
  const pickups = await db
    .prepare(
      `SELECT r.ride_pickup AS place, COALESCE(SUM(r.need_ride), 0) AS count
       FROM rsvps r JOIN trips t ON t.id = r.trip_id
       WHERE ${where.replace(/t\./g, 't.')} AND r.need_ride > 0 AND r.ride_pickup IS NOT NULL
       GROUP BY r.ride_pickup
       ORDER BY count DESC
       LIMIT 20`,
    )
    .bind(...binds)
    .all<{ place: string; count: number }>()

  // Driver coverage per pickup zone: count drivers whose start location or a stop matches.
  const driverCoverage = await db
    .prepare(
      `SELECT o.start_location AS place, COUNT(DISTINCT o.driver_sub) AS drivers
       FROM trip_ride_offers o JOIN trips t ON t.id = o.trip_id
       WHERE ${where.replace(/t\./g, 't.')} AND o.status <> 'cancelled' AND o.start_location IS NOT NULL
       GROUP BY o.start_location`,
    )
    .bind(...binds)
    .all<{ place: string; drivers: number }>()
  const coverageMap = new Map<string, number>()
  for (const d of driverCoverage.results ?? []) coverageMap.set(String(d.place), Number(d.drivers))

  const pickupsOut = (pickups.results ?? []).map((p) => ({
    place: String(p.place),
    requests: Number(p.count),
    drivers: coverageMap.get(String(p.place)) ?? 0,
  }))

  // Uncovered hikes: hikes with seats still needed.
  const uncoveredHikes = hikeRows
    .filter((h) => h.seatsNeeded > 0)
    .map((h) => ({ tripId: h.tripId, tripTitle: h.tripTitle, seatsNeeded: h.seatsNeeded, seatsOffered: h.seatsOffered }))

  return privateJson(c, {
    hikes: hikeRows,
    totals: {
      seatsOffered,
      seatsConfirmed,
      seatsNeeded,
      drivers,
      passengers,
      driverToPassengerRatio: passengers > 0 ? Math.round((drivers / passengers) * 100) / 100 : 0,
    },
    pickups: pickupsOut,
    uncoveredHikes,
  })
})

/** Load the driver's saved vehicle details and preferred pickup stops. */
carpoolRoutes.get('/preferences', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const row = await db
    .prepare(`SELECT vehicle_make, vehicle_model, vehicle_colour, seats, start_location, meeting_point, direction, stops, note FROM driver_carpool_prefs WHERE driver_sub = ?`)
    .bind(user.sub)
    .first<Record<string, unknown>>()
  if (!row) return privateJson(c, { preferences: null })
  let stops: string[] = []
  try { stops = row.stops ? JSON.parse(String(row.stops)) : [] } catch { stops = [] }
  return privateJson(c, {
    preferences: {
      vehicleMake: (row.vehicle_make as string | null) ?? null,
      vehicleModel: (row.vehicle_model as string | null) ?? null,
      vehicleColour: (row.vehicle_colour as string | null) ?? null,
      seats: row.seats == null ? null : Number(row.seats),
      startLocation: (row.start_location as string | null) ?? null,
      meetingPoint: (row.meeting_point as string | null) ?? null,
      direction: (row.direction as string | null) ?? null,
      stops,
      note: (row.note as string | null) ?? null,
    },
  })
})

/** Save the driver's vehicle details and preferred pickup stops. */
carpoolRoutes.put('/preferences', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const at = now()
  const stops = Array.isArray(body.stops) ? body.stops : []
  await db
    .prepare(
      `INSERT INTO driver_carpool_prefs (driver_sub, vehicle_make, vehicle_model, vehicle_colour, seats, start_location, meeting_point, direction, stops, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(driver_sub) DO UPDATE SET
         vehicle_make = excluded.vehicle_make, vehicle_model = excluded.vehicle_model,
         vehicle_colour = excluded.vehicle_colour, seats = excluded.seats,
         start_location = excluded.start_location, meeting_point = excluded.meeting_point,
         direction = excluded.direction, stops = excluded.stops, note = excluded.note,
         updated_at = excluded.updated_at`,
    )
    .bind(
      user.sub,
      text(body.vehicleMake, 60),
      text(body.vehicleModel, 60),
      text(body.vehicleColour, 40),
      Number.isFinite(Number(body.seats)) && Number(body.seats) > 0 ? Number(body.seats) : null,
      text(body.startLocation, 160),
      text(body.meetingPoint, 160),
      text(body.direction, 20),
      JSON.stringify(stops),
      text(body.note, 300),
      at,
    )
    .run()
  return privateJson(c, { ok: true })
})

/** Check whether carpool assignments can be carried forward from the previous hike in the series. */
carpoolRoutes.get('/hikes/:tripId/carry-forward-info', async (c) => {
  const context = await guarded(c, c.req.param('tripId'))
  if ('denied' in context) return context.denied
  const { db, trip } = context
  if (!trip.series_id) return privateJson(c, { available: false })
  const prev = await db
    .prepare(`SELECT id, title, meet_at FROM trips WHERE series_id = ? AND meet_at < ? ORDER BY meet_at DESC LIMIT 1`)
    .bind(trip.series_id, trip.meet_at)
    .first<{ id: string; title: string; meet_at: number }>()
  if (!prev) return privateJson(c, { available: false })
  const offerCount = await db
    .prepare(`SELECT COUNT(*) AS n FROM trip_ride_offers WHERE trip_id = ? AND status <> 'cancelled'`)
    .bind(prev.id)
    .first<{ n: number }>()
  if (!offerCount || Number(offerCount.n) === 0) return privateJson(c, { available: false })
  return privateJson(c, { available: true, previousTrip: { id: prev.id, title: prev.title, meetAt: Number(prev.meet_at) } })
})

/** Carry forward carpool offers and passenger assignments from the previous hike in the series. */
carpoolRoutes.post('/hikes/:tripId/carry-forward', async (c) => {
  const context = await guarded(c, c.req.param('tripId'))
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  if (!trip.series_id) return c.json({ error: 'not_series', message: 'This hike is not part of a series.' }, 400)
  const prev = await db
    .prepare(`SELECT id FROM trips WHERE series_id = ? AND meet_at < ? ORDER BY meet_at DESC LIMIT 1`)
    .bind(trip.series_id, trip.meet_at)
    .first<{ id: string }>()
  if (!prev) return c.json({ error: 'no_previous', message: 'No previous hike in this series.' }, 404)
  const existing = await db
    .prepare(`SELECT COUNT(*) AS n FROM trip_ride_offers WHERE trip_id = ?`)
    .bind(trip.id)
    .first<{ n: number }>()
  if (existing && Number(existing.n) > 0) return c.json({ error: 'already_has_offers', message: 'This hike already has carpool offers.' }, 409)

  // Drivers on the current hike (accepted/checked_in).
  const currentGoing = await db
    .prepare(`SELECT hiker_sub FROM rsvps WHERE trip_id = ? AND status IN ('accepted','checked_in')`)
    .bind(trip.id)
    .all<{ hiker_sub: string }>()
  const goingSet = new Set((currentGoing.results ?? []).map((r) => r.hiker_sub))

  const prevOffers = await db
    .prepare(`SELECT * FROM trip_ride_offers WHERE trip_id = ? AND status <> 'cancelled'`)
    .bind(prev.id)
    .all<Record<string, unknown>>()
  const at = now()
  let carriedOffers = 0
  let carriedAssignments = 0
  for (const po of prevOffers.results ?? []) {
    const driverSub = String(po.driver_sub)
    if (!goingSet.has(driverSub)) continue
    const newOfferId = id()
    await db
      .prepare(`INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, meeting_point, departure_at, vehicle_make, vehicle_model, vehicle_colour, seats, note, status, direction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
      .bind(
        newOfferId, trip.id, driverSub, po.start_location, po.meeting_point, po.departure_at,
        po.vehicle_make, po.vehicle_model, po.vehicle_colour, po.seats, po.note,
        po.direction ?? 'both', at, at,
      )
      .run()
    // Copy stops.
    const prevStops = await db
      .prepare(`SELECT name, pickup_at, note, sort FROM trip_ride_stops WHERE offer_id = ?`)
      .bind(po.id)
      .all<Record<string, unknown>>()
    for (const st of prevStops.results ?? []) {
      await db
        .prepare(`INSERT INTO trip_ride_stops (id, offer_id, name, pickup_at, note, sort) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(id(), newOfferId, st.name, st.pickup_at, st.note, st.sort)
        .run()
    }
    // Update rsvps for the driver.
    await db
      .prepare(`UPDATE rsvps SET offer_ride = ?, ride_seats = ? WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(po.start_location, po.seats, trip.id, driverSub)
      .run()
    carriedOffers++

    // Carry passenger assignments: passengers in previous hike who are also going on current hike.
    const prevPassengers = await db
      .prepare(`SELECT r.hiker_sub, r.need_ride, r.ride_pickup FROM rsvps r WHERE r.trip_id = ? AND r.ride_driver_sub = ? AND r.status IN ('accepted','checked_in')`)
      .bind(prev.id, driverSub)
      .all<{ hiker_sub: string; need_ride: number; ride_pickup: string | null }>()
    for (const pp of prevPassengers.results ?? []) {
      if (!goingSet.has(pp.hiker_sub)) continue
      await db
        .prepare(`UPDATE rsvps SET ride_driver_sub = ?, ride_pickup = COALESCE(?, ride_pickup) WHERE trip_id = ? AND hiker_sub = ?`)
        .bind(driverSub, pp.ride_pickup, trip.id, pp.hiker_sub)
        .run()
      carriedAssignments++
    }
  }
  await logEvent(db, trip.id, null, user.sub, 'carpool_carried_forward', `Carried ${carriedOffers} offers and ${carriedAssignments} assignments from previous hike`)
  await announceCarpool(c, trip.id)
  return privateJson(c, { ok: true, carriedOffers, carriedAssignments })
})


/** Report a safety or conduct concern about a completed ride. Notifies the organiser and master admin. */
carpoolRoutes.post('/hikes/:tripId/flag', async (c) => {
  const context = await guarded(c, c.req.param('tripId'))
  if ('denied' in context) return context.denied
  const { db, user, trip } = context
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : ''
  if (!message) return c.json({ error: 'Write the concern first.' }, 400)
  const subjectSub = typeof body.subjectSub === 'string' ? body.subjectSub.trim() || null : null
  const at = now()
  await db
    .prepare(`INSERT INTO trip_ride_flags (id, trip_id, reporter_sub, subject_sub, message, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(id(), trip.id, user.sub, subjectSub, message, at)
    .run()
  // Notify the organiser (hike leaders).
  await notifyHikeLeaders(db, {
    tripId: trip.id,
    title: 'Carpool issue reported',
    body: message,
    excludeSub: user.sub,
    type: 'carpool_flag',
  })
  // Notify master admin (by email lookup in hikers table).
  const masterEmailSet = masterEmails(c.env)
  if (masterEmailSet.size > 0) {
    const placeholders = [...masterEmailSet].map(() => '?').join(',')
    const masters = await db
      .prepare(`SELECT sub FROM hikers WHERE LOWER(email) IN (${placeholders})`)
      .bind(...[...masterEmailSet].map((e) => e.toLowerCase()))
      .all<{ sub: string }>()
    for (const m of masters.results ?? []) {
      await createNotification(db, {
        recipientSub: String(m.sub),
        recipientRole: 'admin',
        type: 'carpool_flag',
        title: 'Carpool issue reported',
        body: message,
        link: `/hikes/${trip.id}`,
      }).catch(() => undefined)
    }
  }
  await logEvent(db, trip.id, null, user.sub, 'carpool_flagged', message)
  await announceCarpool(c, trip.id)
  return privateJson(c, { ok: true })
})

/** Master admin only: the carpool settings of one hike, for the admin screen. */
carpoolRoutes.get('/hikes/:tripId/settings', async (c) => {
  const tripId = c.req.param('tripId')
  const context = await guarded(c, tripId)
  if ('denied' in context) return context.denied
  const { db, user, trip, role } = context
  if (!canCloseHike(role) && !isMasterAdmin(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  return privateJson(c, { settings: await settingsFor(db, trip.id) })
})
