import { describe, expect, it } from 'vitest'

import type { Env } from './env'
import { app } from './index'

/**
 * Uptime monitors call this without signing in, so the plain check must stay
 * free (no D1 rows) and always answer. The deep check is what proves the
 * database binding still works.
 */

const env = (overrides: Record<string, unknown> = {}) => overrides as unknown as Env

describe('GET /api/health', () => {
  it('answers without touching the database, and is never cached', async () => {
    let prepared = 0
    const db = {
      prepare() {
        prepared += 1
        throw new Error('the plain health check must not read the database')
      },
    }

    const response = await app.request('/api/health', {}, env({ DB: db }))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')

    const body = (await response.json()) as Record<string, unknown>
    expect(body).toMatchObject({ ok: true, commit: expect.any(String), builtAt: expect.any(String) })
    expect(prepared).toBe(0)
  })

  it('reports the database as signed off when ?deep=1 can query it', async () => {
    const db = { prepare: () => ({ first: async () => ({ ok: 1 }) }) }
    const response = await app.request('/api/health?deep=1', {}, env({ DB: db }))
    expect(response.status).toBe(200)

    const body = (await response.json()) as Record<string, unknown>
    expect(body).toMatchObject({ ok: true, db: 'ok' })
  })

  it('reports how old the last backup is, so a trigger that never fires is visible', async () => {
    const record = { value: 'cron', updated_at: Date.now() - 60 * 60 * 1000 }
    const db = {
      prepare: (sql: string) => {
        const statement = { bind: () => statement, first: async () => (sql.includes('site_settings') ? record : { ok: 1 }) }
        return statement
      },
    }

    const response = await app.request('/api/health?deep=1', {}, env({ DB: db }))
    expect(response.status).toBe(200)
    const body = (await response.json()) as { backup: Record<string, unknown> }
    expect(body.backup).toMatchObject({ stale: false, source: 'cron', ageHours: 1 })
  })

  it('still answers when the backup record cannot be read', async () => {
    const db = {
      prepare: (sql: string) => {
        const statement = {
          bind: () => statement,
          first: async () => {
            if (sql.includes('site_settings')) throw new Error('no such table')
            return { ok: 1 }
          },
        }
        return statement
      },
    }

    const response = await app.request('/api/health?deep=1', {}, env({ DB: db }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, db: 'ok', backup: null })
  })

  it('fails the deep check when the binding is missing', async () => {
    const response = await app.request('/api/health?deep=1', {}, env())
    expect(response.status).toBe(503)

    const body = (await response.json()) as Record<string, unknown>
    expect(body).toMatchObject({ ok: false, db: 'missing' })
  })

  it('fails the deep check when the database throws', async () => {
    const db = {
      prepare: () => ({
        first: async () => {
          throw new Error('D1 unavailable')
        },
      }),
    }
    const response = await app.request('/api/health?deep=1', {}, env({ DB: db }))
    expect(response.status).toBe(503)

    const body = (await response.json()) as Record<string, unknown>
    expect(body).toMatchObject({ ok: false, db: 'error' })
  })
})
