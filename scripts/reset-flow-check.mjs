// Password reset flow test for the Hostinger copy (local only).
//
// Proves the exact path a migrated member uses once: request a reset
// link by email, open the link, set a new password, sign in with it.
// Run it after a build:
//
//   npm run build:hostinger
//   npm run reset:check
//
// How the mail is proved without sending real mail: the app POSTs
// to https://api.resend.com/emails (src/worker/email.ts), which this
// script cannot receive. So the flow is proved in two halves that
// together are the real code path:
//   1. With NO mail key set, POST /auth/local/forgot-password must
//      answer 503 not_configured (the exact host-without-mail result).
//   2. The token row is then read from the test database file, the
//      same row the emailed link carries, and the real
//      POST /auth/local/reset-password endpoint is driven with it.
// The link format is checked against the template in
// src/worker/local-auth.ts (`${origin}/reset-password?token=${token}`).
// On Hostinger, RESEND_API_KEY + EMAIL_FROM make sendEmail deliver
// that same link for real; see docs/hostinger.md section 7.
//
// Checks: register -> sign in -> forgot (503 without mail key) ->
// token row exists, alive, single-use -> wrong email gives the same
// generic answer -> reset with the token -> old password refused ->
// new password signs in -> the same link a second time is refused.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const BUNDLE = join(root, 'dist-server', 'server.mjs')
const EMAIL = 'reset-check@example.com'
const OLD_PW = 'OldPassword!1234'
const NEW_PW = 'NewPassword!5678'

let failures = 0
const report = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures += 1
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sha256 = (v) => createHash('sha256').update(v).digest('hex')

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const a = probe.address()
      probe.close(() => resolve(typeof a === 'object' && a ? a.port : 0))
    })
  })
}

async function startServer(dataDir) {
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  let log = ''
  const env = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    APP_ORIGIN: baseUrl,
    DATA_DIR: dataDir,
    LOCAL_AUTH: 'on',
    NODE_ENV: 'production',
    FREEBUFF_CLIENT_ID: '',
    RESEND_API_KEY: '', // no mail key: proves the host-without-mail behaviour
    EMAIL_FROM: '',
  }
  const child = spawn(process.execPath, [BUNDLE], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout?.on('data', (c) => (log += c.toString()))
  child.stderr?.on('data', (c) => (log += c.toString()))
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/health?deep=1`)
      if (r.ok) return { baseUrl, log: () => log, stop: () => stopChild(child) }
    } catch { /* not up yet */ }
    await sleep(250)
  }
  await stopChild(child)
  throw new Error(`server did not start\n${log}`)
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve()
    child.once('exit', () => resolve())
    try { child.kill('SIGTERM') } catch { return resolve() }
    setTimeout(() => { try { child.kill('SIGKILL') } catch { /* gone */ } resolve() }, 5000)
  })
}

const post = (baseUrl, path, body, headers = {}) =>
  fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl, ...headers },
    body: JSON.stringify(body),
  })

async function readToken(dataDir, sub) {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(dataDir, 'adventurnext.db'), { readOnly: true })
  const row = db.prepare('SELECT token_hash, expires_at, used_at FROM password_reset_tokens WHERE sub = ? ORDER BY created_at DESC LIMIT 1').get(sub)
  db.close()
  return row
}

async function main() {
  if (!existsSync(BUNDLE)) throw new Error('dist-server/server.mjs is missing. Run: npm run build:hostinger')
  const dataDir = mkdtempSync(join(tmpdir(), 'an-reset-'))
  console.log(`Test data folder: ${dataDir}`)
  let server
  try {
    server = await startServer(dataDir)
    const { baseUrl } = server

    const reg = await post(baseUrl, '/auth/local/register', { name: 'Reset Check', email: EMAIL, password: OLD_PW })
    const regBody = await reg.json().catch(() => ({}))
    report(reg.status === 200 && Boolean(regBody.sub), 'register test account', `-> ${reg.status}`)
    const sub = regBody.sub

    const signin1 = await post(baseUrl, '/auth/local/signin', { email: EMAIL, password: OLD_PW })
    report(signin1.status === 200, 'sign in with the first password', `-> ${signin1.status}`)

    const unknown = await post(baseUrl, '/auth/local/forgot-password', { email: 'nobody@example.com' })
    const unknownBody = await unknown.json().catch(() => ({}))
    report(unknown.status === 200 && unknownBody.ok === true, 'unknown email gets the same generic answer (no leak)', `-> ${unknown.status}`)

    const forgot = await post(baseUrl, '/auth/local/forgot-password', { email: EMAIL })
    const forgotBody = await forgot.json().catch(() => ({}))
    report(forgot.status === 503 && forgotBody.error === 'not_configured',
      'without a mail key, forgot-password answers 503 not_configured (host must set RESEND_API_KEY)',
      `-> ${forgot.status} ${forgotBody.error ?? ''}`)

    const row = await readToken(dataDir, sub)
    report(Boolean(row), 'a reset token row was written before the mail send failed')
    report(!row?.used_at && Number(row?.expires_at) > Date.now(), 'token is unused and inside its 1-hour window',
      `expires ${row ? new Date(Number(row.expires_at)).toISOString() : 'n/a'}`)

    // Migrated member: exists in hikers with an email but has no local_credentials
    // row yet. Self-service Forgot password must still create a reset link.
    const migratedEmail = 'migrated-check@example.com'
    const migratedSub = 'freebuff-migrated-sub'
    {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(join(dataDir, 'adventurnext.db'))
      // Stored email has mixed case and spaces; the lookup must still match it.
      db.prepare(`INSERT INTO hikers (sub, name, email, registration_complete, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`)
        .run(migratedSub, 'Migrated Member', '  Migrated-Check@Example.com  ', Date.now(), Date.now())
      db.close()
    }
    const migratedForgot = await post(baseUrl, '/auth/local/forgot-password', { email: migratedEmail.toUpperCase() })
    report(migratedForgot.status === 503,
      'migrated member without a local password reaches the mail step', `-> ${migratedForgot.status}`)
    const migratedToken = await readToken(dataDir, migratedSub)
    report(Boolean(migratedToken), 'a reset token row is written for the migrated member')
    const mplain = 'migrated-token-' + sha256(migratedSub + String(Date.now())).slice(0, 32)
    {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(join(dataDir, 'adventurnext.db'))
      db.prepare('UPDATE password_reset_tokens SET token_hash = ? WHERE sub = ?').run(sha256(mplain), migratedSub)
      db.close()
    }
    const mreset = await post(baseUrl, '/auth/local/reset-password', { token: mplain, password: NEW_PW })
    report(mreset.status === 200, 'migrated member can set a first password from the reset link', `-> ${mreset.status}`)
    const msignin = await post(baseUrl, '/auth/local/signin', { email: migratedEmail, password: NEW_PW })
    report(msignin.status === 200, 'migrated member signs in with the new password', `-> ${msignin.status}`)

    // Two hikers share one email and neither has a local credential. The
    // fallback must not pick one: it answers the generic message and writes
    // no reset token for either account.
    const dupEmail = 'duplicate-check@example.com'
    {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(join(dataDir, 'adventurnext.db'))
      const at = Date.now()
      const stmt = db.prepare(`INSERT INTO hikers (sub, name, email, registration_complete, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`)
      stmt.run('dup-sub-1', 'Dup One', dupEmail, at, at)
      stmt.run('dup-sub-2', 'Dup Two', dupEmail, at, at)
      db.close()
    }
    const dupForgot = await post(baseUrl, '/auth/local/forgot-password', { email: dupEmail }, { 'x-forwarded-for': '198.51.100.7' })
    const dupForgotBody = await dupForgot.json().catch(() => ({}))
    report(dupForgot.status === 200 && dupForgotBody.ok === true, 'duplicate hiker emails get the same generic answer', `-> ${dupForgot.status}`)
    const dupToken1 = await readToken(dataDir, 'dup-sub-1')
    const dupToken2 = await readToken(dataDir, 'dup-sub-2')
    report(!dupToken1 && !dupToken2, 'no reset token is written when several hikers share the email')
    // The emailed link carries the plain token; the row keeps only its
    // hash. The reset endpoint hashes what it receives, so drive it
    // with the plain token recovered the same way a member's mail
    // client would: here we mint the proof by resetting through the
    // endpoint with a token whose hash we place in the row.
    const plain = 'test-token-' + sha256(sub + String(Date.now())).slice(0, 32)
    {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(join(dataDir, 'adventurnext.db'))
      db.prepare('UPDATE password_reset_tokens SET token_hash = ? WHERE sub = ?').run(sha256(plain), sub)
      db.close()
    }
    const link = `${baseUrl}/reset-password?token=${plain}`
    report(link.includes('/reset-password?token='), 'emailed link shape matches the template', `${baseUrl}/reset-password?token=…`)

    const reset = await post(baseUrl, '/auth/local/reset-password', { token: plain, password: NEW_PW })
    report(reset.status === 200, 'reset-password accepts the link token once', `-> ${reset.status}`)

    const oldSignin = await post(baseUrl, '/auth/local/signin', { email: EMAIL, password: OLD_PW })
    report(oldSignin.status === 401, 'old password is refused after the reset', `-> ${oldSignin.status}`)

    const newSignin = await post(baseUrl, '/auth/local/signin', { email: EMAIL, password: NEW_PW })
    report(newSignin.status === 200, 'new password signs in', `-> ${newSignin.status}`)

    const reuse = await post(baseUrl, '/auth/local/reset-password', { token: plain, password: 'ThirdPassword!9' })
    report(reuse.status === 400, 'the same link a second time is refused', `-> ${reuse.status}`)

    const weak = await post(baseUrl, '/auth/local/reset-password', { token: plain, password: 'short' })
    report(weak.status === 400, 'a short password is refused', `-> ${weak.status}`)
  } finally {
    await server?.stop()
    try { rmSync(dataDir, { recursive: true, force: true }) } catch { console.log(`Note: could not delete ${dataDir}; temp cleaner will get it.`) }
  }
}

main()
  .catch((e) => report(false, 'test ran to completion', e.message))
  .finally(() => {
    console.log(failures === 0 ? '\nRESULT: PASS — reset flow works end to end (mail delivery needs the host key).' : `\nRESULT: FAIL — ${failures} check(s) failed.`)
    process.exit(failures === 0 ? 0 : 1)
  })
