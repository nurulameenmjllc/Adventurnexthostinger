import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Env } from './env'
import worker from './index'
import { sqliteD1 } from './test-d1'

/**
 * The endpoint is public and only writes a log line, so these cases pin its
 * contract: no database required, no log forging, and bad input is a 400 rather
 * than an exception that lands in the error reporter.
 */

function post(body: string) {
  return new Request('https://advnext.freebuff.page/api/signin-analytics', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  })
}

function context() {
  const pending: Promise<unknown>[] = []
  return {
    ctx: {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext,
  }
}

const env = () => ({}) as unknown as Env

afterEach(() => {
  vi.restoreAllMocks()
})

describe('POST /api/signin-analytics', () => {
  it('logs a known event without needing a database', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    const response = await worker.fetch(
      post(JSON.stringify({ event: 'member_login_click', timestamp: '2026-12-08T06:00:00.000Z', url: '/signin' })),
      env(),
      context().ctx,
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(log.mock.calls.flat().join(' ')).toContain('event=member_login_click')
  })

  it('flattens newlines so a crafted url cannot forge a log line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    const response = await worker.fetch(
      post(
        JSON.stringify({
          event: 'signin_page_view',
          url: '/signin\n[signin-analytics] event=admin_login',
        }),
      ),
      env(),
      context().ctx,
    )

    expect(response.status).toBe(200)
    const output = log.mock.calls.flat().join(' ')
    expect(output).not.toContain('\n')
    expect(output).toContain('[signin-analytics] event=signin_page_view')
  })

  it('rejects malformed JSON with 400 instead of throwing', async () => {
    const response = await worker.fetch(post('{not json'), env(), context().ctx)

    expect(response.status).toBe(400)
  })

  it('accepts every funnel stage name without a server change', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})

    for (const event of [
      'oauth_redirect_start',
      'oauth_redirect_complete',
      'storage_allowed',
      'storage_denied',
      'signin_complete',
      'signin_abandoned',
    ]) {
      const response = await worker.fetch(post(JSON.stringify({ event })), env(), context().ctx)
      expect(response.status, event).toBe(200)
    }
  })

  it('rejects an event name that is not a lowercase event key', async () => {
    const response = await worker.fetch(post(JSON.stringify({ event: 'DROP TABLE logs' })), env(), context().ctx)

    expect(response.status).toBe(400)
  })

  it('still needs an event', async () => {
    const response = await worker.fetch(post(JSON.stringify({ url: '/signin' })), env(), context().ctx)

    expect(response.status).toBe(400)
  })

  // A fresh module gives this case its own budget, so the exact boundary does
  // not depend on how many events the cases above already sent.
  it('allows the whole window budget, then rejects before logging', async () => {
    vi.resetModules()
    const { default: freshWorker } = await import('./index')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    for (let sent = 1; sent <= 120; sent += 1) {
      const response = await freshWorker.fetch(
        post(JSON.stringify({ event: 'signin_page_view' })),
        env(),
        context().ctx,
      )
      expect(response.status, `event ${sent}`).toBe(200)
    }

    const overflow = await freshWorker.fetch(post(JSON.stringify({ event: 'signin_page_view' })), env(), context().ctx)

    expect(overflow.status).toBe(429)
    expect(await overflow.json()).toEqual({ error: 'Too many events right now.' })
    // Nothing over budget reaches the log: the check sits before the handler.
    expect(log.mock.calls.length).toBe(120)
  })

  it('counts an accepted event in the daily funnel table', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const sqlite = new DatabaseSync(':memory:')
    // Ensure the signin funnel table exists
    sqlite.prepare('CREATE TABLE IF NOT EXISTS signin_funnel_daily (day TEXT NOT NULL, event TEXT NOT NULL, target TEXT NOT NULL DEFAULT "login", count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, event, target))').run()
    const env = { DB: sqliteD1(sqlite) } as unknown as Env

    for (let i = 0; i < 2; i += 1) {
      const response = await worker.fetch(post(JSON.stringify({ event: 'signin_complete' })), env, context().ctx)
      expect(response.status).toBe(200)
    }

    const row = sqlite
      .prepare('SELECT count FROM signin_funnel_daily WHERE event = ?')
      .get('signin_complete') as { count: number }
    expect(row.count).toBe(2)
  })
})
