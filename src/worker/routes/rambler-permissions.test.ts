import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppContext } from '../env'
import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { rambler } from './rambler'
import { background, run } from './trips-test-helpers'

vi.mock('../seed', () => ({ ensureAlleventsPastHikes: vi.fn(async () => {}) }))

const ENV = { APP_ORIGIN: 'http://localhost', ADMIN_EMAILS: 'admin@example.com', MASTER_ADMIN_EMAIL: 'master@example.com' } as never
let db: DatabaseSync

const MASTER = { sub: 'master', email: 'master@example.com' }
const ADMIN = { sub: 'admin', email: 'admin@example.com' }
const MEMBER = { sub: 'amina', email: 'amina@example.com' }

function appFor(user: { sub: string; email: string } | null) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    if (!user) {
      return c.json({ error: 'Sign in required.' }, 401)
    }
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/rambler', rambler)
  return hono
}

const ORIGIN_HEADERS = { Origin: 'http://localhost', 'Content-Type': 'application/json' }

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const at = Date.now()
  for (const [sub, name] of [['amina', 'Amina'], ['bilal', 'Bilal'], ['admin', 'Admin']] as const) {
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, 1, ?, ?)`, sub, name, `${sub}@example.com`, at - 900 * DAY_MS, at)
  }
  run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES ('master', 'Master', 140, 'master@example.com', 1, ?, ?)`, at - 900 * DAY_MS, at)
})

async function createEdition(): Promise<string> {
  const res = await appFor(MASTER).request('/api/rambler', {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({ year: 2027, name: 'RAMBLER 2027', published: false }),
  }, ENV, background().executionCtx)
  expect(res.status, await res.clone().text()).toBe(201)
  const body = await res.json() as { edition: { id: string } }
  return body.edition.id
}

async function linkOrganiser(editionId: string) {
  const res = await appFor(MASTER).request(`/api/rambler/${editionId}/organisers`, {
    method: 'POST',
    headers: ORIGIN_HEADERS,
    body: JSON.stringify({ displayName: 'Admin', role: 'Lead', hikerSub: 'admin' }),
  }, ENV, background().executionCtx)
  expect(res.status).toBe(201)
}

const ACTIONS = ['publish', 'unpublish', 'archive', 'restore', 'complete'] as const

describe('RAMBLER management actions require Master Admin', () => {
  for (const action of ACTIONS) {
    it(`${action}: unauthenticated is rejected with 401`, async () => {
      const editionId = await createEdition()
      const res = await appFor(null).request(`/api/rambler/${editionId}/${action}`, {
        method: 'POST',
        headers: ORIGIN_HEADERS,
      }, ENV, background().executionCtx)
      expect(res.status).toBe(401)
    })

    it(`${action}: ordinary admin is rejected with 403`, async () => {
      const editionId = await createEdition()
      const res = await appFor(ADMIN).request(`/api/rambler/${editionId}/${action}`, {
        method: 'POST',
        headers: ORIGIN_HEADERS,
      }, ENV, background().executionCtx)
      expect(res.status).toBe(403)
    })

    it(`${action}: edition organiser is rejected with 403`, async () => {
      const editionId = await createEdition()
      await linkOrganiser(editionId)
      const res = await appFor(ADMIN).request(`/api/rambler/${editionId}/${action}`, {
        method: 'POST',
        headers: ORIGIN_HEADERS,
      }, ENV, background().executionCtx)
      expect(res.status).toBe(403)
    })

    it(`${action}: regular member is rejected with 403`, async () => {
      const editionId = await createEdition()
      const res = await appFor(MEMBER).request(`/api/rambler/${editionId}/${action}`, {
        method: 'POST',
        headers: ORIGIN_HEADERS,
      }, ENV, background().executionCtx)
      expect(res.status).toBe(403)
    })

    it(`${action}: Master Admin succeeds`, async () => {
      const editionId = await createEdition()
      const res = await appFor(MASTER).request(`/api/rambler/${editionId}/${action}`, {
        method: 'POST',
        headers: ORIGIN_HEADERS,
      }, ENV, background().executionCtx)
      expect(res.status).toBe(200)
    })
  }
})
