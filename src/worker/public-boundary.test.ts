import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import type { Env } from './env'
import { app } from './index'
import { sqliteD1 } from './test-d1'

/**
 * The security half of members-only: opening pages to members must not open
 * the club's records to anyone else. A request from someone who is not signed
 * in — from a real host, where the loopback development identity can never
 * apply — must be refused by every member, public-read, admin and page route.
 */

const ORIGIN = 'https://adventurnext.club'
const LOOPBACK = 'http://localhost'

const run = (db: DatabaseSync, sql: string, ...binds: unknown[]) =>
  (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

function freshDb() {
  const sqlite = new DatabaseSync(':memory:')
  const d1 = sqliteD1(sqlite)
  return { sqlite, d1, env: { DB: d1 } as unknown as Env }
}

/** Everything behind the member gate or requireUser: profile, roster, logbook, admin tooling. */
const PRIVATE_PATHS = [
  '/api/me',
  '/api/hikers',
  '/api/hikers/some-member',
  '/api/logs',
  '/api/trips',
  '/api/trails',
  '/api/gallery',
  '/api/community',
  '/api/rss-feeds',
  '/api/site-settings',
  '/api/avatars/some-member',
  '/api/brand',
  '/api/admin',
  '/api/admin/reviews',
  // The former public window: now read-only for members, refused for visitors.
  '/api/public/schedule',
  '/api/public/hikers',
  '/api/public/gallery',
  '/api/public/trails',
  '/api/registration-form',
  '/api/site-content',
  '/api/social',
  '/api/achievements',
  '/api/reviews',
  '/api/search?q=Wadi',
]

// The one exception: /brand/info answers a signed-out visitor with empty logo
// fields (nulls), so the sign-in and approval pages can show the shipped mark.
// It leaks nothing about the club, and the custom logo files stay gated.
const PUBLIC_BRAND_INFO = '/brand/info'

describe('an unsigned visitor cannot reach a member or admin route', () => {
  for (const path of PRIVATE_PATHS) {
    it(`refuses ${path}`, async () => {
      const { env } = freshDb()
      const response = await app.request(`${ORIGIN}${path}`, {}, env)
      expect(response.status).toBe(401)
      // The refusal must not describe what is behind the door.
      const text = await response.text()
      expect(text).not.toMatch(/sqlite|SELECT|D1_ERROR/i)
    })
  }

  it('refuses an upload, which is a write and admin-only', async () => {
    const { env } = freshDb()
    const response = await app.request(
      `${ORIGIN}/api/gallery`,
      { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'multipart/form-data; boundary=x' }, body: '--x--' },
      env,
    )
    expect([401, 403]).toContain(response.status)
  })

  it('refuses a write to the brand route, which stays member-only even for signed-out visitors', async () => {
    const { env } = freshDb()
    const response = await app.request(
      `${ORIGIN}/brand/logo`,
      { method: 'PUT', headers: { Origin: ORIGIN, 'Content-Type': 'multipart/form-data; boundary=x' }, body: '--x--' },
      env,
    )
    expect([401, 403]).toContain(response.status)
  })

  it(`answers ${PUBLIC_BRAND_INFO} with empty fields only`, async () => {
    const { env } = freshDb()
    const response = await app.request(`${ORIGIN}${PUBLIC_BRAND_INFO}`, {}, env)
    expect(response.status).toBe(200)
    const body = (await response.json()) as Record<string, unknown>
    expect(Object.values(body).every((value) => value === null)).toBe(true)
  })
})

describe('the member reads stay closed to a signed-out visitor', () => {
  it('never lets a stored admin setting reach /api/site-content', async () => {
    const { env, sqlite } = freshDb()
    await ensureSchema(sqliteD1(sqlite))
    // Promoted admins are stored in site_settings, beside the editable copy.
    run(sqlite, `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)`, 'admin_emails', 'promoted-admin@example.com', Date.now())

    // A real member (the loopback development identity) can read the content,
    // and the stored admin list still never reaches the browser.
    const response = await app.request(`${LOOPBACK}/api/site-content`, {}, env)
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('promoted-admin@example.com')
  })

  it('serves the achievement wall to a member but never the pending queue', async () => {
    const { env, sqlite } = freshDb()
    await ensureSchema(sqliteD1(sqlite))
    run(sqlite, `INSERT INTO hikers (sub, name, created_at, updated_at) VALUES (?, ?, ?, ?)`, 'author-1', 'Ayisha Khan', 1, 1)
    const insert = (id: string, status: string) =>
      run(
        sqlite,
        `INSERT INTO achievements (id, author_sub, title, category, status, featured, created_at, updated_at)
         VALUES (?, 'author-1', ?, 'hiking', ?, 0, ?, ?)`,
        id,
        `Achievement ${id}`,
        status,
        1,
        1,
      )
    insert('published-1', 'published')
    insert('pending-1', 'pending')

    const wall = await app.request(`${LOOPBACK}/api/achievements`, {}, env)
    expect(wall.status).toBe(200)
    const list = (await wall.json()) as { achievements: { id: string; status: string }[] }
    expect(list.achievements.map((a) => a.id)).toEqual(['published-1'])

    // A member asking for another status still gets the published wall.
    const queue = await app.request(`${LOOPBACK}/api/achievements?status=pending`, {}, env)
    expect(queue.status).toBe(200)
    const queued = (await queue.json()) as { achievements: { status: string }[] }
    expect(queued.achievements.every((a) => a.status === 'published')).toBe(true)

    // A pending permalink is not open, even when its id is known.
    expect((await app.request(`${LOOPBACK}/api/achievements/pending-1`, {}, env)).status).toBe(404)
    expect((await app.request(`${LOOPBACK}/api/achievements/published-1`, {}, env)).status).toBe(200)

    // Opening the wall to reads must not open submitting to a visitor.
    const submit = await app.request(
      `${ORIGIN}/api/achievements`,
      { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Mine' }) },
      env,
    )
    expect([401, 403]).toContain(submit.status)
  })

  it('sends a signed-out page request to sign-in, keeping the page asked for', async () => {
    const { env } = freshDb()
    const response = await app.request(`${ORIGIN}/schedule`, {}, env)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/signin?returnTo=%2Fschedule')
  })

  it('hides the logbook from search until someone is signed in', async () => {
    const { env, sqlite } = freshDb()
    await ensureSchema(sqliteD1(sqlite))
    run(
      sqlite,
      `INSERT INTO trails (id, created_by, name, region, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      'trail-1', 'member-1', 'Wadi Shawka loop', 'RAK', 1, 1,
    )
    run(
      sqlite,
      `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, conditions, notes, hiked_on, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'log-1', 'member-1', 'trail-1', 'Wadi Shawka loop', 'dry', 'private note about the ridge', '2025-01-04', 1,
    )

    const visitor = await app.request(`${ORIGIN}/api/search?q=Wadi`, {}, env)
    expect(visitor.status).toBe(401)

    // The same search on a loopback origin is the development member, who keeps
    // the logbook results they had before.
    const member = (await (await app.request(`${LOOPBACK}/api/search?q=Wadi`, {}, env)).json()) as {
      items: { type: string }[]
    }
    expect(member.items.some((item) => item.type === 'log')).toBe(true)
  })
})
