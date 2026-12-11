import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import type { AppContext } from '../env'
import { brandAdmin } from './brand'
import { logs } from './logs'
import { me } from './me'
import { siteSettings } from './site-settings'
import { trails } from './trails'

/**
 * The routes that create rows but had no test pressing them: site content, a new
 * trail, a logbook entry, a first sign-in and the homepage lockup. They run on
 * the schema db.ts actually builds, so a column list that has drifted from the
 * table fails here instead of in production.
 */

const db = new DatabaseSync(':memory:')
const ENV = { ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost' } as never

/** One app per caller, so the same schema serves an admin and a plain member. */
function app(email: string) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: `sub-${email}`, email, name: 'Test Member' } as never)
    await next()
  })
  hono.route('/api/trails', trails)
  hono.route('/api/logs', logs)
  hono.route('/api/me', me)
  hono.route('/api/site-settings', siteSettings)
  hono.route('/brand', brandAdmin)
  return hono
}

const send = (email: string, path: string, method: string, body?: unknown) =>
  app(email).request(
    path,
    {
      method,
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    ENV,
  )

const count = (sql: string, ...binds: unknown[]) =>
  Number((db.prepare(sql).get(...(binds as never[])) as { n: number }).n)

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
})

describe('writes that had no route test', () => {
  it('saves site content as settings rows', async () => {
    const response = await send('admin@example.com', '/api/site-settings', 'PUT', { siteName: 'Adventur Next Test' })
    expect(response.status).toBe(200)

    const row = db.prepare(`SELECT value FROM site_settings WHERE key = 'siteName'`).get() as { value: string }
    expect(row.value).toBe('Adventur Next Test')
  })

  it('keeps two decimals on a trail distance through create and edit', async () => {
    // An imported 9.11 km route used to be stored as 9.1 on the first save, so the
    // catalogue silently disagreed with the import even though the form kept it.
    expect(
      (await send('admin@example.com', '/api/trails', 'POST', { name: 'Wadi Two Decimals', region: 'RAK', distanceKm: 9.11 })).status,
    ).toBe(201)
    const { id } = db.prepare(`SELECT id FROM trails WHERE name = ?`).get('Wadi Two Decimals') as { id: string }
    const stored = () => (db.prepare(`SELECT distance_km FROM trails WHERE id = ?`).get(id) as { distance_km: number }).distance_km
    expect(stored()).toBe(9.11)

    // The edit sends only the field that changed; the merged distance keeps its
    // two decimals instead of being re-rounded by cleanTrail.
    const edited = await send('admin@example.com', `/api/trails/${id}`, 'PATCH', { summary: 'Edited after import' })
    expect(edited.status).toBe(200)
    expect(stored()).toBe(9.11)
  })

  it('stores the country the list renamed and keeps one it does not know', async () => {
    // 'Congo' is what the pickers offered before the list was split into DR Congo
    // and Republic of the Congo; a legacy value settles on the entry it stood for.
    expect(
      (await send('admin@example.com', '/api/trails', 'POST', { name: 'Wadi Legacy', region: 'RAK', country: 'Congo', distanceKm: 3 })).status,
    ).toBe(201)
    const legacy = db.prepare(`SELECT id, country FROM trails WHERE name = 'Wadi Legacy'`).get() as { id: string; country: string }
    expect(legacy.country).toBe('Republic of the Congo')

    // Anything else the list does not know is stored exactly as typed, so an
    // import is never silently dropped or renamed.
    expect(
      (await send('admin@example.com', '/api/trails', 'POST', { name: 'Wadi Unlisted', region: 'RAK', country: 'Kurdistan', distanceKm: 3 })).status,
    ).toBe(201)
    const unlisted = db.prepare(`SELECT country FROM trails WHERE name = 'Wadi Unlisted'`).get() as { country: string }
    expect(unlisted.country).toBe('Kurdistan')

    // Editing a trail saved under the old name rewrites it to the current one.
    expect((await send('admin@example.com', `/api/trails/${legacy.id}`, 'PATCH', { summary: 'Edited' })).status).toBe(200)
    expect((db.prepare(`SELECT country FROM trails WHERE id = ?`).get(legacy.id) as { country: string }).country).toBe(
      'Republic of the Congo',
    )
  })

  it('creates a trail with every listed column', async () => {
    const response = await send('admin@example.com', '/api/trails', 'POST', {
      name: 'Wadi Litmus',
      region: 'RAK',
      distanceKm: 6.5,
    })
    expect(response.status).toBe(201)

    expect(count(`SELECT COUNT(*) AS n FROM trails WHERE name = ?`, 'Wadi Litmus')).toBe(1)
    const row = db.prepare(`SELECT created_by, distance_km FROM trails WHERE name = 'Wadi Litmus'`).get() as {
      created_by: string
      distance_km: number
    }
    expect(row).toMatchObject({ created_by: 'sub-admin@example.com', distance_km: 6.5 })
  })

  it('keeps two decimals on a logged hike distance', async () => {
    // A hike logged against the imported 9.11 km trail has to record 9.11 km too,
    // otherwise the logbook disagrees with the trail it points at.
    expect((await send('admin@example.com', '/api/me', 'PATCH', { name: 'Admin' })).status).toBe(200)
    const response = await send('admin@example.com', '/api/logs', 'POST', {
      trailName: 'Wadi Two Decimals',
      distanceKm: 9.11,
      hikedOn: '2026-11-21',
    })
    expect(response.status).toBe(201)
    const row = db.prepare(`SELECT distance_km FROM logs WHERE trail_name = ? AND hiked_on = ?`).get('Wadi Two Decimals', '2026-11-21') as {
      distance_km: number
    }
    expect(row.distance_km).toBe(9.11)
  })

  it('adds a logbook entry', async () => {
    // The logbook joins the member's profile, which a real sign-in creates first.
    expect((await send('member@example.com', '/api/me', 'PATCH', { name: 'Member' })).status).toBe(200)

    const response = await send('member@example.com', '/api/logs', 'POST', {
      trailName: 'Wadi Litmus',
      distanceKm: 6.5,
      hikedOn: '2026-11-20',
    })
    expect(response.status).toBe(201)

    const row = db
      .prepare(`SELECT hiker_sub, distance_km, hiked_on FROM logs WHERE trail_name = 'Wadi Litmus'`)
      .get() as { hiker_sub: string; distance_km: number; hiked_on: string }
    expect(row).toEqual({ hiker_sub: 'sub-member@example.com', distance_km: 6.5, hiked_on: '2026-11-20' })
  })

  it('saves the ticked gear checklist and drops unknown keys', async () => {
    expect((await send('member@example.com', '/api/me', 'PATCH', { name: 'Member' })).status).toBe(200)
    const response = await send('member@example.com', '/api/me', 'PATCH', {
      gear: ['headlamp', 'boots', 'jetpack'],
    })
    expect(response.status).toBe(200)
    const { hiker } = (await response.json()) as { hiker: { gear: string[] } }
    // Checklist order, once each, and unknown gear is refused rather than stored.
    expect(hiker.gear).toEqual(['boots', 'headlamp'])

    // A later edit that does not mention gear leaves the checklist alone.
    await send('member@example.com', '/api/me', 'PATCH', { bio: 'Weekend hiker' })
    const row = db.prepare(`SELECT gear FROM hikers WHERE sub = 'sub-member@example.com'`).get() as { gear: string }
    expect(JSON.parse(row.gear)).toEqual(['boots', 'headlamp'])
  })

  it('keeps a personal hike with a typed name, route and difficulty', async () => {
    expect((await send('member@example.com', '/api/me', 'PATCH', { name: 'Member' })).status).toBe(200)

    const response = await send('member@example.com', '/api/logs', 'POST', {
      trailName: 'Sunrise on Jebel Jais',
      region: 'Jebel Jais, RAK',
      difficulty: 'hard',
      distanceKm: 12.4,
      elevationM: 900,
      durationMin: 300,
      hikedOn: '2026-11-18',
    })
    expect(response.status).toBe(201)
    const { log } = (await response.json()) as {
      log: { tripId: string | null; trailId: string | null; trailName: string; difficulty: string | null; region: string | null }
    }
    // No library trail and no group trip: this is the member's own record.
    expect(log).toMatchObject({
      tripId: null,
      trailId: null,
      trailName: 'Sunrise on Jebel Jais',
      difficulty: 'hard',
      region: 'Jebel Jais, RAK',
    })
  })

  it('creates the profile on a member’s first sign-in and can then edit it', async () => {
    const first = await send('newcomer@example.com', '/api/me', 'PATCH', { name: 'Newcomer' })
    expect(first.status).toBe(200)

    const row = db.prepare(`SELECT name, hue FROM hikers WHERE sub = 'sub-newcomer@example.com'`).get() as {
      name: string
      hue: number
    }
    expect(row.name).toBe('Newcomer')
    expect(Number.isInteger(row.hue)).toBe(true)

    const edit = await send('newcomer@example.com', '/api/me', 'PATCH', { homeBase: 'Dubai' })
    expect(edit.status).toBe(200)
    expect(count(`SELECT COUNT(*) AS n FROM hikers WHERE sub = 'sub-newcomer@example.com'`)).toBe(1)
    expect((db.prepare(`SELECT home_base FROM hikers WHERE sub = 'sub-newcomer@example.com'`).get() as { home_base: string }).home_base).toBe('Dubai')
  })

  it('stores the homepage lockup choices as settings rows', async () => {
    const response = await send('admin@example.com', '/brand/lockup', 'PUT', { homeShowTagline: false, homeLockup: 'wordmark' })
    expect(response.status).toBe(200)

    const rows = db
      .prepare(`SELECT key, value FROM site_settings WHERE key IN ('brand_home_show_tagline', 'brand_home_lockup')`)
      .all() as { key: string; value: string }[]
    expect(Object.fromEntries(rows.map((row) => [row.key, row.value]))).toEqual({
      brand_home_show_tagline: '0',
      brand_home_lockup: 'wordmark',
    })
  })
})
