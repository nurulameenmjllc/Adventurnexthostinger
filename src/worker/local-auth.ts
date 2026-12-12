import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'

import { isSameOriginRequest } from '@freebuff/auth'
import { ensureSchema } from './db'
import { sendEmail } from './email'
import type { AppContext, Env } from './env'

/**
 * Local email + password sign-in for the Hostinger copy only.
 *
 * On by default nowhere: every route answers 404 unless LOCAL_AUTH=on, so the
 * live Freebuff site is unchanged. Passwords are PBKDF2-SHA256 hashes (210,000
 * iterations, random salt). Sessions and reset tokens travel as random secrets
 * in cookies/links and are stored only as SHA-256 hashes. These tables are NOT
 * in BACKUP_TABLES: a backup must not carry live sessions or reset tokens, and
 * after a data move each member sets a new password through the reset email.
 *
 * Migrated members keep their existing `sub`: `local_credentials.sub` points at
 * the existing `hikers.sub` row, so all history, trips and files stay linked.
 * New registrations get a fresh `local_…` sub.
 */
export const LOCAL_SESSION_COOKIE = 'local_session'
const SESSION_MS = 30 * 24 * 60 * 60 * 1000
const RESET_MS = 60 * 60 * 1000
const ITERATIONS = 210_000

export function localAuthEnabled(env: Env): boolean {
  return env.LOCAL_AUTH?.trim() === 'on'
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}
function sha256Hex(value: string): string {
  return createHash('sha256').update(new TextEncoder().encode(value)).digest('hex')
}
async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return new Uint8Array(bits)
}
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const derived = await pbkdf2(password, salt, ITERATIONS)
  return `pbkdf2$${ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(derived)}`
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const [scheme, iterationsText, saltHex, hashHex] = stored.split('$')
    if (scheme !== 'pbkdf2') return false
    const iterations = Number(iterationsText)
    if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 5_000_000) return false
    const expected = hexToBytes(hashHex)
    const actual = await pbkdf2(password, hexToBytes(saltHex), iterations)
    if (expected.length !== actual.length) return false
    return timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}
function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}
function isUsableEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254
}
function passwordProblem(password: string): string | null {
  if (password.length < 10) return 'Use at least 10 characters for your password.'
  if (password.length > 200) return 'That password is too long.'
  return null
}
export const newLocalSub = (): string => `local_${bytesToHex(randomBytes(12))}`
export function originOf(c: { req: { url: string }; env: Env }): string {
  return c.env.APP_ORIGIN?.trim() || new URL(c.req.url).origin
}
/**
 * Where a member lands after sign-in. A member whose registration is not
 * finished goes to /register no matter what page they asked for, so a new
 * account can never skip the registration form. A database check failure
 * keeps the asked-for path (the gate still refuses member pages).
 */
async function returnToFor(db: D1Database, sub: string, requested: unknown, origin: string): Promise<string> {
  try {
    const row = await db
      .prepare(`SELECT registration_complete FROM hikers WHERE sub = ?`)
      .bind(sub)
      .first<{ registration_complete: number | null }>()
    if (!row || Number(row.registration_complete ?? 0) !== 1) return '/register'
  } catch {
    // Keep the requested path; the gate answers 503 until the database does.
  }
  return safeReturnTo(requested, origin)
}

function safeReturnTo(value: unknown, origin: string): string {
  if (typeof value !== 'string' || !value.trim()) return '/'
  try {
    const url = new URL(value, origin)
    if (url.origin !== origin) return '/'
    return `${url.pathname}${url.search}` || '/'
  } catch {
    return '/'
  }
}

type CredentialRow = {
  sub: string
  email: string
  display_name: string | null
  password_hash: string
}

async function issueSession(c: any, sub: string): Promise<void> {
  const db: D1Database = c.get('db') ?? c.env.DB
  const token = bytesToHex(randomBytes(32))
  const t = Date.now()
  await db
    .prepare(`INSERT INTO local_sessions (token_hash, sub, expires_at, created_at) VALUES (?, ?, ?, ?)`)
    .bind(sha256Hex(token), sub, t + SESSION_MS, t)
    .run()
  const secure = new URL(c.req.url).protocol === 'https:' || Boolean(c.env.APP_ORIGIN?.startsWith('https:'))
  setCookie(c, LOCAL_SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(SESSION_MS / 1000),
  })
}

export async function userFromSessionRequest(env: Env, request: Request) {
  if (!localAuthEnabled(env) || !env.DB) return null
  const token = getCookie({ req: { raw: request } } as any, LOCAL_SESSION_COOKIE)
  if (!token) return null
  await ensureSchema(env.DB)
  const row = await env.DB.prepare(
    `SELECT s.sub AS sub, s.expires_at AS expires_at, cred.email AS email, cred.display_name AS display_name, h.name AS hiker_name
       FROM local_sessions s
       JOIN local_credentials cred ON cred.sub = s.sub
       LEFT JOIN hikers h ON h.sub = s.sub
      WHERE s.token_hash = ?`,
  )
    .bind(sha256Hex(token))
    .first()
  if (!row) return null
  if (Number((row as any).expires_at) < Date.now()) return null
  const email = String((row as any).email)
  const name = ((row as any).hiker_name as string) || ((row as any).display_name as string) || email.split('@')[0]
  return { sub: String((row as any).sub), name, email, email_verified: true, picture: undefined }
}

export const localAuthRoutes = new Hono<AppContext>()

localAuthRoutes.use('*', async (c, next) => {
  if (!localAuthEnabled(c.env)) return c.json({ error: 'Not found.' }, 404)
  if (!c.env.DB) return c.json({ error: 'database_missing', message: 'No database is attached yet.' }, 503)
  await ensureSchema(c.env.DB)
  c.set('db', c.env.DB)
  await next()
})

function jsonBody(c: any): Promise<any> {
  return c.req.json().catch(() => ({}))
}

localAuthRoutes.post('/signin', async (c) => {
  if (!isSameOriginRequest(c.req.raw, originOf(c))) return c.json({ error: 'Cross-origin request refused.' }, 403)
  const body = await jsonBody(c)
  const email = normalizeEmail(body.email)
  const password = typeof body.password === 'string' ? body.password : ''
  if (!isUsableEmail(email) || !password) return c.json({ error: 'Enter your email and password.' }, 400)
  const db = c.get('db') as D1Database
  const cred = await db
    .prepare(`SELECT sub, email, display_name, password_hash FROM local_credentials WHERE lower(email) = ?`)
    .bind(email)
    .first<CredentialRow>()
  const ok = cred ? await verifyPassword(password, cred.password_hash) : false
  if (!cred || !ok) return c.json({ error: 'That email and password do not match. Try again, or use “Forgot password”.' }, 401)
  await issueSession(c, cred.sub)
  return c.json({ ok: true, returnTo: await returnToFor(db, cred.sub, body.returnTo, originOf(c)) })
})

localAuthRoutes.post('/register', async (c) => {
  if (!isSameOriginRequest(c.req.raw, originOf(c))) return c.json({ error: 'Cross-origin request refused.' }, 403)
  const body = await jsonBody(c)
  const email = normalizeEmail(body.email)
  const password = typeof body.password === 'string' ? body.password : ''
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : ''
  if (!isUsableEmail(email)) return c.json({ error: 'Enter a valid email address.' }, 400)
  const problem = passwordProblem(password)
  if (problem) return c.json({ error: problem }, 400)
  if (!name) return c.json({ error: 'Enter your name.' }, 400)
  const db = c.get('db') as D1Database
  const existing = await db.prepare(`SELECT sub FROM local_credentials WHERE lower(email) = ?`).bind(email).first()
  if (existing) return c.json({ error: 'That email already has an account. Sign in, or use “Forgot password”.' }, 409)
  const sub = newLocalSub()
  const t = Date.now()
  const hash = await hashPassword(password)
  try {
    await db
      .prepare(`INSERT INTO local_credentials (sub, email, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(sub, email, name, hash, t, t)
      .run()
  } catch {
    return c.json({ error: 'That email already has an account. Sign in, or use “Forgot password”.' }, 409)
  }
  await issueSession(c, sub)
  return c.json({ ok: true, sub, returnTo: '/register' })
})

localAuthRoutes.post('/signout', async (c) => {
  const db = c.get('db') as D1Database
  const token = getCookie(c, LOCAL_SESSION_COOKIE)
  if (token) {
    await db.prepare(`DELETE FROM local_sessions WHERE token_hash = ?`).bind(sha256Hex(token)).run().catch(() => undefined)
  }
  deleteCookie(c, LOCAL_SESSION_COOKIE, { path: '/' })
  const accept = c.req.header('accept') ?? ''
  if (accept.includes('text/html')) return c.redirect('/')
  return c.json({ ok: true })
})

/**
 * Mint a one-hour reset token for a member and return the plain token (the
 * database keeps only its hash). Used by the self-service forgot-password
 * route and by the master admin's password-request email, so a migrated
 * member who has no local password yet can still set one from the link.
 */
export async function newPasswordResetToken(db: D1Database, sub: string, email: string): Promise<string> {
  const token = bytesToHex(randomBytes(32))
  const t = Date.now()
  await db
    .prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE sub = ? AND used_at IS NULL`)
    .bind(t, sub)
    .run()
  await db
    .prepare(`INSERT INTO password_reset_tokens (token_hash, sub, email, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)`)
    .bind(sha256Hex(token), sub, email, t + RESET_MS, t)
    .run()
  return token
}

localAuthRoutes.post('/forgot-password', async (c) => {
  const body = await jsonBody(c)
  const email = normalizeEmail(body.email)
  const generic = { ok: true, message: 'If that email has an account, a reset link is on its way.' }
  if (!isUsableEmail(email)) return c.json(generic)
  const db = c.get('db') as D1Database
  const cred = await db
    .prepare(`SELECT sub, display_name FROM local_credentials WHERE lower(email) = ?`)
    .bind(email)
    .first<{ sub: string; display_name: string | null }>()
  if (!cred) return c.json(generic)
  const token = await newPasswordResetToken(db, cred.sub, email)
  const origin = originOf(c)
  const result = await sendEmail(c.env, {
    to: email,
    subject: 'Reset your Adventur Next password',
    text: [
      `Hi ${cred.display_name || 'hiker'},`,
      '',
      'Use this link within 1 hour to choose a new Adventur Next password:',
      `${origin}/reset-password?token=${token}`,
      '',
      'If you did not ask for this, ignore this email. Your password has not changed.',
    ].join('\n'),
  })
  if (!result.ok) return c.json({ error: result.reason, message: result.message }, result.reason === 'not_configured' ? 503 : 502)
  return c.json(generic)
})

localAuthRoutes.post('/reset-password', async (c) => {
  if (!isSameOriginRequest(c.req.raw, originOf(c))) return c.json({ error: 'Cross-origin request refused.' }, 403)
  const body = await jsonBody(c)
  const token = typeof body.token === 'string' ? body.token.trim() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const problem = passwordProblem(password)
  if (!token) return c.json({ error: 'This reset link is missing its token. Ask for a new one.' }, 400)
  if (problem) return c.json({ error: problem }, 400)
  const db = c.get('db') as D1Database
  const row = await db
    .prepare(`SELECT token_hash, sub, email, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?`)
    .bind(sha256Hex(token))
    .first<{ token_hash: string; sub: string; email: string; expires_at: number; used_at: number | null }>()
  if (!row || row.used_at != null || Number(row.expires_at) < Date.now()) {
    return c.json({ error: 'This reset link has expired or was already used. Ask for a new one.' }, 400)
  }
  const hash = await hashPassword(password)
  const t = Date.now()
  // A migrated member may have no local credential row yet: create it on this
  // first reset so the reset works for members who never had a local password.
  const cred = await db
    .prepare(`SELECT sub, email FROM local_credentials WHERE sub = ?`)
    .bind(row.sub)
    .first<{ sub: string; email: string }>()
  const statements = [
    db.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ?`).bind(t, sha256Hex(token)),
    db.prepare(`DELETE FROM local_sessions WHERE sub = ?`).bind(row.sub),
  ]
  if (cred) {
    statements.push(
      db.prepare(`UPDATE local_credentials SET password_hash = ?, updated_at = ? WHERE sub = ?`).bind(hash, t, row.sub),
    )
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO local_credentials (sub, email, display_name, password_hash, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?)`,
        )
        .bind(row.sub, normalizeEmail(row.email), hash, t, t),
    )
  }
  await db.batch(statements)
  await issueSession(c, row.sub)
  return c.json({ ok: true, returnTo: safeReturnTo(body.returnTo, originOf(c)) })
})
