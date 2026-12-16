import type { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'

import type { AppContext } from '../env'
import { sqliteD1 } from '../test-d1'
import { trips } from './trips'

/**
 * Small pieces shared by the trip route tests that run against a real schema:
 * a mounted router with a fixed signed-in user, a `waitUntil` collector, and a
 * statement runner for seeding.
 */

/** Mount the trips routes with the given database and signed-in member. */
export function tripsApp(db: DatabaseSync, user: { sub: string; email: string }) {
  // One D1 wrapper per app, like one binding per Worker isolate: a route's
  // per-database bookkeeping (e.g. the maintenance pass) keys on this object.
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/trips', trips)
  return hono
}

/** Collects the promises a route hands to `waitUntil` instead of dropping them. */
export function background() {
  const pending: Promise<unknown>[] = []
  return {
    pending,
    executionCtx: {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext,
  }
}

export const run = (db: DatabaseSync, sql: string, ...binds: unknown[]) =>
  (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)
