import type { MiddlewareHandler } from 'hono'

import type { AppContext } from './env'

/**
 * Content Security Policy for the app shell and API responses.
 *
 * The shell has no inline scripts: the theme boot and GA4 setup live in
 * /theme-init.js and /ga-init.js. Inline style attributes are still needed by
 * React components, so style-src keeps 'unsafe-inline'. Images can come from
 * member posts and RSS articles on other HTTPS hosts. The three iframe sources
 * are the Social embeds and the Wikiloc map on trail pages.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' blob: https:",
  "connect-src 'self' https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  'frame-src https://www.instagram.com https://www.youtube-nocookie.com https://www.youtube.com https://www.wikiloc.com',
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export const SECURITY_HEADERS = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-XSS-Protection': '0',
} as const

/** Add every missing security header. A route-specific value is kept. */
export function applySecurityHeaders(headers: Headers): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value)
  }
}

/** Copy the response only when its headers cannot be changed in place. */
export function withSecurityHeaders(response: Response): Response {
  try {
    applySecurityHeaders(response.headers)
    return response
  } catch {
    const headers = new Headers(response.headers)
    applySecurityHeaders(headers)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}

/** Middleware for every Hono route, including not-found and error responses. */
export const securityHeaders: MiddlewareHandler<AppContext> = async (c, next) => {
  await next()
  c.res = withSecurityHeaders(c.res)
}
