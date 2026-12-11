import { Hono } from 'hono'

import { privateJson } from '../auth'
import { currentUser } from '../auth'
import { requireDb } from '../db'
import type { AppContext } from '../env'

export const push = new Hono<AppContext>()

push.use('*', requireDb)

/** POST /api/push/subscribe — store a push subscription for the current user */
push.post('/subscribe', async (c) => {
  const user = await currentUser(c.env, c.req.raw)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)

  const db = c.get('db')
  const body = await c.req.json()
  const { endpoint, p256dh, auth, tripId } = body

  if (!endpoint || !p256dh || !auth) {
    return c.json({ error: 'endpoint, p256dh, and auth are required' }, 400)
  }

  const id = crypto.randomUUID()
  await db
    .prepare(
      `INSERT OR REPLACE INTO push_subscriptions (id, endpoint, p256dh, auth, user_sub, trip_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, endpoint, p256dh, auth, user.sub, tripId ?? null, Date.now())
    .run()

  return privateJson(c, { ok: true, id })
})

/** POST /api/push/unsubscribe — remove a push subscription */
push.post('/unsubscribe', async (c) => {
  const user = await currentUser(c.env, c.req.raw)
  if (!user) return c.json({ error: 'Unauthorized' }, 401)

  const db = c.get('db')
  const body = await c.req.json()
  const { endpoint } = body

  if (!endpoint) {
    return c.json({ error: 'endpoint is required' }, 400)
  }

  await db
    .prepare(`DELETE FROM push_subscriptions WHERE endpoint = ? AND user_sub = ?`)
    .bind(endpoint, user.sub)
    .run()

  return privateJson(c, { ok: true })
})

/** GET /api/push/vapid-public-key — return the VAPID public key for client subscription */
push.get('/vapid-public-key', async (c) => {
  const vapidPublicKey = c.env.VAPID_PUBLIC_KEY
  if (!vapidPublicKey) {
    return c.json({ error: 'VAPID public key not configured' }, 503)
  }
  return c.json({ publicKey: vapidPublicKey })
})