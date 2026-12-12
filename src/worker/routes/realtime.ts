import { Hono, type Context } from 'hono'
import { privateJson } from '../auth'
import { currentUser } from '../auth'
import { requireRegisteredMember } from '../access'
import { requireDb } from '../db'
import { visitorId } from '../visitor'
import type { AppContext } from '../env'
import { createRealtimeTicket, publishRealtime } from '../freebuff-realtime-server'

export const realtime = new Hono<AppContext>()

realtime.use('*', requireRegisteredMember)

realtime.use('*', requireDb)

/** POST (and GET) /api/realtime/ticket - create a realtime ticket for a room
 *  Body (POST): { room } — Query param (GET): room (optional, defaults to 'default')
 *  Returns: ticket, expiresAt, websocketUrl
 *  Requires DB: yes (for visitorId fallback)
 *  Both verbs answer because the browser helper POSTs the room while older
 *  callers and manual checks use the query string.
 */
const createTicket = async (c: Context<AppContext>) => {
  // No live-update service on this host (the Hostinger copy and the local
  // preview have no REALTIME binding). Answer 503 once, quietly: the browser
  // helper stops retrying on 401/403 only, so a plain 500 looped forever.
  // The site works without live updates; the schedule still loads.
  if (!c.env.REALTIME) {
    return c.json({ error: 'realtime_unavailable' }, 503, { 'Cache-Control': 'private, no-store' })
  }
  const body = c.req.method === 'POST'
    ? await c.req.json().catch(() => ({}))
    : undefined
  const room = (typeof body?.room === 'string' ? body.room : undefined) ?? c.req.query('room') ?? 'default'
  const user = await currentUser(c.env, c.req.raw)
  // The dispatcher needs a concrete origin, so a client that sends no Origin
  // header still gets a ticket for this Worker rather than an undefined one.
  const origin = c.req.header('origin') ?? c.env.APP_ORIGIN ?? new URL(c.req.url).origin

  try {
    const ticket = await createRealtimeTicket(c.env, {
      room,
      userId: user?.sub ?? visitorId(c),
      origin,
      publish: false,
      presence: true,
    })
    return c.json(ticket, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error: any) {
    console.error('[realtime] ticket error:', error)
    return c.json({ error: 'Could not get realtime ticket.' }, 500)
  }
}

realtime.post('/ticket', createTicket)
realtime.get('/ticket', createTicket)

/** POST /api/realtime/publish - publish an event to a room
 *  Body: { room, event, data }
 *  Returns: ok: true
 *  Requires DB: yes (enforced by requireDb middleware)
 *  Note: The ticket system already authorizes room membership when the
 *  WebSocket connection is established. This endpoint is intended for
 *  server-side use or trusted clients with valid realtime tickets.
 */
realtime.post('/publish', async (c) => {
  const body = await c.req.json()
  const { room, event, data } = body

  if (!room || !event) {
    return c.json({ error: 'room and event are required' }, 400)
  }

  try {
    await publishRealtime(c.env, { room, event, data })
    return privateJson(c, { ok: true })
  } catch (error: any) {
    console.error('[realtime] publish failed', error)
    return c.json({ error: error.message || 'Failed to publish' }, 500)
  }
})