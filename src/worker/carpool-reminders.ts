import { now } from './db'
import { createNotification } from './notifications-helper'

/** Lead time before departure: about 2 hours. */
const LEAD_MS = 2 * 60 * 60 * 1000
const CHECK_INTERVAL_MS = 15 * 60 * 1000

export let lastCheckAt = 0
export function resetLastCheckAt() { lastCheckAt = 0 }

/**
 * Traffic-driven sweep: find carpool rides whose departure is within the next
 * ~2 hours and send a departure reminder to the driver and confirmed passengers.
 * Deduped per member per hike via trip_ride_departure_reminders.
 */
export async function maybeSendCarpoolDepartureReminders(db: D1Database): Promise<void> {
  const t = Date.now()
  if (t - lastCheckAt < CHECK_INTERVAL_MS) return
  lastCheckAt = t
  try {
    // Find active offers with a departure time in the next 2 hours.
    const offers = await db
      .prepare(
        `SELECT o.id AS offer_id, o.trip_id, o.driver_sub, o.departure_at, o.meeting_point, o.start_location,
                t.title AS trip_title, t.meeting_point AS trip_meeting_point
         FROM trip_ride_offers o
         JOIN trips t ON t.id = o.trip_id
         WHERE o.status IN ('active', 'paused')
           AND o.departure_at IS NOT NULL
           AND o.departure_at > ? AND o.departure_at <= ?
           AND t.status = 'open'`,
      )
      .bind(t, t + LEAD_MS)
      .all<{
        offer_id: string
        trip_id: string
        driver_sub: string
        departure_at: number
        meeting_point: string | null
        start_location: string
        trip_title: string
        trip_meeting_point: string | null
      }>()

    for (const offer of offers.results ?? []) {
      // Collect recipients: driver + confirmed passengers who also have an RSVP.
      const recipients = new Set<string>()
      // Only include the driver if they have a confirmed RSVP on the hike.
      const driverRsvp = await db
        .prepare(`SELECT 1 AS ok FROM rsvps WHERE trip_id = ? AND hiker_sub = ? AND status IN ('accepted', 'checked_in')`)
        .bind(offer.trip_id, offer.driver_sub)
        .first<{ ok: number }>()
      if (driverRsvp) recipients.add(offer.driver_sub)
      // Join rsvps with trip_ride_requests to find passengers with a confirmed ride.
      const passengers = await db
        .prepare(
          `SELECT q.passenger_sub
           FROM trip_ride_requests q
           JOIN rsvps r ON r.trip_id = q.trip_id AND r.hiker_sub = q.passenger_sub
           WHERE q.offer_id = ? AND q.status = 'confirmed'
             AND r.status IN ('accepted', 'checked_in')`,
        )
        .bind(offer.offer_id)
        .all<{ passenger_sub: string }>()
      for (const p of passengers.results ?? []) recipients.add(p.passenger_sub)

      for (const recipientSub of recipients) {
        // Dedup check.
        const existing = await db
          .prepare(`SELECT 1 AS ok FROM trip_ride_departure_reminders WHERE trip_id = ? AND recipient_sub = ?`)
          .bind(offer.trip_id, recipientSub)
          .first<{ ok: number }>()
        if (existing) continue

        // Reserve the row.
        const reserved = await db
          .prepare(`INSERT INTO trip_ride_departure_reminders (trip_id, recipient_sub, sent_at) VALUES (?, ?, ?) ON CONFLICT(trip_id, recipient_sub) DO NOTHING`)
          .bind(offer.trip_id, recipientSub, now())
          .run()
        if (Number(reserved.meta.changes ?? 0) === 0) continue

        const meetingPoint = offer.meeting_point ?? offer.trip_meeting_point ?? 'the meeting point'
        const departureTime = new Date(offer.departure_at).toLocaleString('en-AE', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
        const isDriver = recipientSub === offer.driver_sub
        const title = isDriver ? 'Departure reminder' : 'Your ride departs soon'
        const body = isDriver
          ? `Your ride for "${offer.trip_title}" departs at ${departureTime}. Meeting point: ${meetingPoint}.`
          : `Your ride for "${offer.trip_title}" departs at ${departureTime}. Meet your driver at ${meetingPoint}.`

        await createNotification(db, {
          recipientSub,
          recipientRole: 'member',
          type: 'carpool_departure',
          title,
          body,
          link: `/schedule/${encodeURIComponent(offer.trip_id)}`,
        }).catch(() => undefined)
      }
    }
  } catch (error) {
    console.error('[carpool-reminders] could not send departure reminders', error)
    lastCheckAt = 0
  }
}