import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { adminManager } from './admin'
import { NOT_SOCIAL_EVENT_TRAIL } from './db'
import type { AppContext } from './env'
import { sqliteD1 } from './test-d1'

const MASTER = 'master@example.com'
const ENV = { MASTER_ADMIN_EMAIL: MASTER, APP_ORIGIN: 'http://localhost' } as never

function app(db: DatabaseSync) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: 'master-sub', email: MASTER } as never)
    await next()
  })
  hono.route('/admin', adminManager)
  return hono
}

function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE trails (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      region TEXT,
      library_override INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER
    );
    CREATE TABLE trips (
      id TEXT PRIMARY KEY,
      trail_id TEXT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'hike',
      provenance TEXT NOT NULL DEFAULT 'member'
    );
    CREATE TABLE audit_log (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      actor_sub TEXT,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      target_label TEXT,
      details TEXT
    );
  `)
  return db
}

async function hidden(db: DatabaseSync) {
  const response = await app(db).request('/admin/hidden-trails', {}, ENV)
  expect(response.status).toBe(200)
  return (await response.json()) as { items: { id: string; name: string; reason: string }[] }
}

describe('hidden trails', () => {
  it('hides a trail whose title reads as an event, with reason "title"', async () => {
    const db = fixture()
    db.exec(`INSERT INTO trails (id, name, region) VALUES ('dinner', 'Anniversary Dinner', 'Dubai')`)

    const body = await hidden(db)
    expect(body.items).toEqual([expect.objectContaining({ id: 'dinner', reason: 'title' })])
  })

  it('hides a trail whose every trip is a social event, with reason "trips"', async () => {
    const db = fixture()
    db.exec(`
      INSERT INTO trails (id, name, region) VALUES ('hatta', 'Hatta Sign Hike', 'Hatta');
      INSERT INTO trips (id, trail_id, title, category) VALUES ('t1', 'hatta', 'Anniversary Dinner', 'social');
    `)

    const body = await hidden(db)
    expect(body.items).toEqual([expect.objectContaining({ id: 'hatta', reason: 'trips' })])
  })

  it('reports "both" when the title and all trips read as events', async () => {
    const db = fixture()
    db.exec(`
      INSERT INTO trails (id, name, region) VALUES ('dinner-hike', 'Anniversary Dinner', 'Dubai');
      INSERT INTO trips (id, trail_id, title, category) VALUES ('t1', 'dinner-hike', 'Club Dinner', 'social');
    `)

    const body = await hidden(db)
    expect(body.items).toEqual([expect.objectContaining({ id: 'dinner-hike', reason: 'both' })])
  })

  it('does not list a trail that is already shown', async () => {
    const db = fixture()
    db.exec(`INSERT INTO trails (id, name, region) VALUES ('real', 'Fossil Rock Hike', 'Sharjah')`)

    const body = await hidden(db)
    expect(body.items).toEqual([])
  })

  it('restores an overridden trail to the library', async () => {
    const db = fixture()
    db.exec(`INSERT INTO trails (id, name, region) VALUES ('dinner', 'Anniversary Dinner', 'Dubai')`)

    // Hidden before the override.
    expect((await hidden(db)).items.map((item) => item.id)).toEqual(['dinner'])

    const restore = await app(db).request(
      '/admin/trails/dinner/show-in-library',
      { method: 'POST', headers: { Origin: 'http://localhost' } },
      ENV,
    )
    expect(restore.status).toBe(200)

    // No longer hidden, and the library query now includes it.
    expect((await hidden(db)).items).toEqual([])
    const shown = db
      .prepare(`SELECT id FROM trails t WHERE ${NOT_SOCIAL_EVENT_TRAIL}`)
      .all() as { id: string }[]
    expect(shown.map((row) => row.id)).toContain('dinner')

    // The override can be undone.
    const rehide = await app(db).request(
      '/admin/trails/dinner/show-in-library',
      { method: 'DELETE', headers: { Origin: 'http://localhost' } },
      ENV,
    )
    expect(rehide.status).toBe(200)
    expect((await hidden(db)).items.map((item) => item.id)).toEqual(['dinner'])
  })
})
