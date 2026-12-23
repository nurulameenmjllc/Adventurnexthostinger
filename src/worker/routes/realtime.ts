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
 *  room is published or the wait ends (25s default, 25s max). Returns { room, seq, messages }.
 *  Registered members only (router gate above). Publishing stays server-side.
 */
realtime.get('/poll', async (c: Context<AppContext>) => {
  const startedAt = Date.now()
  const reqId = c.req.header('cf-ray') ?? null

  if (!c.env.REALTIME_HUB) {
    console.log(JSON.stringify({ level: 'info', event: 'realtime_poll', status: 503, reason: 'hub_unavailable', duration: Date.now() - startedAt }))
    return c.json({ error: 'realtime_unavailable' }, 503, { 'Cache-Control': 'private, no-store' })
  }

  // Validate and sanitize parameters
  const roomRaw = c.req.query('room')
  const room = (typeof roomRaw === 'string' && roomRaw.trim().length > 0)
    ? roomRaw.trim().slice(0, 200)
    : 'default'

  // Validate room characters: allow alphanumeric, colon, hyphen, underscore, dot, slash
  if (!/^[a-zA-Z0-9:._\-/]+$/.test(room)) {
    console.log(JSON.stringify({ level: 'warn', event: 'realtime_poll', status: 400, reason: 'invalid_room', room, duration: Date.now() - startedAt, reqId }))
    return c.json({ error: 'Invalid room identifier.' }, 400, { 'Cache-Control': 'private, no-store' })
  }

  const sinceRaw = c.req.query('since')
  let since = 0
  if (sinceRaw !== undefined) {
    const parsed = Number(sinceRaw)
    if (!Number.isFinite(parsed) || parsed < 0) {
      console.log(JSON.stringify({ level: 'warn', event: 'realtime_poll', status: 400, reason: 'invalid_cursor', since: sinceRaw, duration: Date.now() - startedAt, reqId }))
      return c.json({ error: 'Invalid cursor value.' }, 400, { 'Cache-Control': 'private, no-store' })
    }
    since = Math.max(0, Math.floor(parsed))
  }

  const waitRaw = c.req.query('wait')
  let wait = 25_000
  if (waitRaw !== undefined) {
    const parsed = Number(waitRaw)
    if (!Number.isFinite(parsed)) {
      console.log(JSON.stringify({ level: 'warn', event: 'realtime_poll', status: 400, reason: 'invalid_wait', wait: waitRaw, duration: Date.now() - startedAt, reqId }))
      return c.json({ error: 'Invalid wait value.' }, 400, { 'Cache-Control': 'private, no-store' })
    }
    wait = Math.min(25_000, Math.max(0, Math.floor(parsed)))
  }

  const signal = c.req.raw.signal

  try {
    const result = await c.env.REALTIME_HUB.subscribe(room, since, wait, signal)
    const duration = Date.now() - startedAt
    console.log(JSON.stringify({ level: 'info', event: 'realtime_poll', status: 200, room, seq: result.seq, messageCount: result.messages.length, duration, reqId }))
    return c.json(
      { room, seq: result.seq, messages: result.messages },
      200,
      { 'Cache-Control': 'private, no-store' },
    )
  } catch (error) {
    const duration = Date.now() - startedAt
    const message = error instanceof Error ? error.message : String(error)
    console.error(JSON.stringify({ level: 'error', event: 'realtime_poll', status: 500, room, reason: 'subscribe_error', error: message, duration, reqId }))
    // Never return 500 for normal polling conditions; return empty result on unexpected error
    return c.json(
      { room, seq: 0, messages: [] },
      200,
      { 'Cache-Control': 'private, no-store' },
    )
  }
})
