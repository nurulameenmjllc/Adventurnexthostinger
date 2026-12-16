import type { FreebuffUser } from '@freebuff/auth'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppContext, Env } from './env'

/**
 * A plain function, not a vi.fn: Vitest reports an error thrown by a module
 * mock spy as a test failure even when the caller catches it, which would hide
 * the behaviour under test.
 */
const session = vi.hoisted(() => ({
  user: null as FreebuffUser | null,
  throws: false,
}))

vi.mock('@freebuff/auth', () => ({
  createFreebuffAuth: () => ({
    authenticate: async () => {
      if (session.throws) throw new Error('JWT expired')
      return { user: session.user, cookies: [] }
    },
    handle: async () => null,
  }),
  isSameOriginRequest: (request: Request, origin: string) => new URL(request.url).origin === origin,
}))

const { authMode, requireUser, withSessionCookies } = await import('./auth')

const ENV = {
  FREEBUFF_CLIENT_ID: 'client-id',
  FREEBUFF_ISSUER: 'https://issuer.test',
  APP_ORIGIN: 'https://app.test',
} as Env

function app() {
  const hono = new Hono<AppContext>()
  hono.get('/api/me', requireUser, (c) => c.json({ user: c.get('user') }))
  return hono
}

describe('the development user is for this computer only', () => {
  const local = (headers: Record<string, string> = {}) =>
    new Request('http://127.0.0.1:3000/api/me', { headers })

  const allowed: [name: string, env: Partial<Env>][] = [
    ['no app origin', {}],
    ['a local app origin', { APP_ORIGIN: 'http://localhost:3000' }],
  ]

  const refused: [name: string, env: Partial<Env>, headers?: Record<string, string>][] = [
    ['a public app origin', { APP_ORIGIN: 'https://www.adventurnext.com' }],
    ['an app origin that cannot be read', { APP_ORIGIN: 'not an address' }],
    // A proxy that forwards to 127.0.0.1 and rewrites Host makes a visitor look
    // local, so its own headers must say otherwise.
    ['a proxy host header', {}, { 'x-forwarded-host': 'www.adventurnext.com' }],
    ['a proxy client address', {}, { 'x-forwarded-for': '203.0.113.7' }],
    // The Node server sets this when NODE_ENV is production.
    ['a host that turns it off', { DEV_SIGN_IN: 'off' }],
  ]

  for (const [name, env] of allowed) {
    it(`signs in the dev user with ${name}`, () => {
      expect(authMode(env as Env, local())).toBe('development')
    })
  }

  for (const [name, env, headers] of refused) {
    it(`refuses the dev user with ${name}`, () => {
      expect(authMode(env as Env, local(headers))).toBe('off')
    })
  }

  it('refuses the dev user on a public request', () => {
    expect(authMode({} as Env, new Request('https://www.adventurnext.com/api/me'))).toBe('off')
  })

  it('uses the real sign-in when a client id is set', () => {
    expect(authMode({ FREEBUFF_CLIENT_ID: 'id' } as Env, local())).toBe('freebuff')
  })
})

describe('requireUser with the session cookie', () => {
  beforeEach(() => {
    session.user = null
    session.throws = false
  })

  it('answers 401 for an expired or invalid cookie instead of throwing', async () => {
    session.throws = true

    const response = await app().request('/api/me', { headers: { Cookie: 'freebuff_session=stale' } }, ENV)

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Sign in required.' })
  })

  it('answers 401 when no cookie is sent', async () => {
    const response = await app().request('/api/me', {}, ENV)

    expect(response.status).toBe(401)
  })

  it('still returns the signed-in hiker for a valid session', async () => {
    session.user = { sub: 'hiker', name: 'Hiker', email: 'hiker@example.com' }

    const response = await app().request('/api/me', { headers: { Cookie: 'freebuff_session=good' } }, ENV)

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ user: { sub: 'hiker' } })
  })

  it('passes a refreshed session cookie on to the browser', async () => {
    const response = withSessionCookies(
      new Response('{"ok":true}', { status: 401, headers: { 'content-type': 'application/json' } }),
      ['freebuff_session=v1~new~fbrt_next; Path=/; HttpOnly'],
    )

    expect(response.status).toBe(401)
    expect(response.headers.get('set-cookie')).toContain('freebuff_session=v1~new~fbrt_next')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.text()).toBe('{"ok":true}')
  })
})
