import type { Env } from './env'
import { sendEmail } from './email'
import { createNotification } from './notifications-helper'
import { tripUrl, whereAndWhen, whenPhrase } from './notify'
import { sendMemberWhatsApp } from './whatsapp'
import {
  DEFAULT_TIMEZONE,
  FORECAST_HORIZON_DAYS,
  daysUntil,
  forecastFromPayload,
  isHeatWarning,
  localParts,
  placeCoords,
  type ForecastPayload,
  type PlaceCoords,
  type TripForecast,
} from '../shared/weather'

/** Same free, key-less source the hike page and the weather widget use. */
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast'
const FORECAST_CACHE_MS = 60 * 60 * 1000
const ALERT_LIMIT = 100
const TRAFFIC_SWEEP_MS = 30 * 60 * 1000
const DAY = 86_400_000
/**
 * Push warnings inside the last week, when the forecast is useful and the
 * hiker can still change plans. The page can show the wider 15-day forecast.
 */
export const HEAT_ALERT_DAYS = 7

type TripHeatRow = {
  id: string
  title: string
  organizer_sub: string
  meet_at: number
  timezone: string | null
  meeting_point: string | null
  region: string | null
}

type HeatRecipient = {
  sub: string
  name: string
  email: string | null
  phone: string | null
  whatsapp_number: string | null
  whatsapp_opt_in: number
}

export type TripHeat = {
  trip: TripHeatRow
  place: PlaceCoords
  forecast: TripForecast
}

const cache = new Map<string, { at: number; payload: ForecastPayload | null }>()

/** An invalid stored zone must not stop a forecast: fall back to the club's zone. */
function zoneFor(timezone: string | null | undefined): string {
  const zone = timezone?.trim() || DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())
    return zone
  } catch {
    return DEFAULT_TIMEZONE
  }
}

/**
 * The day's forecast for a place. Open-Meteo is cached per place and date for an
 * hour, so a sweep over several hikes in the same wadi makes one request, and a
 * member joining shortly after a sweep does not make another.
 */
async function loadForecast(
  place: PlaceCoords,
  meetAt: number,
  timezone: string | null,
  at: number,
): Promise<TripForecast | null> {
  const zone = zoneFor(timezone)
  if (daysUntil(meetAt, zone, at) > FORECAST_HORIZON_DAYS) return null
  const date = localParts(meetAt, zone).date
  const key = `${place.lat.toFixed(2)}|${place.lon.toFixed(2)}|${date}|${zone}`
  const hit = cache.get(key)
  let payload: ForecastPayload | null
  if (hit && at - hit.at < FORECAST_CACHE_MS) {
    payload = hit.payload
  } else {
    const url =
      `${OPEN_METEO_URL}?latitude=${place.lat}&longitude=${place.lon}` +
      `&start_date=${date}&end_date=${date}` +
      `&hourly=temperature_2m` +
      `&daily=temperature_2m_max,temperature_2m_min,weather_code` +
      `&timezone=${encodeURIComponent(zone)}`
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      try {
        const response = await fetch(url, { signal: controller.signal })
        payload = response.ok ? ((await response.json()) as ForecastPayload) : null
      } finally {
        clearTimeout(timer)
      }
    } catch {
      payload = null
    }
    cache.set(key, { at, payload })
  }
  return payload ? forecastFromPayload(payload, meetAt, zone) : null
}

async function heatForRow(row: TripHeatRow, at: number): Promise<TripHeat | null> {
  const place = placeCoords(row.meeting_point, row.region)
  if (!place) return null
  const forecast = await loadForecast(place, Number(row.meet_at), row.timezone, at)
  if (!forecast || !isHeatWarning(forecast.maxC)) return null
  return { trip: row, place, forecast }
}

/** The heat warning for one hike, or null when it is cool, too far out, or unknown. */
export async function loadTripHeat(db: D1Database, tripId: string, at = Date.now()): Promise<TripHeat | null> {
  const row = await db
    .prepare(
      `SELECT t.id, t.title, t.organizer_sub, t.meet_at, t.timezone, t.meeting_point, tr.region
       FROM trips t LEFT JOIN trails tr ON tr.id = t.trail_id
       WHERE t.id = ?`,
    )
    .bind(tripId)
    .first<TripHeatRow>()
  return row ? heatForRow(row, at) : null
}

/** To the hiker: their hike is forecast at or above the hard heat threshold. */
export function heatWarningMessage(heat: TripHeat, hikerName: string, origin?: string): { subject: string; text: string } {
  const { trip, forecast } = heat
  const link = tripUrl(origin, trip.id)
  const start = forecast.atStartC === null
    ? ''
    : `It is forecast to be about ${forecast.atStartC}°C at the ${forecast.clock} start.`
  return {
    subject: `Extreme heat on ${trip.title}: ${forecast.maxC}°C`,
    text: [
      `Hi ${hikerName},`,
      '',
      `The forecast for "${trip.title}" on ${forecast.dayLabel} is ${forecast.maxC}°C — at or above the 40°C heat-warning threshold.`,
      start,
      whereAndWhen({ meetAt: Number(trip.meet_at), timezone: trip.timezone, meetingPoint: trip.meeting_point }),
      '',
      'Heat is the main hazard on UAE hikes. Carry 3–4 litres of water per person, set off before sunrise, keep to shaded or higher ground, and turn back if anyone stops sweating, feels dizzy or gets confused.',
      '',
      'If conditions are beyond what you prepared for, leave the hike before the day so someone on the waitlist can take the place.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].filter(Boolean).join('\n'),
  }
}

/** To the organiser: a concrete earlier start, and the reason to use it. */
export function heatOrganizerMessage(heat: TripHeat, organizerName: string, origin?: string): { subject: string; text: string } {
  const { trip, forecast } = heat
  const link = tripUrl(origin, trip.id)
  const earlier = whenPhrase(Number(trip.meet_at) - 2 * 3_600_000, trip.timezone)
  return {
    subject: `Earlier start suggested: ${trip.title} (${forecast.maxC}°C)`,
    text: [
      `Hi ${organizerName},`,
      '',
      `The forecast for "${trip.title}" on ${forecast.dayLabel} is ${forecast.maxC}°C — at or above the 40°C heat-warning threshold.`,
      forecast.atStartC === null ? '' : `It is forecast to be about ${forecast.atStartC}°C at the ${forecast.clock} start.`,
      '',
      whereAndWhen({ meetAt: Number(trip.meet_at), timezone: trip.timezone, meetingPoint: trip.meeting_point }),
      '',
      `Consider moving the start earlier — about ${earlier} instead of ${whenPhrase(Number(trip.meet_at), trip.timezone)} — or to a cooler day. An earlier start avoids the worst heat and gives the group more margin.`,
      '',
      'Everyone with a place or a place on the waitlist has been warned. If you move the hike, update the meeting time so the new time reaches them.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].filter(Boolean).join('\n'),
  }
}

async function claimAlert(
  db: D1Database,
  tripId: string,
  kind: 'hikers' | 'organizer',
  maxC: number,
  at: number,
): Promise<boolean> {
  // The primary key makes the first sweep the only one that sends this alert.
  const result = await db
    .prepare(`INSERT OR IGNORE INTO heat_alerts (trip_id, kind, sent_at, max_c) VALUES (?, ?, ?, ?)`)
    .bind(tripId, kind, at, maxC)
    .run()
  return Number(result.meta.changes ?? 0) > 0
}

async function notifyHikers(env: Env, db: D1Database, heat: TripHeat, at: number): Promise<void> {
  if (!(await claimAlert(db, heat.trip.id, 'hikers', heat.forecast.maxC, at))) return
  // Everyone who has a live RSVP: accepted, checked in, waiting for approval or
  // in the queue. Cancelled, rejected and no-show rows are not on the hike.
  const rows = await db
    .prepare(
      `SELECT h.sub, h.name, h.email, h.phone, h.whatsapp_number, h.whatsapp_opt_in
       FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ? AND r.status IN ('accepted', 'checked_in', 'pending', 'waiting')
         AND r.hiker_sub != ?
       ORDER BY r.created_at ASC`,
    )
    .bind(heat.trip.id, heat.trip.organizer_sub)
    .all<HeatRecipient>()
  const link = `/schedule/${encodeURIComponent(heat.trip.id)}`
  for (const person of rows.results ?? []) {
    const message = heatWarningMessage(heat, person.name, env.APP_ORIGIN)
    await createNotification(db, {
      recipientSub: person.sub,
      recipientRole: 'hiker',
      type: 'heat_warning',
      title: message.subject,
      body: `${heat.forecast.maxC}°C forecast for ${heat.forecast.dayLabel}. Carry 3–4 litres of water per person and start early.`,
      link,
    })
    const to = person.email?.trim()
    if (to) await sendEmail(env, { to, subject: message.subject, text: message.text })
    await sendMemberWhatsApp(
      env,
      { phone: person.whatsapp_number ?? person.phone, whatsappOptIn: Number(person.whatsapp_opt_in) === 1 },
      `${message.subject}\n\n${message.text}`,
    )
  }
}

async function notifyOrganizer(env: Env, db: D1Database, heat: TripHeat, at: number): Promise<void> {
  const organizer = await db
    .prepare(`SELECT sub, name, email, phone, whatsapp_number, whatsapp_opt_in FROM hikers WHERE sub = ?`)
    .bind(heat.trip.organizer_sub)
    .first<HeatRecipient>()
  if (!organizer) return
  if (!(await claimAlert(db, heat.trip.id, 'organizer', heat.forecast.maxC, at))) return
  const message = heatOrganizerMessage(heat, organizer.name, env.APP_ORIGIN)
  await createNotification(db, {
    recipientSub: organizer.sub,
    recipientRole: 'organiser',
    type: 'heat_organizer',
    title: message.subject,
    body: `${heat.forecast.maxC}°C forecast. Consider starting about two hours earlier or moving the hike to a cooler day.`,
    link: `/schedule/${encodeURIComponent(heat.trip.id)}`,
  })
  const to = organizer.email?.trim()
  if (to) await sendEmail(env, { to, subject: message.subject, text: message.text })
  await sendMemberWhatsApp(
    env,
    { phone: organizer.whatsapp_number ?? organizer.phone, whatsappOptIn: Number(organizer.whatsapp_opt_in) === 1 },
    `${message.subject}\n\n${message.text}`,
  )
}

/**
 * Every upcoming hike in the seven-day alert window is checked. A hike that
 * crosses the threshold alerts its RSVP list once and suggests an earlier start
 * to its organiser; the alert rows make later sweeps no-ops.
 */
export async function sweepHeatAlerts(env: Env, db: D1Database, at = Date.now()): Promise<void> {
  const rows = await db
    .prepare(
      `SELECT t.id, t.title, t.organizer_sub, t.meet_at, t.timezone, t.meeting_point, tr.region
       FROM trips t LEFT JOIN trails tr ON tr.id = t.trail_id
       WHERE t.status = 'open' AND t.meet_at > ? AND t.meet_at <= ?
       ORDER BY t.meet_at ASC LIMIT ?`,
    )
    .bind(at, at + HEAT_ALERT_DAYS * DAY, ALERT_LIMIT)
    .all<TripHeatRow>()
  for (const row of rows.results ?? []) {
    const heat = await heatForRow(row, at)
    if (!heat) continue
    await notifyHikers(env, db, heat, at)
    await notifyOrganizer(env, db, heat, at)
  }
}

/**
 * The traffic-driven fallback for hosts whose cron trigger never fires. It is
 * throttled per isolate; the alert rows make a second isolate harmless.
 */
let lastTrafficSweep = 0

export async function maybeSweepHeatAlerts(env: Env, db: D1Database, at = Date.now()): Promise<void> {
  if (at - lastTrafficSweep < TRAFFIC_SWEEP_MS) return
  lastTrafficSweep = at
  await sweepHeatAlerts(env, db, at)
}
