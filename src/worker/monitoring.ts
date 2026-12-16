import { redactObject, redactText } from './audit'
import type { Env } from './env'

/**
 * Error reporting through Sentry's public DSN, using plain fetch.
 *
 * The Sentry Workers SDK needs the `nodejs_compat` runtime flag, and this
 * project's deploy manifest has no way to set flags — so we speak the (stable,
 * documented) store protocol directly instead of risking a broken worker.
 *
 * With no SENTRY_DSN configured every call here is a no-op, so the app behaves
 * exactly as it did before monitoring existed.
 */

/** The DSN's key is public by design; it is not a secret, the endpoint is. */
function storeTarget(env: Env): { url: string; key: string } | null {
  const raw = env.SENTRY_DSN?.trim()
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    const projectId = parsed.pathname.replace(/^\/+/, '')
    if (!parsed.username || !projectId) return null
    return { url: `${parsed.protocol}//${parsed.host}/api/${projectId}/store/`, key: parsed.username }
  } catch {
    return null
  }
}

export interface ErrorReport {
  message: string
  stack?: string | null
  level?: 'error' | 'warning' | 'fatal'
  tags?: Record<string, string>
  extra?: Record<string, unknown>
  request?: { url?: string; method?: string }
}

/**
 * Fire-and-forget: monitoring must never delay or fail a response. Returns
 * whether a report was actually sent, which is what the tests assert on.
 */
export async function reportError(env: Env, report: ErrorReport): Promise<boolean> {
  const target = storeTarget(env)
  if (!target) return false
  const event = {
    event_id: crypto.randomUUID().replace(/-/g, ''),
    timestamp: new Date().toISOString(),
    platform: 'javascript',
    level: report.level ?? 'error',
    logger: 'worker',
    message: redactText(report.message).slice(0, 1000),
    ...(report.tags ? { tags: report.tags } : {}),
    extra: {
      ...(report.extra ? redactObject(report.extra) : {}),
      ...(report.stack ? { stack: redactText(report.stack).slice(0, 8000) } : {}),
    },
    ...(report.request?.url
      ? { request: { url: redactText(report.request.url).slice(0, 800), method: report.request.method ?? 'GET' } }
      : {}),
  }
  try {
    await fetch(target.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${target.key}, sentry_client=adventur-next`,
      },
      body: JSON.stringify(event),
    })
    return true
  } catch (error) {
    // Reporting failures are logged, never rethrown: that would loop.
    console.error('[monitoring] could not send the error report', error)
    return false
  }
}

/**
 * Which deployment a request belongs to, from its hostname.
 *
 * Preview and production share one Sentry project, so the tag is what separates
 * a preview crash from a real one. Sites previews are `site-<id>.freebuff.page`;
 * production is the custom subdomain.
 */
export function environmentFromHost(host: string | null | undefined): 'production' | 'preview' | 'development' | 'unknown' {
  const name = (host ?? '').trim().toLowerCase().replace(/:\d+$/, '')
  if (!name) return 'unknown'
  if (name === 'localhost' || name === '127.0.0.1' || name === '[::1]' || name === '::1') return 'development'
  if (name.startsWith('site-')) return 'preview'
  return 'production'
}

/** The environment of a request, ready for a Sentry tag. */
export function environmentFor(request: Request): string {
  try {
    return environmentFromHost(new URL(request.url).hostname)
  } catch {
    return 'unknown'
  }
}

/**
 * One structured line per server error, so `wrangler tail` / Workers Logs show a
 * queryable record instead of a bare Error dump. Kept separate from `reportError`
 * because this is the part that works with no DSN configured.
 */
export interface ServerErrorLog {
  message: string
  stack?: string | null
  method: string
  path: string
  status: number
  environment: string
  commit: string
  requestId?: string | null
  extra?: Record<string, unknown>
}

export function logServerError(log: ServerErrorLog): void {
  try {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'server_error',
        time: new Date().toISOString(),
        message: redactText(log.message).slice(0, 1000),
        stack: log.stack ? redactText(log.stack).slice(0, 4000) : null,
        method: log.method,
        path: log.path,
        status: log.status,
        environment: log.environment,
        commit: log.commit,
        requestId: log.requestId ?? null,
        ...(log.extra ? { extra: redactObject(log.extra) } : {}),
      }),
    )
  } catch {
    // Logging must never be the reason a request path throws again.
    console.error(`[error] ${log.message}`)
  }
}

/** Turn anything thrown into a message/stack pair. */
export function describeError(error: unknown): { message: string; stack: string | null } {
  if (error instanceof Error) return { message: error.message || error.name, stack: error.stack ?? null }
  if (typeof error === 'string') return { message: error, stack: null }
  try {
    return { message: JSON.stringify(error).slice(0, 500), stack: null }
  } catch {
    return { message: String(error), stack: null }
  }
}
