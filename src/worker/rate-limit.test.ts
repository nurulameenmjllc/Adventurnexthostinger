import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { createKeyedRateLimit } from './abuse'
import type { AppContext, Env } from './env'
import { app } from './index'
import { localAuthRoutes } from './local-auth'
import { callerKey, createRuleLimiter, rateLimit, rateLimitRequest } from './rate-limit'
import { ensureSchema } from './db'
import { sqliteD1 } from './test-d1'

function testApp(limit: number) {
  const hono = new Hono<AppContext>()
  hono.use('*', rateLimit(createKeyedRateLimit(limit, 1_000)))
  hono.get('/api/thing', (c) => c.json({ ok: true }))
  return hono
}

describe('keyed rate limiting', () => {
  it('keeps one bucket per caller and answers 429 with Retry-After', async () => {
    const app = testApp(2)
    const call = (ip: string) =>
      app.request('/api/thing', { headers: { 'cf-connecting-ip': ip } }, {} as Env)

    expect((await call('203.0.113.1')).status).toBe(200)
    expect((await call('203.0.113.1')).status).toBe(200)
    expect((await call('203.0.113.2')).status).toBe(200)

    const refused = await call('203.0.113.1')
    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await refused.json()).toMatchObject({ error: 'too_many_requests' })
  })

  it('reads the client address from proxy headers', () => {
    expect(callerKey(new Request('https://example.test/', { headers: { 'cf-connecting-ip': '203.0.113.9' } }))).toBe('203.0.113.9')
    expect(callerKey(new Request('https://example.test/', { headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' } }))).toBe('203.0.113.10')
    expect(callerKey(new Request('https://example.test/', { headers: { 'x-real-ip': '203.0.113.11' } }))).toBe('203.0.113.11')
    expect(callerKey(new Request('https://example.test/'))).toBe('unknown')
  })

  it('prunes old buckets instead of growing forever', () => {
    const limiter = createKeyedRateLimit(1, 1_000, 2)
    expect(limiter.hit('a', 0).allowed).toBe(true)
    expect(limiter.hit('b', 0).allowed).toBe(true)
    expect(limiter.hit('c', 0).allowed).toBe(true)
    // Bucket 'b' is still tracked; bucket 'a' was the oldest and was dropped,
    // so it starts fresh.
    expect(limiter.hit('b', 1).allowed).toBe(false)
    expect(limiter.hit('a', 1).allowed).toBe(true)
  })

  it('limits a plain Request for routes handled outside Hono', () => {
    const limiter = createKeyedRateLimit(1, 1_000)
    const request = new Request('https://example.test/auth/freebuff/signin', {
      headers: { 'cf-connecting-ip': '203.0.113.20' },
    })
    expect(rateLimitRequest(request, limiter)).toBeNull()
    const refused = rateLimitRequest(request, limiter)
    expect(refused?.status).toBe(429)
    expect(refused?.headers.get('retry-after')).toBeTruthy()
  })

  it('caps every /api/* route per caller', async () => {
    const headers = { 'cf-connecting-ip': '198.51.100.77' }
    for (let i = 0; i < 300; i++) {
      const response = await app.request('/api/health', { headers }, {} as Env)
      expect(response.status).toBe(200)
    }
    const refused = await app.request('/api/health', { headers }, {} as Env)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBeTruthy()

    const other = await app.request('/api/health', { headers: { 'cf-connecting-ip': '198.51.100.78' } }, {} as Env)
    expect(other.status).toBe(200)
  })
})

describe('authentication rate limits', () => {
  it('caps sign-in attempts per caller', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const env = { LOCAL_AUTH: 'on', DB: sqliteD1(db), APP_ORIGIN: 'http://localhost' } as unknown as Env
    const hono = new Hono<AppContext>()
    hono.route('/auth/local', localAuthRoutes)
    const post = (ip = '203.0.113.30') =>
      hono.request(
        '/auth/local/signin',
        {
          method: 'POST',
          headers: { Origin: 'http://localhost', 'content-type': 'application/json', 'cf-connecting-ip': ip },
          body: '{}',
        },
        env,
      )

    for (let i = 0; i < 10; i++) expect((await post()).status).toBe(400)
    const refused = await post()
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBeTruthy()
    expect(await refused.json()).toMatchObject({ error: 'too_many_requests' })
    expect((await post('203.0.113.31')).status).toBe(400)
  })

  it('caps password reset mail requests more tightly', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const env = { LOCAL_AUTH: 'on', DB: sqliteD1(db), APP_ORIGIN: 'http://localhost' } as unknown as Env
    const hono = new Hono<AppContext>()
    hono.route('/auth/local', localAuthRoutes)
    const post = (ip = '203.0.113.40') =>
      hono.request(
        '/auth/local/forgot-password',
        {
          method: 'POST',
          headers: { Origin: 'http://localhost', 'content-type': 'application/json', 'cf-connecting-ip': ip },
          body: JSON.stringify({ email: 'nobody@example.com' }),
        },
        env,
      )

    for (let i = 0; i < 3; i++) expect((await post()).status).toBe(200)
    const refused = await post()
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBeTruthy()
  })

  it('has a limiter for every auth rule', () => {
    const limiter = createRuleLimiter({ limit: 1, windowMs: 60_000 })
    expect(limiter.hit('key').allowed).toBe(true)
    expect(limiter.hit('key').allowed).toBe(false)
  })
})
