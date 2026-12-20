import { Hono } from 'hono'

import { isMasterAdmin } from '../admin'
import type { AppContext } from '../env'

export const analytics = new Hono<AppContext>()

/** Require master admin access */
analytics.use('*', async (c, next) => {
  if (!isMasterAdmin(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Master admin only.' }, 403)
  }
  await next()
})

/** How many days of the sign-in funnel the summary covers. */
const SIGNIN_FUNNEL_DAYS = 30

type FunnelRow = { day: string; event: string; target: string; count: number }
type Split = { login: number; register: number }

const zero = (): Split => ({ login: 0, register: 0 })
const targetOf = (value: string) => (value === 'register' ? 'register' : 'login')
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null)

// GET /api/analytics/signin-funnel - sign-in stages by day and target
analytics.get('/signin-funnel', async (c) => {
  const db = c.get('db')
  const days = SIGNIN_FUNNEL_DAYS
  // The counter is kept by Dubai day, so the window and the rows agree.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
  const first = new Date(`${today}T00:00:00Z`)
  first.setUTCDate(first.getUTCDate() - (days - 1))
  const since = first.toISOString().slice(0, 10)

  const result = await db
    .prepare(`SELECT day, event, target, count FROM signin_funnel_daily WHERE day >= ? ORDER BY day`)
    .bind(since)
    .all<FunnelRow>()
  const rows = (result.results ?? []) as FunnelRow[]

  const daily = new Map<string, { starts: Split; completions: Split; reportedAbandonments: Split }>()
  const counts: Record<string, Split> = {}
  const totals = { starts: zero(), completions: zero(), reportedAbandonments: zero() }

  for (const row of rows) {
    const target = targetOf(row.target)
    const count = Number(row.count) || 0
    const day = daily.get(row.day) ?? { starts: zero(), completions: zero(), reportedAbandonments: zero() }
    daily.set(row.day, day)
    const bucket = counts[row.event] ?? zero()
    counts[row.event] = bucket
    bucket[target] += count

    if (row.event === 'oauth_redirect_start') {
      day.starts[target] += count
      totals.starts[target] += count
    } else if (row.event === 'signin_complete') {
      day.completions[target] += count
      totals.completions[target] += count
    } else if (row.event === 'signin_abandoned') {
      day.reportedAbandonments[target] += count
      totals.reportedAbandonments[target] += count
    }
  }

  // A start that never completed is the wider measure of abandonment: the
  // reported event can be lost when the page closes without notice.
  const derive = (starts: Split, completions: Split): Split => ({
    login: Math.max(0, starts.login - completions.login),
    register: Math.max(0, starts.register - completions.register),
  })
  const totalsAbandonments = derive(totals.starts, totals.completions)

  return c.json({
    days,
    daily: [...daily]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, value]) => {
        const abandonments = derive(value.starts, value.completions)
        return {
          day,
          starts: value.starts,
          completions: value.completions,
          abandonments,
          completionRate: pct(value.completions.login, value.starts.login),
          abandonmentRate: pct(abandonments.login, value.starts.login),
        }
      }),
    totals: {
      counts,
      starts: totals.starts,
      completions: totals.completions,
      abandonments: totalsAbandonments,
      reportedAbandonments: totals.reportedAbandonments,
      completionRate: pct(totals.completions.login, totals.starts.login),
      abandonmentRate: pct(totalsAbandonments.login, totals.starts.login),
    },
  })
})

// GET /api/analytics/homepage - daily anonymous homepage measurement
analytics.get('/homepage', async (c) => {
  const db = c.get('db')
  const days = 30
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
  const first = new Date(`${today}T00:00:00Z`)
  first.setUTCDate(first.getUTCDate() - (days - 1))
  const since = first.toISOString().slice(0, 10)

  const result = await db
    .prepare(`SELECT day, event, count FROM homepage_funnel_daily WHERE day >= ? ORDER BY day`)
    .bind(since)
    .all<{ day: string; event: string; count: number }>()
  const rows = (result.results ?? []) as { day: string; event: string; count: number }[]

  const byDay = new Map<string, { homepage_view: number; view_trips_click: number; trip_signup: number }>()
  for (const row of rows) {
    const item = byDay.get(row.day) ?? { homepage_view: 0, view_trips_click: 0, trip_signup: 0 }
    byDay.set(row.day, item)
    if (row.event in item) item[row.event as keyof typeof item] = Number(row.count) || 0
  }

  return c.json({
    days,
    items: [...byDay]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, counts]) => ({ day, ...counts })),
  })
})

// GET /api/analytics/overview - overview metrics
analytics.get('/overview', async (c) => {
  const db = c.get('db')

  // Total hikers
  const hikersCount = await db.prepare(
    `SELECT COUNT(*) AS n FROM hikers`,
  ).first<{ n: number }>()

  // Total trips
  const tripsCount = await db.prepare(
    `SELECT COUNT(*) AS n FROM trips WHERE status = 'open'`,
  ).first<{ n: number }>()

  // Total RSVPs
  const rsvpsCount = await db.prepare(
    `SELECT COUNT(*) AS n FROM rsvps WHERE status IN ('accepted', 'checked_in')`,
  ).first<{ n: number }>()

  // Recent activity (trips created last 30 days)
  const recentTrips = await db.prepare(
    `SELECT COUNT(*) AS n FROM trips WHERE created_at >= datetime('now', '-30 days')`,
  ).first<{ n: number }>()

  return c.json({
    hikers: hikersCount?.n ?? 0,
    trips: tripsCount?.n ?? 0,
    rsvps: rsvpsCount?.n ?? 0,
    recentTrips: recentTrips?.n ?? 0,
  })
})

// GET /api/analytics/trails - trail popularity
analytics.get('/trails', async (c) => {
  const db = c.get('db')

  const rows = await db.prepare(
    `SELECT
       t.name AS trail_name,
       t.id AS trail_id,
       COUNT(DISTINCT p.id) AS trip_count,
       COUNT(DISTINCT CASE WHEN r.status IN ('accepted', 'checked_in') THEN r.hiker_sub END) AS unique_hikers,
       COUNT(CASE WHEN r.status IN ('accepted', 'checked_in') THEN r.id END) AS total_rsvps
     FROM trails t
     LEFT JOIN trips p ON p.trail_id = t.id
     LEFT JOIN rsvps r ON r.trip_id = p.id AND r.status IN ('accepted', 'checked_in')
     GROUP BY t.id, t.name
     ORDER BY trip_count DESC, total_rsvps DESC`,
  ).all()

  return c.json({ items: rows.results })
})

// GET /api/analytics/hikers - hiker engagement
analytics.get('/hikers', async (c) => {
  const db = c.get('db')

  const rows = await db.prepare(
    `SELECT
       h.sub,
       h.name,
       h.level,
       COUNT(DISTINCT l.id) AS logs_count,
       COUNT(DISTINCT r.id) AS rsvps_count,
       MAX(l.hiked_on) AS last_hike
     FROM hikers h
     LEFT JOIN logs l ON l.hiker_sub = h.sub
     LEFT JOIN rsvps r ON r.hiker_sub = h.sub AND r.status IN ('accepted', 'checked_in')
     GROUP BY h.sub, h.name, h.level
     ORDER BY logs_count DESC, rsvps_count DESC
     LIMIT 50`,
  ).all()

  return c.json({ items: rows.results })
})

// GET /api/analytics/trip-stats/:tripId - trip-specific stats
analytics.get('/trip-stats/:tripId', async (c) => {
  const db = c.get('db')
  const tripId = c.req.param('tripId')

  // Trip details
  const trip = await db.prepare(
    `SELECT t.*, tr.name AS trail_name
     FROM trips t
     JOIN trails tr ON tr.id = t.trail_id
     WHERE t.id = ?`,
  ).bind(tripId).first<{
    id: string
    title: string
    meet_at: number
    capacity: number | null
    going_count: number
    status: string
    trail_name: string
  }>()

  // RSVPs breakdown
  const rsvpStatus = (await db.prepare(
    `SELECT status, COUNT(*) AS count FROM rsvps WHERE trip_id = ? GROUP BY status`,
  ).bind(tripId).all()).results

  // Who is going
  const going = (await db.prepare(
    `SELECT r.*, h.name AS hiker_name, h.hue AS hiker_hue, h.picture AS hiker_picture
     FROM rsvps r
     JOIN hikers h ON h.sub = r.hiker_sub
     WHERE r.trip_id = ? AND r.status IN ('accepted', 'checked_in')
     ORDER BY r.created_at ASC`,
  ).bind(tripId).all()).results

  if (!trip) return c.json({ error: 'Not found.' }, 404)

  // Calculate RSVP-to-attendance ratio
  const totalGoing = going.filter((r: any) => r.status === 'accepted' || r.status === 'checked_in').length
  const capacity = trip.capacity ?? 0
  const rsvpRatio = capacity > 0 ? Math.round((totalGoing / capacity) * 100) : null

  return c.json({ trip, rsvpStatus, going, rsvpRatio })
})
