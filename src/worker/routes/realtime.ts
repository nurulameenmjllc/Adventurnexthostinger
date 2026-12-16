import { Hono, type Context } from 'hono'
import { currentUser } from '../auth'
import { requireRegisteredMember } from '../access'
import { requireDb } from '../db'
import { visitorId } from '../visitor'
import type { AppContext } from '../env'
import { createRealtimeTicket } from '../freebuff-realtime-server'

export const realtime = new Hono<AppContext>()

realtime.use('*', requireRegisteredMember)

realtime.use('*', requireDb)

/** POST (and GET) /api/realtime/ticket - create a realtime ticket for a room
 *  Body (POST): { room } — Query param (GET): room (optional, defaults to 'default')
 *  Returns: ticket, expiresAt, websocketUrl
 *  Requires DB: yes (for visitorId fallback)
 *  Both verbs answer because the browser helper POSTs the room while older
 *  callers and manual checks use the query string.
 *
 *  Node hosts (Hostinger) have no Durable Object and no inbound WebSockets.
 *  There the ticket answers { transport:"poll", pollUrl } and the browser
 *  helper polls GET /api/realtime/poll?room=&since= instead. The poll waits
 *  in the same process (see shared/realtime.ts), so a carpool change reaches
 *  other open pages in about a second.
 */
const createTicket = async (c: Context<AppContext>) => {
  const body = c.req.method === 'POST'
    ? await c.req.json().catch(() => ({}))
    : undefined
  const room = (typeof body?.room === 'string' ? body.room : undefined) ?? c.req.query('room') ?? 'default'
  if (c.env.REALTIME_HUB && !c.env.REALTIME) {
    const seq = c.env.REALTIME_HUB.seq(room)
    return c.json(
      { transport: 'poll', room, seq, pollUrl: '/api/realtime/poll' },
      200,
      { 'Cache-Control': 'private, no-store' },
    )
  }
  // No live-update service on this host at all. Answer 503 once, quietly: the
  // browser helper stops retrying on 401/403/503, so a plain 500 looped.
  if (!c.env.REALTIME) {
    return c.json({ error: 'realtime_unavailable' }, 503, { 'Cache-Control': 'private, no-store' })
  }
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

/** GET /api/realtime/poll?room=trip%3A123&since=4&wait=25000
 *  Long poll for Node hosts. Holds the request open until a message for the
 *  room is published or the wait ends (25s default, 55s max — under the
 *  Hostinger 120s limit). Returns { room, seq, messages }.
 *  Registered members only (router gate above). publishing stays server-side.
 */
realtime.get('/poll', async (c: Context<AppContext>) => {
  if (!c.env.REALTIME_HUB) {
    return c.json({ error: 'realtime_unavailable' }, 503, { 'Cache-Control': 'private, no-store' })
  }
  const room = c.req.query('room') ?? 'default'
  const since = Math.max(0, Math.floor(Number(c.req.query('since') ?? 0) || 0))
  const waitRaw = Number(c.req.query('wait') ?? 25000)
  const wait = Number.isFinite(waitRaw) ? Math.min(55_000, Math.max(0, waitRaw)) : 25_000
  const result = await c.env.REALTIME_HUB.subscribe(room, since, wait, c.req.raw.signal)
  return c.json({ room, seq: result.seq, messages: result.messages }, 200, { 'Cache-Control': 'private, no-store' })
})
