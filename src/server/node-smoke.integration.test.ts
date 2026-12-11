// Smoke test for the portable Node server. It is kept out of the default unit
// run (see vitest.config.ts): it needs a real bundle and a real server process.
//
// Run it with:
//   bun run build:server   (build dist-server/server.mjs first)
//   bun run test:smoke
//
// It starts the bundled server on a fresh temp data folder, checks the deep
// health answer, uploads a PNG avatar with the Origin header, and reads it
// back. The Origin header matters: a browser always sends it, and the app
// refuses a mutation without a matching one. Without sign-in configured, the
// loopback development user signs in for the test (see src/worker/auth.ts).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { startServer, type TestServer } from './test-server'

const root = fileURLToPath(new URL('../..', import.meta.url))
const bundle = join(root, 'dist-server', 'server.mjs')

// One 1x1 PNG. The bytes matter: the avatar route must hand them back as
// image/png, not the image/jpeg fallback for unknown types.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/** The loopback development user's mailbox (src/worker/auth.ts). */
const DEV_EMAIL = 'alex@adventurnext.club'

let server: TestServer
let dataDir: string

beforeAll(async () => {
  if (!existsSync(bundle)) {
    throw new Error('dist-server/server.mjs is missing. Run: bun run build:server')
  }
  dataDir = mkdtempSync(join(tmpdir(), 'an-smoke-'))
  // A fresh folder has no sign-in keys, so the loopback development user
  // is the member for this test. Naming that user as the master admin lets the
  // test read the admin screens a real operator needs after a move.
  server = await startServer(bundle, root, {
    DATA_DIR: dataDir,
    FREEBUFF_CLIENT_ID: '',
    MASTER_ADMIN_EMAIL: DEV_EMAIL,
  })

  // The avatar upload needs a hiker row for the development user. The app
  // creates one on the guarded home read; do that over HTTP, then set the
  // avatar key column only through the upload itself below.
  const me = await fetch(`${server.baseUrl}/api/me`)
  expect(me.status, server.log()).toBe(200)
}, 60_000)

afterAll(() => {
  server?.stop()
  if (dataDir) {
    try {
      rmSync(dataDir, { recursive: true, force: true })
    } catch {
      // A stray lock file can linger on Windows; the OS temp cleaner gets it.
    }
  }
})

describe('portable Node server smoke test', () => {
  it('answers the deep health check with a working database', async () => {
    const response = await fetch(`${server.baseUrl}/api/health?deep=1`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { ok: boolean; db: string }
    expect(body.ok).toBe(true)
    expect(body.db).toBe('ok')
    expect(server.log()).toContain('Adventur Next listening')
  })

  it('takes the due backup itself and shows the file in the admin list', async () => {
    // A fresh folder has no backup, so the first signed-in request offers the
    // due run (src/worker/traffic.ts). The Node server takes it in the
    // background and writes the file into its own data folder.
    const backupDir = join(dataDir, 'files', 'backups')
    const deadline = Date.now() + 20_000
    let names: string[] = []
    while (Date.now() < deadline) {
      names = existsSync(backupDir) ? readdirSync(backupDir).filter((name) => /^backup-.*\.json$/.test(name)) : []
      if (names.length > 0) break
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    expect(names.length, server.log()).toBeGreaterThan(0)

    const response = await fetch(`${server.baseUrl}/api/admin/backups`)
    expect(response.status, await response.clone().text()).toBe(200)
    const body = (await response.json()) as { items: { name: string; size: number }[] }
    expect(body.items.map((item) => item.name)).toEqual(expect.arrayContaining(names))
    expect(body.items[0]?.size).toBeGreaterThan(0)
  })

  it('copies the newest backup off the host with the bundled tool', () => {
    // The documented command, run against the folder the server wrote above.
    const out = mkdtempSync(join(tmpdir(), 'an-copy-'))
    try {
      const run = spawnSync(
        process.execPath,
        [join(root, 'dist-server', 'copy-backup.mjs'), '--data-dir', dataDir, '--to', out],
        { encoding: 'utf8' },
      )
      expect(run.status, run.stderr).toBe(0)
      expect(run.stdout).toContain('copied backup-')
      const names = readdirSync(out).filter((name) => /^backup-.*\.json$/.test(name))
      expect(names).toHaveLength(1)
      expect(JSON.parse(readFileSync(join(out, names[0]!), 'utf8'))).toMatchObject({ format: 'adventur-next-backup' })
    } finally {
      try {
        rmSync(out, { recursive: true, force: true })
      } catch {
        // A stray lock file can linger on Windows; the OS temp cleaner gets it.
      }
    }
  })

  it('refuses the development user when a proxy adds its headers', async () => {
    // A proxy that rewrites Host makes the request look local. Its own headers
    // must stop the development sign-in instead.
    const response = await fetch(`${server.baseUrl}/api/me`, {
      headers: { 'x-forwarded-host': 'www.adventurnext.com' },
    })
    expect(response.status, server.log()).toBe(401)
  })

  it('refuses the development user on a production host with no app origin', async () => {
    // The reported case: a Node host without APP_ORIGIN falls back to a local
    // address, so only NODE_ENV=production can close the development sign-in.
    const dir = mkdtempSync(join(tmpdir(), 'an-smoke-prod-'))
    const prod = await startServer(
      bundle,
      root,
      { DATA_DIR: dir, FREEBUFF_CLIENT_ID: '', NODE_ENV: 'production' },
      ['APP_ORIGIN'],
    )
    try {
      const health = await fetch(`${prod.baseUrl}/api/health?deep=1`)
      expect(health.status, prod.log()).toBe(200)
      const me = await fetch(`${prod.baseUrl}/api/me`)
      expect(me.status, prod.log()).toBe(401)
      // The server fell back to a local address, so only NODE_ENV closed the gap.
      expect(prod.log()).toContain('app origin http://localhost')
    } finally {
      prod.stop()
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // A stray lock file can linger on Windows; the OS temp cleaner gets it.
      }
    }
  })

  it('uploads a PNG avatar with the Origin header and reads it back as image/png', async () => {
    // A browser upload always carries the same Origin as the page. Without
    // it the app refuses the mutation; with it the upload succeeds.
    const form = new FormData()
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'avatar.png')

    const upload = await fetch(`${server.baseUrl}/api/me/avatar`, {
      method: 'PUT',
      headers: { Origin: server.baseUrl },
      body: form,
    })
    expect(upload.status, await upload.clone().text()).toBe(200)
    expect(await upload.json()).toMatchObject({ ok: true })

    const readBack = await fetch(`${server.baseUrl}/api/avatars/dev-user`)
    expect(readBack.status).toBe(200)
    expect(readBack.headers.get('content-type')).toBe('image/png')
    const bytes = Buffer.from(await readBack.arrayBuffer())
    expect(bytes.equals(PNG)).toBe(true)
  })

  it('stores the avatar with a type sidecar next to the file', () => {
    const db = new DatabaseSync(join(dataDir, 'adventurnext.db'))
    const row = db.prepare('SELECT avatar_key FROM hikers WHERE sub = ?').get('dev-user') as { avatar_key?: string } | undefined
    db.close()
    expect(row?.avatar_key).toBeTruthy()
    const avatarPath = join(dataDir, 'files', ...(row?.avatar_key ?? '').split('/'))
    expect(existsSync(avatarPath)).toBe(true)
    expect(existsSync(`${avatarPath}.type`)).toBe(true)
  })
})
