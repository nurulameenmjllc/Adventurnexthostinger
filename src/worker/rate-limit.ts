import type { Context, MiddlewareHandler } from 'hono'

import { createKeyedRateLimit, type KeyedRateLimit } from './abuse'
import type { AppContext } from './env'

/**
 * Per-caller limits for the API and the sign-in routes.
 *
 * These are in-memory counters per server process or Worker isolate, matching
 * the existing public window in routes/public.ts. They stop one caller from
 * hammering D1, sending mail, or trying passwords without limit.
 */
export const RATE_LIMIT_RULES = {
  /** Every /api/* response, all methods. */
  api: { limit: 300, windowMs: 60_000 },
  /** Every /auth/* route, before any sign-in work. */
  auth: { limit: 30, windowMs: 60_000 },
  signin: { limit: 10, windowMs: 5 * 60_000 },
  register: { limit: 5, windowMs: 10 * 60_000 },
  forgotPassword: { limit: 3, windowMs: 15 * 60_000 },
  resetPassword: { limit: 10, windowMs: 15 * 60_000 },
} as const

export const apiLimiter = createKeyedRateLimit(RATE_LIMIT_RULES.api.limit, RATE_LIMIT_RULES.api.windowMs)
export const freebuffAuthLimiter = createKeyedRateLimit(
  RATE_LIMIT_RULES.auth.limit,
  RATE_LIMIT_RULES.auth.windowMs,
)

export function createRuleLimiter(rule: { limit: number; windowMs: number }): KeyedRateLimit {
  return createKeyedRateLimit(rule.limit, rule.windowMs)
}

/**
 * The client address used for the bucket. Cloudflare sets cf-connecting-ip;
 * a Node proxy sets x-forwarded-for or x-real-ip. Requests with none of them
 * share the "unknown" bucket.
 */
export function callerKey(request: Request): string {
  const direct = request.headers.get('cf-connecting-ip')?.trim()
  if (direct) return direct
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (forwarded) return forwarded
  const real = request.headers.get('x-real-ip')?.trim()
  if (real) return real
  return 'unknown'
}

const TOO_MANY_MESSAGE = 'Too many requests right now. Please try again later.'

function tooManyBody(retryAfterSeconds: number): { body: string; headers: Record<string, string> } {
  return {
    body: JSON.stringify({ error: 'too_many_requests', message: TOO_MANY_MESSAGE }),
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'retry-after': String(retryAfterSeconds),
    },
  }
}

/** Hono middleware: refuse the request with 429 and Retry-After when over the limit. */
export function rateLimit(limiter: KeyedRateLimit): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const result = limiter.hit(callerKey(c.req.raw))
    if (!result.allowed) {
      c.header('Retry-After', String(result.retryAfterSeconds))
      return c.json({ error: 'too_many_requests', message: TOO_MANY_MESSAGE }, 429)
    }
    await next()
  }
}

/** Plain response check for routes handled outside Hono, such as Freebuff auth. */
export function rateLimitRequest(request: Request, limiter: KeyedRateLimit): Response | null {
  const result = limiter.hit(callerKey(request))
  if (result.allowed) return null
  const refusal = tooManyBody(result.retryAfterSeconds)
  return new Response(refusal.body, { status: 429, headers: refusal.headers })
}

/** Small helper for route handlers that run their own check. */
export function tooManyRequests(c: Context<AppContext>, retryAfterSeconds: number): Response {
  c.header('Retry-After', String(retryAfterSeconds))
  return c.json({ error: 'too_many_requests', message: TOO_MANY_MESSAGE }, 429)
}
