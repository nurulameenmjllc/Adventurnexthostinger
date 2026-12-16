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

const read = (email?: string, query = '') =>
  appFor(email).request(`/analytics/signin-funnel${query}`, {}, ENV)

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
  const today = new Date().toISOString().slice(0, 10)
  const insert = db.prepare('INSERT INTO signin_funnel_daily (day, event, target, count) VALUES (?, ?, ?, ?)')
  insert.run(today, 'oauth_redirect_start', 'login', 10)
  insert.run(today, 'signin_complete', 'login', 6)
  insert.run(today, 'signin_abandoned', 'login', 3)
})

describe('GET /api/analytics/signin-funnel', () => {
  it('turns the daily counts into completion and abandonment rates segmented by target', async () => {
    const response = await read()
    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      days: number
      daily: {
        day: string
        starts: { login: number; register: number }
        completions: { login: number; register: number }
        abandonments: { login: number; register: number }
        completionRate: number | null
        abandonmentRate: number | null
      }[]
      totals: {
        counts: Record<string, Record<string, number>>
        starts: { login: number; register: number }
        completions: { login: number; register: number }
        abandonments: { login: number; register: number }
        reportedAbandonments: { login: number; register: number }
        completionRate: number | null
        abandonmentRate: number | null
      }
    }

    expect(body.days).toBe(30)
    expect(body.totals).toMatchObject({
      starts: { login: 10, register: 0 },
      completions: { login: 6, register: 0 },
      abandonments: { login: 4, register: 0 },
      reportedAbandonments: { login: 3, register: 0 },
      completionRate: 60,
      abandonmentRate: 40,
    })
    expect(body.daily).toHaveLength(1)
    expect(body.daily[0]).toMatchObject({
      starts: { login: 10, register: 0 },
      completions: { login: 6, register: 0 },
      abandonments: { login: 4, register: 0 },
      completionRate: 60,
    })
  })

  it('refuses anyone who is not the master admin', async () => {
    const response = await read('member@example.com')

    expect(response.status).toBe(403)
  })
})
