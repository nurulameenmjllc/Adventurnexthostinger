import type { MiddlewareHandler } from 'hono'

import type { AppContext, Env } from './env'

/**
 * Strict CORS for the browser clients that are allowed to call this site.
 *
 * Only exact origins from APP_ORIGIN and CORS_ALLOWED_ORIGINS are allowed, plus
 * the request's own origin when APP_ORIGIN is not set. A wildcard is never sent,
 * and credentials (cookies) are enabled only for an allowed origin.
 */
export const CORS_ALLOW_METHODS = 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS'
export const CORS_ALLOW_HEADERS = 'Content-Type, Authorization, Accept, X-Requested-With'
export const CORS_EXPOSE_HEADERS = 'Retry-After, Content-Disposition'
export const CORS_MAX_AGE_SECONDS = '600'

/** Parse a configured or request origin. Invalid values and paths are rejected. */
export function normalizeOrigin(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value || value === 'null') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password || url.search || url.hash) return null
    if (url.pathname !== '/' && url.pathname !== '') return null
    return url.origin
  } catch {
    return null
  }
}

/**
 * The origins of the host that actually served this request.
 *
 * A browser only sends an Origin header, and a request to the same host is
 * same-origin by definition. Behind a TLS-terminating reverse proxy (Hostinger
 * LiteSpeed) the Node server sees plain HTTP on the socket, so the scheme is
 * taken as both https and http for the Host the browser addressed, and the
 * proxy's X-Forwarded-Host is read too. A browser cannot set either header on
 * a cross-origin request, so this adds no permission for other sites.
 */
function requestOwnOrigins(request: Request): string[] {
  const origins: string[] = []
  const add = (value: string | undefined) => {
    const host = value?.split(',')[0]?.trim()
    if (!host) return
    for (const scheme of ['https', 'http']) {
      const origin = normalizeOrigin(`${scheme}://${host}`)
      if (origin && !origins.includes(origin)) origins.push(origin)
    }
  }
  add(request.headers.get('host') ?? undefined)
  add(request.headers.get('x-forwarded-host') ?? undefined)
  if (!request.headers.get('host')) {
    try {
      const own = normalizeOrigin(new URL(request.url).origin)
      if (own && !origins.includes(own)) origins.push(own)
    } catch {
      // An unreadable request URL adds no origin.
    }
  }
  return origins
}

/** The exact origins allowed for this deployment. */
export function corsAllowedOrigins(env: Env, request?: Request): Set<string> {
  const allowed = new Set<string>()
  if (env.APP_ORIGIN?.trim()) {
    const app = normalizeOrigin(env.APP_ORIGIN)
    if (app) allowed.add(app)
  } else if (request) {
    try {
      const own = normalizeOrigin(new URL(request.url).origin)
      if (own) allowed.add(own)
    } catch {
      // An unreadable request URL adds no origin.
    }
  }
  for (const item of (env.CORS_ALLOWED_ORIGINS ?? '').split(',')) {
    const origin = normalizeOrigin(item)
    if (origin) allowed.add(origin)
  }
  if (request) for (const origin of requestOwnOrigins(request)) allowed.add(origin)
  return allowed
}

/** True when the request has an Origin header that this deployment allows. */
export function isAllowedCorsOrigin(request: Request, env: Env): boolean {
  const raw = request.headers.get('origin')?.trim()
  if (!raw || raw === 'null') return false
  const origin = normalizeOrigin(raw)
  return Boolean(origin && corsAllowedOrigins(env, request).has(origin))
}

/**
 * The same-origin guard for browser writes, extended with the explicit CORS
 * allowlist. A request with no Origin header (or Origin: null) still needs
 * Sec-Fetch-Site: same-origin, matching the Freebuff auth helper.
 */
export function isAllowedOriginRequest(request: Request, env: Env): boolean {
  const header = request.headers.get('origin')?.trim()
  if (header && header !== 'null') return isAllowedCorsOrigin(request, env)
  return request.headers.get('sec-fetch-site') === 'same-origin'
}

function appendVary(headers: Headers, value: string): void {
  const current = headers.get('vary')
  if (!current) {
    headers.set('Vary', value)
    return
  }
  const names = current.split(',').map((part) => part.trim().toLowerCase())
  if (!names.includes(value.toLowerCase())) headers.set('Vary', `${current}, ${value}`)
}

/** Add the CORS response headers for an allowed origin. Never adds a wildcard. */
export function applyCorsHeaders(request: Request, env: Env, headers: Headers): void {
  if (!request.headers.get('origin')?.trim()) return
  appendVary(headers, 'Origin')
  if (!isAllowedCorsOrigin(request, env)) return
  const origin = normalizeOrigin(request.headers.get('origin'))
  if (!origin) return
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Credentials', 'true')
  headers.set('Access-Control-Expose-Headers', CORS_EXPOSE_HEADERS)
}

/** Answer a CORS preflight request. Returns null when this is not a preflight. */
export function corsPreflightResponse(request: Request, env: Env): Response | null {
  if (request.method !== 'OPTIONS') return null
  const raw = request.headers.get('origin')?.trim()
  if (!raw) return null
  const headers = new Headers()
  appendVary(headers, 'Origin')
  appendVary(headers, 'Access-Control-Request-Method')
  appendVary(headers, 'Access-Control-Request-Headers')
  if (!isAllowedCorsOrigin(request, env)) {
    headers.set('Content-Type', 'application/json; charset=utf-8')
    return new Response(
      JSON.stringify({ error: 'cors_origin_denied', message: 'This origin is not allowed.' }),
      { status: 403, headers },
    )
  }
  const origin = normalizeOrigin(raw)
  if (!origin) {
    headers.set('Content-Type', 'application/json; charset=utf-8')
    return new Response(
      JSON.stringify({ error: 'cors_origin_denied', message: 'This origin is not allowed.' }),
      { status: 403, headers },
    )
  }
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Credentials', 'true')
  headers.set('Access-Control-Allow-Methods', CORS_ALLOW_METHODS)
  headers.set('Access-Control-Allow-Headers', CORS_ALLOW_HEADERS)
  headers.set('Access-Control-Max-Age', CORS_MAX_AGE_SECONDS)
  return new Response(null, { status: 204, headers })
}

/** Apply CORS headers to an existing response, cloning only when headers are immutable. */
export function withCors(request: Request, env: Env, response: Response): Response {
  if (!request.headers.get('origin')?.trim()) return response
  try {
    applyCorsHeaders(request, env, response.headers)
    return response
  } catch {
    const headers = new Headers(response.headers)
    applyCorsHeaders(request, env, headers)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}

/** Middleware for every Hono route, including errors and not-found responses. */
export const cors: MiddlewareHandler<AppContext> = async (c, next) => {
  const preflight = corsPreflightResponse(c.req.raw, c.env)
  if (preflight) return preflight
  await next()
  c.res = withCors(c.req.raw, c.env, c.res)
}
