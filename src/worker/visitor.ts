import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'

import type { AppContext } from './env'

export const VISITOR_COOKIE = 'an_visitor'

/** Only a value this module wrote is reused: anything else is a fresh visitor. */
const VISITOR_ID = /^anon_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The identity of a reader who is not signed in. Presence and room membership
 * key on it, so one shared placeholder would collapse every visitor into a
 * single participant. The cookie keeps one browser's id stable across the ticket
 * refreshes a long-lived connection needs; a visitor who refuses cookies simply
 * gets a fresh id per ticket, which is no worse than having none.
 */
export function visitorId(c: Context<AppContext>): string {
  const existing = getCookie(c, VISITOR_COOKIE)
  if (existing && VISITOR_ID.test(existing)) return existing
  const created = `anon_${crypto.randomUUID()}`
  setCookie(c, VISITOR_COOKIE, created, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    maxAge: 60 * 60 * 24 * 30,
  })
  return created
}
