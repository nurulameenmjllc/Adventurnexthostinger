import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { carpoolAccessGuard, carpoolAdminGuard, isCarpoolUnpublished } from './carpool-guard'
import type { AppContext } from './env'

/** Create a mock D1 database that returns the specified showCarpool value. */
function mockDb(value: string | null) {
  const db = {
    prepare: (_sql: string) => ({
      first: async () => {
        if (value === null) return null
        return { value }
      },
    }),
  }
  return db as unknown as D1Database
}

/** Create a mock D1 database that throws on read (simulates DB error). */
function errorDb() {
  const db = {
    prepare: () => ({
      first: async () => {
        throw new Error('DB read failed')
      },
    }),
  }
  return db as unknown as D1Database
}

const env = () => ({
  MASTER_ADMIN_EMAIL: 'master@adventurnext.com',
  ADMIN_EMAILS: 'admin@test.com',
  APP_ORIGIN: 'http://localhost',
  DEV_SIGN_IN: 'off',
}) as never

function makeApp(
  email: string,
  db: D1Database,
  guard: 'access' | 'admin' = 'access',
) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', { sub: 'test-sub', email } as never)
    await next()
  })
  if (guard === 'access') {
    hono.use('/api/carpool*', carpoolAccessGuard)
  } else {
    hono.use('/api/carpool*', carpoolAdminGuard)
  }
  // Add a test route that returns 200 if guard passes
  hono.get('/api/carpool', (c) => c.json({ ok: true }))
  hono.get('/api/carpool/:id', (c) => c.json({ ok: true, id: c.req.param('id') }))
  hono.get('/api/carpool/manage', (c) => c.json({ ok: true, admin: true }))
  return hono
}

describe('isCarpoolUnpublished', () => {
  it('returns true when DB value is 0 (unpublished)', async () => {
    const db = mockDb('0')
    expect(await isCarpoolUnpublished(db)).toBe(true)
  })

  it('returns true when DB value is null (missing)', async () => {
    const db = mockDb(null)
    expect(await isCarpoolUnpublished(db)).toBe(true)
  })

  it('returns false when DB value is 1 (published)', async () => {
    const db = mockDb('1')
    expect(await isCarpoolUnpublished(db)).toBe(false)
  })

  it('returns true when DB is undefined', async () => {
    expect(await isCarpoolUnpublished(undefined)).toBe(true)
  })

  it('returns true on DB error (fail closed)', async () => {
    const db = errorDb()
    expect(await isCarpoolUnpublished(db)).toBe(true)
  })
})

describe('carpoolAccessGuard', () => {
  describe('unpublished (showCarpool=0)', () => {
    it('returns 403 for ordinary member', async () => {
      const db = mockDb('0')
      const app = makeApp('member@example.com', db)
      const response = await app.request('/api/carpool', { method: 'GET' }, env())
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({
        error: 'forbidden',
        message: 'Carpooling is currently unpublished.',
      })
    })

    it('allows admin', async () => {
      const db = mockDb('0')
      const app = makeApp('admin@test.com', db)
      const response = await app.request('/api/carpool', { method: 'GET' }, env())
      expect(response.status).toBe(200)
    })

    it('allows master admin', async () => {
      const db = mockDb('0')
      const app = makeApp('master@adventurnext.com', db)
      const response = await app.request('/api/carpool', { method: 'GET' }, env())
      expect(response.status).toBe(200)
    })
  })

  describe('published (showCarpool=1)', () => {
    it('allows ordinary member', async () => {
      const db = mockDb('1')
      const app = makeApp('member@example.com', db)
      const response = await app.request('/api/carpool', { method: 'GET' }, env())
      expect(response.status).toBe(200)
    })

    it('allows admin', async () => {
      const db = mockDb('1')
      const app = makeApp('admin@test.com', db)
      const response = await app.request('/api/carpool', { method: 'GET' }, env())
      expect(response.status).toBe(200)
    })

    it('allows master admin', async () => {
      const db = mockDb('1')
      const app = makeApp('master@adventurnext.com', db)
      const response = await app.request('/api/carpool', { method: 'GET' }, env())
      expect(response.status).toBe(200)
    })
  })

  describe('unauthenticated', () => {
    it('returns 401 when no user', async () => {
      const db = mockDb('0')
      const hono = new Hono<AppContext>()
      hono.use('*', async (c, next) => {
        c.set('db', db)
        // Do NOT set user - simulate unauthenticated
        await next()
      })
      hono.use('/api/carpool*', carpoolAccessGuard)
      hono.get('/api/carpool', (c) => c.json({ ok: true }))

      const response = await hono.request('/api/carpool', { method: 'GET' }, env())
      expect(response.status).toBe(401)
      expect(await response.json()).toMatchObject({
        error: 'unauthorized',
        message: 'Sign in required.',
      })
    })
  })

  describe('direct API access', () => {
    it('member cannot access /api/carpool/:id when unpublished', async () => {
      const db = mockDb('0')
      const app = makeApp('member@example.com', db)
      const response = await app.request('/api/carpool/123', { method: 'GET' }, env())
      expect(response.status).toBe(403)
    })

    it('admin can access /api/carpool/:id when unpublished', async () => {
      const db = mockDb('0')
      const app = makeApp('admin@test.com', db)
      const response = await app.request('/api/carpool/123', { method: 'GET' }, env())
      expect(response.status).toBe(200)
    })
  })
})

describe('carpoolAdminGuard', () => {
  it('returns 403 for ordinary member', async () => {
    const db = mockDb('0')
    const app = makeApp('member@example.com', db, 'admin')
    const response = await app.request('/api/carpool/manage', { method: 'GET' }, env())
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({
      error: 'forbidden',
      message: 'Only an admin or master admin can manage Carpooling.',
    })
  })

  it('returns 403 for unauthenticated', async () => {
    const db = mockDb('0')
    const hono = new Hono<AppContext>()
    hono.use('*', async (c, next) => {
      c.set('db', db)
      await next()
    })
    hono.use('/api/carpool*', carpoolAdminGuard)
    hono.get('/api/carpool/manage', (c) => c.json({ ok: true }))

    const response = await hono.request('/api/carpool/manage', { method: 'GET' }, env())
    expect(response.status).toBe(401)
  })

  it('allows admin', async () => {
    const db = mockDb('0')
    const app = makeApp('admin@test.com', db, 'admin')
    const response = await app.request('/api/carpool/manage', { method: 'GET' }, env())
    expect(response.status).toBe(200)
  })

  it('allows master admin', async () => {
    const db = mockDb('0')
    const app = makeApp('master@adventurnext.com', db, 'admin')
    const response = await app.request('/api/carpool/manage', { method: 'GET' }, env())
    expect(response.status).toBe(200)
  })
})
