import { describe, expect, it } from 'vitest'

import {
  CORS_ALLOW_HEADERS,
  CORS_ALLOW_METHODS,
  CORS_MAX_AGE_SECONDS,
  corsAllowedOrigins,
  corsPreflightResponse,
  isAllowedCorsOrigin,
  isAllowedOriginRequest,
  normalizeOrigin,
} from './cors'
import type { Env } from './env'
import worker, { app } from './index'

const env = (overrides: Partial<Env> = {}) =>
  ({
    APP_ORIGIN: 'https://www.adventurnext.com',
    CORS_ALLOWED_ORIGINS: 'https://app.example.com, https://partner.example.org/',
    ...overrides,
  }) as unknown as Env

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext

const request = (path: string, headers: Record<string, string> = {}) =>
  new Request(`https://www.adventurnext.com${path}`, { headers })

describe('CORS origin configuration', () => {
  it('normalizes exact origins and rejects invalid values', () => {
    expect(normalizeOrigin('https://Example.COM/')).toBe('https://example.com')
    expect(normalizeOrigin('http://localhost:3000')).toBe('http://localhost:3000')
    expect(normalizeOrigin('https://example.com/path')).toBeNull()
    expect(normalizeOrigin('javascript:alert(1)')).toBeNull()
    expect(normalizeOrigin('https://user:pass@example.com')).toBeNull()
    expect(normalizeOrigin('null')).toBeNull()
    expect(normalizeOrigin('not an origin')).toBeNull()
  })

  it('allows only APP_ORIGIN, configured extra origins, and the request own origin when APP_ORIGIN is unset', () => {
    const configured = env()
    expect([...corsAllowedOrigins(configured, request('/api/health'))].sort()).toEqual([
      'https://app.example.com',
      'https://partner.example.org',
      'https://www.adventurnext.com',
    ])
    const own = env({ APP_ORIGIN: '', CORS_ALLOWED_ORIGINS: '' })
    expect([...corsAllowedOrigins(own, request('/api/health'))]).toEqual(['https://www.adventurnext.com'])
  })

  it('allows the host that served the request, even when APP_ORIGIN names another form of the domain', () => {
    // Hostinger's proxy terminates TLS, so Node sees http on the socket while
    // the browser's Origin is https. The Host header is what the browser sent.
    const configured = env({ APP_ORIGIN: 'https://www.adventurnext.com' })
    const apexPost = new Request('http://adventurnext.com/auth/local/signin', {
      method: 'POST',
      headers: { Host: 'adventurnext.com', Origin: 'https://adventurnext.com' },
    })
    expect(isAllowedOriginRequest(apexPost, configured)).toBe(true)
    const wwwPost = new Request('http://www.adventurnext.com/auth/local/signin', {
      method: 'POST',
      headers: { Host: 'www.adventurnext.com', Origin: 'https://www.adventurnext.com' },
    })
    expect(isAllowedOriginRequest(wwwPost, configured)).toBe(true)
    const preflight = new Request('http://adventurnext.com/auth/local/signin', {
      method: 'OPTIONS',
      headers: { Host: 'adventurnext.com', Origin: 'https://adventurnext.com' },
    })
    const response = corsPreflightResponse(preflight, configured)
    expect(response?.status).toBe(204)
    expect(response?.headers.get('access-control-allow-origin')).toBe('https://adventurnext.com')
    // A cross-origin site is still refused, even with the same APP_ORIGIN.
    const evilPost = new Request('http://adventurnext.com/auth/local/signin', {
      method: 'POST',
      headers: { Host: 'adventurnext.com', Origin: 'https://evil.example' },
    })
    expect(isAllowedOriginRequest(evilPost, configured)).toBe(false)
    // The proxy's forwarded host is honoured too.
    const forwarded = new Request('http://127.0.0.1:3000/auth/local/signin', {
      method: 'POST',
      headers: { 'X-Forwarded-Host': 'adventurnext.com', Origin: 'https://adventurnext.com' },
    })
    expect(isAllowedOriginRequest(forwarded, configured)).toBe(true)
  })

  it('accepts an explicit allowed origin and refuses unknown origins', () => {
    const configured = env()
    expect(isAllowedCorsOrigin(new Request('https://api.example/api/x', { headers: { Origin: 'https://app.example.com' } }), configured)).toBe(true)
    expect(isAllowedCorsOrigin(new Request('https://api.example/api/x', { headers: { Origin: 'https://evil.example' } }), configured)).toBe(false)
    expect(isAllowedCorsOrigin(new Request('https://api.example/api/x', { headers: { Origin: 'null' } }), configured)).toBe(false)

    expect(isAllowedOriginRequest(new Request('https://api.example/api/x', { method: 'POST', headers: { Origin: 'https://app.example.com' } }), configured)).toBe(true)
    expect(isAllowedOriginRequest(new Request('https://api.example/api/x', { method: 'POST', headers: { Origin: 'https://evil.example' } }), configured)).toBe(false)
    expect(isAllowedOriginRequest(new Request('https://api.example/api/x', { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin' } }), configured)).toBe(true)
    expect(isAllowedOriginRequest(new Request('https://api.example/api/x', { method: 'POST' }), configured)).toBe(false)
  })
})

describe('CORS response headers', () => {
  it('returns exact origin headers for an allowed origin, never a wildcard', async () => {
    const response = await app.request(
      '/api/health',
      { headers: { Origin: 'https://app.example.com' } },
      env(),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://app.example.com')
    expect(response.headers.get('access-control-allow-origin')).not.toBe('*')
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    expect(response.headers.get('access-control-expose-headers')).toContain('Retry-After')
    expect(response.headers.get('vary')).toContain('Origin')

    const siteOrigin = await app.request(
      '/api/health',
      { headers: { Origin: 'https://www.adventurnext.com' } },
      env(),
    )
    expect(siteOrigin.headers.get('access-control-allow-origin')).toBe('https://www.adventurnext.com')
  })

  it('does not return CORS permission headers for an unknown origin', async () => {
    const response = await app.request(
      '/api/health',
      { headers: { Origin: 'https://evil.example' } },
      env(),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(response.headers.get('access-control-allow-credentials')).toBeNull()
    expect(response.headers.get('vary')).toContain('Origin')
  })

  it('answers an allowed preflight with a fixed method and header list', async () => {
    const response = await app.request(
      '/api/trips',
      {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://app.example.com',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type, authorization',
        },
      },
      env(),
    )
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://app.example.com')
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    expect(response.headers.get('access-control-allow-methods')).toBe(CORS_ALLOW_METHODS)
    expect(response.headers.get('access-control-allow-headers')).toBe(CORS_ALLOW_HEADERS)
    expect(response.headers.get('access-control-max-age')).toBe(CORS_MAX_AGE_SECONDS)
    const vary = response.headers.get('vary') ?? ''
    expect(vary).toContain('Origin')
    expect(vary).toContain('Access-Control-Request-Method')
    expect(vary).toContain('Access-Control-Request-Headers')
  })

  it('refuses a preflight from a disallowed or null origin', async () => {
    for (const origin of ['https://evil.example', 'null']) {
      const response = await app.request(
        '/api/trips',
        { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } },
        env(),
      )
      expect(response.status).toBe(403)
      expect(response.headers.get('access-control-allow-origin')).toBeNull()
      expect(response.headers.get('vary')).toContain('Origin')
      expect(await response.json()).toMatchObject({ error: 'cors_origin_denied' })
    }
  })

  it('handles Freebuff auth preflight in the worker wrapper before auth runs', async () => {
    const preflight = new Request('https://www.adventurnext.com/auth/freebuff/signin', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://app.example.com',
        'Access-Control-Request-Method': 'POST',
      },
    })
    const response = await worker.fetch(preflight, env(), ctx)
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://app.example.com')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('applies CORS headers on a normal worker response', async () => {
    const response = await worker.fetch(
      new Request('https://www.adventurnext.com/api/health', {
        headers: { Origin: 'https://partner.example.org' },
      }),
      env(),
      ctx,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://partner.example.org')
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
  })
})
