import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import type { Env } from './env'
import worker from './index'
import { sqliteD1 } from './test-d1'

function post(body: string) {
  return new Request('https://advnext.freebuff.page/api/homepage-funnel', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  })
}

function context() {
  return {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext
}

describe('POST /api/homepage-funnel', () => {
  it('counts allowed anonymous homepage events', async () => {
    const sqlite = new DatabaseSync(':memory:')
    sqlite
      .prepare(
        'CREATE TABLE IF NOT EXISTS homepage_funnel_daily (day TEXT NOT NULL, event TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, event))',
      )
      .run()
    const env = { DB: sqliteD1(sqlite) } as unknown as Env

    for (const event of ['homepage_view', 'view_trips_click', 'trip_signup']) {
      const response = await worker.fetch(post(JSON.stringify({ event })), env, context())
      expect(response.status, event).toBe(200)
    }

    const rows = sqlite
      .prepare('SELECT event, count FROM homepage_funnel_daily ORDER BY event')
      .all() as { event: string; count: number }[]
    expect(rows).toEqual([
      { event: 'homepage_view', count: 1 },
      { event: 'trip_signup', count: 1 },
      { event: 'view_trips_click', count: 1 },
    ])
  })

  it('rejects bad event names without storing them', async () => {
    const sqlite = new DatabaseSync(':memory:')
    sqlite
      .prepare(
        'CREATE TABLE IF NOT EXISTS homepage_funnel_daily (day TEXT NOT NULL, event TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, event))',
      )
      .run()
    const env = { DB: sqliteD1(sqlite) } as unknown as Env

    for (const event of ['', 'Homepage View', 'DROP TABLE logs', 'a'.repeat(41)]) {
      const response = await worker.fetch(post(JSON.stringify({ event })), env, context())
      expect(response.status, event).toBe(400)
    }

    const row = sqlite.prepare('SELECT COUNT(*) AS n FROM homepage_funnel_daily').get() as { n: number }
    expect(row.n).toBe(0)
  })

  it('stores no personal data', async () => {
    const sqlite = new DatabaseSync(':memory:')
    sqlite
      .prepare(
        'CREATE TABLE IF NOT EXISTS homepage_funnel_daily (day TEXT NOT NULL, event TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, event))',
      )
      .run()
    const env = { DB: sqliteD1(sqlite) } as unknown as Env

    const response = await worker.fetch(
      post(
        JSON.stringify({
          event: 'homepage_view',
          email: 'person@example.com',
          name: 'Test Person',
          ip: '192.0.2.1',
          url: '/home?secret=1',
        }),
      ),
      env,
      context(),
    )

    expect(response.status).toBe(200)
    const columns = sqlite.prepare('PRAGMA table_info(homepage_funnel_daily)').all() as { name: string }[]
    expect(columns.map((column) => column.name)).toEqual(['day', 'event', 'count'])
    const row = sqlite
      .prepare('SELECT day, event, count FROM homepage_funnel_daily')
      .get() as { day: string; event: string; count: number }
    expect(row.event).toBe('homepage_view')
    expect(row.count).toBe(1)
    expect(JSON.stringify(row)).not.toContain('person@example.com')
  })
})
