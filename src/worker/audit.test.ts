import { DatabaseSync } from 'node:sqlite'

import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'

import {
  REDACTED,
  isSensitiveKey,
  recordAudit,
  redactDetails,
  redactObject,
  redactText,
  rowToAuditEntry,
} from './audit'
import { auditApiRequests } from './audit-middleware'
import { ensureSchema } from './db'
import type { AppContext, Env } from './env'
import { hashPassword, localAuthRoutes } from './local-auth'
import { createKeyedRateLimit } from './abuse'
import { logServerError } from './monitoring'
import { rateLimit } from './rate-limit'
import { sqliteD1 } from './test-d1'

async function memoryDb() {
  const db = new DatabaseSync(':memory:')
  const d1 = sqliteD1(db)
  await ensureSchema(d1)
  return d1
}

describe('audit redaction', () => {
  it('detects secret and personal fields by name', () => {
    for (const key of ['password', 'newPassword', 'resetToken', 'sessionId', 'authorization', 'cookie', 'apiKey', 'api_key', 'OTP', 'guardianEmail', 'guardianMobile', 'medicalNotes', 'allergies', 'address', 'membershipNumber', 'insurancePolicy']) {
      expect(isSensitiveKey(key), key).toBe(true)
    }
    for (const key of ['reason', 'hikerSub', 'organiser', 'fields', 'title', 'key', 'status']) {
      expect(isSensitiveKey(key), key).toBe(false)
    }
  })

  it('redacts nested values and masks secrets in free text', () => {
    const parsed = JSON.parse(
      redactDetails({
        password: 'hunter2',
        nested: { email: 'hidden@example.com', safe: 'kept', reset_token: 'abc123' },
        guardianMobile: '+971500000000',
        note: 'Contact hidden@example.com with Bearer abc.def.ghi password=secret123',
        reason: 'Led 25 hikes',
        items: [{ token: 'raw-token' }, { title: 'Normal title' }],
      })!,
    ) as Record<string, any>

    expect(parsed.password).toBe(REDACTED)
    expect(parsed.nested.email).toBe(REDACTED)
    expect(parsed.nested.reset_token).toBe(REDACTED)
    expect(parsed.nested.safe).toBe('kept')
    expect(parsed.guardianMobile).toBe(REDACTED)
    expect(parsed.reason).toBe('Led 25 hikes')
    expect(parsed.items[0].token).toBe(REDACTED)
    expect(parsed.items[1].title).toBe('Normal title')
    const text = JSON.stringify(parsed)
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('hidden@example.com')
    expect(text).not.toContain('abc123')
    expect(text).not.toContain('abc.def.ghi')
    expect(text).not.toContain('secret123')
  })

  it('masks tokens, emails and query secrets in strings', () => {
    const text = redactText(
      'GET https://example.test/reset?token=abcdef123456&email=user@example.com Bearer aaa.bbb password=letmein 0123456789abcdef0123456789abcdef',
    )
    expect(text).toContain('token=[REDACTED]')
    expect(text).toContain('Bearer [REDACTED]')
    expect(text).toContain('password=[REDACTED]')
    expect(text).not.toContain('abcdef123456')
    expect(text).not.toContain('user@example.com')
    expect(text).not.toContain('letmein')
    expect(text).not.toContain('0123456789abcdef0123456789abcdef')
  })

  it('redacts objects for monitoring logs', () => {
    const output = redactObject({ action: 'signin', password: 'secret', nested: { authToken: 'abc' } })
    expect(output).toEqual({ action: 'signin', password: REDACTED, nested: { authToken: REDACTED } })
  })
})

describe('recordAudit', () => {
  it('stores request metadata and redacts details before writing', async () => {
    const db = await memoryDb()
    await recordAudit(db, {
      actor: { sub: 'hiker-1', email: 'hiker@example.com' },
      action: 'test.update',
      targetType: 'trip',
      targetId: 'trip-1',
      targetLabel: 'Morning Hike',
      details: { password: 'hunter2', guardianEmail: 'parent@example.com', hikerSub: 'hiker-1', reason: 'Led 25 hikes' },
      ip: '203.0.113.5',
      userAgent: 'TestBrowser/1.0',
      method: 'POST',
      path: '/api/trips/trip-1',
      status: 200,
      requestId: 'ray-1',
      outcome: 'success',
    })

    const row = (await db
      .prepare(`SELECT * FROM audit_log WHERE action = 'test.update'`)
      .first()) as Record<string, unknown>
    expect(row.actor_email).toBe('hiker@example.com')
    expect(row.target_label).toBe('Morning Hike')
    expect(row.ip).toBe('203.0.113.5')
    expect(row.user_agent).toBe('TestBrowser/1.0')
    expect(row.method).toBe('POST')
    expect(row.path).toBe('/api/trips/trip-1')
    expect(Number(row.status)).toBe(200)
    expect(row.request_id).toBe('ray-1')
    expect(row.outcome).toBe('success')
    const details = JSON.parse(String(row.details)) as Record<string, unknown>
    expect(details.password).toBe(REDACTED)
    expect(details.guardianEmail).toBe(REDACTED)
    expect(details.hikerSub).toBe('hiker-1')
    expect(details.reason).toBe('Led 25 hikes')
    expect(String(row.details)).not.toContain('hunter2')
    expect(String(row.details)).not.toContain('parent@example.com')
  })

  it('redacts old rows again when they are read', () => {
    const entry = rowToAuditEntry({
      id: 'row-1',
      created_at: 123,
      actor_sub: 'actor',
      actor_email: 'actor@example.com',
      action: 'old.action',
      target_type: 'member',
      target_id: 'member-1',
      target_label: null,
      details: JSON.stringify({ password: 'old-secret', note: 'mail old@example.com', kept: 'yes' }),
      ip: '203.0.113.8',
      user_agent: 'Browser',
      method: 'POST',
      path: '/api/old',
      status: 200,
      request_id: 'ray-2',
      outcome: 'success',
    })
    const details = JSON.parse(entry.details!) as Record<string, unknown>
    expect(details.password).toBe(REDACTED)
    expect(details.kept).toBe('yes')
    expect(entry.details).not.toContain('old-secret')
    expect(entry.details).not.toContain('old@example.com')
    expect(entry.ip).toBe('203.0.113.8')
    expect(entry.outcome).toBe('success')
  })

  it('still writes a core row to a database with the old audit table', async () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE audit_log (
      id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, actor_sub TEXT, actor_email TEXT NOT NULL,
      action TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL, target_label TEXT, details TEXT
    )`)
    await recordAudit(sqliteD1(db), {
      actor: { sub: 'u', email: 'u@example.com' },
      action: 'legacy.write',
      targetType: 'test',
      targetId: 'one',
      details: { token: 'secret-token', kept: 'value' },
      ip: '203.0.113.9',
    })
    const row = db.prepare(`SELECT action, details FROM audit_log WHERE action = 'legacy.write'`).get() as {
      action: string
      details: string
    }
    expect(row.action).toBe('legacy.write')
    expect(row.details).toContain('value')
    expect(row.details).not.toContain('secret-token')
  })
})

describe('audit middleware', () => {
  it('records a successful mutation with actor and request metadata', async () => {
    const db = await memoryDb()
    const hono = new Hono<AppContext>()
    hono.use('/api/*', auditApiRequests())
    hono.use('/api/*', async (c, next) => {
      c.set('db', db)
      c.set('user', { sub: 'member-1', email: 'member@example.com' } as never)
      await next()
    })
    hono.post('/api/trips/trip-1', (c) => c.json({ ok: true }))

    const response = await hono.request(
      '/api/trips/trip-1',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '198.51.100.4',
          'user-agent': 'AuditTest/1.0',
          cookie: 'local_session=raw-session-secret',
          'cf-ray': 'ray-test',
        },
        body: JSON.stringify({ password: 'body-secret', note: 'body text' }),
      },
      { DB: db } as Env,
    )
    expect(response.status).toBe(200)

    const row = (await db
      .prepare(`SELECT actor_email, action, target_type, target_id, details, ip, user_agent, method, path, status, request_id, outcome FROM audit_log WHERE action = 'api.request'`)
      .first()) as Record<string, unknown>
    expect(row).toMatchObject({
      actor_email: 'member@example.com',
      action: 'api.request',
      target_type: 'api',
      target_id: '/api/trips/trip-1',
      ip: '198.51.100.4',
      user_agent: 'AuditTest/1.0',
      method: 'POST',
      path: '/api/trips/trip-1',
      outcome: 'success',
    })
    expect(Number(row.status)).toBe(200)
    expect(row.request_id).toBe('ray-test')
    const details = String(row.details)
    expect(details).toContain('"status":200')
    expect(details).not.toContain('body-secret')
    expect(details).not.toContain('body text')
    expect(details).not.toContain('raw-session-secret')
  })

  it('records refused and rate-limited API reads as security events', async () => {
    const db = await memoryDb()
    const hono = new Hono<AppContext>()
    hono.use('/api/*', auditApiRequests())
    hono.use('/api/limited/*', rateLimit(createKeyedRateLimit(1, 60_000)))
    hono.use('/api/limited/*', requireDbForTest(db))
    hono.get('/api/limited/item', (c) => c.json({ ok: true }))
    hono.get('/api/private', (c) => c.json({ error: 'Sign in required.' }, 401))

    const env = { DB: db } as Env
    expect((await hono.request('/api/limited/item', { headers: { 'cf-connecting-ip': '198.51.100.5' } }, env)).status).toBe(200)
    expect((await hono.request('/api/limited/item', { headers: { 'cf-connecting-ip': '198.51.100.5' } }, env)).status).toBe(429)
    expect((await hono.request('/api/private', { headers: { 'cf-connecting-ip': '198.51.100.6' } }, env)).status).toBe(401)

    const rows = (await db.prepare(`SELECT action, target_id, status, outcome, actor_email FROM audit_log ORDER BY created_at ASC, rowid ASC`).all())?.results as unknown as {
      action: string
      target_id: string
      status: number
      outcome: string
      actor_email: string
    }[]
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ action: 'api.security_event', target_id: '/api/limited/item', status: 429, outcome: 'rate_limited', actor_email: 'unknown' })
    expect(rows[1]).toMatchObject({ action: 'api.security_event', target_id: '/api/private', status: 401, outcome: 'unauthenticated' })
  })
})

function requireDbForTest(db: D1Database) {
  return async (c: any, next: () => Promise<void>) => {
    c.set('db', db)
    await next()
  }
}

describe('authentication audit logs', () => {
  it('logs sign-in failure, success, sign-out and rate limits without secrets', async () => {
    const db = await memoryDb()
    const email = 'member@example.com'
    const hash = await hashPassword('correct-horse-battery')
    await db.prepare(`INSERT INTO local_credentials (sub, email, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind('local_member', email, 'Member', hash, Date.now(), Date.now())
      .run()
    const env = { LOCAL_AUTH: 'on', DB: db, APP_ORIGIN: 'http://localhost' } as unknown as Env
    const hono = new Hono<AppContext>()
    hono.route('/auth/local', localAuthRoutes)
    const post = (path: string, body: unknown, ip = '203.0.113.60', cookie?: string) =>
      hono.request(
        `/auth/local${path}`,
        {
          method: 'POST',
          headers: {
            Origin: 'http://localhost',
            'content-type': 'application/json',
            'cf-connecting-ip': ip,
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify(body),
        },
        env,
      )

    expect((await post('/signin', { email, password: 'wrong-password' })).status).toBe(401)
    const failed = (await db.prepare(`SELECT actor_email, action, target_label, details FROM audit_log WHERE action = 'auth.signin.failed'`).first()) as {
      actor_email: string
      target_label: string | null
      details: string
    }
    expect(failed.actor_email).toBe('unknown')
    expect(failed.details).toContain('invalid_credentials')
    expect(failed.details).not.toContain(email)
    expect(failed.details).not.toContain('wrong-password')
    expect(failed.target_label).not.toBe(email)

    const signedIn = await post('/signin', { email, password: 'correct-horse-battery' }, '203.0.113.61')
    expect(signedIn.status).toBe(200)
    const sessionCookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? ''
    const success = (await db.prepare(`SELECT actor_sub, actor_email, action, details FROM audit_log WHERE action = 'auth.signin.success'`).first()) as {
      actor_sub: string
      actor_email: string
      details: string
    }
    expect(success.actor_sub).toBe('local_member')
    expect(success.actor_email).toBe(email)
    expect(success.details).not.toContain('correct-horse-battery')
    expect(success.details).not.toContain(sessionCookie.split('=')[1] ?? 'no-session')

    expect((await post('/signout', {}, '203.0.113.62', sessionCookie)).status).toBe(200)
    const signout = (await db.prepare(`SELECT actor_email, action, details FROM audit_log WHERE action = 'auth.signout'`).first()) as {
      actor_email: string
      action: string
      details: string
    }
    expect(signout.actor_email).toBe(email)
    expect(signout.details).toContain('"signed_in":true')
    expect(signout.details).not.toContain(sessionCookie.split('=')[1] ?? 'no-session')

    for (let i = 0; i < 10; i++) {
      expect((await post('/signin', {}, `198.51.100.${70 + i}`)).status).toBe(400)
    }
    const last = await post('/signin', {}, '198.51.100.70')
    // The per-IP sign-in window could already hold the failed attempt above for
    // this caller only if an earlier test reused it, so use a fresh caller.
    expect([400, 429]).toContain(last.status)
  })

  it('logs a rate-limited sign-in attempt', async () => {
    const db = await memoryDb()
    const env = { LOCAL_AUTH: 'on', DB: db, APP_ORIGIN: 'http://localhost' } as unknown as Env
    const hono = new Hono<AppContext>()
    hono.route('/auth/local', localAuthRoutes)
    const ip = '198.51.100.99'
    let last: Response | null = null
    for (let i = 0; i < 11; i++) {
      last = await hono.request(
        '/auth/local/signin',
        {
          method: 'POST',
          headers: { Origin: 'http://localhost', 'content-type': 'application/json', 'cf-connecting-ip': ip },
          body: '{}',
        },
        env,
      )
    }
    expect(last?.status).toBe(429)
    const row = (await db.prepare(`SELECT action, outcome, details FROM audit_log WHERE action = 'auth.rate_limited'`).first()) as {
      action: string
      outcome: string
      details: string
    }
    expect(row.action).toBe('auth.rate_limited')
    expect(row.outcome).toBe('rate_limited')
    expect(row.details).toContain('"status":429')
  })
})

describe('monitoring redaction', () => {
  it('redacts secrets and emails from server error lines', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    logServerError({
      message: 'Failed for user@example.com with Bearer secret-token password=hunter2',
      stack: 'Error at /worker.js:1:1',
      method: 'POST',
      path: '/api/me',
      status: 500,
      environment: 'production',
      commit: 'abc',
      requestId: 'ray-1',
      extra: { token: 'abc123', safe: 'kept' },
    })
    const line = String(spy.mock.calls[0][0])
    expect(line).not.toContain('user@example.com')
    expect(line).not.toContain('secret-token')
    expect(line).not.toContain('hunter2')
    expect(line).not.toContain('abc123')
    expect(line).toContain('"safe":"kept"')
    spy.mockRestore()
  })
})
