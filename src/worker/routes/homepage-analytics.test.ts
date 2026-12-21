import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { sqliteD1 } from '../test-d1'
import { analytics } from './analytics'

const MASTER = 'master@example.com'
const ENV = { MASTER_ADMIN_EMAIL: MASTER, ORIGIN: 'http://localhost' } as never
const db = new DatabaseSync(':memory:')

function appFor(email = MASTER) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: 'viewer', email } as never)
    await next()
  })
  app.route('/analytics', analytics)
  return app
}

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
  const today = new Date().toISOString().slice(0, 10)
  const insert = db.prepare('INSERT INTO homepage_funnel_daily (day, event, count) VALUES (?, ?, ?)')
  insert.run(today, 'homepage_view', 7)
  insert.run(today, 'view_trips_click', 3)
  insert.run(today, 'trip_signup', 2)
})

describe('GET /api/analytics/homepage', () => {
  it('returns daily homepage, View trips, and trip signup counts', async () => {
    const response = await appFor().request('/analytics/homepage', {}, ENV)

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      days: number
      items: { day: string; homepage_view: number; view_trips_click: number; trip_signup: number }[]
    }

    expect(body.days).toBe(30)
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({
      homepage_view: 7,
      view_trips_click: 3,
      trip_signup: 2,
    })
  })

  it('refuses anyone who is not the master admin', async () => {
    const response = await appFor('member@example.com').request('/analytics/homepage', {}, ENV)

    expect(response.status).toBe(403)
  })
})