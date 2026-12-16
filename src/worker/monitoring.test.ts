import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Env } from './env'
import { describeError, environmentFor, environmentFromHost, logServerError, reportError } from './monitoring'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('error monitoring', () => {
  it('does nothing at all without a DSN', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    expect(await reportError({} as Env, { message: 'boom' })).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('ignores a malformed DSN instead of throwing', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    expect(await reportError({ SENTRY_DSN: 'not a url' } as Env, { message: 'boom' })).toBe(false)
    expect(await reportError({ SENTRY_DSN: 'https://example.com/no-key' } as Env, { message: 'boom' })).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('posts a store event to the DSN host with the public key', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)
    const env = { SENTRY_DSN: 'https://abc123@o1.ingest.sentry.io/4567' } as Env

    const sent = await reportError(env, {
      message: 'boom',
      stack: 'at handler (/worker.js:1:1)',
      tags: { runtime: 'client' },
      request: { url: 'https://advnext.freebuff.page/api/x', method: 'POST' },
    })

    expect(sent).toBe(true)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('https://o1.ingest.sentry.io/api/4567/store/')
    expect((init as RequestInit).headers).toMatchObject({
      'x-sentry-auth': expect.stringContaining('sentry_key=abc123'),
    })
    const event = JSON.parse((init as RequestInit).body as string)
    expect(event.message).toBe('boom')
    expect(event.platform).toBe('javascript')
    expect(event.tags).toEqual({ runtime: 'client' })
    expect(event.extra.stack).toBe('at handler (/worker.js:1:1)')
    expect(event.request).toEqual({ url: 'https://advnext.freebuff.page/api/x', method: 'POST' })
    expect(event.event_id).toMatch(/^[a-f0-9]{32}$/)
  })

  it('never throws when the report itself fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    const env = { SENTRY_DSN: 'https://abc@o1.ingest.sentry.io/1' } as Env
    expect(await reportError(env, { message: 'boom' })).toBe(false)
  })

  it('tells preview hosts apart from production', () => {
    expect(environmentFromHost('advnext.freebuff.page')).toBe('production')
    expect(environmentFromHost('site-b66701388e324ee8aef620b307369648.freebuff.page')).toBe('preview')
    expect(environmentFromHost('LOCALHOST:5173')).toBe('development')
    expect(environmentFromHost('127.0.0.1:8787')).toBe('development')
    expect(environmentFromHost('')).toBe('unknown')
    expect(environmentFromHost(undefined)).toBe('unknown')
  })

  it('reads the environment from a request URL', () => {
    expect(environmentFor(new Request('https://advnext.freebuff.page/api/client-errors'))).toBe('production')
    expect(environmentFor(new Request('https://site-abc123.freebuff.page/api/client-errors'))).toBe('preview')
  })

  it('writes one parseable JSON line per server error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    logServerError({
      message: 'no such column: p.category',
      stack: 'at /worker.js:1:1',
      method: 'GET',
      path: '/api/community',
      status: 500,
      environment: 'production',
      commit: 'abc123def456',
      requestId: 'ray-1',
      extra: { route: 'community' },
    })

    expect(spy).toHaveBeenCalledTimes(1)
    const line = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>
    expect(line).toMatchObject({
      level: 'error',
      event: 'server_error',
      message: 'no such column: p.category',
      stack: 'at /worker.js:1:1',
      method: 'GET',
      path: '/api/community',
      status: 500,
      environment: 'production',
      commit: 'abc123def456',
      requestId: 'ray-1',
      extra: { route: 'community' },
    })
    expect(typeof line.time).toBe('string')
    spy.mockRestore()
  })

  it('normalises whatever was thrown', () => {
    expect(describeError(new Error('nope'))).toMatchObject({ message: 'nope' })
    expect(describeError('plain')).toEqual({ message: 'plain', stack: null })
    expect(describeError({ a: 1 })).toEqual({ message: '{"a":1}', stack: null })
  })
})
