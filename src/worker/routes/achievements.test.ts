import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext, Env } from '../env'
import { sqliteD1 } from '../test-d1'
import { getAchievement, listAchievements } from './achievements'

/**
 * The wall and a permalink are readable without a session, so these checks pin
 * the two things that used to be assumed: a viewer may be absent, and only an
 * admin may look past the published wall.
 */

const ENV = { ADMIN_EMAILS: 'admin@example.com' } as unknown as Env

/** A deployed origin, so the loopback development identity never applies. */
const ORIGIN = 'https://adventurnext.example.com'

function appFor(db: DatabaseSync) {
  const app = new Hono<AppContext>()
  // Stands in for the auth wrapper: no test identity means a signed-out visitor.
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    const sub = c.req.header('x-test-sub')
    if (sub) c.set('user', { sub, email: c.req.header('x-test-email') ?? `${sub}@example.com` } as never)
    await next()
  })
  app.get('/api/achievements', listAchievements)
  app.get('/api/achievements/:id', getAchievement)
  return app
}

async function seeded() {
  const db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  ;(db.prepare(`INSERT INTO hikers (sub, name, created_at, updated_at) VALUES (?, ?, 1, 1)`) as any).run(
    'author-1',
    'Ayisha Khan',
  )
  const insert = (id: string, status: string, title: string) =>
    (
      db.prepare(
        `INSERT INTO achievements (id, author_sub, title, category, status, featured, created_at, updated_at)
         VALUES (?, 'author-1', ?, 'hiking', ?, 0, ?, ?)`,
      ) as any
    ).run(id, title, status, Date.now(), Date.now())
  insert('published-1', 'published', 'Wadi Shawka loop')
  insert('pending-1', 'pending', 'Secret summit')
  return db
}

const url = (path: string) => `${ORIGIN}${path}`

async function listIds(db: DatabaseSync, path: string, init: RequestInit = {}) {
  const response = await appFor(db).request(url(path), init, ENV)
  expect(response.status).toBe(200)
  const body = (await response.json()) as { achievements: { id: string; status: string }[] }
  return body.achievements
}

describe('the public achievement wall', () => {
  it('reads without a session and shows only published achievements', async () => {
    const db = await seeded()
    const list = await listIds(db, '/api/achievements')
    expect(list.map((a) => a.id)).toContain('published-1')
    expect(list.map((a) => a.id)).not.toContain('pending-1')
    expect(list.every((a) => a.status === 'published')).toBe(true)
  })

  it('pins a visitor to published even when they ask for pending', async () => {
    const db = await seeded()
    const list = await listIds(db, '/api/achievements?status=pending')
    expect(list.map((a) => a.id)).toContain('published-1')
    expect(list.map((a) => a.id)).not.toContain('pending-1')
  })

  it('lets an admin read the pending queue', async () => {
    const db = await seeded()
    const list = await listIds(db, '/api/achievements?status=pending', {
      headers: { 'x-test-sub': 'admin-1', 'x-test-email': 'admin@example.com' },
    })
    expect(list.map((a) => a.id)).toEqual(['pending-1'])
  })
})

describe('an achievement permalink', () => {
  it('serves a published record to a visitor without crashing on bookmarks', async () => {
    const db = await seeded()
    const response = await appFor(db).request(url('/api/achievements/published-1'), {}, ENV)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { achievement: { id: string; bookmarked: boolean } }
    expect(body.achievement.id).toBe('published-1')
    expect(body.achievement.bookmarked).toBe(false)
  })

  it('hides a pending record from a visitor', async () => {
    const db = await seeded()
    const response = await appFor(db).request(url('/api/achievements/pending-1'), {}, ENV)
    expect(response.status).toBe(404)
  })

  it('lets an admin open a pending record', async () => {
    const db = await seeded()
    const response = await appFor(db).request(
      url('/api/achievements/pending-1'),
      { headers: { 'x-test-sub': 'admin-1', 'x-test-email': 'admin@example.com' } },
      ENV,
    )
    expect(response.status).toBe(200)
  })
})
