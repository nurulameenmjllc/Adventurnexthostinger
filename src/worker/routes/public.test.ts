import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext, Env } from '../env'
import { sqliteD1 } from '../test-d1'
import { publicRoutes } from './public'

/**
 * The public window is unauthenticated, so the point of these checks is what it
 * does *not* carry: no WhatsApp invite and no organiser notes leave the worker.
 */

// A fixed date stops working once that day passes (the 15 December 2026
// fixture expired on 14 December), so the fixture hike is always seven days
// from today at 05:00 UTC, which is 09:00 in Dubai.
const MEET_AT = (() => {
  const d = new Date(Date.now() + 7 * 86_400_000)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5)
})()

/** A 20261215T050000Z style stamp for a moment relative to the fixture hike. */
const icsStamp = (offsetMs: number) =>
  new Date(MEET_AT + offsetMs).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

const tripRow = {
  id: 'trip-1',
  trail_id: 'trail-1',
  organizer_sub: 'leader-1',
  title: 'Wadi Shawka loop',
  category: 'hike',
  meet_at: MEET_AT,
  ends_at: null,
  whatsapp_url: 'https://chat.whatsapp.com/private-invite',
  meeting_point: 'Wadi Shawka car park',
  pace: 'steady',
  capacity: 10,
  details: 'Call me on +971 50 000 0000',
  status: 'open',
  timezone: 'Asia/Dubai',
  series_id: null,
  recurrence: 'none',
  created_at: 1,
  updated_at: 1,
  trail_name: 'Wadi Shawka',
  trail_region: 'RAK',
  trail_difficulty: 'moderate',
  trail_distance: 8,
  trail_elevation: 320,
  trail_duration: 180,
  trail_hue: 140,
  organizer_name: 'Layla Haddad',
  organizer_hue: 200,
  organizer_avatar: null,
  organizer_picture: null,
  going_count: 4,
  is_going: 0,
  is_organizer: 0,
}

const trailRow = {
  id: 'trail-1',
  created_by: 'leader-1',
  name: 'Wadi Shawka',
  region: 'RAK',
  country: null,
  distance_km: 8,
  elevation_m: 320,
  duration_min: 180,
  difficulty: 'moderate',
  terrain: null,
  summary: 'A loop from the dam',
  description: null,
  best_season: 'October to March',
  start_at: null,
  end_at: null,
  wikiloc_url: null,
  hue: 140,
  created_at: 1,
  updated_at: 1,
  log_count: 12,
  hiker_count: 5,
  upcoming_count: 1,
  avg_rating: 4.5,
}

function fakeDb(options: { trip?: Record<string, unknown> | null; trail?: Record<string, unknown> | null } = {}) {
  const trip = options.trip === undefined ? tripRow : options.trip
  const trail = options.trail === undefined ? trailRow : options.trail
  const rowsFor = (sql: string) => {
    if (sql.includes('SELECT DISTINCT region')) return [{ region: 'RAK' }]
    if (sql.includes('FROM trails t')) return trail ? [trail] : []
    if (sql.includes('FROM trips p')) return trip ? [trip] : []
    return []
  }
  const db = {
    prepare(sql: string) {
      const statement = {
        sql,
        bind: () => statement,
        first: async () => rowsFor(sql)[0] ?? null,
        all: async () => ({ results: rowsFor(sql) }),
        run: async () => ({ meta: { changes: 1 } }),
      }
      return statement
    },
    batch: async (statements: { sql: string }[]) => statements.map((statement) => ({ results: rowsFor(statement.sql) })),
  }
  return db as unknown as D1Database
}

function appFor() {
  const app = new Hono<AppContext>()
  app.route('/api/public', publicRoutes)
  return app
}

const env = (db: D1Database) => ({ DB: db }) as unknown as Env

describe('the public window', () => {
  it('lists upcoming hikes without the WhatsApp invite or the organiser notes', async () => {
    const db = fakeDb()
    const response = await appFor().request('/api/public/trips', {}, env(db))

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('private')
    const body = (await response.json()) as { items: Record<string, unknown>[] }
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({
      title: 'Wadi Shawka loop',
      meetingPoint: 'Wadi Shawka car park',
      going: 5,
      isGoing: false,
      isOrganizer: false,
    })
    // Present but blank, so nothing private leaves even if the page renders one.
    expect(body.items[0].whatsappUrl).toBeNull()
    expect(body.items[0].details).toBeNull()
    // The organiser is credited by name and photo, not by account id.
    expect(body.items[0].organizer).toMatchObject({ name: expect.any(String), sub: '', avatarKey: null })
  })

  it('refuses a write, before it can touch the database', async () => {
    // Any query here would throw, so a 405 proves the guard runs first.
    const untouched = {
      prepare() {
        throw new Error('the public window read the database for a write')
      },
    } as unknown as D1Database

    const response = await appFor().request('/api/public/trips', { method: 'POST' }, env(untouched))
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD')
    expect(((await response.json()) as { error: string }).error).toBe('method_not_allowed')
  })

  it('404s a hike that is not on the public schedule', async () => {
    const db = fakeDb({ trip: null })
    const response = await appFor().request('/api/public/trips/gone', {}, env(db))
    expect(response.status).toBe(404)
  })

  it('caches recorded history longer than a hike that is still coming up', async () => {
    const app = appFor()
    const trails = await app.request('/api/public/trails', {}, env(fakeDb()))
    expect(trails.headers.get('cache-control')).toBe('private, max-age=3600')

    const past = await app.request('/api/public/trips/trip-1', {}, env(fakeDb({ trip: { ...tripRow, meet_at: Date.UTC(2020, 0, 4, 4) } })))
    expect(past.headers.get('cache-control')).toBe('private, max-age=3600')

    const upcoming = await app.request('/api/public/trips/trip-1', {}, env(fakeDb()))
    expect(upcoming.headers.get('cache-control')).toBe('private, max-age=60')
  })

  it('treats a hike next week as upcoming and a hike last week as history', async () => {
    const app = appFor()
    const nextWeek = await app.request('/api/public/trips/trip-1', {}, env(fakeDb()))
    expect(nextWeek.headers.get('cache-control')).toBe('private, max-age=60')
    // Relative to now, so this check keeps its meaning after any calendar date.
    const lastWeek = await app.request(
      '/api/public/trips/trip-1',
      {},
      env(fakeDb({ trip: { ...tripRow, meet_at: Date.now() - 7 * 86_400_000 } })),
    )
    expect(lastWeek.headers.get('cache-control')).toBe('private, max-age=3600')
  })

  it('lists the trail library and a trail with its upcoming hikes', async () => {
    const db = fakeDb()
    const app = appFor()

    const list = (await (await app.request('/api/public/trails', {}, env(db))).json()) as {
      items: Record<string, unknown>[]
      regions: string[]
    }
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ name: 'Wadi Shawka', region: 'RAK', difficulty: 'moderate' })
    // Which member added a trail is roster detail, not trail detail.
    expect(list.items[0].createdBy).toBe('')
    expect(list.regions).toEqual(['RAK'])

    const detail = (await (await app.request('/api/public/trails/trail-1', {}, env(db))).json()) as {
      trail: Record<string, unknown>
      trips: Record<string, unknown>[]
    }
    expect(detail.trail.name).toBe('Wadi Shawka')
    expect(detail.trips).toHaveLength(1)
    expect(detail.trips[0].whatsappUrl).toBeNull()
  })

  it('downloads a hike as a calendar file with nothing private in it', async () => {
    const response = await appFor().request(
      '/api/public/trips/trip-1/calendar.ics',
      {},
      env(fakeDb({ trip: { ...tripRow, ends_at: MEET_AT + 4 * 3_600_000 } })),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/calendar')
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="wadi-shawka-loop.ics"')
    expect(response.headers.get('cache-control')).toContain('private')

    const body = await response.text()
    expect(body).toContain('BEGIN:VCALENDAR')
    expect(body).toContain(`DTSTART:${icsStamp(0)}`)
    expect(body).toContain(`DTEND:${icsStamp(4 * 3_600_000)}`)
    expect(body).toContain('LOCATION:Wadi Shawka car park')
    expect(body).toContain('SUMMARY:Wadi Shawka loop')
    // The same rule as the page: no invite, no organiser notes.
    expect(body).not.toContain('chat.whatsapp.com')
    expect(body).not.toContain('+971')
  })

  it('404s a calendar file for a hike that is not public', async () => {
    const response = await appFor().request('/api/public/trips/gone/calendar.ics', {}, env(fakeDb({ trip: null })))
    expect(response.status).toBe(404)
  })
})

/**
 * The schedule is what a visitor without an account opens the site for, so it
 * has to page the real archive and keep the generated placeholders and the
 * private columns out of it.
 */
describe('the public schedule', () => {
  const run = (db: DatabaseSync, sql: string, ...binds: unknown[]) =>
    (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

  const insertTrip = (
    db: DatabaseSync,
    id: string,
    meetAt: number,
    provenance = 'member',
    category: 'hike' | 'urban' | 'social' = 'hike',
  ) =>
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, provenance, created_at, updated_at)
       VALUES (?, 'trail-1', 'leader-1', ?, ?, ?, ?, ?, ?)`,
      id,
      `Hike ${id}`,
      category,
      meetAt,
      provenance,
      meetAt,
      meetAt,
    )

  const seeded = async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const t = Date.UTC(2025, 0, 10, 4)
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES ('trail-1', 'leader-1', 'Wadi Shawka', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
      t,
      t,
    )
    run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('leader-1', 'Layla', 140, ?, ?)`, t, t)
    insertTrip(db, 'past-hike', t)
    insertTrip(db, 'past-generated', t + 86_400_000, 'generated')
    insertTrip(db, 'next-hike', Date.now() + 7 * 86_400_000)
    return sqliteD1(db)
  }

  it('lists every past hike, copied records included, as its own entry', async () => {
    const db = await seeded()
    const response = await appFor().request('/api/public/schedule?scope=past', {}, env(db))

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      items: { id: string }[]
      records: { key: string; label: string; count: number; dates: { id: string }[] }[]
      order: { kind: 'trip' | 'record'; key: string }[]
      counts: { upcoming: number; past: number }
      total: number
      years: number[]
    }
    // A copied record is an ordinary hike: it has its own card and opens in the
    // editor, and nothing is collapsed into an archive record.
    expect(body.items.map((item) => item.id)).toEqual(['past-generated', 'past-hike'])
    expect(body.records).toEqual([])
    expect(body.order).toEqual([
      { kind: 'trip', key: 'past-generated' },
      { kind: 'trip', key: 'past-hike' },
    ])
    // The archive may be reused for an hour; what is coming up may not.
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600')
    const upcoming = await appFor().request('/api/public/schedule?scope=upcoming', {}, env(db))
    expect(upcoming.headers.get('cache-control')).toBe('private, max-age=60')
    // Badge and pager count the same thing: two past hikes.
    expect(body.total).toBe(2)
    expect(body.counts).toEqual({ upcoming: 1, past: 2 })
    expect(body.years).toEqual([2025])
  })

  it('keeps every copied record as its own hike instead of collapsing it', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const now = Date.now()
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, created_at, updated_at)
       VALUES ('trail-1', 'leader-1', 'Wadi Shawka', 'RAK', ?, ?)`,
      now,
      now,
    )
    run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('leader-1', 'Layla', 140, ?, ?)`, now, now)
    // Fridays through 2019–2021, Sundays from 2022, plus one logged hike.
    insertTrip(db, 'fri-2019', Date.UTC(2019, 9, 4), 'generated')
    insertTrip(db, 'fri-2021', Date.UTC(2021, 11, 31), 'generated')
    insertTrip(db, 'sun-2022', Date.UTC(2022, 0, 2), 'generated')
    insertTrip(db, 'logged-2024', Date.UTC(2024, 2, 8))

    const response = await appFor().request('/api/public/schedule?scope=past', {}, env(sqliteD1(db)))
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      items: { id: string }[]
      records: { key: string; label: string; count: number; from: number; to: number; dates: { id: string; meetAt: number }[] }[]
      order: { kind: 'trip' | 'record'; key: string }[]
      counts: { past: number }
      total: number
      years: number[]
    }
    expect(body.items.map((item) => item.id)).toEqual(['logged-2024', 'sun-2022', 'fri-2021', 'fri-2019'])
    expect(body.records).toEqual([])
    // Four hikes, not one hike and a collapsed record: every copied date stays
    // reachable so it can be corrected.
    expect(body.total).toBe(4)
    expect(body.counts.past).toBe(4)
    expect(body.counts.past).toBe(body.total)
    expect(body.years).toEqual([2024, 2022, 2021, 2019])
    expect(body.order).toEqual([
      { kind: 'trip', key: 'logged-2024' },
      { kind: 'trip', key: 'sun-2022' },
      { kind: 'trip', key: 'fri-2021' },
      { kind: 'trip', key: 'fri-2019' },
    ])

    // The same badge on the Upcoming tab counts the same four hikes.
    const upcoming = await appFor().request('/api/public/schedule?scope=upcoming', {}, env(sqliteD1(db)))
    const upcomingBody = (await upcoming.json()) as { counts: { past: number } }
    expect(upcomingBody.counts.past).toBe(4)
  })

  it('narrows the archive to one year without losing the year list', async () => {
    const db = await seeded()
    const response = await appFor().request('/api/public/schedule?scope=past&year=2025', {}, env(db))
    const body = (await response.json()) as {
      items: { id: string }[]
      records: { count: number }[]
      total: number
      years: number[]
    }
    expect(body.items.map((item) => item.id)).toEqual(['past-generated', 'past-hike'])
    expect(body.records).toEqual([])
    expect(body.total).toBe(2)
    expect(body.years).toEqual([2025])
  })

  it('answers hikes, urban hikes and social events as three separate lists', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const now = Date.now()
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, created_at, updated_at)
       VALUES ('trail-1', 'leader-1', 'Wadi Shawka', 'RAK', ?, ?)`,
      now,
      now,
    )
    run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('leader-1', 'Layla', 140, ?, ?)`, now, now)
    insertTrip(db, 'hike-next', now + 5 * 86_400_000)
    insertTrip(db, 'urban-next', now + 5 * 86_400_000, 'member', 'urban')
    insertTrip(db, 'urban-past', now - 5 * 86_400_000, 'member', 'urban')
    insertTrip(db, 'social-next', now + 5 * 86_400_000, 'member', 'social')
    const d1 = sqliteD1(db)

    const list = async (query: string) => {
      const body = (await (await appFor().request(`/api/public/schedule${query}`, {}, env(d1))).json()) as {
        items: { id: string }[]
        counts: { upcoming: number; past: number }
        total: number
      }
      return { ids: body.items.map((item) => item.id), counts: body.counts, total: body.total }
    }

    // No category means hikes, so an old link still opens the hikes list.
    expect(await list('?scope=upcoming')).toMatchObject({ ids: ['hike-next'], counts: { upcoming: 1, past: 0 } })
    expect(await list('?scope=upcoming&category=urban')).toMatchObject({
      ids: ['urban-next'],
      counts: { upcoming: 1, past: 1 },
    })
    expect(await list('?scope=past&category=urban')).toMatchObject({ ids: ['urban-past'], total: 1 })
    expect(await list('?scope=upcoming&category=social')).toMatchObject({ ids: ['social-next'], total: 1 })
    // An unknown category falls back to hikes rather than leaking every list.
    expect(await list('?scope=upcoming&category=everything')).toMatchObject({ ids: ['hike-next'] })
  })

  it('opens a historical placeholder, so a record date can link to its hike page', async () => {
    const db = await seeded()
    const response = await appFor().request('/api/public/trips/past-generated', {}, env(db))

    expect(response.status).toBe(200)
    const body = (await response.json()) as { trip: Record<string, unknown> }
    expect(body.trip).toMatchObject({ id: 'past-generated', title: 'Hike past-generated' })
    // Still the public projection: no invite, no details, no organiser identity.
    expect(body.trip.whatsappUrl).toBeNull()
    expect(body.trip.details).toBeNull()
    expect((body.trip.organizer as { sub: string }).sub).toBe('')
  })

  it('never sends a hiker\'s private fields to a visitor', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const t = Date.UTC(2025, 0, 10)
    run(
      db,
      `INSERT INTO hikers (sub, name, home_base, phone, emergency_name, emergency_phone, membership_number,
         fitness_notes, email, level, created_at, updated_at)
       VALUES ('leader-1', 'Layla', 'Dubai', '+971 50 000 0000', 'Omar', '+971 50 111 1111', 'AN-0042',
         'Knee injury', 'layla@example.com', 'weekender', ?, ?)`,
      t,
      t,
    )

    const response = await appFor().request('/api/public/hikers', {}, env(sqliteD1(db)))
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: Record<string, unknown>[] }
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({ sub: 'leader-1', name: 'Layla', homeBase: 'Dubai' })
    // An allowlist, not a denylist: these are all a visitor's browser receives.
    expect(Object.keys(body.items[0]).sort()).toEqual(['bio', 'homeBase', 'hue', 'level', 'name', 'picture', 'stats', 'sub'])
    // The fields the club holds for safety and membership, and the member-only
    // avatar, must not appear at all — not as nulls, not nested.
    const leaked = /phone|email|emergency|medical|allerg|medication|blood|insurance|membership|fitness|birth|nationality|registration|undertaking|avatar/i
    expect(JSON.stringify(body)).not.toMatch(leaked)
  })

  it('serves the gallery without the manage controls or hidden photos', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    run(
      db,
      `INSERT INTO hidden_gallery_photos (photo_id, hidden_by, hidden_at) VALUES ('static-1', 'admin', ?)`,
      Date.UTC(2025, 0, 10),
    )

    run(
      db,
      `INSERT INTO gallery_photos (id, object_key, caption, created_by, created_at) VALUES ('photo-1', 'gallery/photo-1', NULL, 'admin', ?)`,
      Date.UTC(2025, 0, 10),
    )

    const body = (await (await appFor().request('/api/public/gallery', {}, env(sqliteD1(db)))).json()) as {
      items: { id: string; src: string; createdBy: string | null }[]
      canManage: boolean
      hidden?: unknown
    }
    // Uploaded photos must come from the public file route; the member one 401s.
    const uploaded = body.items.find((item) => item.id === 'photo-1')
    expect(uploaded?.src).toBe('/api/public/gallery/file/photo-1')
    // The uploader's account id stays in the member gallery.
    expect(uploaded?.createdBy).toBeNull()
    expect(body.canManage).toBe(false)
    expect(body.hidden).toBeUndefined()
    expect(body.items.map((item) => item.id)).not.toContain('static-1')
    expect(body.items.some((item) => item.id.startsWith('static-'))).toBe(true)
  })

  it('narrows the archive to one year and lists what is coming up', async () => {
    const db = await seeded()
    const app = appFor()

    const otherYear = (await (await app.request('/api/public/schedule?scope=past&year=2023', {}, env(db))).json()) as {
      items: unknown[]
    }
    expect(otherYear.items).toHaveLength(0)

    const upcoming = (await (await app.request('/api/public/schedule?scope=upcoming', {}, env(db))).json()) as {
      items: { id: string }[]
    }
    expect(upcoming.items.map((item) => item.id)).toEqual(['next-hike'])
  })
})
