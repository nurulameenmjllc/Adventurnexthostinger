import { Hono } from 'hono'

import { isAdminUser, isMasterAdmin } from '../admin'
import type { AppContext } from '../env'
import { now } from '../db'
import {
  createNotification,
  notifyAllAdmins,
  generateAttentionNotifications,
} from '../notifications-helper'

export const notifications = new Hono<AppContext>()

// Every signed-in member reads their own inbox; admins additionally generate
// and receive the attention reminders below. Creating arbitrary notifications
// stays admin-only (see POST).

// GET / - list the reader's notifications, newest first.
// Admins also generate "attention" reminders based on current state (deduped).
notifications.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')

  if (isAdminUser(c.env, user) || isMasterAdmin(c.env, user)) {
    // Generate attention notifications on login/fetch (deduped, best-effort).
    try {
      await generateAttentionNotifications(db, user.sub ?? user.email ?? '')
    } catch {
      // Best effort; continue loading existing notifications.
    }
  }

  const limit = Math.min(Number(c.req.query('limit') ?? '50'), 100)
  const unreadOnly = c.req.query('unread') === 'true'
  const admin = isAdminUser(c.env, user) || isMasterAdmin(c.env, user)

  let sql = `SELECT id, type, title, body, link, read_at, created_at, request_type, request_id, request_status, resolved_at
             FROM notifications
             WHERE (${admin ? "recipient_sub = ? OR recipient_sub = 'admins'" : 'recipient_sub = ?'})`
  const binds: unknown[] = [user.sub ?? user.email ?? '']
  if (unreadOnly) {
    sql += ` AND read_at IS NULL`
  }
  sql += ` ORDER BY created_at DESC LIMIT ?`
  binds.push(limit)

  const rows = await db.prepare(sql).bind(...binds).all<{
    id: string
    type: string
    title: string
    body: string | null
    link: string | null
    read_at: number | null
    created_at: number
    request_type: string | null
    request_id: string | null
    request_status: string | null
    resolved_at: number | null
  }>()

  const items = (rows.results ?? []).map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    body: r.body,
    link: r.link,
    readAt: r.read_at,
    createdAt: r.created_at,
    requestType: r.request_type,
    requestId: r.request_id,
    requestStatus: r.request_status,
    resolvedAt: r.resolved_at,
  }))

  return c.json({ items })
})

// GET /unread-count - quick count for the badge.
notifications.get('/unread-count', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const sub = user.sub ?? user.email ?? ''
  const admin = isAdminUser(c.env, user) || isMasterAdmin(c.env, user)
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM notifications
       WHERE (${admin ? "recipient_sub = ? OR recipient_sub = 'admins'" : 'recipient_sub = ?'}) AND read_at IS NULL`,
    )
    .bind(sub)
    .first<{ n: number }>()
  return c.json({ count: Number(row?.n ?? 0) })
})

// PATCH /:id/read - mark a single notification as read.
notifications.patch('/:id/read', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const id = c.req.param('id')
  const sub = user.sub ?? user.email ?? ''
  const admin = isAdminUser(c.env, user) || isMasterAdmin(c.env, user)
  await db
    .prepare(
      `UPDATE notifications SET read_at = ?
       WHERE id = ? AND (${admin ? "recipient_sub = ? OR recipient_sub = 'admins'" : 'recipient_sub = ?'})`,
    )
    .bind(now(), id, sub)
    .run()
  return c.json({ ok: true })
})

// PATCH /read-all - mark all notifications as read.
notifications.patch('/read-all', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const sub = user.sub ?? user.email ?? ''
  const admin = isAdminUser(c.env, user) || isMasterAdmin(c.env, user)
  await db
    .prepare(
      `UPDATE notifications SET read_at = ?
       WHERE (${admin ? "recipient_sub = ? OR recipient_sub = 'admins'" : 'recipient_sub = ?'}) AND read_at IS NULL`,
    )
    .bind(now(), sub)
    .run()
  return c.json({ ok: true })
})

// POST / - create a notification and notify all admins (admin-only).
notifications.post('/', async (c) => {
  const db = c.get('db')
  if (!isAdminUser(c.env, c.get('user')) && !isMasterAdmin(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden' }, 403)
  }
  let body: { type?: string; title?: string; body?: string; link?: string; recipientSub?: string; recipientRole?: string }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid_json' }, 400)
  }
  if (!body.type || !body.title) {
    return c.json({ error: 'type and title are required' }, 400)
  }

  if (body.recipientSub) {
    // Notify a specific admin by sub/email.
    const id = await createNotification(db, {
      recipientSub: body.recipientSub,
      recipientRole: body.recipientRole ?? 'admin',
      type: body.type,
      title: body.title,
      body: body.body,
      link: body.link,
    })
    return c.json({ ok: true, created: id ? [id] : [] })
  }

  // Notify all admins.
  await notifyAllAdmins(db, c.env, {
    type: body.type,
    title: body.title,
    body: body.body,
    link: body.link,
  })
  return c.json({ ok: true })
})

// DELETE /:id - delete a notification.
notifications.delete('/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const id = c.req.param('id')
  const sub = user.sub ?? user.email ?? ''
  await db
    .prepare(`DELETE FROM notifications WHERE id = ? AND recipient_sub = ?`)
    .bind(id, sub)
    .run()
  return c.json({ ok: true })
})