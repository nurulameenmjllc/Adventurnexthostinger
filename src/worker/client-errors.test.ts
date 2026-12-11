import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Env } from './env'
import worker from './index'

/**
 * The route is public, so these are the limits that stand between a script and
 * the Sentry quota. Each case drives the real worker entry, not the handler.
 */

const env = () => ({ SENTRY_DSN: 'https://abc123@o1.ingest.sentry.io/4567' }) as unknown as Env

function context() {
  const pending: Promise<unknown>[] = []
  return {
    ctx: {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext,
    settle: () => Promise.all(pending),
  }
}

function post(body: string, host = 'advnext.freebuff.page') {
  return new Request(`https://${host}/api/client-errors`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  })
}

const report = JSON.stringify({ message: 'Boom in the roster', stack: 'at Roster (/app.js:1:1)', source: 'react-boundary' })

/** Captures the Sentry store call instead of reaching the network. */
function stubSentry() {
  const mock = vi.fn(async () => new Response('', { status: 200 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

const storedEvents = (mock: ReturnType<typeof stubSentry>) =>
  mock.mock.calls.map((call) => JSON.parse((call as unknown as [string, RequestInit])[1].body as string))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('POST /api/client-errors', () => {
  it('forwards a report tagged with the production environment', async () => {
    const sentry = stubSentry()
    const { ctx, settle } = context()

    const response = await worker.fetch(post(report), env(), ctx)
    await settle()

    expect(response.status).toBe(204)
    const [event] = storedEvents(sentry)
    expect(event.message).toBe('Boom in the roster')
    expect(event.tags).toEqual({ runtime: 'client', environment: 'production' })
  })

  it('tags a preview host as preview', async () => {
    const sentry = stubSentry()
    const { ctx, settle } = context()

    const response = await worker.fetch(post(report, 'site-b66701388e324ee8aef620b307369648.freebuff.page'), env(), ctx)
    await settle()

    expect(response.status).toBe(204)
    expect(storedEvents(sentry)[0].tags).toEqual({ runtime: 'client', environment: 'preview' })
  })

  it('refuses a body over the cap without forwarding it', async () => {
    const sentry = stubSentry()
    const { ctx, settle } = context()
    const huge = JSON.stringify({ message: 'x'.repeat(20_000) })

    const response = await worker.fetch(post(huge), env(), ctx)
    await settle()

    expect(response.status).toBe(413)
    expect(sentry).not.toHaveBeenCalled()
  })

  it('still needs a message', async () => {
    const sentry = stubSentry()
    const { ctx, settle } = context()

    const response = await worker.fetch(post(JSON.stringify({ stack: 'no message' })), env(), ctx)
    await settle()

    expect(response.status).toBe(400)
    expect(sentry).not.toHaveBeenCalled()
  })

  // Last on purpose: the budget is module state, one window per isolate.
  it('stops forwarding once the isolate spends its budget', async () => {
    const sentry = stubSentry()
    const statuses: number[] = []

    for (let i = 0; i < 40; i += 1) {
      const { ctx, settle } = context()
      const response = await worker.fetch(post(JSON.stringify({ message: `boom ${i}` })), env(), ctx)
      await settle()
      statuses.push(response.status)
    }

    expect(statuses.filter((status) => status === 429).length).toBeGreaterThan(0)
    // Two earlier cases in this file used two of the thirty.
    expect(sentry.mock.calls.length).toBeLessThanOrEqual(30)
    expect(statuses.at(-1)).toBe(429)
  })
})
