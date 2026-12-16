import { createFreebuffAuth } from '@freebuff/auth'
import type { FreebuffAuth, FreebuffUser } from '@freebuff/auth'
import type { Context, MiddlewareHandler } from 'hono'

import { isAllowedOriginRequest } from './cors'
import type { AppContext, Env } from './env'
import { localAuthEnabled, userFromSessionRequest } from './local-auth'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

// One development identity, honoured only on a local request when no client ID
// is configured. It lets the template run before auth is provisioned, and a
// deployed site never gets it (see authMode).
export const DEV_USER: FreebuffUser = {
  sub: 'dev-user',
  name: 'Alex Rivera',
  email: 'alex@adventurnext.club',
  email_verified: true,
}

/** True when an absolute address is this computer: localhost, 127.0.0.1 or [::1]. */
function isLocalAddress(address: string): boolean {
  try {
    return LOOPBACK.has(new URL(address).hostname)
  } catch {
    // An address that cannot be read is not a local one.
    return false
  }
}

/** Headers a reverse proxy adds. They mean the host header is not the visitor's. */
const PROXY_HEADERS = ['x-forwarded-host', 'x-forwarded-for', 'x-real-ip', 'forwarded']

/**
 * The development user is for this computer only: a local request that did not
 * come through a proxy, with a local or unset app origin. A public host sets
 * APP_ORIGIN and refuses it through DEV_SIGN_IN (docs/hosting.md).
 */
function devUserAllowed(env: Env, request: Request): boolean {
  if (env.DEV_SIGN_IN === 'off') return false
  if (!isLocalAddress(request.url)) return false
  if (PROXY_HEADERS.some((name) => request.headers.has(name))) return false
  return !env.APP_ORIGIN || isLocalAddress(env.APP_ORIGIN)
}

export function authMode(env: Env, request: Request): 'freebuff' | 'development' | 'local' | 'off' {
  // The Hostinger copy signs members in with its own email and password
  // accounts. This switch is off everywhere else, including the live site.
  if (localAuthEnabled(env)) return 'local'
  if (env.FREEBUFF_CLIENT_ID) return 'freebuff'
  return devUserAllowed(env, request) ? 'development' : 'off'
}

let cached: { key: string; auth: FreebuffAuth } | undefined

/** One auth instance per isolate; recreated only if the config changes. */
export function getAuth(env: Env, request: Request): FreebuffAuth | null {
  if (localAuthEnabled(env)) return null
  if (!env.FREEBUFF_CLIENT_ID) return null
  const baseUrl = env.APP_ORIGIN ?? new URL(request.url).origin
  const key = `${env.FREEBUFF_CLIENT_ID}|${env.FREEBUFF_ISSUER ?? ''}|${baseUrl}`
  if (cached?.key !== key) {
    cached = {
      key,
      auth: createFreebuffAuth({
        clientId: env.FREEBUFF_CLIENT_ID,
        issuer: env.FREEBUFF_ISSUER || undefined,
        baseUrl,
        allowInsecureLocalhost: new URL(baseUrl).protocol === 'http:' && LOOPBACK.has(new URL(baseUrl).hostname),
      }),
    }
  }
  return cached.auth
}

interface SessionState {
  user: FreebuffUser | null
  /** Set-Cookie values produced while refreshing or ending the session. */
  cookies: string[]
  pending?: Promise<FreebuffUser | null>
}

const sessions = new WeakMap<Request, SessionState>()

/**
 * The session lookup for this request, run once and never rejected. The SDK's
 * `wrap` keeps its own rejected promise and re-awaits it after the handler, so
 * a stale cookie could still turn an intended 401 into a 500; authenticating
 * here, with the failure caught, keeps every caller on the same answer.
 */
export async function currentUser(env: Env, request: Request): Promise<FreebuffUser | null> {
  if (localAuthEnabled(env)) {
    try {
      return await userFromSessionRequest(env, request)
    } catch {
      return null
    }
  }
  const auth = getAuth(env, request)
  if (!auth) return authMode(env, request) === 'development' ? DEV_USER : null
  let state = sessions.get(request)
  if (!state) {
    state = { user: null, cookies: [] }
    sessions.set(request, state)
  }
  const current = state
  current.pending ??= (async () => {
    try {
      const session = await auth.authenticate(request)
      current.user = session.user
      current.cookies = session.cookies
      return session.user
    } catch {
      // An expired, malformed or foreign cookie is simply not a session. The
      // caller answers 401 and the client can sign in again.
      return null
    }
  })()
  return current.pending
}

/** Session cookies refreshed while answering this request, if any. */
export function sessionCookiesFor(request: Request): string[] {
  return sessions.get(request)?.cookies ?? []
}

/** Attach refreshed session cookies, keeping the response uncacheable. */
export function withSessionCookies(response: Response, cookies: string[]): Response {
  if (!cookies.length || response.status === 101) return response
  const headers = new Headers(response.headers)
  for (const cookie of cookies) headers.append('Set-Cookie', cookie)
  headers.set('Cache-Control', 'private, no-store')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export function appOrigin(env: Env, request: Request): string {
  return env.APP_ORIGIN ?? new URL(request.url).origin
}

/** Requires a signed-in user and, for mutations, a same-origin request. */
export const requireUser: MiddlewareHandler<AppContext> = async (c, next) => {
  const request = c.req.raw
  if (request.method !== 'GET' && request.method !== 'HEAD' && !isAllowedOriginRequest(request, c.env)) {
    return c.json({ error: 'Cross-origin request refused.' }, 403)
  }
  const user = await currentUser(c.env, request)
  if (!user) return c.json({ error: 'Sign in required.' }, 401)
  c.set('user', user)
  await next()
}

export function privateJson<T>(c: Context<AppContext>, body: T, status = 200) {
  c.header('Cache-Control', 'private, no-store')
  return c.json(body as never, status as never)
}
