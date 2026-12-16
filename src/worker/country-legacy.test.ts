import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import type { AppContext } from './env'
import { me } from './routes/me'
import { trails } from './routes/trails'
import { sqliteD1 } from './test-d1'

/**
 * The country list once held a single 'Congo' entry, since split into DR Congo
 * and Republic of the Congo. `canonicalCountry` maps the old name; these tests
 * cover the two places a member or trail can still be holding it: rows already in
 * the database (a one-time schema pass) and a profile or trail edited now.
 */

const ENV = { ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost' } as never

const run = (db: DatabaseSync, sql: string, ...binds: unknown[]) =>
  (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

const insertHiker = (db: DatabaseSync, sub: string, nationality: string) =>
  run(
    db,
    `INSERT INTO hikers (sub, name, nationality, created_at, updated_at) VALUES (?, 'Legacy Member', ?, 1, 1)`,
    sub,
    nationality,
  )

const insertTrail = (db: DatabaseSync, id: string, country: string) =>
  run(
    db,
    `INSERT INTO trails (id, created_by, name, region, country, distance_km, created_at, updated_at)
     VALUES (?, 'member', 'Legacy Trail', 'RAK', ?, 4, 1, 1)`,
    id,
    country,
  )

function appFor(db: DatabaseSync, sub: string) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub, name: 'Legacy Member', email: `${sub}@example.com` } as never)
    await next()
  })
  app.route('/api/me', me)
  app.route('/api/trails', trails)
  return app
}

const patch = (db: DatabaseSync, sub: string, body: unknown) =>
  appFor(db, sub).request(
    '/api/me',
    { method: 'PATCH', headers: { 'content-type': 'application/json', Origin: 'http://localhost' }, body: JSON.stringify(body) },
    ENV,
  )

const nationalityOf = (db: DatabaseSync, sub: string) =>
  (db.prepare(`SELECT nationality FROM hikers WHERE sub = ?`).get(sub) as { nationality: string | null }).nationality

describe('the country the list used to call Congo', () => {
  it('is renamed once on rows that were saved under it', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    insertHiker(db, 'legacy-member', 'Congo')
    insertTrail(db, 'legacy-trail', 'Congo')

    // The claim is written by the first pass, before these rows existed.
    run(db, `DELETE FROM community_meta WHERE key = 'country_congo_v1'`)
    await ensureSchema(sqliteD1(db))

    expect(nationalityOf(db, 'legacy-member')).toBe('Republic of the Congo')
    expect((db.prepare(`SELECT country FROM trails WHERE id = 'legacy-trail'`).get() as { country: string }).country).toBe(
      'Republic of the Congo',
    )

    // The claim then keeps the pass off, so it never rewrites later rows.
    insertHiker(db, 'late-member', 'Congo')
    await ensureSchema(sqliteD1(db))
    expect(nationalityOf(db, 'late-member')).toBe('Congo')
  })

  it('settles a nationality saved from the old name', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    insertHiker(db, 'editor', 'Congo')

    const response = await patch(db, 'editor', { nationality: 'Congo' })
    expect(response.status).toBe(200)
    expect((await response.json() as { hiker: { nationality: string } }).hiker.nationality).toBe('Republic of the Congo')
    expect(nationalityOf(db, 'editor')).toBe('Republic of the Congo')
  })

  it('keeps a nationality the list does not have instead of dropping it', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))

    expect((await patch(db, 'unlisted', { nationality: 'Kurdistan' })).status).toBe(200)
    expect(nationalityOf(db, 'unlisted')).toBe('Kurdistan')
  })
})
