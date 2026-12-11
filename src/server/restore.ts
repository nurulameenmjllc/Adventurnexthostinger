// Headless restore for a move: put a downloaded backup and its copied files
// into a fresh Node data folder, with the same code the site's own restore
// button runs (src/worker/backup.ts).
//
// Usage:
//   node dist-server/restore.mjs <backup.json> [--data-dir <folder>]
//     [--media-dir <folder>] [--allow-broken-images]
//
// Settings (environment): DATA_DIR, DB_PATH, FILES_DIR (same as the server).
// The media folder is the exported backups/media/ tree: each file inside it
// is copied into the file store under backups/media/<key> first, so the
// shared restore can heal every referenced key from its copy. Without a
// media folder, files already at their own keys are kept as they are.
//
// The tool prints one JSON line at the end with the verification the shared
// restore computed, and exits non-zero when the counts do not match, when a
// count is wrong, or when referenced images are missing (unless
// --allow-broken-images was given). A move is only done when it exits 0.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'

import { ensureSchema } from '../worker/db'
import { MEDIA_PREFIX, RestoreImagesMissingError, parseBackup, restoreBackup } from '../worker/backup'
import { openSqliteDatabase } from './sqlite-db'
import { openFileStore } from './file-store'

interface Args {
  backupPath: string | null
  dataDir: string
  mediaDir: string | null
  allowBrokenImages: boolean
}

function parseArgs(argv: string[]): Args {
  const dataDir = process.env.DATA_DIR ?? join(process.cwd(), 'data')
  const args: Args = {
    backupPath: null,
    dataDir,
    mediaDir: null,
    allowBrokenImages: false,
  }
  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--data-dir') args.dataDir = argv[++index] ?? args.dataDir
    else if (arg === '--media-dir') args.mediaDir = argv[++index] ?? null
    else if (arg === '--allow-broken-images') args.allowBrokenImages = true
    else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`)
    else if (!args.backupPath) args.backupPath = arg
    else throw new Error(`Unexpected argument: ${arg}`)
  }
  if (!args.backupPath) {
    throw new Error('Usage: node dist-server/restore.mjs <backup.json> [--data-dir <folder>] [--media-dir <folder>] [--allow-broken-images]')
  }
  return args
}

/** Copies one exported backups/media/ tree into the file store, key for key. */
async function copyMediaTree(files: R2Bucket, mediaDir: string): Promise<number> {
  const root = resolve(mediaDir)
  if (!existsSync(root)) throw new Error(`Media folder not found: ${mediaDir}`)
  let copied = 0
  for (const relativePath of readdirSync(root, { recursive: true })) {
    const path = join(root, relativePath)
    if (!statSync(path).isFile()) continue
    const relative = relativePath.split(sep).join('/')
    await files.put(`${MEDIA_PREFIX}${relative}`, readFileSync(path))
    copied += 1
  }
  return copied
}

/**
 * The type each record carries for its file, by key. Only trail photos and
 * brand images carry a type in a record; every other file gets its type
 * from its bytes, stamped by the same backfill the server runs at boot.
 * A stored value wins over the bytes.
 */
function recordTypes(backup: ReturnType<typeof parseBackup>): [string, string][] {
  const types: [string, string][] = []
  for (const row of backup.tables.trails ?? []) {
    if (typeof row.photo_key === 'string' && typeof row.photo_content_type === 'string' && row.photo_content_type) types.push([row.photo_key, row.photo_content_type])
  }
  for (const row of backup.tables.site_settings ?? []) {
    if (row.key !== 'brand_logo' && row.key !== 'brand_hero') continue
    try {
      const stored = JSON.parse(String(row.value ?? '')) as { key?: unknown; contentType?: unknown }
      if (typeof stored.key === 'string' && typeof stored.contentType === 'string' && stored.contentType) types.push([stored.key, stored.contentType])
    } catch {
      // A malformed setting has no type to carry; the file still restores.
    }
  }
  return types
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv)
  const backupPath = resolve(args.backupPath as string)
  if (!existsSync(backupPath)) throw new Error(`Backup file not found: ${backupPath}`)
  const dbPath = process.env.DB_PATH ?? join(args.dataDir, 'adventurnext.db')
  const filesDir = process.env.FILES_DIR ?? join(args.dataDir, 'files')
  mkdirSync(args.dataDir, { recursive: true })
  mkdirSync(filesDir, { recursive: true })

  const db = openSqliteDatabase(dbPath)
  const files = openFileStore({ dir: filesDir })
  await ensureSchema(db)

  const mediaCopied = args.mediaDir ? await copyMediaTree(files, args.mediaDir) : 0

  const backup = parseBackup(new TextDecoder().decode(readFileSync(backupPath)))
  // Stamp the correct type on every copied file during this restore, before
  // the server ever starts. The record value wins when a record carries one
  // (trail photos, brand images); every other key is read from its own bytes
  // by the same backfill the server runs at boot. That covers extensionless
  // keys (avatars, gallery and trip photos) that carry no type in any record.
  let typesWritten = files.backfillTypes()
  const seen = new Set<string>()
  for (const [key, type] of recordTypes(backup)) {
    if (seen.has(key)) continue
    seen.add(key)
    for (const candidate of [`${MEDIA_PREFIX}${key}`, key]) {
      const object = await files.get(candidate)
      if (!object || object.httpMetadata?.contentType === type) continue
      await files.put(candidate, await object.arrayBuffer(), { httpMetadata: { contentType: type } })
      typesWritten += 1
    }
  }
  // The live keys are stamped by the shared restore, which copies the type
  // from each media copy. Files already at their own key (no media folder)
  // got their type from the backfill above, because backfillTypes walks the
  // whole store.
  let result
  try {
    result = await restoreBackup(db, files, backup, {
      allowBrokenImages: args.allowBrokenImages,
      safetyCopy: false,
      actor: { email: 'restore-tool' },
      targetId: basename(backupPath),
      details: { source: 'node-restore-tool', mediaCopied, typesWritten },
    })
  } catch (error) {
    if (error instanceof RestoreImagesMissingError) {
      console.error(JSON.stringify({ ok: false, error: 'images_missing', images: error.images, mediaCopied, typesWritten }))
      process.exit(1)
    }
    throw error
  }

  const { verification } = result
  const ok = verification.countsMatch && (args.allowBrokenImages || verification.images.missing === 0)
  console.log(
    JSON.stringify({
      ok,
      backup: basename(backupPath),
      dataDir: args.dataDir,
      dbPath,
      filesDir,
      mediaCopied,
      typesWritten,
      restored: result.restored,
      verification,
    }),
  )
  try {
    ;(db as unknown as { close?: () => void }).close?.()
  } catch {
    // Already closed.
  }
  process.exit(ok ? 0 : 1)
}

await main()
