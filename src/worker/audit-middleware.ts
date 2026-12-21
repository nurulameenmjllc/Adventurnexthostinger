import type { MiddlewareHandler } from 'hono'

import { recordAudit, requestAuditMeta } from './audit'
import type { AppContext } from './env'

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Telemetry endpoints are high-volume public writes with their own monitoring
 * and limits. They stay out of the business audit trail.
 */
const IGNORED_PATHS = new Set(['/api/client-errors', '/api/signin-analytics', '/api/homepage-funnel'])

function outcomeFor(status: number): string {
  if (status === 429) return 'rate_limited'
  if (status === 401) return 'unauthenticated'
  if (status === 403) return 'forbidden'
  if (status >= 500) return 'error'
  if (status >= 400) return 'rejected'
  return 'success'
}

/**
 * Audit every mutating API call and every refused or failed API call.
 * Mount it before the rate limiter so a 429 is recorded too.
 *
 * It logs the method, path, status, actor and request metadata. It never reads
 * or stores the request body, cookies, or query string.
 */
export function auditApiRequests(): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    await next()
    const path = c.req.path
    if (IGNORED_PATHS.has(path)) return
    const method = c.req.method.toUpperCase()
    const status = c.res.status
    const mutation = MUTATING_METHODS.has(method)
    const securityEvent = status === 401 || status === 403 || status === 429 || status >= 500
    if (!mutation && !securityEvent) return

    let db: D1Database | undefined
    try {
      db = c.env?.DB ?? c.get('db')
    } catch {
      db = c.env?.DB
    }
    if (!db) return

    let actor: { sub?: string | null; email?: string | null } | null = null
    try {
      actor = (c.get('user') as { sub?: string | null; email?: string | null } | undefined) ?? null
    } catch {
      actor = null
    }

    const meta = requestAuditMeta(c.req.raw)
    const outcome = outcomeFor(status)
    await recordAudit(db, {
      actor,
      action: mutation ? 'api.request' : 'api.security_event',
      targetType: 'api',
      targetId: meta.path,
      details: { method, path: meta.path, status, outcome },
      ...meta,
      status,
      outcome,
    })
  }
}
