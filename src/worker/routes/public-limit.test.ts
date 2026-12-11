import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import type { AppContext, Env } from '../env'
import { publicRoutes } from './public'

/**
 * The public window's volume cap. This lives in its own file because the counter
 * is per isolate and per module: sharing a file with the other public tests would
 * make every later request in that file depend on how many ran before it.
 */

const env = () => ({ DB: fakeDb() }) as unknown as Env

function fakeDb() {
  const db = {
    prepare() {
      const statement = {
        bind: () => statement,
        all: async () => ({ results: [] }),
        first: async () => null,
        // requireDb initialises the schema before the handler runs.
        run: async () => ({ meta: { changes: 1 } }),
      }
      return statement
    },
    batch: async (statements: unknown[]) => statements.map(() => ({ results: [] })),
  }
  return db as unknown as D1Database
}

function appFor() {
  const app = new Hono<AppContext>()
  app.route('/api/public', publicRoutes)
  return app
}

describe('the public window under load', () => {
  it('answers normally, then refuses with 429 and a Retry-After once one isolate is over its budget', async () => {
    const app = appFor()
    const call = () => app.request('/api/public/trails', {}, env())

    expect((await call()).status).toBe(200)

    // 120 reads a minute are allowed; the first request above was one of them.
    let last: Response | null = null
    for (let i = 0; i < 119; i++) last = await call()
    expect(last!.status).toBe(200)

    const refused = await call()
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBe('60')
    const body = (await refused.json()) as { error: string }
    expect(body.error).toBe('too_many_requests')
  })
})
