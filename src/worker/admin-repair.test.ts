import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { logRepairRoutes } from './log-repair'
import type { AppContext } from './env'

/**
 * A D1-shaped wrapper around node:sqlite so the route can run exactly as it does
 * in production, with master-admin and same-origin checks in place.
 */
function fakeD1(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      const stmt = db.prepare(sql)
      let binds: unknown[] = []
      return {
        bind(...values: unknown[]) {
          binds = values
          return this
        },
        async first<T = Record<string, unknown>>() {
          return (stmt.get(...(binds as Parameters<typeof stmt.get>)) as T | undefined) ?? null
        },
        async all<T = Record<string, unknown>>() {
          return { results: stmt.all(...(binds as Parameters<typeof stmt.all>)) as T[] }
        },
        async run() {
          const info = (stmt as any).run(...binds)
          return { meta: { changes: Number(info.changes ?? 0) } }
        },
        async batch() {
          return []
        },
      }
    },
    async batch() {
      return []
    },
  } as unknown as D1Database
}

const MASTER = 'master@example.com'
const ENV = { MASTER_ADMIN_EMAIL: MASTER, APP_ORIGIN: 'http://localhost' } as never

function app(db: DatabaseSync) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', fakeD1(db))
    c.set('user', { sub: 'master-sub', email: MASTER } as never)
    await next()
  })
  hono.route('/admin', logRepairRoutes)
  return hono
}

function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE trails (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE hikers (sub TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE trips (id TEXT PRIMARY KEY, trail_id TEXT, title TEXT, category TEXT NOT NULL DEFAULT 'hike', organizer_sub TEXT, meet_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE logs (id TEXT PRIMARY KEY, hiker_sub TEXT NOT NULL, trail_id TEXT, trail_name TEXT NOT NULL, trip_id TEXT, hiked_on TEXT NOT NULL, distance_km REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    INSERT INTO trails (id, name) VALUES ('hatta-sign', 'Hatta Sign Hike - Hatta - Dubai');
    INSERT INTO hikers (sub, name) VALUES ('praveen', 'Praveen Gupta'), ('tester', 'Test Hiker'), ('master-sub', 'Nurul Ameen');
    INSERT INTO trips (id, trail_id, title, organizer_sub) VALUES
      ('trip-hatta', NULL, 'Hatta Sign Hike', 'master-sub'),
      ('trip-dinner', NULL, 'Anniversary Dinner', 'master-sub');
    UPDATE trips SET category = 'social' WHERE id = 'trip-dinner';
    INSERT INTO logs (id, hiker_sub, trail_id, trail_name, trip_id, hiked_on, distance_km, created_at) VALUES
      ('log-hatta', 'praveen', NULL, 'Hatta Sign Hike - Hatta - Dubai', 'trip-hatta', '2024-10-13', 8, 1),
      ('log-test', 'tester', NULL, 'Test', NULL, '2024-10-13', 1, 2);
  `)
  return db
}

describe('master logbook repair routes', () => {
  it('relinks a hand-logged hike to the library trail and fixes its trip', async () => {
    const db = fixture()
    const response = await app(db).request(
      '/admin/logs/log-hatta/relink',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({ trailId: 'hatta-sign' }),
      },
      ENV,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { trip: { before: string | null; after: string } }
    expect(body.trip).toMatchObject({ before: null, after: 'hatta-sign' })
    expect(db.prepare(`SELECT trail_id FROM trips WHERE id = 'trip-hatta'`).get()).toEqual({ trail_id: 'hatta-sign' })
    expect(db.prepare(`SELECT trail_id, trail_name FROM logs WHERE id = 'log-hatta'`).get()).toEqual({
      trail_id: 'hatta-sign',
      trail_name: 'Hatta Sign Hike - Hatta - Dubai',
    })
  })

  it('reports drift before any repair, and leaves social events out of it', async () => {
    const db = fixture()
    const response = await app(db).request('/admin/reconciliation', {}, ENV)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      summary: { logs: number; trailAscents: number; gap: number; tripsWithoutTrail: number }
      logs: { id: string; hiker: string }[]
      trips: { id: string }[]
    }
    expect(body.summary).toEqual({ logs: 2, trailAscents: 0, gap: 2, tripsWithoutTrail: 1 })
    expect(body.logs.map((log) => log.id).sort()).toEqual(['log-hatta', 'log-test'])
    expect(body.logs.map((log) => log.hiker).sort()).toEqual(['Praveen Gupta', 'Test Hiker'])
    // The dinner has no trail by design, so it is not offered as a missing link.
    expect(body.trips.map((trip) => trip.id)).toEqual(['trip-hatta'])
  })

  it('closes the gap once the row is relinked and the stray row removed', async () => {
    const db = fixture()
    await app(db).request(
      '/admin/logs/log-hatta/relink',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({ trailId: 'hatta-sign' }),
      },
      ENV,
    )
    await app(db).request('/admin/logs/log-test', { method: 'DELETE', headers: { Origin: 'http://localhost' } }, ENV)
    const body = (await (await app(db).request('/admin/reconciliation', {}, ENV)).json()) as {
      summary: { logs: number; trailAscents: number; gap: number }
    }
    // Relinking the log also fixes its trip, so no hike is left without a trail.
    expect(body.summary).toEqual({ logs: 1, trailAscents: 1, gap: 0, tripsWithoutTrail: 0 })
  })

  it('deletes a stray Test row', async () => {
    const db = fixture()
    const response = await app(db).request(
      '/admin/logs/log-test',
      { method: 'DELETE', headers: { Origin: 'http://localhost' } },
      ENV,
    )
    expect(response.status).toBe(200)
    expect(db.prepare(`SELECT COUNT(*) AS n FROM logs WHERE id = 'log-test'`).get()).toEqual({ n: 0 })
  })

  it('makes the community hike total agree with the sum of trail ascents', async () => {
    const db = fixture()
    await app(db).request(
      '/admin/logs/log-hatta/relink',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({ trailId: 'hatta-sign' }),
      },
      ENV,
    )
    await app(db).request('/admin/logs/log-test', { method: 'DELETE', headers: { Origin: 'http://localhost' } }, ENV)

    const communityTotal = Number((db.prepare(`SELECT COUNT(*) AS n FROM logs`).get() as { n: number }).n)
    const trailAscents = Number(
      (db.prepare(`SELECT COALESCE(SUM(c), 0) AS n FROM (SELECT COUNT(*) AS c FROM logs WHERE trail_id IS NOT NULL GROUP BY trail_id)`).get() as { n: number }).n,
    )
    expect(communityTotal).toBe(1)
    expect(trailAscents).toBe(communityTotal)
  })
})
