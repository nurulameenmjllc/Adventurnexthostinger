import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import type { Env } from './env'
import { app } from './index'
import { SECURITY_HEADERS, securityHeaders, withSecurityHeaders } from './security-headers'

const env = {} as Env

function expectSecurityHeaders(response: Response): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(response.headers.get(name)).toBe(value)
  }
}

describe('security headers', () => {
  it('adds every header to API responses', async () => {
    const response = await app.request('/api/health', {}, env)
    expect(response.status).toBe(200)
    expectSecurityHeaders(response)
  })

  it('adds every header to public routes and failed API requests', async () => {
    const robots = await app.request('/robots.txt', {}, env)
    expect(robots.status).toBe(200)
    expectSecurityHeaders(robots)

    const failed = await app.request('/api/does-not-exist', {}, env)
    expect(failed.status).toBe(503)
    expectSecurityHeaders(failed)
  })

  it('adds every header to bare and already-read responses', async () => {
    expectSecurityHeaders(withSecurityHeaders(new Response('ok')))
  })

  it('uses a CSP without unsafe-inline scripts or frames', async () => {
    const response = await app.request('/api/health', {}, env)
    const csp = response.headers.get('content-security-policy') ?? ''

    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self' https://www.googletagmanager.com")
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/)
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
  })

  it('keeps a stricter CSP from a route, such as an SVG image', async () => {
    const narrow = "default-src 'none'; style-src 'unsafe-inline'; img-src data:"
    const testApp = new Hono()
    testApp.use('*', securityHeaders)
    testApp.get('/image', () => new Response('<svg />', { headers: { 'Content-Security-Policy': narrow } }))

    const response = await testApp.request('/image')
    expect(response.headers.get('content-security-policy')).toBe(narrow)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('strict-transport-security')).toBe(SECURITY_HEADERS['Strict-Transport-Security'])
  })
})
