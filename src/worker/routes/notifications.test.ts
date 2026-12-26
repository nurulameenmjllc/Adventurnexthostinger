import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { sqliteD1 } from '../test-d1'
import { notifications } from './notifications'

const ENV = { APP_ORIGIN: 'http://localhost' } as never

function app(db: DatabaseSync, user: { sub: string; email: string }) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/notifications', notifications)
  return hono
}

const member = { sub: 'member-1', email: 'member@example.com' }

describe('/api/notifications for a member', () => {
  let db: DatabaseSync

  beforeEach(async () => {
    db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const insert = db.prepare(
      `INSERT INTO notifications (id, recipient_sub, recipient_role, type, title, body, link, created_at)
       VALUES (?, ?, 'hiker', 'join_decision', ?, 'You are going.', ?, ?)`,
    )
    insert.run('own', member.sub, 'Join request approved: Wadi Shawka', '/schedule/trip-1', Date.now())
    insert.run('other', 'member-2', 'Join request declined: Wadi Shawka', '/schedule/trip-1', Date.now())
  })

  it('lists only the reader’s own notifications', async () => {
    const response = await app(db, member).request('/api/notifications', {}, ENV)

    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: { id: string; title: string; link: string }[] }
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({ id: 'own', link: '/schedule/trip-1' })
  })

  it('still refuses to create notifications for other members', async () => {
    const response = await app(db, member).request(
      '/api/notifications',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'x', title: 'x' }) },
      ENV,
    )

    expect(response.status).toBe(403)
  })
})

describe('/api/notifications for an admin who is also a hiker', () => {
  it('keeps their own member notifications alongside shared admin notifications', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const admin = { sub: 'admin-1', email: 'admin@example.com' }
    const adminEnv = { APP_ORIGIN: 'http://localhost', ADMIN_EMAILS: admin.email } as never
    const insert = db.prepare(
      `INSERT INTO notifications (id, recipient_sub, recipient_role, type, title, body, link, created_at)
       VALUES (?, ?, ?, ?, ?, 'Body', '/schedule/trip-1', ?)`,
    )
    insert.run('member-waitlist', admin.sub, 'member', 'waitlist_promoted', 'A place opened for you', Date.now())
    insert.run('admin-shared', 'admins', 'admin', 'join_request', 'New join request', Date.now())
    insert.run('other', 'member-2', 'member', 'join_decision', 'Another member notice', Date.now())

    const response = await app(db, admin).request('/api/notifications', {}, adminEnv)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: { id: string }[] }
    expect(body.items.map((item) => item.id).sort()).toEqual(['admin-shared', 'member-waitlist'])
  })
})
