import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { adminManager } from './admin'
import { backupRoutes } from './backup'
import { hikers } from './routes/hikers'
import { trips } from './routes/trips'
import { logRepairRoutes } from './log-repair'
import { hikeTransferRoutes } from './routes/hike-transfer'
import type { AppContext } from './env'

/**
 * Both admin routers now refuse a request in one `use('*')` middleware instead
 * of repeating the check per route. These tests pin the refusal for every route
 * in both routers, so collapsing the guard into one place cannot quietly open a
 * route that used to be master-only.
 */

const MASTER = 'master@example.com'
const NAME = '2026-11-16T12-00-00-000Z.json'

/** Every master-only route, mounted the way index.ts mounts them. */
const ROUTES: [name: string, method: string, path: string][] = [
  ['backup export', 'POST', '/admin/backups'],
  ['backup list', 'GET', '/admin/backups'],
  ['backup download', 'GET', `/admin/backups/${NAME}`],
  ['backup dry run', 'GET', `/admin/backups/${NAME}/dry-run`],
  ['backup restore', 'POST', `/admin/backups/${NAME}/restore`],
  ['audit log', 'GET', '/admin/audit'],
  ['hidden trails', 'GET', '/admin/hidden-trails'],
  ['restore trail to library', 'POST', '/admin/trails/trail-1/show-in-library'],
  ['re-hide trail', 'DELETE', '/admin/trails/trail-1/show-in-library'],
  ['reconciliation', 'GET', '/admin/reconciliation'],
  ['log relink', 'PATCH', '/admin/logs/log-hatta/relink'],
  ['log delete', 'DELETE', '/admin/logs/log-hatta'],
  ['demo profiles', 'GET', '/admin/demo-profiles'],
  ['demo profile removal', 'POST', '/admin/demo-profiles/remove'],
  ['profile merge', 'POST', '/admin/hikers/seed:one/merge-into/master-sub'],
  ['orphan report', 'GET', '/admin/orphans'],
  ['orphan clean', 'POST', '/admin/orphans/clean'],
  ['hike import', 'POST', '/admin/hikes/import'],
  ['hike export', 'GET', '/admin/hikes/export'],
  ['hike import template', 'GET', '/admin/hikes/import-template'],
  ['hike transfer history', 'GET', '/admin/hikes/import-history'],
  ['duplicate trips', 'GET', '/admin/duplicate-trips'],
  ['duplicate merge', 'POST', '/admin/duplicate-trips/drop-1/merge-into/keep-1'],
  ['missing emergency report', 'GET', '/api/hikers/admin/missing-emergency'],
  ['missing gender report', 'GET', '/api/hikers/admin/missing-gender'],
  ['whatsapp test alert', 'POST', '/admin/whatsapp-test'],
  ['hiker edit', 'PATCH', '/api/hikers/praveen'],
  ['hiker delete', 'DELETE', '/api/hikers/praveen'],
  ['password request', 'POST', '/api/hikers/praveen/password-request'],
  ['attendance review', 'PATCH', '/api/trips/trip-1/claims/praveen'],
]

const FILES = {
  async list() {
    return { objects: [] }
  },
} as unknown as R2Bucket

/**
 * Fails the test if a guarded route ever reads the database. A request that got
 * as far as the handler would throw `database touched` instead of returning 403,
 * so a missing guard cannot pass by accident.
 */
const untouchedDb = new Proxy(
  {},
  {
    get() {
      throw new Error('database touched')
    },
  },
) as unknown as D1Database

function app(email: string) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', untouchedDb)
    c.set('user', { sub: 'test-sub', email } as never)
    await next()
  })
  // Same order as index.ts: adminManager's own paths must be registered before
  // the backup and repair routers, whose `use('*')` middleware covers every
  // /admin/* path registered after it.
  hono.route('/admin', hikeTransferRoutes)
  hono.route('/admin', adminManager)
  hono.route('/admin', backupRoutes)
  hono.route('/admin', logRepairRoutes)
  hono.route('/api/hikers', hikers)
  hono.route('/api/trips', trips)
  return hono
}

const env = () => ({ MASTER_ADMIN_EMAIL: MASTER, ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost', FILES }) as never

/** Mutations carry a same-site Origin, so only the master check can refuse them. */
const headersFor = (method: string): Record<string, string> =>
  method === 'GET' ? {} : { Origin: 'http://localhost', 'Content-Type': 'application/json' }

describe('master guard on the admin routers', () => {
  for (const [name, method, path] of ROUTES) {
    it(`refuses a signed-in member on the ${name} route`, async () => {
      const response = await app('member@example.com').request(
        path,
        { method, headers: headersFor(method) },
        env(),
      )
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ error: 'forbidden', message: 'Only a master admin can do this.' })
    })
  }

  it('refuses an ordinary admin too, not just a plain member', async () => {
    const response = await app('admin@example.com').request('/admin/logs/log-hatta', { method: 'DELETE', headers: headersFor('DELETE') }, env())
    expect(response.status).toBe(403)
  })

  it('refuses a user with no email on the account', async () => {
    const response = await app('').request('/admin/reconciliation', {}, env())
    expect(response.status).toBe(403)
  })

  it('still lets the master through the same middleware', async () => {
    const response = await app(MASTER).request('/admin/backups', {}, env())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ items: [] })
  })
})
