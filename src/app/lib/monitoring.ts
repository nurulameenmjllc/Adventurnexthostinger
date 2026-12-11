/**
 * Client-side crash reporting.
 *
 * Errors go to our own /api/client-errors, which the worker forwards to Sentry.
 * That keeps the DSN out of the bundle, needs no CORS setup and keeps working if
 * the third-party host is unreachable at load time.
 *
 * Deliberately quiet: five reports per page load, one per distinct message, and
 * nothing at all while the request is on its way out.
 */

const MAX_PER_PAGE = 5
let sent = 0
const seen = new Set<string>()

function send(message: string, stack: string | null, source: string) {
  if (typeof window === 'undefined' || sent >= MAX_PER_PAGE) return
  const key = `${message}|${source}`
  if (seen.has(key)) return
  seen.add(key)
  sent += 1
  const payload = JSON.stringify({
    message: message.slice(0, 500),
    stack: stack ? stack.slice(0, 8000) : null,
    source,
    url: window.location.href,
  })
  try {
    if (navigator.sendBeacon?.('/api/client-errors', new Blob([payload], { type: 'application/json' }))) return
  } catch {
    // Fall through to fetch: some browsers refuse Blob beacons.
  }
  void fetch('/api/client-errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => {
    /* reporting must never surface its own failures */
  })
}

/** Report an error caught by React, an event handler or a promise. */
export function reportClientError(error: unknown, source = 'unknown') {
  const err = error instanceof Error ? error : new Error(typeof error === 'string' ? error : safeString(error))
  send(err.message || err.name, err.stack ?? null, source)
}

function safeString(value: unknown): string {
  try {
    return JSON.stringify(value)?.slice(0, 500) ?? String(value)
  } catch {
    return String(value)
  }
}

/** Catch everything the framework cannot: script errors and rejected promises. */
export function installErrorReporting() {
  if (typeof window === 'undefined') return
  window.addEventListener('error', (event) => {
    // Resource load failures (images, chunks) arrive without an Error object.
    if (event.error) {
      reportClientError(event.error, 'window.error')
      return
    }
    const target = event.target as HTMLElement | null
    const tag = target?.tagName?.toLowerCase()
    if (tag) send(`Failed to load ${tag}`, null, 'resource')
  })
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event.reason, 'unhandledrejection')
  })
}
