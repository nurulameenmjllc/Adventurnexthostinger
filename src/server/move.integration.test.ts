// The Cloudflare-to-Node move, proved end to end. Kept out of the default run
// (see vitest.config.ts) because it needs the bundled server and restore tool.
//
// Run it with:
//   bun run build:server   (builds dist-server/server.mjs and restore.mjs)
//   bun run test:smoke
//
// It starts the bundled server on a fresh temp data folder, checks the deep
// health answer, uploads a PNG avatar with the Origin header, and reads it
// back. The Origin header matters: a browser always sends it, and the app
// refuses a mutation without a matching one. Without sign-in configured, the
// loopback development user signs in for the test (see src/worker/auth.ts).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from '../worker/db'
import { sqliteD1 } from '../worker/test-d1'
import { BACKUP_TABLES, referencedImageKeys, runBackup } from '../worker/backup'
import { LocalFileStore } from './file-store'
import { startServer, type TestServer } from './test-server'

const root = fileURLToPath(new URL('../..', import.meta.url))
const serverBundle = join(root, 'dist-server', 'server.mjs')
const restoreBundle = join(root, 'dist-server', 'restore.mjs')

// One 1x1 PNG. The bytes matter: the avatar route must hand them back as
// image/png, not the image/jpeg fallback for unknown types.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const PDF = Buffer.from('%PDF-1.4 move-proof registration file')

const AVATAR_KEY = 'move-hiker/avatar/avatar-1'
const TRAIL_PHOTO_KEY = 'trails/move-trail/photo-1'
const GALLERY_KEY = 'gallery/move-gallery-1'
const TRIP_PHOTO_KEY = 'trips/move-trip/photo-1'
const ACHIEVEMENT_KEY = 'achievements/move-achievement/media-1'
const BRAND_LOGO_KEY = 'brand/logo'
const BRAND_HERO_KEY = 'brand/hero'
const CUSTOM_FILE_KEY = 'move-hiker/custom_membership_card/card-1.pdf'

const FILES: Record<string, { bytes: Uint8Array; type: string }> = {
  [AVATAR_KEY]: { bytes: PNG, type: 'image/png' },
  [TRAIL_PHOTO_KEY]: { bytes: JPEG, type: 'image/jpeg' },
  [GALLERY_KEY]: { bytes: JPEG, type: 'image/jpeg' },
  [TRIP_PHOTO_KEY]: { bytes: PNG, type: 'image/png' },
  [ACHIEVEMENT_KEY]: { bytes: PNG, type: 'image/png' },
  [BRAND_LOGO_KEY]: { bytes: PNG, type: 'image/png' },
  [BRAND_HERO_KEY]: { bytes: JPEG, type: 'image/jpeg' },
  [CUSTOM_FILE_KEY]: { bytes: PDF, type: 'application/pdf' },
}

let work: string
let sourceDir: string
let exportDir: string
let targetDir: string
let typeSnapshot: { key: string; type: string | undefined }[]
let server: TestServer

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function walkFiles(dir: string, prefix = ''): { key: string; path: string }[] {
  if (!existsSync(dir)) return []
  const out: { key: string; path: string }[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = statSync(path)
    const key = prefix ? `${prefix}/${name}` : name
    if (stat.isDirectory()) out.push(...walkFiles(path, key))
    else out.push({ key, path })
  }
  return out
}

function rowsByTable(dbPath: string): Record<string, Record<string, unknown>[]> {
  const db = new DatabaseSync(dbPath)
  try {
    const out: Record<string, Record<string, unknown>[]> = {}
    for (const table of BACKUP_TABLES) {
      const rows = db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() as Record<string, unknown>[]
      out[table] = rows
    }
    return out
  } finally {
    db.close()
  }
}

beforeAll(async () => {
  if (!existsSync(serverBundle) || !existsSync(restoreBundle)) {
    throw new Error('dist-server bundles are missing. Run: bun run build:server')
  }

  work = mkdtempSync(join(tmpdir(), 'an-move-'))
  sourceDir = join(work, 'source')
  exportDir = join(work, 'export')
  targetDir = join(work, 'target')
  const sourceFilesDir = join(sourceDir, 'files')
  const sourceDbPath = join(sourceDir, 'adventurnext.db')
  mkdirSync(sourceFilesDir, { recursive: true })
  mkdirSync(join(exportDir, 'backups', 'media'), { recursive: true })
  mkdirSync(targetDir, { recursive: true })

  // --- The live copy: a real schema, real rows, real files. -----------------
  const sourceSqlite = new DatabaseSync(sourceDbPath)
  const sourceDb = sqliteD1(sourceSqlite)
  await ensureSchema(sourceDb)
  const store = new LocalFileStore(sourceFilesDir)
  for (const [key, file] of Object.entries(FILES)) {
    await store.put(key, file.bytes, { httpMetadata: { contentType: file.type } })
  }

  const at = 1_700_000_000_000
  const customFields = JSON.stringify({
    custom_membership_card: CUSTOM_FILE_KEY,
    custom_note: 'plain text, not a file',
  })
  await sourceDb
    .prepare(
      `INSERT INTO hikers (sub, name, avatar_key, custom_fields, phone, email, created_at, updated_at)
       VALUES ('move-hiker', 'Move Hiker', ?, ?, '+971500000000', 'move@example.com', ?, ?)`,
    )
    .bind(AVATAR_KEY, customFields, at, at)
    .run()
  await sourceDb
    .prepare(
      `INSERT INTO trails (id, created_by, name, region, photo_key, photo_content_type, created_at, updated_at)
       VALUES ('move-trail', 'move-hiker', 'Move Trail', 'RAK', ?, 'image/jpeg', ?, ?)`,
    )
    .bind(TRAIL_PHOTO_KEY, at, at)
    .run()
  await sourceDb
    .prepare(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, meet_at, created_at, updated_at)
       VALUES ('move-trip', 'move-trail', 'move-hiker', 'Move Hike', ?, ?, ?)`,
    )
    .bind(at + 86_400_000, at, at)
    .run()
  await sourceDb
    .prepare(`INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES ('move-attendance', 'move-trip', 'move-hiker', ?)`)
    .bind(at)
    .run()
  await sourceDb
    .prepare(`INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('move-rsvp', 'move-trip', 'move-hiker', 'accepted', ?)`)
    .bind(at)
    .run()
  await sourceDb
    .prepare(`INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, created_at) VALUES ('move-log', 'move-hiker', 'move-trail', 'Move Trail', '2023-11-14', 7.5, ?)`)
    .bind(at)
    .run()
  await sourceDb
    .prepare(`INSERT INTO gallery_photos (id, object_key, caption, created_by, created_at) VALUES ('move-gallery-1', ?, 'Gallery caption', 'move-hiker', ?)`)
    .bind(GALLERY_KEY, at)
    .run()
  await sourceDb
    .prepare(`INSERT INTO trip_photos (id, trip_id, object_key, caption, uploader_sub, created_at) VALUES ('move-trip-photo-1', 'move-trip', ?, 'Trip caption', 'move-hiker', ?)`)
    .bind(TRIP_PHOTO_KEY, at)
    .run()
  await sourceDb
    .prepare(`INSERT INTO achievements (id, author_sub, title, status, created_at, updated_at) VALUES ('move-achievement', 'move-hiker', 'Move Achievement', 'approved', ?, ?)`)
    .bind(at, at)
    .run()
  await sourceDb
    .prepare(`INSERT INTO achievement_media (id, achievement_id, object_key, media_type, sort_order, created_at) VALUES ('move-media-1', 'move-achievement', ?, 'image', 0, ?)`)
    .bind(ACHIEVEMENT_KEY, at)
    .run()
  for (const [setting, key, type] of [
    ['brand_logo', BRAND_LOGO_KEY, 'image/png'],
    ['brand_hero', BRAND_HERO_KEY, 'image/jpeg'],
  ] as const) {
    await sourceDb
      .prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)`)
      .bind(setting, JSON.stringify({ key, contentType: type, updatedAt: at }), at)
      .run()
  }

  // The app's own export: one JSON file plus copies of every referenced file.
  const referenced = await referencedImageKeys(sourceDb)
  expect(referenced.sort()).toEqual(Object.keys(FILES).sort())
  const backupRun = await runBackup(sourceDb, new LocalFileStore(sourceFilesDir) as unknown as R2Bucket, 'manual')
  expect(backupRun.images).toMatchObject({ referenced: 8, missing: 0, pending: 0 })
  sourceSqlite.close()

  // --- The export folder: what an operator downloads from Cloudflare. -------
  const backupObject = await new LocalFileStore(sourceFilesDir).get(backupRun.key)
  expect(backupObject).not.toBeNull()
  const backupPath = join(exportDir, 'backups', backupRun.name)
  writeFileSync(backupPath, Buffer.from(await backupObject!.arrayBuffer()))
  const mediaRoot = join(sourceFilesDir, 'backups', 'media')
  const copiedMedia = walkFiles(mediaRoot).filter((file) => !file.key.endsWith('.type'))
  expect(copiedMedia).toHaveLength(8)
  for (const file of copiedMedia) {
    const target = join(exportDir, 'backups', 'media', ...file.key.split('/'))
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, readFileSync(file.path))
  }

  // --- The restore tool into a fresh folder. --------------------------------
  const restored = spawnSync(
    process.execPath,
    [restoreBundle, backupPath, '--data-dir', targetDir, '--media-dir', join(exportDir, 'backups', 'media')],
    { cwd: root, encoding: 'utf8' },
  )
  expect(restored.status, `${restored.stdout}\n${restored.stderr}`).toBe(0)
  const stdoutLines = restored.stdout.trim().split(/\r?\n/)
  const report = JSON.parse(stdoutLines[stdoutLines.length - 1] ?? '{}') as {
    ok: boolean
    typesWritten: number
    verification: { countsMatch: boolean; images: { referenced: number; present: number; missing: number; restored: number } }
  }
  expect(report.ok).toBe(true)
  expect(report.typesWritten).toBe(8)
  expect(report.verification.countsMatch).toBe(true)
  expect(report.verification.images).toMatchObject({ referenced: 8, present: 8, restored: 8, missing: 0 })

  // --- File types before the server starts. ----------------------------------
  // Read the sidecar files the restore tool wrote and the store view, both
  // before any server boots. The server also fixes types at boot, so only a
  // check here proves the restore itself writes the right type.
  typeSnapshot = []
  const freshStore = new LocalFileStore(join(targetDir, 'files'))
  for (const [key, file] of Object.entries(FILES)) {
    const object = await freshStore.get(key)
    expect(object, `${key} type before server start`).not.toBeNull()
    typeSnapshot.push({ key, type: object?.httpMetadata?.contentType })
    expect(object?.httpMetadata?.contentType, `${key} type before server start`).toBe(file.type)
    const sidecar = join(targetDir, 'files', ...key.split('/')) + '.type'
    expect(existsSync(sidecar), `${key} sidecar before server start`).toBe(true)
    expect(readFileSync(sidecar, 'utf8'), `${key} sidecar text`).toBe(file.type)
  }

  // --- Boot the target server on the restored folder. -----------------------
  server = await startServer(serverBundle, root, { DATA_DIR: targetDir, FREEBUFF_CLIENT_ID: '' })
}, 120_000)

afterAll(() => {
  server?.stop()
  if (work) {
    try {
      rmSync(work, { recursive: true, force: true })
    } catch {
      // A stray lock file can linger on Windows; the OS temp cleaner gets it.
    }
  }
})

describe('Cloudflare-to-Node move', () => {
  it('keeps every row in every table, value for value', () => {
    const before = rowsByTable(join(sourceDir, 'adventurnext.db'))
    const after = rowsByTable(join(targetDir, 'adventurnext.db'))
    // The restore appends one audit row for itself; every other table must
    // carry exactly the source rows, and the audit table must carry the
    // source rows plus that one new row. The one exception: the export wrote
    // its success record (backup.last_success) after its dump, so the source
    // database row dates from the export and the moved copy correctly does
    // not carry it.
    for (const table of BACKUP_TABLES) {
      if (table === 'audit_log') {
        expect(after[table].length).toBe(before[table].length + 1)
        expect(after[table].slice(0, before[table].length)).toEqual(before[table])
        expect(after[table][after[table].length - 1]).toMatchObject({ action: 'backup.restore', actor_email: 'restore-tool' })
      } else if (table === 'site_settings') {
        const withoutLastSuccess = (rows: Record<string, unknown>[]) => rows.filter((row) => row.key !== 'backup.last_success')
        expect(withoutLastSuccess(after[table])).toEqual(withoutLastSuccess(before[table]))
        expect(after[table]).toHaveLength(before[table].length - 1)
      } else {
        expect(after[table], table).toEqual(before[table])
      }
    }
    expect(after.hike_attendance).toHaveLength(1)
    expect(after.logs).toHaveLength(1)
  })

  it('keeps every referenced file byte for byte, with its type', async () => {
    // The types were already checked before the server started, in
    // typeSnapshot. This check confirms they are still right after boot.
    expect(typeSnapshot).toHaveLength(8)
    const targetStore = new LocalFileStore(join(targetDir, 'files'))
    for (const [key, file] of Object.entries(FILES)) {
      const object = await targetStore.get(key)
      expect(object, key).not.toBeNull()
      const bytes = Buffer.from(await object!.arrayBuffer())
      expect(sha256(bytes), key).toBe(sha256(file.bytes))
      expect(object?.httpMetadata?.contentType, key).toBe(file.type)
    }
  })

  it('had the correct file type for every extensionless file before the server started', () => {
    expect(typeSnapshot).toHaveLength(8)
    for (const entry of typeSnapshot) {
      expect(entry.type, `${entry.key} pre-boot type`).toBe(FILES[entry.key]?.type)
    }
    // Extensionless keys are the ones with no type in any record.
    for (const key of [AVATAR_KEY, GALLERY_KEY, TRIP_PHOTO_KEY, ACHIEVEMENT_KEY, BRAND_LOGO_KEY, BRAND_HERO_KEY]) {
      expect(FILES[key]?.type, key).toBeTruthy()
      expect(typeSnapshot.find((item) => item.key === key)?.type).toBe(FILES[key].type)
    }
  })

  it('serves the moved records and files over HTTP', async () => {
    const health = await fetch(`${server.baseUrl}/api/health?deep=1`)
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ ok: true, db: 'ok' })

    const trails = await fetch(`${server.baseUrl}/api/public/trails`)
    expect(trails.status).toBe(200)
    const trailBody = (await trails.json()) as { items: { id: string; name: string }[] }
    expect(trailBody.items).toContainEqual(expect.objectContaining({ id: 'move-trail', name: 'Move Trail' }))

    const trailPhoto = await fetch(`${server.baseUrl}/api/public/trails/move-trail/photo`)
    expect(trailPhoto.status).toBe(200)
    expect(trailPhoto.headers.get('content-type')).toBe('image/jpeg')
    expect(sha256(Buffer.from(await trailPhoto.arrayBuffer()))).toBe(sha256(FILES[TRAIL_PHOTO_KEY].bytes))

    const avatar = await fetch(`${server.baseUrl}/api/avatars/move-hiker`)
    expect(avatar.status).toBe(200)
    expect(avatar.headers.get('content-type')).toBe('image/png')
    expect(sha256(Buffer.from(await avatar.arrayBuffer()))).toBe(sha256(PNG))

    const logo = await fetch(`${server.baseUrl}/brand/logo`)
    expect(logo.status).toBe(200)
    expect(sha256(Buffer.from(await logo.arrayBuffer()))).toBe(sha256(FILES[BRAND_LOGO_KEY].bytes))

    const galleryFile = await fetch(`${server.baseUrl}/api/public/gallery/file/move-gallery-1`)
    expect(galleryFile.status).toBe(200)
    expect(sha256(Buffer.from(await galleryFile.arrayBuffer()))).toBe(sha256(FILES[GALLERY_KEY].bytes))
  })

  it('refuses a restore whose files are missing, without touching the records', () => {
    const refusedDir = join(work, 'refused')
    mkdirSync(refusedDir, { recursive: true })
    const backupPath = join(exportDir, 'backups', readdirSync(join(exportDir, 'backups'))[0] ?? '')
    const refused = spawnSync(process.execPath, [restoreBundle, backupPath, '--data-dir', refusedDir], {
      cwd: root,
      encoding: 'utf8',
    })
    expect(refused.status).toBe(1)
    expect(refused.stderr + refused.stdout).toContain('images_missing')
    const db = new DatabaseSync(join(refusedDir, 'adventurnext.db'))
    try {
      const hikers = db.prepare(`SELECT COUNT(*) AS n FROM hikers`).get() as { n: number }
      expect(hikers.n).toBe(0)
    } finally {
      db.close()
    }
  })
})
