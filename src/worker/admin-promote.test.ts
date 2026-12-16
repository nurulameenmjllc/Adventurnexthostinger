import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'

import { adminManager, forgetStoredAdmins, refreshStoredAdmins, rememberStoredAdmins } from './admin'
import type { AppContext } from './env'
import { sqliteD1 } from './test-d1'

/**
 * Being a master admin in `isAdminUser()` is not enough: the promote route also
 * checks the caller before it writes, so these tests mount the real router and
 * press the button. A master whose address appears only in MASTER_ADMIN_EMAIL
 * (and in no other variable) has to be able to promote, and an ordinary admin
 * still must not.
 */

const MASTER = 'master@example.com'
const ADMIN = 'admin@example.com'
const NEW_ADMIN = 'new@example.com'

const ENV = {
  MASTER_ADMIN_EMAIL: MASTER,
  ADMIN_EMAILS: ADMIN,
  APP_ORIGIN: 'http://localhost',
} as never

function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE site_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)
  return db
}

function app(db: DatabaseSync, email: string) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: `sub-${email}`, email } as never)
    await next()
  })
  hono.route('/admin', adminManager)
  return hono
}

const post = (db: DatabaseSync, email: string, path: string, body: unknown) =>
  app(db, email).request(
    path,
    {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    ENV,
  )

const promote = (db: DatabaseSync, email: string, target = NEW_ADMIN) =>
  post(db, email, '/admin/promote', { email: target })

const storedAdmins = (db: DatabaseSync) =>
  (db.prepare(`SELECT value FROM site_settings WHERE key = 'admin_emails'`).get() as { value: string } | undefined)?.value

beforeEach(() => {
  // adminEmails() merges a module-level cache; drop it so each test starts from
  // the deployment variables alone.
  forgetStoredAdmins()
})

describe('POST /api/admin/promote', () => {
  it('lets a master-only account promote an address and stores it', async () => {
    const db = fixture()

    // Uppercase and padded, so the stored value also proves the route normalises.
    const response = await promote(db, MASTER, ` ${NEW_ADMIN.toUpperCase()} `)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, promoted: NEW_ADMIN })

    expect(storedAdmins(db)?.split(',')).toEqual([ADMIN, NEW_ADMIN].sort())
  })

  it('treats an address promoted by the master as an admin on the next request', async () => {
    const db = fixture()
    expect((await promote(db, MASTER)).status).toBe(200)

    // A fresh isolate re-reads site_settings (index.ts does this in middleware);
    // the promoted mailbox is an admin even though ADMIN_EMAILS never mentions it.
    forgetStoredAdmins()
    await refreshStoredAdmins(sqliteD1(db))
    const listed = await app(db, NEW_ADMIN).request('/admin/list', {}, ENV)
    expect(listed.status).toBe(200)
    expect(await listed.json()).toMatchObject({ adminEmails: [ADMIN, NEW_ADMIN].sort() })
  })

  it('still refuses an ordinary admin, and writes nothing', async () => {
    const db = fixture()

    const response = await promote(db, ADMIN)
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'forbidden', message: 'Only a master admin can promote users.' })
    expect(storedAdmins(db)).toBeUndefined()
  })

  it('does not let the stored allowlist from an earlier isolate carry a stranger in', async () => {
    const db = fixture()
    // An isolate that has a stale cached row must still check the caller.
    rememberStoredAdmins([ADMIN, 'stranger@example.com'])

    const response = await promote(db, 'stranger@example.com')
    expect(response.status).toBe(403)
    expect(storedAdmins(db)).toBeUndefined()
  })
})

describe('POST /api/admin/demote', () => {
  it('lets a master-only account demote a stored admin', async () => {
    const db = fixture()
    expect((await promote(db, MASTER)).status).toBe(200)

    const response = await post(db, MASTER, '/admin/demote', { email: NEW_ADMIN })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, demoted: NEW_ADMIN })
    expect(storedAdmins(db)?.split(',')).toEqual([ADMIN])
  })

  it('refuses to demote an address that ADMIN_EMAILS sets, and writes nothing', async () => {
    const db = fixture()

    // The stored row can only add to the deployment list, so "demoting" this
    // address here would look successful and change nothing.
    const response = await post(db, MASTER, '/admin/demote', { email: ADMIN })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'in_env' })
    expect(storedAdmins(db)).toBeUndefined()
  })

  it('refuses an ordinary admin, and writes nothing', async () => {
    const db = fixture()

    const response = await post(db, ADMIN, '/admin/demote', { email: NEW_ADMIN })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'forbidden', message: 'Only a master admin can demote users.' })
    expect(storedAdmins(db)).toBeUndefined()
  })
})
