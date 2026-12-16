// Shared member sign-in for the scripts that read member data.
//
// The site is members-only: every page and every /api/public/* read now
// needs a signed-in member whose registration is finished. A script that
// just fetches the old public addresses gets 401 / a redirect to sign-in.
//
// Which sign-in a target accepts decides how a script signs in:
//
//   - Local preview and Hostinger copy (email + password sign-in is on):
//     set MEMBER_EMAIL and MEMBER_PASSWORD. This helper posts to
//     /auth/local/signin and keeps the session cookie. The account must
//     be a finished member (registration_complete = 1), or the gate
//     refuses the reads this helper is for.
//   - Live site (https://www.adventurnext.com, Freebuff browser sign-in):
//     there is no password a script can POST, and MEMBER_EMAIL +
//     MEMBER_PASSWORD are rejected there. A headless script cannot
//     complete the browser sign-in, so save the session cookie once from
//     your own browser and pass it:
//       MEMBER_COOKIE="name=value; name2=value2"
//     Sign in at the live site in your browser, copy the Cookie header
//     from any signed-in request in your browser network tools. It
//     expires when the session ends; save a fresh one. Scripts that
//     target the live site call requireMemberCookie() first, so they
//     fail at once with that message instead of spending a sign-in
//     attempt on a target that cannot accept it.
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

// The live site signs members in through the browser (Freebuff); there is
// no password a script can POST to it, so email + password cannot work
// against this origin. Keep this string in one place only.
const LIVE_ORIGIN = 'https://www.adventurnext.com'

const email = process.env.MEMBER_EMAIL?.trim()
const password = process.env.MEMBER_PASSWORD
const cookieEnv = process.env.MEMBER_COOKIE?.trim()

// One sign-in per process. Resolves to a Cookie header value, or '' when
// no sign-in is set (callers then answer exactly as a signed-out visitor
// would, which is the honest failure to report).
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
 *
 * Against the live origin this never tries the email path: it sends only
 * MEMBER_COOKIE (or nothing, so the caller sees the honest 401). Call
 * requireMemberCookie() first to fail early with a clear message instead.
 */
export function memberFetch(url, init = {}) {
  const base = new URL(url).origin
  const live = base === LIVE_ORIGIN
  cookiePromise ??= cookieEnv
    ? Promise.resolve(cookieEnv)
    : live
      ? Promise.resolve('')
      : signInCookie(base)
  return cookiePromise.then(async (cookie) => {
    const headers = new Headers(init.headers ?? {})
    if (cookie && !headers.has('cookie')) headers.set('cookie', cookie)
    const res = await fetch(url, { ...init, headers, redirect: 'manual' })
    if (res.status !== 401 || live || (!email || !password)) return res
    cookiePromise = null
    const fresh = await signInCookie(base)
    cookiePromise = Promise.resolve(fresh)
    const retryHeaders = new Headers(init.headers ?? {})
    if (fresh) retryHeaders.set('cookie', fresh)
    return fetch(url, { ...init, headers: retryHeaders, redirect: 'manual' })
  })
}

/**
 * Fails early when a script targets the live site without MEMBER_COOKIE.
 * email + password is not a fallback there (see above), so accepting it
 * only wastes a sign-in attempt and hides the real problem. A no-op for
 * any other target, where email sign-in works.
 */
export function requireMemberCookie(base) {
  const origin = new URL(base).origin
  if (origin !== LIVE_ORIGIN || cookieEnv) return
  throw new Error(
    `This script targets the live site (${origin}), which has no password sign-in a script can use. ` +
    'MEMBER_EMAIL + MEMBER_PASSWORD will be rejected there. ' +
    'Set MEMBER_COOKIE to a saved signed-in browser session cookie instead. ' +
    'Sign in at https://www.adventurnext.com in your browser, copy the Cookie header from any signed-in request in your browser network tools, and pass it as MEMBER_COOKIE="name=value; name2=value2". ' +
    'A finished member session is required or the reads get 401. See scripts/member-session.mjs.',
  )
}
