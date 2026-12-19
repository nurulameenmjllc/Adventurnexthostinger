import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'

import { ensureSchema, likeContains } from '../db'
import type { AppContext } from '../env'
import { sqliteD1 } from '../test-d1'
import { memberSearch } from './achievements'
import { hikers } from './hikers'
import { publicRoutes } from './public'
import { search } from './search'
import { trails } from './trails'

/**
 * Regression checks for the LIKE wildcard fault: a member who searches for
 * "%" or "_" must not get every row back. The search term is literal text.
 */

const ENV = { ADMIN_EMAILS: 'admin@example.com', MASTER_ADMIN_EMAIL: 'master@example.com', APP_ORIGIN: 'http://localhost:8787' } as never
const ORIGIN = 'http://localhost:8787'
let db: DatabaseSync

function appFor(sub = 'sam') {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub, email: `${sub}@example.com` } as never)
    await next()
  })
  app.get('/api/achievements/members/search', memberSearch)
  app.route('/api/hikers', hikers)
  app.route('/api/public', publicRoutes)
  app.get('/api/search', search)
  app.route('/api/trails', trails)
  app.onError((err, c) => c.json({ error: String(err) }, 500))
  return app
}

const req = (path: string, sub = 'sam') => appFor(sub).request(`${ORIGIN}${path}`, {}, { ...(ENV as unknown as Record<string, unknown>), DB: sqliteD1(db) } as never)

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const at = Date.now()
  const hiker = (sub: string, name: string, homeBase: string | null = null) =>
    db.prepare(`INSERT INTO hikers (sub, name, home_base, hue, email, registration_complete, created_at, updated_at) VALUES (?, ?, ?, 140, ?, 1, ?, ?)`).run(sub, name, homeBase, `${sub}@example.com`, at, at)
  hiker('sam', 'Sam Trekker')
  hiker('pct', '100% Peak Fan', 'Hatta')
  hiker('under', 'Under_Score User')
  hiker('priya', 'Priya Parent')
  db.prepare(`INSERT INTO trails (id, created_by, name, region, summary, description, distance_km, created_at, updated_at) VALUES ('t1', 'sam', 'Jebel Jais Loop', 'RAK', 'A ridge walk', 'Steep stairs', 10, ?, ?)`).run(at, at)
  db.prepare(`INSERT INTO trails (id, created_by, name, region, summary, description, distance_km, created_at, updated_at) VALUES ('t2', 'sam', '100% Fun Trail', 'Dubai', 'Easy', 'Short', 5, ?, ?)`).run(at, at)
  db.prepare(`INSERT INTO trips (id, trail_id, organizer_sub, title, category, details, meet_at, ends_at, status, created_at, updated_at) VALUES ('trip1', 't1', 'sam', 'Sunrise Hike', 'hike', 'Meet at dawn', ?, ?, 'open', ?, ?)`).run(at, at, at, at)
  db.prepare(`INSERT INTO logs (id, hiker_sub, trail_id, trail_name, conditions, notes, hiked_on, created_at) VALUES ('log1', 'sam', 't1', 'Jebel Jais Loop', 'Windy', 'Great view', '2026-01-01', ?)`).run(at)
})

describe('likeContains helper', () => {
  it('escapes %, _ and backslash for ESCAPE matching', () => {
    expect(likeContains('%')).toBe('%\\%%')
    expect(likeContains('_')).toBe('%\\_%')
    expect(likeContains('a\\b')).toBe('%a\\\\b%')
    expect(likeContains('Peak')).toBe('%Peak%')
  })
})

describe('member search treats % and _ as literal text', () => {
  it('story member search: % and __ find nothing; a literal % name is found', async () => {
    const pctRes = await req('/api/achievements/members/search?q=%25')
    expect(pctRes.status, await pctRes.clone().text()).toBe(200)
    const pct = await pctRes.json() as { members: unknown[] }
    expect(pct.members).toHaveLength(0)
    const under = await (await req('/api/achievements/members/search?q=__')).json() as { members: unknown[] }
    expect(under.members.map((m) => (m as { name: string }).name)).not.toContain('Priya Parent')
    const literal = await (await req('/api/achievements/members/search?q=' + encodeURIComponent('100%'))).json() as { members: { name: string }[] }
    expect(literal.members.map((m) => m.name)).toContain('100% Peak Fan')
    const word = await (await req('/api/achievements/members/search?q=Priya')).json() as { members: unknown[] }
    expect(word.members).toHaveLength(1)
  })

  it('/api/hikers: % finds only the literal-% member, _ does not match all', async () => {
    const pct = await (await req('/api/hikers?q=%25')).json() as { items: { sub: string }[] }
    expect(pct.items.map((i) => i.sub)).toEqual(['pct'])
    const under = await (await req('/api/hikers?q=_')).json() as { items: { sub: string }[] }
    expect(under.items.map((i) => i.sub)).not.toContain('priya')
    const literal = await (await req('/api/hikers?q=' + encodeURIComponent('100%'))).json() as { items: { sub: string }[] }
    expect(literal.items.map((i) => i.sub)).toContain('pct')
  })

  it('/api/public/hikers: % finds only the literal-% member, _ does not match all', async () => {
    // A loopback request with no client id signs in as the development
    // user, who passes the gate. So this exercises the real handler.
    const pct = await (await req('/api/public/hikers?q=%25')).json() as { items: { sub: string }[] }
    expect(pct.items.map((i) => i.sub)).toEqual(['pct'])
    const under = await (await req('/api/public/hikers?q=_')).json() as { items: { sub: string }[] }
    expect(under.items.map((i) => i.sub)).not.toContain('priya')
    const literal = await (await req('/api/public/hikers?q=' + encodeURIComponent('100%'))).json() as { items: { sub: string }[] }
    expect(literal.items.map((i) => i.sub)).toContain('pct')
  })

  it('/api/search: % finds only the literal-% trail, _ finds nothing', async () => {
    const pctRes = await req('/api/search?q=%25')
    expect(pctRes.status, await pctRes.clone().text()).toBe(200)
    const pct = await pctRes.json() as { items: { id: string }[]; total: number }
    expect(pct.items.map((i) => i.id)).toEqual(['t2'])
    const under = await (await req('/api/search?q=_')).json() as { items: unknown[]; total: number }
    expect(under.total).toBe(0)
    const word = await (await req('/api/search?q=Jebel')).json() as { total: number }
    expect(word.total).toBeGreaterThanOrEqual(1)
  })

  it('/api/trails?q=: % finds only the literal-% trail, _ finds nothing', async () => {
    const pct = await (await req('/api/trails?q=%25')).json() as { trails?: { id: string }[]; items?: { id: string }[] }
    const list = (pct.trails ?? pct.items ?? []) as { id: string }[]
    expect(list.map((t) => t.id)).toEqual(['t2'])
    const under = await (await req('/api/trails?q=_')).json() as { trails?: unknown[]; items?: unknown[] }
    expect(((under.trails ?? under.items ?? []) as unknown[])).toHaveLength(0)
    const word = await (await req('/api/trails?q=Jebel')).json() as { trails?: unknown[]; items?: unknown[] }
    expect(((word.trails ?? word.items ?? []) as unknown[]).length).toBeGreaterThanOrEqual(1)
  })
})
