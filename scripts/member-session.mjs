// Shared member sign-in for the scripts that read member data.
//
// The site is members-only: every page and every /api/public/* read now
// needs a signed-in member whose registration is finished. A script that
// just fetches the old public addresses gets 401 / a redirect to sign-in.
//
// Two ways to sign in, picked from the environment:
//
//   1. Hostinger copy and local preview (email + password sign-in is on):
//      set MEMBER_EMAIL and MEMBER_PASSWORD. This helper posts to
//      /auth/local/signin and keeps the session cookie. The account must be
//      a finished member (registration_complete = 1), or the gate refuses
//      the reads this helper is for.
//
//   2. Live site (Freebuff sign-in, no password the script can POST):
//      a headless script cannot complete the Freebuff browser sign-in, so
//      save the session cookie once from your own browser and pass it:
//        MEMBER_COOKIE="name=value; name2=value2"
//      (Copy the Cookie header from any signed-in request in your browser's
//      network tools. It expires when the session ends; save a fresh one.)
//
// Usage from a script that runs with node fetch:
//
//   import { memberFetch } from '../member-session.mjs'   // live-migration/
//   import { memberFetch } from './member-session.mjs'    // scripts/
//   const res = await memberFetch(`${BASE}/api/public/trails`)
//   const json = await res.json()
//
// preview/register keep their own transport (the browser / curl), so
// screenshots.mjs and uptime-probe.sh carry the same rule in their own form:
// screenshots signs in through the real form, the probe takes MEMBER_COOKIE.

// Name and value of the session cookie issued by
// POST /auth/local/signin (src/worker/local-auth.ts). The browser helper
// for the live site uses its own cookie names; MEMBER_COOKIE carries
// whatever the signed-in browser sends.
export const SESSION_COOKIE = 'local_session'

const email = process.env.MEMBER_EMAIL?.trim()
const password = process.env.MEMBER_PASSWORD
const cookieEnv = process.env.MEMBER_COOKIE?.trim()

// One sign-in per process. Resolves to a Cookie header value, or '' when
// neither source is set (callers then answer exactly as a signed-out
// visitor would, which is the honest failure to report).
let cookiePromise = null

function cookieHeaderFrom(response) {
  const all = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie') ?? '']
  return all
    .map((line) => line.split(';')[0].trim())
    .filter(Boolean)
    .join('; ')
}

async function signInCookie(base) {
  if (!email || !password) return ''
  const origin = base.replace(/\/$/, '')
  const res = await fetch(`${origin}/auth/local/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email, password, returnTo: '/' }),
    redirect: 'manual',
  })
  if (!res.ok) {
    throw new Error(
      `Member sign-in failed at ${origin} (HTTP ${res.status}). ` +
      'Check MEMBER_EMAIL and MEMBER_PASSWORD, and that the account finished registration.',
    )
  }
  return cookieHeaderFrom(res)
}

/**
 * fetch() with a finished member's session. `url` is absolute.
 * The first call signs in; later calls reuse the cookie. A 401 answer
 * clears the cached cookie once and signs in again, because a session can
 * expire mid-run.
 */
export function memberFetch(url, init = {}) {
  const base = new URL(url).origin
  cookiePromise ??= cookieEnv ? Promise.resolve(cookieEnv) : signInCookie(base)
  return cookiePromise.then(async (cookie) => {
    const headers = new Headers(init.headers ?? {})
    if (cookie && !headers.has('cookie')) headers.set('cookie', cookie)
    const res = await fetch(url, { ...init, headers, redirect: 'manual' })
    if (res.status !== 401 || (!email || !password)) return res
    cookiePromise = null
    const fresh = await signInCookie(base)
    cookiePromise = Promise.resolve(fresh)
    const retryHeaders = new Headers(init.headers ?? {})
    if (fresh) retryHeaders.set('cookie', fresh)
    return fetch(url, { ...init, headers: retryHeaders, redirect: 'manual' })
  })
}

/** True when either sign-in source is set. Scripts use it for a clear message. */
export function hasMemberSignIn() {
  return Boolean(cookieEnv || (email && password))
}
