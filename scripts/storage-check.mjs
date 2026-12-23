// Storage survival test for the Hostinger copy.
//
// The one fact that must be true on Hostinger: the site's data folder
// (DATA_DIR) survives the things a host does to an app — a process
// restart, and a redeploy that replaces the build folder. This script
// proves it with a real sign-in, a real database row, and a real
// uploaded file (an avatar image), checked by byte-for-byte hash.
//
// Local proof (default). Needs a built server/client. Run:
//   npm run build:hostinger
//   npm run storage:check
// It uses a fresh temp data folder, then stops and restarts the
// server, then rebuilds the whole app (the same replacement a
// Hostinger redeploy does) and starts it again on the SAME data
// folder. The test account must sign in and the avatar must match
// after every step. Temp data is deleted at the end unless
// --keep-data is given.
//
// Hostinger proof (two short runs, with a panel action between):
//   node scripts/storage-check.mjs write --base-url <TEMP_URL>
//   ... in the Hostinger panel: Restart the app, then Deploy again ...
//   node scripts/storage-check.mjs check --base-url <TEMP_URL>
// See docs/hostinger-storage-test.md for the panel steps.
//
// Test account defaults are fake and test-only. Override with
// --email / --password. Delete the account after the test.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const BUNDLE = join(root, 'dist-server', 'server.mjs')

// One real 1x1 PNG (same test image as the smoke test). The bytes are
// the proof: after restart and redeploy the read-back must equal them.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const PNG_SHA256 = createHash('sha256').update(PNG).digest('hex')

const args = process.argv.slice(2)
const mode = args[0] && !args[0].startsWith('--') ? args[0] : 'local'
const flag = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const EMAIL = flag('--email', 'storage-check@example.com')
const PASSWORD = flag('--password', 'StorageCheck!1234')
const BASE_URL = flag('--base-url', '').replace(/\/+$/, '')
const KEEP_DATA = args.includes('--keep-data')
const SKIP_REBUILD = args.includes('--skip-rebuild')

let failures = 0
function report(ok, label, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures += 1
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => resolve(port))
    })
  })
}

async function startLocalServer(dataDir) {
  const port = await freePort()
  const baseUrl = `http://127.0.0.1:${port}`
  let log = ''
  // Never set or replace ADMIN_EMAILS or MASTER_ADMIN_EMAIL here. The storage
  // proof does not need admin rights, and a test must never substitute a test
  // address when the host already configured an administrator.
  const env = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    APP_ORIGIN: baseUrl,
    DATA_DIR: dataDir,
    LOCAL_AUTH: 'on',
    NODE_ENV: 'production',
    FREEBUFF_CLIENT_ID: '',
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
  stopChild(child)
  throw new Error(`server did not start\n${log}`)
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve()
    const done = () => resolve()
    child.once('exit', done)
    try { child.kill('SIGTERM') } catch { return resolve() }
    setTimeout(() => { try { child.kill('SIGKILL') } catch { /* gone */ } resolve() }, 5000)
  })
}

function cookieFrom(response) {
  const set = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  const first = set[0] ?? response.headers.get('set-cookie') ?? ''
  return first.split(';')[0]
}

async function signIn(baseUrl) {
  const r = await fetch(`${baseUrl}/auth/local/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  if (!r.ok) throw new Error(`sign-in failed (${r.status})`)
  return cookieFrom(r)
}

async function register(baseUrl) {
  const r = await fetch(`${baseUrl}/auth/local/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({ name: 'Storage Check', email: EMAIL, password: PASSWORD }),
  })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`register failed (${r.status}) ${JSON.stringify(body).slice(0, 200)}`)
  return { cookie: cookieFrom(r), sub: body.sub }
}

async function uploadAvatar(baseUrl, cookie) {
  const form = new FormData()
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'avatar.png')
  const r = await fetch(`${baseUrl}/api/me/avatar`, {
    method: 'PUT',
    headers: { Origin: baseUrl, Cookie: cookie },
    body: form,
  })
  if (!r.ok) throw new Error(`avatar upload failed (${r.status}) ${(await r.text()).slice(0, 200)}`)
}

async function readAvatar(baseUrl, sub, cookie) {
  const headers = cookie ? { Cookie: cookie } : {}
  const r = await fetch(`${baseUrl}/api/avatars/${encodeURIComponent(sub)}`, { headers })
  if (!r.ok) throw new Error(`avatar read failed (${r.status})`)
  return Buffer.from(await r.arrayBuffer())
}

async function checkAvatar(baseUrl, cookie, sub, label) {
  const me = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: cookie } })
  report(me.status === 200, `${label}: signed-in account still works`, `GET /api/me -> ${me.status}`)
  const bytes = await readAvatar(baseUrl, sub, cookie)
  report(sha256(bytes) === PNG_SHA256, `${label}: uploaded file survives, byte-for-byte`, `sha256 ${sha256(bytes).slice(0, 12)}…`)
}

async function checkFilesOnDisk(dataDir, sub) {
  const dbPath = join(dataDir, 'adventurnext.db')
  report(existsSync(dbPath), 'database file exists in DATA_DIR', dbPath)
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(dbPath, { readOnly: true })
    const cred = db.prepare('SELECT email FROM local_credentials WHERE lower(email) = ?').get(EMAIL)
    report(Boolean(cred), 'test account row is in the database file', EMAIL)
    const hiker = db.prepare('SELECT avatar_key FROM hikers WHERE sub = ?').get(sub)
    const key = hiker?.avatar_key
    db.close()
    report(Boolean(key), 'avatar key is recorded in the database', String(key ?? 'none'))
    if (key) {
      const p = join(dataDir, 'files', ...key.split('/'))
      report(existsSync(p), 'uploaded file exists in DATA_DIR/files', p)
    }
  } catch (e) {
    console.log(`SKIP  database row check — ${e.message} (server checks above still prove the data)`)
  }
}

// --- Hostinger mode -----------------------------------------------------------

async function hostingerWrite() {
  if (!BASE_URL) throw new Error('write mode needs --base-url <TEMP_URL>')
  let cookie, sub
  try {
    cookie = await signIn(BASE_URL)
    console.log(`Signed in with the existing test account at ${BASE_URL}`)
    // The sub is needed to read the avatar back; get it from /api/me.
    const me = await (await fetch(`${BASE_URL}/api/me`, { headers: { Cookie: cookie } })).json()
    sub = me?.sub ?? me?.hiker?.sub ?? me?.user?.sub
  } catch {
    ;({ cookie, sub } = await register(BASE_URL))
    console.log(`Registered the test account at ${BASE_URL}`)
  }
  await fetch(`${BASE_URL}/api/me`, { headers: { Cookie: cookie } })
  await uploadAvatar(BASE_URL, cookie)
  if (!sub) throw new Error('could not learn the account id (sub) from /api/me')
  const bytes = await readAvatar(BASE_URL, sub, cookie)
  report(sha256(bytes) === PNG_SHA256, 'write: uploaded file reads back', `account ${sub}`)
  console.log('\nNow, in the Hostinger panel:')
  console.log('1. Restart the app.  2. Run: node scripts/storage-check.mjs check --base-url ' + BASE_URL)
  console.log('3. Deploy again in the panel.  4. Run the same check command again.')
  console.log('Both checks must PASS. Then delete the test account.')
}

async function hostingerCheck() {
  if (!BASE_URL) throw new Error('check mode needs --base-url <TEMP_URL>')
  const cookie = await signIn(BASE_URL)
  const me = await (await fetch(`${BASE_URL}/api/me`, { headers: { Cookie: cookie } })).json()
  const sub = me?.sub ?? me?.hiker?.sub ?? me?.user?.sub
  if (!sub) throw new Error('could not learn the account id (sub) from /api/me')
  await checkAvatar(BASE_URL, cookie, sub, 'check')
}

// --- Local proof --------------------------------------------------------------

async function localProof() {
  if (!existsSync(BUNDLE)) throw new Error('dist-server/server.mjs is missing. Run: npm run build:hostinger')
  const dataDir = mkdtempSync(join(tmpdir(), 'an-storage-'))
  console.log(`Data folder for this test: ${dataDir}`)
  let server
  try {
    server = await startLocalServer(dataDir)
    report(server.log().includes(`database ${join(dataDir, 'adventurnext.db')}`) ||
      server.log().includes('adventurnext.db'), 'server booted on the test data folder')
    const { cookie, sub } = await register(server.baseUrl)
    await fetch(`${server.baseUrl}/api/me`, { headers: { Cookie: cookie } })
    await uploadAvatar(server.baseUrl, cookie)
    report(true, 'test account registered and avatar uploaded', `account ${sub}`)
    await checkFilesOnDisk(dataDir, sub)

    await server.stop()
    await sleep(300)
    server = await startLocalServer(dataDir)
    await checkAvatar(server.baseUrl, await signIn(server.baseUrl), sub, 'after restart')

    if (!SKIP_REBUILD) {
      await server.stop()
      await sleep(300)
      // Use one shell string: Node 26 refuses to spawn .cmd files directly on Windows.
      const build = spawnSync('npm run build:hostinger', { cwd: root, encoding: 'utf8', shell: true })
      report(build.status === 0, 'second deploy: full rebuild succeeded', build.status === 0 ? '' : (build.error?.message || build.stderr || build.stdout || '').slice(-300))
      server = await startLocalServer(dataDir)
      await checkAvatar(server.baseUrl, await signIn(server.baseUrl), sub, 'after rebuild (second deploy)')
    }
  } finally {
    await server?.stop()
    if (KEEP_DATA) {
      console.log(`Kept data folder: ${dataDir}`)
    } else {
      try { rmSync(dataDir, { recursive: true, force: true }) } catch { console.log(`Note: could not delete ${dataDir}; the OS temp cleaner will get it.`) }
    }
  }
}

try {
  if (mode === 'write') await hostingerWrite()
  else if (mode === 'check') await hostingerCheck()
  else await localProof()
} catch (e) {
  report(false, 'test ran to completion', e.message)
}
console.log(failures === 0 ? '\nRESULT: PASS — data survived every step.' : `\nRESULT: FAIL — ${failures} check(s) failed.`)
process.exit(failures === 0 ? 0 : 1)
