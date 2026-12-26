import { Hono } from 'hono'

import { requireDb } from '../db'
import { requireRegisteredMember } from '../access'
import { carpoolAccessGuard } from '../carpool-guard'
import { adminGuard } from '../admin'
import { createNotification } from '../notifications-helper'
import type { AppContext } from '../env'

export const carpool = new Hono<AppContext>()

// All carpool routes require registered member + carpool access guard
carpool.use('*', requireRegisteredMember)
carpool.use('*', requireDb)
carpool.use('*', carpoolAccessGuard)

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

// ------------------------------------------------------------------
// POST /api/carpool/offers - Create a ride offer
// ------------------------------------------------------------------
carpool.post('/offers', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const body = await c.req.json<{
    tripId?: string
    startLocation?: string
    pickupLocation?: string
    meetingPoint?: string
    seats?: number
    direction?: string
    fuelContribution?: boolean
    suggestedFuelAmount?: number | null
    note?: string
  }>().catch(() => ({}) as {
    tripId?: string
    startLocation?: string
    pickupLocation?: string
    meetingPoint?: string
    seats?: number
    direction?: string
    fuelContribution?: boolean
    suggestedFuelAmount?: number | null
    note?: string
  })

  const tripId = body.tripId?.trim()
  if (!tripId) return c.json({ error: 'bad_request', message: 'Hike selection is required.' }, 400)

  // Verify trip exists
  const trip = await db.prepare(`SELECT id FROM trips WHERE id = ?`).bind(tripId).first<{ id: string }>()
  if (!trip) return c.json({ error: 'not_found', message: 'Hike not found.' }, 404)

  const startLocation = body.startLocation?.trim().slice(0, 200)
  if (!startLocation) return c.json({ error: 'bad_request', message: 'Starting location is required.' }, 400)

  const seats = Number.isFinite(body.seats) && Number(body.seats) > 0
    ? Math.min(8, Math.floor(Number(body.seats)))
    : 0
  if (seats < 1) return c.json({ error: 'bad_request', message: 'At least one available seat is required.' }, 400)

  const direction = ['going', 'return', 'both'].includes(body.direction ?? '')
    ? body.direction!
    : 'both'

  const fuelContribution = body.fuelContribution === true ? 1 : 0
  const suggestedFuelAmount = fuelContribution && Number.isFinite(body.suggestedFuelAmount) && Number(body.suggestedFuelAmount) > 0
    ? Math.round(Number(body.suggestedFuelAmount) * 100) / 100
    : null

  const now = Date.now()
  const id = generateId('offer')

  try {
    await db
      .prepare(
        `INSERT INTO trip_ride_offers
         (id, trip_id, driver_sub, start_location, pickup_location, meeting_point, seats, note, status, direction, fuel_contribution, suggested_fuel_amount, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        tripId,
        user.sub,
        startLocation,
        body.pickupLocation?.trim().slice(0, 200) || null,
        body.meetingPoint?.trim().slice(0, 200) || null,
        seats,
        body.note?.trim().slice(0, 500) || null,
        direction,
        fuelContribution,
        suggestedFuelAmount,
        now,
        now,
      )
      .run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/UNIQUE constraint/i.test(message)) {
      return c.json({ error: 'duplicate', message: 'You already have an active offer for this hike.' }, 409)
    }
    throw error
  }

  return c.json({ ok: true, id })
})

// ------------------------------------------------------------------
// POST /api/carpool/requests - Create a ride request
// ------------------------------------------------------------------
carpool.post('/requests', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const body = await c.req.json<{
    tripId?: string
    offerId?: string
    startLocation?: string
    pickupLocation?: string
    meetingPoint?: string
    seats?: number
    direction?: string
    fuelContribution?: boolean
    proposedFuelAmount?: number | null
    note?: string
  }>().catch(() => ({}) as {
    tripId?: string
    offerId?: string
    startLocation?: string
    pickupLocation?: string
    meetingPoint?: string
    seats?: number
    direction?: string
    fuelContribution?: boolean
    proposedFuelAmount?: number | null
    note?: string
  })

  const tripId = body.tripId?.trim()
  if (!tripId) return c.json({ error: 'bad_request', message: 'Hike selection is required.' }, 400)

  const trip = await db.prepare(`SELECT id FROM trips WHERE id = ?`).bind(tripId).first<{ id: string }>()
  if (!trip) return c.json({ error: 'not_found', message: 'Hike not found.' }, 404)

  const seats = Number.isFinite(body.seats) && Number(body.seats) > 0
    ? Math.min(8, Math.floor(Number(body.seats)))
    : 0
  if (seats < 1) return c.json({ error: 'bad_request', message: 'At least one seat is required.' }, 400)

  const offerId = body.offerId?.trim() || null
  if (offerId) {
    const offer = await db
      .prepare(`SELECT id, driver_sub, trip_id, seats, reserved_seats, status FROM trip_ride_offers WHERE id = ?`)
      .bind(offerId)
      .first<{ id: string; driver_sub: string; trip_id: string; seats: number; reserved_seats: number; status: string }>()
    if (!offer) return c.json({ error: 'not_found', message: 'Ride offer not found.' }, 404)
    if (offer.trip_id !== tripId) return c.json({ error: 'bad_request', message: 'Offer does not belong to this hike.' }, 400)
    if (offer.status !== 'active') return c.json({ error: 'unavailable', message: 'This ride offer is no longer available.' }, 409)
    if (offer.driver_sub === user.sub) return c.json({ error: 'forbidden', message: 'You cannot request a seat on your own offer.' }, 403)
    const available = offer.seats - offer.reserved_seats
    if (available < seats) return c.json({ error: 'capacity', message: 'Only ' + available + ' seat(s) available on this offer.' }, 409)

    const existingOfferReq = await db
      .prepare(`SELECT id, status FROM trip_ride_requests WHERE offer_id = ? AND passenger_sub = ?`)
      .bind(offerId, user.sub)
      .first<{ id: string; status: string }>()
    if (existingOfferReq && (existingOfferReq.status === 'pending' || existingOfferReq.status === 'accepted')) {
      return c.json({ error: 'duplicate', message: 'You already have a pending or accepted request for this offer.' }, 409)
    }
  }

  const direction = ['going', 'return', 'both'].includes(body.direction ?? '')
    ? body.direction!
    : 'both'

  const fuelContribution = body.fuelContribution === true ? 1 : 0
  const proposedFuelAmount = fuelContribution && Number.isFinite(body.proposedFuelAmount) && Number(body.proposedFuelAmount) > 0
    ? Math.round(Number(body.proposedFuelAmount) * 100) / 100
    : null

  const now = Date.now()
  const id = generateId('request')

  try {
    await db
      .prepare(
        `INSERT INTO trip_ride_requests
         (id, trip_id, offer_id, passenger_sub, seats, pickup, note, status, direction, start_location, meeting_point, fuel_contribution, proposed_fuel_amount, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        tripId,
        offerId || '',
        user.sub,
        seats,
        body.pickupLocation?.trim().slice(0, 200) || null,
        body.note?.trim().slice(0, 500) || null,
        direction,
        body.startLocation?.trim().slice(0, 200) || null,
        body.meetingPoint?.trim().slice(0, 200) || null,
        fuelContribution,
        proposedFuelAmount,
        now,
        now,
      )
      .run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/UNIQUE constraint/i.test(message)) {
      // Reopen a cancelled/declined request instead of creating a duplicate.
      const existing = await db
        .prepare(`SELECT id, status FROM trip_ride_requests WHERE trip_id = ? AND passenger_sub = ?`)
        .bind(tripId, user.sub)
        .first<{ id: string; status: string }>()
      if (existing && (existing.status === 'cancelled' || existing.status === 'declined')) {
        const reopenId = existing.id
        await db
          .prepare(
            `UPDATE trip_ride_requests
             SET status = 'pending', seats = ?, pickup = ?, note = ?, direction = ?,
                 start_location = ?, meeting_point = ?, fuel_contribution = ?,
                 proposed_fuel_amount = ?, offer_id = ?, decided_by = NULL,
                 decided_at = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .bind(
            seats,
            body.pickupLocation?.trim().slice(0, 200) || null,
            body.note?.trim().slice(0, 500) || null,
            direction,
            body.startLocation?.trim().slice(0, 200) || null,
            body.meetingPoint?.trim().slice(0, 200) || null,
            fuelContribution,
            proposedFuelAmount,
            offerId || null,
            now,
            reopenId,
          )
          .run()
        // Record the reopen distinctly in history.
        await db
          .prepare(
            `INSERT INTO trip_ride_events (id, trip_id, offer_id, actor_sub, action, detail, created_at)
             VALUES (?, ?, NULL, ?, 'request_reopened', ?, ?)`,
          )
          .bind(generateId('evt'), tripId, user.sub, `Reopened request ${reopenId}`, now)
          .run()
        return c.json({ ok: true, id: reopenId })
      }
      return c.json({ error: 'duplicate', message: 'You already have a pending or accepted request for this hike.' }, 409)
    }
    throw error
  }

  // Notify the driver (best-effort, dedup by request id).
  try {
    const tripRow = await db.prepare(`SELECT title FROM trips WHERE id = ?`).bind(tripId).first<{ title: string }>()
    const tripTitle = tripRow?.title ?? 'a hike'

    let driversToNotify: { driver_sub: string }[] = []
    if (offerId) {
      const offer = await db.prepare(`SELECT driver_sub FROM trip_ride_offers WHERE id = ?`).bind(offerId).first<{ driver_sub: string }>()
      if (offer && offer.driver_sub !== user.sub) {
        driversToNotify = [{ driver_sub: offer.driver_sub }]
      }
    } else {
      const drivers = await db
        .prepare(`SELECT DISTINCT driver_sub FROM trip_ride_offers WHERE trip_id = ? AND status = 'active'`)
        .bind(tripId)
        .all<{ driver_sub: string }>()
      driversToNotify = (drivers.results ?? []).filter((d) => d.driver_sub !== user.sub)
    }

    for (const d of driversToNotify) {
      const existingNotif = await db
        .prepare(`SELECT 1 FROM notifications WHERE recipient_sub = ? AND type = ? AND request_id = ?`)
        .bind(d.driver_sub, 'carpool_request_new', id)
        .first()
      if (existingNotif) continue
      await createNotification(db, {
        recipientSub: d.driver_sub,
        recipientRole: 'member',
        type: 'carpool_request_new',
        title: 'New ride request',
        body: `A member requested ${seats} seat(s) for ${tripTitle}.`,
        link: `/carpool/requests/${id}`,
      })
      // stamp request_id for dedup
      await db
        .prepare(`UPDATE notifications SET request_id = ?, request_type = 'carpool', request_status = 'pending' WHERE recipient_sub = ? AND type = ? AND link = ?`)
        .bind(id, d.driver_sub, 'carpool_request_new', `/carpool/requests/${id}`)
        .run()
    }
  } catch (e) {
    console.error('[carpool] notify drivers failed', e)
  }

  return c.json({ ok: true, id })
})

// ------------------------------------------------------------------
// GET /api/carpool/offers - List available ride offers (active, with seats)
// ------------------------------------------------------------------
carpool.get('/offers', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const tripIdFilter = c.req.query('tripId')?.toString()
  const locationFilter = c.req.query('location')?.toString()

  let query = `SELECT o.id, o.trip_id, t.title, t.meet_at, o.driver_sub,
    h.name as driver_name, h.avatar_key as driver_avatar_key, h.picture as driver_picture,
    o.start_location, o.pickup_location, o.meeting_point, o.seats, o.reserved_seats,
    o.direction, o.fuel_contribution, o.suggested_fuel_amount, o.status, o.created_at
  FROM trip_ride_offers o
  JOIN trips t ON o.trip_id = t.id
  LEFT JOIN hikers h ON o.driver_sub = h.sub
  WHERE o.status = 'active' AND o.seats > o.reserved_seats AND o.driver_sub != ?`
  const params = [user.sub]

  if (tripIdFilter) {
    query += ' AND o.trip_id = ?'
    params.push(tripIdFilter)
  }
  if (locationFilter) {
    query += ' AND (o.start_location LIKE ? OR o.pickup_location LIKE ? OR t.title LIKE ?)'
    params.push('%' + locationFilter + '%', '%' + locationFilter + '%', '%' + locationFilter + '%')
  }

  query += ' ORDER BY t.meet_at ASC, o.created_at DESC'

  const offers = await db.prepare(query).bind(...params).all()
  return c.json({ ok: true, offers: offers.results ?? [] })
})

// ------------------------------------------------------------------
// GET /api/carpool/offers/mine - List current user's ride offers
// ------------------------------------------------------------------
carpool.get('/offers/mine', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const rows = await db
    .prepare(
      `SELECT o.id, o.trip_id, t.title AS trip_title, t.meet_at AS trip_meet_at,
              o.start_location, o.pickup_location, o.meeting_point, o.seats, o.reserved_seats, o.note,
              o.status, o.direction, o.fuel_contribution, o.suggested_fuel_amount,
              o.cancel_reason, o.cancelled_at, o.created_at, o.updated_at
       FROM trip_ride_offers o
       LEFT JOIN trips t ON t.id = o.trip_id
       WHERE o.driver_sub = ?
       ORDER BY o.created_at DESC`,
    )
    .bind(user.sub)
    .all<Record<string, unknown>>()

  const offers = (rows.results ?? []).map((r) => ({
    id: String(r.id),
    tripId: String(r.trip_id),
    tripTitle: r.trip_title ? String(r.trip_title) : null,
    tripMeetAt: r.trip_meet_at != null ? Number(r.trip_meet_at) : null,
    startLocation: r.start_location ? String(r.start_location) : null,
    pickupLocation: r.pickup_location ? String(r.pickup_location) : null,
    meetingPoint: r.meeting_point ? String(r.meeting_point) : null,
    seats: Number(r.seats ?? 0),
    reservedSeats: Number(r.reserved_seats ?? 0),
    note: r.note ? String(r.note) : null,
    status: String(r.status ?? 'active'),
    direction: String(r.direction ?? 'both'),
    fuelContribution: Number(r.fuel_contribution ?? 0) === 1,
    suggestedFuelAmount: r.suggested_fuel_amount != null ? Number(r.suggested_fuel_amount) : null,
    cancelReason: r.cancel_reason ? String(r.cancel_reason) : null,
    cancelledAt: r.cancelled_at != null ? Number(r.cancelled_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }))

  return c.json({ offers })
})

// ------------------------------------------------------------------
// GET /api/carpool/requests/mine - List current user's ride requests
// ------------------------------------------------------------------
carpool.get('/requests/mine', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const rows = await db
    .prepare(
      `SELECT r.id, r.trip_id, t.title AS trip_title, t.meet_at AS trip_meet_at,
              r.seats, r.pickup, r.note, r.status, r.direction,
              r.start_location, r.meeting_point, r.fuel_contribution, r.proposed_fuel_amount,
              r.offer_id, r.decided_by, r.decided_at, r.created_at, r.updated_at
       FROM trip_ride_requests r
       LEFT JOIN trips t ON t.id = r.trip_id
       WHERE r.passenger_sub = ?
       ORDER BY r.created_at DESC`,
    )
    .bind(user.sub)
    .all<Record<string, unknown>>()

  const requests = (rows.results ?? []).map((r) => ({
    id: String(r.id),
    tripId: String(r.trip_id),
    tripTitle: r.trip_title ? String(r.trip_title) : null,
    tripMeetAt: r.trip_meet_at != null ? Number(r.trip_meet_at) : null,
    seats: Number(r.seats ?? 1),
    pickup: r.pickup ? String(r.pickup) : null,
    note: r.note ? String(r.note) : null,
    status: String(r.status ?? 'pending'),
    direction: String(r.direction ?? 'both'),
    startLocation: r.start_location ? String(r.start_location) : null,
    meetingPoint: r.meeting_point ? String(r.meeting_point) : null,
    fuelContribution: Number(r.fuel_contribution ?? 0) === 1,
    proposedFuelAmount: r.proposed_fuel_amount != null ? Number(r.proposed_fuel_amount) : null,
    offerId: r.offer_id && String(r.offer_id) !== '' ? String(r.offer_id) : null,
    decidedBy: r.decided_by ? String(r.decided_by) : null,
    decidedAt: r.decided_at != null ? Number(r.decided_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }))

  return c.json({ requests })
})

// ------------------------------------------------------------------
// GET /api/carpool/requests/incoming - Pending requests for the caller's active offers
// ------------------------------------------------------------------
carpool.get('/requests/incoming', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  // Only trips where the caller has an active offer.
  const rows = await db
    .prepare(
      `SELECT r.id, r.trip_id, t.title AS trip_title, t.meet_at AS trip_meet_at,
              r.passenger_sub, h.name AS passenger_name, r.seats, r.pickup, r.note,
              r.status, r.direction, r.start_location, r.meeting_point,
              r.fuel_contribution, r.proposed_fuel_amount, r.created_at,
              o.id AS offer_id, o.seats AS offer_seats, o.reserved_seats AS offer_reserved
       FROM trip_ride_requests r
       LEFT JOIN trips t ON t.id = r.trip_id
       LEFT JOIN hikers h ON h.sub = r.passenger_sub
       JOIN trip_ride_offers o ON o.trip_id = r.trip_id AND o.driver_sub = ? AND o.status = 'active'
       WHERE r.status = 'pending'
       ORDER BY r.created_at DESC`,
    )
    .bind(user.sub)
    .all<Record<string, unknown>>()

  const requests = (rows.results ?? []).map((r) => ({
    id: String(r.id),
    tripId: String(r.trip_id),
    tripTitle: r.trip_title ? String(r.trip_title) : null,
    tripMeetAt: r.trip_meet_at != null ? Number(r.trip_meet_at) : null,
    passengerSub: String(r.passenger_sub),
    passengerName: r.passenger_name ? String(r.passenger_name) : null,
    seats: Number(r.seats ?? 1),
    pickup: r.pickup ? String(r.pickup) : null,
    note: r.note ? String(r.note) : null,
    status: String(r.status ?? 'pending'),
    direction: String(r.direction ?? 'both'),
    startLocation: r.start_location ? String(r.start_location) : null,
    meetingPoint: r.meeting_point ? String(r.meeting_point) : null,
    fuelContribution: Number(r.fuel_contribution ?? 0) === 1,
    proposedFuelAmount: r.proposed_fuel_amount != null ? Number(r.proposed_fuel_amount) : null,
    createdAt: Number(r.created_at),
    offerId: r.offer_id ? String(r.offer_id) : null,
    offerSeats: Number(r.offer_seats ?? 0),
    offerReserved: Number(r.offer_reserved ?? 0),
  }))

  return c.json({ requests })
})

// ------------------------------------------------------------------
// PATCH /api/carpool/requests/:id/accept - Accept a ride request against an offer
// ------------------------------------------------------------------
carpool.patch('/requests/:id/accept', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const id = c.req.param('id')
  const body = await c.req.json<{ offerId?: string }>().catch(() => ({}) as { offerId?: string })
  const offerId = body.offerId?.trim()
  if (!offerId) return c.json({ error: 'bad_request', message: 'Offer selection is required.' }, 400)

  // Verify the offer belongs to the caller and is active.
  const offer = await db
    .prepare(`SELECT id, driver_sub, trip_id, seats, reserved_seats, status FROM trip_ride_offers WHERE id = ?`)
    .bind(offerId)
    .first<{ id: string; driver_sub: string; trip_id: string; seats: number; reserved_seats: number; status: string }>()
  if (!offer) return c.json({ error: 'not_found', message: 'Offer not found.' }, 404)
  if (offer.driver_sub !== user.sub) return c.json({ error: 'forbidden', message: 'You can only accept requests against your own offers.' }, 403)
  if (offer.status !== 'active') return c.json({ error: 'inactive_offer', message: 'This offer is no longer active.' }, 409)

  const request = await db
    .prepare(`SELECT id, trip_id, passenger_sub, seats, status FROM trip_ride_requests WHERE id = ?`)
    .bind(id)
    .first<{ id: string; trip_id: string; passenger_sub: string; seats: number; status: string }>()
  if (!request) return c.json({ error: 'not_found', message: 'Request not found.' }, 404)
  if (request.trip_id !== offer.trip_id) return c.json({ error: 'mismatch', message: 'Request and offer must be for the same hike.' }, 400)
  if (request.passenger_sub === user.sub) return c.json({ error: 'forbidden', message: 'You cannot accept your own request.' }, 403)
  if (request.status !== 'pending') return c.json({ error: 'already_decided', message: 'This request has already been decided.' }, 409)

  const now = Date.now()
  const requestSeats = Number(request.seats ?? 1)
  if (requestSeats < 1) return c.json({ error: 'bad_request', message: 'Invalid seat count.' }, 400)

  // Atomic transaction: request becomes accepted and reserved_seats increases together.
  // The capacity guard trigger aborts the batch if reserved_seats would exceed seats.
    let batchResults: Array<{ meta?: { changes?: number } }> = []
  try {
    batchResults = (await db.batch([
      db.prepare(
        `UPDATE trip_ride_requests SET status = 'accepted', offer_id = ?, decided_by = ?, decided_at = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      ).bind(offerId, user.sub, now, now, id),
      db.prepare(
        `UPDATE trip_ride_offers SET reserved_seats = reserved_seats + ?, updated_at = ?
         WHERE id = ? AND status = 'active'`,
      ).bind(requestSeats, now, offerId),
    ])) as Array<{ meta?: { changes?: number } }>
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/insufficient seats/i.test(message)) {
      return c.json({ error: 'insufficient_seats', message: 'Not enough available seats on this offer.' }, 409)
    }
    throw error
  }

    // Guard against races where the request was already decided by a concurrent
  // accept: the request UPDATE above affects 0 rows in that case, but the offer
  // UPDATE may still have incremented reserved_seats, so roll it back.
  const reqChanges = Number(batchResults?.[0]?.meta?.changes ?? 0)
  if (reqChanges === 0) {
    await db.prepare(`UPDATE trip_ride_offers SET reserved_seats = reserved_seats - ? WHERE id = ? AND reserved_seats >= ?`).bind(requestSeats, offerId, requestSeats).run()
    return c.json({ error: 'already_decided', message: 'This request has already been decided.' }, 409)
  }

  // Verify both actually changed (guards against races where status was already decided).
  const afterReq = await db.prepare(`SELECT status, offer_id FROM trip_ride_requests WHERE id = ?`).bind(id).first<{ status: string; offer_id: string | null }>()
  if (!afterReq || afterReq.status !== 'accepted') {
    // Roll back the reservation if the request did not transition.
    await db.prepare(`UPDATE trip_ride_offers SET reserved_seats = reserved_seats - ? WHERE id = ? AND reserved_seats >= ?`).bind(requestSeats, offerId, requestSeats).run()
    return c.json({ error: 'already_decided', message: 'This request has already been decided.' }, 409)
  }

  // Record history.
  await db
    .prepare(
      `INSERT INTO trip_ride_events (id, trip_id, offer_id, actor_sub, action, detail, created_at)
       VALUES (?, ?, ?, ?, 'request_accepted', ?, ?)`,
    )
    .bind(generateId('evt'), offer.trip_id, offerId, user.sub, `Accepted request ${id} (${requestSeats} seat(s))`, now)
    .run()

  // Notify passenger (dedup by request id).
  try {
    const existingNotif = await db
      .prepare(`SELECT 1 FROM notifications WHERE recipient_sub = ? AND type = ? AND request_id = ?`)
      .bind(request.passenger_sub, 'carpool_request_accepted', id)
      .first()
    if (!existingNotif) {
      await createNotification(db, {
        recipientSub: request.passenger_sub,
        recipientRole: 'member',
        type: 'carpool_request_accepted',
        title: 'Ride request accepted',
        body: `Your request for ${requestSeats} seat(s) was accepted.`,
        link: `/carpool/requests/${id}`,
      })
      await db
        .prepare(`UPDATE notifications SET request_id = ?, request_type = 'carpool', request_status = 'accepted' WHERE recipient_sub = ? AND type = ? AND link = ?`)
        .bind(id, request.passenger_sub, 'carpool_request_accepted', `/carpool/requests/${id}`)
        .run()
    }
  } catch (e) {
    console.error('[carpool] notify passenger failed', e)
  }

  return c.json({ ok: true })
})

// ------------------------------------------------------------------
// PATCH /api/carpool/requests/:id/decline - Decline a ride request
// ------------------------------------------------------------------
carpool.patch('/requests/:id/decline', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const id = c.req.param('id')

  const request = await db
    .prepare(`SELECT id, trip_id, passenger_sub, seats, status FROM trip_ride_requests WHERE id = ?`)
    .bind(id)
    .first<{ id: string; trip_id: string; passenger_sub: string; seats: number; status: string }>()
  if (!request) return c.json({ error: 'not_found', message: 'Request not found.' }, 404)
  if (request.status !== 'pending') return c.json({ error: 'already_decided', message: 'This request has already been decided.' }, 409)

  // Caller must own an active offer on the same trip.
  const offer = await db
    .prepare(`SELECT id FROM trip_ride_offers WHERE trip_id = ? AND driver_sub = ? AND status = 'active'`)
    .bind(request.trip_id, user.sub)
    .first<{ id: string }>()
  if (!offer) return c.json({ error: 'forbidden', message: 'You can only decline requests for your own active offers.' }, 403)

  const now = Date.now()
  const result = await db
    .prepare(`UPDATE trip_ride_requests SET status = 'declined', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'`)
    .bind(user.sub, now, now, id)
    .run()
  if (Number(result.meta?.changes ?? 0) === 0) {
    return c.json({ error: 'already_decided', message: 'This request has already been decided.' }, 409)
  }

  await db
    .prepare(
      `INSERT INTO trip_ride_events (id, trip_id, offer_id, actor_sub, action, detail, created_at)
       VALUES (?, ?, ?, ?, 'request_declined', ?, ?)`,
    )
    .bind(generateId('evt'), request.trip_id, offer.id, user.sub, `Declined request ${id}`, now)
    .run()

  try {
    const existingNotif = await db
      .prepare(`SELECT 1 FROM notifications WHERE recipient_sub = ? AND type = ? AND request_id = ?`)
      .bind(request.passenger_sub, 'carpool_request_declined', id)
      .first()
    if (!existingNotif) {
      await createNotification(db, {
        recipientSub: request.passenger_sub,
        recipientRole: 'member',
        type: 'carpool_request_declined',
        title: 'Ride request declined',
        body: 'Your ride request was declined.',
        link: `/carpool/requests/${id}`,
      })
      await db
        .prepare(`UPDATE notifications SET request_id = ?, request_type = 'carpool', request_status = 'declined' WHERE recipient_sub = ? AND type = ? AND link = ?`)
        .bind(id, request.passenger_sub, 'carpool_request_declined', `/carpool/requests/${id}`)
        .run()
    }
  } catch (e) {
    console.error('[carpool] notify passenger failed', e)
  }

  return c.json({ ok: true })
})

// ------------------------------------------------------------------
// PATCH /api/carpool/offers/:id/cancel - Cancel a ride offer
// ------------------------------------------------------------------
carpool.patch('/offers/:id/cancel', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const id = c.req.param('id')
  const body = await c.req.json<{ reason?: string }>().catch(() => ({}) as { reason?: string })

  const offer = await db
    .prepare(`SELECT id, driver_sub, trip_id, status FROM trip_ride_offers WHERE id = ?`)
    .bind(id)
    .first<{ id: string; driver_sub: string; trip_id: string; status: string }>()

  if (!offer) return c.json({ error: 'not_found', message: 'Offer not found.' }, 404)
  if (offer.driver_sub !== user.sub) return c.json({ error: 'forbidden', message: 'You can only cancel your own offers.' }, 403)
  if (offer.status === 'cancelled') return c.json({ error: 'already_cancelled', message: 'This offer is already cancelled.' }, 409)

  const now = Date.now()
  const reason = body.reason?.trim().slice(0, 500) || null

  // Cancel the offer.
  await db
    .prepare(
      `UPDATE trip_ride_offers SET status = 'cancelled', cancel_reason = ?, cancelled_at = ?, updated_at = ? WHERE id = ?`,
    )
    .bind(reason, now, now, id)
    .run()

  // Cancel all linked accepted requests and notify affected passengers.
  const linked = await db
    .prepare(`SELECT id, passenger_sub, seats FROM trip_ride_requests WHERE offer_id = ? AND status = 'accepted'`)
    .bind(id)
    .all<{ id: string; passenger_sub: string; seats: number }>()
  for (const r of linked.results ?? []) {
    await db
      .prepare(`UPDATE trip_ride_requests SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'accepted'`)
      .bind(now, r.id)
      .run()
    await db
      .prepare(
        `INSERT INTO trip_ride_events (id, trip_id, offer_id, actor_sub, action, detail, created_at)
         VALUES (?, ?, ?, ?, 'offer_cancelled', ?, ?)`,
      )
      .bind(generateId('evt'), offer.trip_id, id, user.sub, `Offer cancelled; request ${r.id} cancelled`, now)
      .run()
    try {
      const existingNotif = await db
        .prepare(`SELECT 1 FROM notifications WHERE recipient_sub = ? AND type = ? AND request_id = ?`)
        .bind(r.passenger_sub, 'carpool_offer_cancelled', r.id)
        .first()
      if (!existingNotif) {
        await createNotification(db, {
          recipientSub: r.passenger_sub,
          recipientRole: 'member',
          type: 'carpool_offer_cancelled',
          title: 'Ride offer cancelled',
          body: 'The driver cancelled the ride offer. Your reservation was released.',
          link: `/carpool/requests/${r.id}`,
        })
        await db
          .prepare(`UPDATE notifications SET request_id = ?, request_type = 'carpool', request_status = 'cancelled' WHERE recipient_sub = ? AND type = ? AND link = ?`)
          .bind(r.id, r.passenger_sub, 'carpool_offer_cancelled', `/carpool/requests/${r.id}`)
          .run()
      }
    } catch (e) {
      console.error('[carpool] notify passenger failed', e)
    }
  }

  await db
    .prepare(
      `INSERT INTO trip_ride_events (id, trip_id, offer_id, actor_sub, action, detail, created_at)
       VALUES (?, ?, ?, ?, 'offer_cancelled', ?, ?)`,
    )
    .bind(generateId('evt'), offer.trip_id, id, user.sub, reason ?? 'Offer cancelled by driver', now)
    .run()

  return c.json({ ok: true })
})

// ------------------------------------------------------------------
// PATCH /api/carpool/requests/:id/cancel - Cancel a ride request
// ------------------------------------------------------------------
carpool.patch('/requests/:id/cancel', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const id = c.req.param('id')

  const request = await db
    .prepare(`SELECT id, passenger_sub, status, offer_id, seats, trip_id FROM trip_ride_requests WHERE id = ?`)
    .bind(id)
    .first<{ id: string; passenger_sub: string; status: string; offer_id: string | null; seats: number; trip_id: string }>()

  if (!request) return c.json({ error: 'not_found', message: 'Request not found.' }, 404)
  if (request.passenger_sub !== user.sub) return c.json({ error: 'forbidden', message: 'You can only cancel your own requests.' }, 403)
  if (request.status === 'cancelled') return c.json({ error: 'already_cancelled', message: 'This request is already cancelled.' }, 409)

  const now = Date.now()

  // Atomic transaction: seat release and status update in the same db.batch.
  // The seat release uses subqueries to capture the latest offer_id and seats
  // at execution time (handles race where request was accepted between read
  // and cancel). The EXISTS guard prevents double-release on concurrent cancels.
  await db.batch([
    db.prepare(
      `UPDATE trip_ride_offers
       SET reserved_seats = CASE WHEN reserved_seats >= (SELECT seats FROM trip_ride_requests WHERE id = ?)
                                 THEN reserved_seats - (SELECT seats FROM trip_ride_requests WHERE id = ?)
                                 ELSE 0 END,
           updated_at = ?
       WHERE id = (SELECT offer_id FROM trip_ride_requests WHERE id = ? AND status = 'accepted')
         AND EXISTS (SELECT 1 FROM trip_ride_requests WHERE id = ? AND status = 'accepted')`,
    ).bind(id, id, now, id, id),
    db.prepare(`UPDATE trip_ride_requests SET status = 'cancelled', updated_at = ? WHERE id = ? AND status != 'cancelled'`).bind(now, id),
  ])

  // Verify this call actually cancelled the request (updated_at matches our timestamp).
  const afterReq = await db
    .prepare(`SELECT status, updated_at, offer_id, seats, trip_id FROM trip_ride_requests WHERE id = ?`)
    .bind(id)
    .first<{ status: string; updated_at: number; offer_id: string | null; seats: number; trip_id: string }>()
  if (!afterReq || afterReq.status !== 'cancelled' || afterReq.updated_at !== now) {
    return c.json({ error: 'already_cancelled', message: 'This request is already cancelled.' }, 409)
  }

  // Re-read captures the latest offer_id (request may have been accepted
  // between the initial read and this cancel). Use it for notification.
  const latestOfferId = afterReq.offer_id && afterReq.offer_id !== '' ? afterReq.offer_id : null
  const wasAccepted = latestOfferId !== null

  await db
    .prepare(
      `INSERT INTO trip_ride_events (id, trip_id, offer_id, actor_sub, action, detail, created_at)
       VALUES (?, ?, ?, ?, 'request_cancelled', ?, ?)`,
    )
    .bind(generateId('evt'), afterReq.trip_id, latestOfferId, user.sub, `Request ${id} cancelled by passenger`, now)
    .run()

  // Notify driver if this was an accepted reservation.
  if (wasAccepted && latestOfferId) {
    const offer = await db.prepare(`SELECT driver_sub FROM trip_ride_offers WHERE id = ?`).bind(latestOfferId).first<{ driver_sub: string }>()
    if (offer && offer.driver_sub !== user.sub) {
      try {
        const existingNotif = await db
          .prepare(`SELECT 1 FROM notifications WHERE recipient_sub = ? AND type = ? AND request_id = ?`)
          .bind(offer.driver_sub, 'carpool_reservation_cancelled', id)
          .first()
        if (!existingNotif) {
          await createNotification(db, {
            recipientSub: offer.driver_sub,
            recipientRole: 'member',
            type: 'carpool_reservation_cancelled',
            title: 'Reservation cancelled',
            body: 'A passenger cancelled their reservation.',
            link: `/carpool/requests/${id}`,
          })
          await db
            .prepare(`UPDATE notifications SET request_id = ?, request_type = 'carpool', request_status = 'cancelled' WHERE recipient_sub = ? AND type = ? AND link = ?`)
            .bind(id, offer.driver_sub, 'carpool_reservation_cancelled', `/carpool/requests/${id}`)
            .run()
        }
      } catch (e) {
        console.error('[carpool] notify driver failed', e)
      }
    }
  }

  return c.json({ ok: true })
})


// ------------------------------------------------------------------
// GET /api/carpool/admin/offers - List all ride offers (admin only)
// ------------------------------------------------------------------
carpool.get('/admin/offers', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const adminDenied = adminGuard(c)
  if (adminDenied) return adminDenied

  const statusFilter = c.req.query('status')?.toString()
  const tripIdFilter = c.req.query('tripId')?.toString()

  let query = `SELECT o.id, o.trip_id, t.title, o.start_location, o.pickup_location, o.meeting_point,
    o.seats, o.reserved_seats, o.direction, o.status, o.created_at, o.driver_sub,
    h.name as driver_name, h.email as driver_email
  FROM trip_ride_offers o
  JOIN trips t ON o.trip_id = t.id
  LEFT JOIN hikers h ON o.driver_sub = h.sub
  WHERE 1=1`
  const params: any[] = []

  if (tripIdFilter) {
    query += ' AND o.trip_id = ?'
    params.push(tripIdFilter)
  }
  if (statusFilter) {
    query += ' AND o.status = ?'
    params.push(statusFilter)
  }

  query += ' ORDER BY o.created_at DESC'

  const offers = await db.prepare(query).bind(...params).all()
  return c.json({ ok: true, offers: offers.results ?? [] })
})

// ------------------------------------------------------------------
// GET /api/carpool/admin/requests - List all ride requests (admin only)
// ------------------------------------------------------------------
carpool.get('/admin/requests', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)

  const adminDenied = adminGuard(c)
  if (adminDenied) return adminDenied

  const statusFilter = c.req.query('status')?.toString()
  const tripIdFilter = c.req.query('tripId')?.toString()
  const offerIdFilter = c.req.query('offerId')?.toString()
  const passengerFilter = c.req.query('passengerSub')?.toString()

  let query = `SELECT r.id, r.trip_id, t.title, r.passenger_sub, r.seats, r.status,
    r.start_location, r.meeting_point, r.pickup, r.note, r.created_at,
    o.id as offer_id, o.start_location as offer_start, o.pickup_location as offer_pickup,
    o.meeting_point as offer_meeting, o.seats as offer_seats, o.direction, o.status as offer_status,
    o.driver_sub, h.name as passenger_name, h.email as passenger_email
  FROM trip_ride_requests r
  JOIN trips t ON r.trip_id = t.id
  LEFT JOIN trip_ride_offers o ON r.offer_id = o.id
  LEFT JOIN hikers h ON r.passenger_sub = h.sub
  WHERE 1=1`
  const params: any[] = []

  if (tripIdFilter) {
    query += ' AND r.trip_id = ?'
    params.push(tripIdFilter)
  }
  if (statusFilter) {
    query += ' AND r.status = ?'
    params.push(statusFilter)
  }
  if (offerIdFilter) {
    query += ' AND r.offer_id = ?'
    params.push(offerIdFilter)
  }
  if (passengerFilter) {
    query += ' AND r.passenger_sub = ?'
    params.push(passengerFilter)
  }

  query += ' ORDER BY r.created_at DESC'

  const requests = await db.prepare(query).bind(...params).all()
  return c.json({ ok: true, requests: requests.results ?? [] })
})
