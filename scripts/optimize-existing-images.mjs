#!/usr/bin/env node
// Optimises every existing photo in the Node file store.
//
// The script reads photo keys from the database (trails, avatars, gallery,
// trips and achievements), copies every original into a fresh temp folder,
// runs optimizeAndSaveImage from src/server/image-optimizer.ts, checks the
// generated WebP files, and reports the savings.
//
// Safety: originals are NOT overwritten or deleted unless BOTH --verify and
// --apply are given. With only one flag (or no flags) the script runs in
// report mode and every live file stays byte-for-byte the same. Even with
// both flags, an image whose optimized output is not smaller keeps its original.
//
// Usage:
//   node scripts/optimize-existing-images.mjs
//   node scripts/optimize-existing-images.mjs --verify
//   node scripts/optimize-existing-images.mjs --verify --apply
//   node scripts/optimize-existing-images.mjs --data-dir /path/to/data
//
// Paths default to DATA_DIR, DB_PATH and FILES_DIR from the environment, or
// the server defaults under ./data. Requires Node with native TypeScript
// import support (Node 22.18+ / 23+, or --experimental-strip-types) and the
// sharp package installed.

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const hasFlag = (name) => args.includes(`--${name}`)
const argValue = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

if (hasFlag('help')) {
  console.log(`Usage: node scripts/optimize-existing-images.mjs [options]

  --data-dir <dir>   Data folder (default: DATA_DIR or ./data)
  --db <file>        SQLite database file (default: DB_PATH or <data-dir>/adventurnext.db)
  --files <dir>      Uploaded files folder (default: FILES_DIR or <data-dir>/files)
  --verify           Required with --apply; confirms output checks before any change
  --apply            Overwrite originals with the optimized WebP output (needs --verify)
  --help             Show this message
`)
  process.exit(0)
}

const APPLY = hasFlag('apply')
const VERIFY = hasFlag('verify')
const MAY_MODIFY = APPLY && VERIFY

const DATA_DIR = resolve(argValue('data-dir', process.env.DATA_DIR ?? join(root, 'data')))
const DB_PATH = resolve(argValue('db', process.env.DB_PATH ?? join(DATA_DIR, 'adventurnext.db')))
const FILES_DIR = resolve(argValue('files', process.env.FILES_DIR ?? join(DATA_DIR, 'files')))

const formatBytes = (bytes) => {
  const abs = Math.abs(bytes)
  if (abs >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GB`
  if (abs >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`
  if (abs >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Resolves a stored key under root, or null when it would escape the folder. */
function safePath(folder, key) {
  if (typeof key !== 'string' || !key.trim()) return null
  const clean = key.split('\\').join('/')
  if (clean.startsWith('/') || /^[a-zA-Z]:/.test(clean) || clean.split('/').includes('..')) return null
  const base = resolve(folder)
  const full = resolve(base, ...clean.split('/').filter((part) => part && part !== '.'))
  if (full !== base && !full.startsWith(base + sep)) return null
  return full
}

function isWebP(bytes) {
  return (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  )
}

/** Checks the three generated WebP versions the optimizer reports. */
function verifyOutputs(result) {
  const optDir = join(DATA_DIR, 'optimized')
  const problems = []
  const versions = [
    ['thumb', result.thumbKey, result.thumbSize],
    ['medium', result.mediumKey, result.mediumSize],
    ['large', result.largeKey, result.largeSize],
  ]
  for (const [name, relKey, expectedSize] of versions) {
    if (!relKey) {
      problems.push(`${name}: no output key`)
      continue
    }
    const path = safePath(optDir, relKey)
    if (!path || !existsSync(path)) {
      problems.push(`${name}: file missing (${relKey})`)
      continue
    }
    const bytes = readFileSync(path)
    if (bytes.length === 0) problems.push(`${name}: empty file`)
    else if (!isWebP(bytes)) problems.push(`${name}: not a WebP file`)
    if (expectedSize && bytes.length !== expectedSize) {
      problems.push(`${name}: size ${bytes.length} does not match reported ${expectedSize}`)
    }
  }
  return problems
}

if (APPLY && !VERIFY) {
  console.warn('WARNING: --apply needs --verify too. Originals will not be changed.')
}

if (!existsSync(DB_PATH)) {
  console.error(`Database not found: ${DB_PATH}`)
  console.error('Set --data-dir, --db or DB_PATH. Nothing was changed.')
  process.exit(2)
}
if (!existsSync(FILES_DIR)) {
  console.error(`Files folder not found: ${FILES_DIR}`)
  console.error('Set --data-dir, --files or FILES_DIR. Nothing was changed.')
  process.exit(2)
}

let optimizeAndSaveImage
try {
  ;({ optimizeAndSaveImage } = await import('../src/server/image-optimizer.ts'))
} catch (error) {
  console.error(`Could not load the image optimizer: ${error.message}`)
  console.error('Install sharp and use Node 22.18+ (or pass --experimental-strip-types). Nothing was changed.')
  process.exit(2)
}

// --- List every photo key ----------------------------------------------------

const SOURCES = [
  ['trail', `SELECT photo_key AS key FROM trails WHERE photo_key IS NOT NULL AND photo_key <> ''`],
  ['avatar', `SELECT avatar_key AS key FROM hikers WHERE avatar_key IS NOT NULL AND avatar_key <> ''`],
  ['gallery', `SELECT object_key AS key FROM gallery_photos WHERE object_key IS NOT NULL AND object_key <> ''`],
  ['trip', `SELECT object_key AS key FROM trip_photos WHERE object_key IS NOT NULL AND object_key <> ''`],
  ['achievement', `SELECT object_key AS key FROM achievement_media WHERE object_key IS NOT NULL AND object_key <> ''`],
]
const KIND_LABEL = {
  trail: 'trail',
  avatar: 'avatar',
  gallery: 'gallery',
  trip: 'trip',
  achievement: 'achievement',
}

const keyKinds = new Map()
const readDb = new DatabaseSync(DB_PATH, { readOnly: true })
try {
  for (const [kind, sql] of SOURCES) {
    try {
      for (const row of readDb.prepare(sql).all()) {
        const key = typeof row.key === 'string' ? row.key.trim() : ''
        if (!key) continue
        if (!keyKinds.has(key)) keyKinds.set(key, new Set())
        keyKinds.get(key).add(kind)
      }
    } catch (error) {
      console.warn(`Warning: could not read ${kind} keys: ${error.message}`)
    }
  }
} finally {
  readDb.close()
}

const entries = [...keyKinds.entries()]
  .map(([key, kinds]) => ({ key, kinds: [...kinds] }))
  .sort((a, b) => a.key.localeCompare(b.key))

console.log('Optimize existing images')
console.log(`  database : ${DB_PATH}`)
console.log(`  files    : ${FILES_DIR}`)
console.log(`  data dir : ${DATA_DIR}`)
console.log(`  mode     : ${MAY_MODIFY ? 'verify + apply (originals may be replaced)' : 'report only (originals stay unchanged)'}`)
console.log('')

const byKind = entries.reduce((counts, entry) => {
  for (const kind of entry.kinds) counts[kind] = (counts[kind] ?? 0) + 1
  return counts
}, {})
console.log(
  `Found ${entries.length} unique photo key${entries.length === 1 ? '' : 's'}: ` +
    Object.entries(KIND_LABEL)
      .map(([kind, label]) => `${label}: ${byKind[kind] ?? 0}`)
      .join(', '),
)

if (entries.length === 0) {
  console.log('No photo keys found. Nothing to do.')
  process.exit(0)
}

// The temp folder holds a copy of every original, plus a JSON manifest.
const backupDir = mkdtempSync(join(tmpdir(), 'adventur-next-image-backup-'))
console.log(`Backup folder: ${backupDir}`)
console.log('')

// --- Optional database writer (only with both safety flags) ------------------

let writeDb = null
let upsertOptimisation = null
if (MAY_MODIFY) {
  writeDb = new DatabaseSync(DB_PATH)
  writeDb.exec(`CREATE TABLE IF NOT EXISTS image_optimisations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stored_key TEXT NOT NULL UNIQUE,
    original_key TEXT NOT NULL,
    original_format TEXT NOT NULL,
    original_size_bytes INTEGER NOT NULL,
    optimized_size_bytes INTEGER NOT NULL,
    savings_bytes INTEGER NOT NULL,
    savings_percent INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
  )`)
  upsertOptimisation = writeDb.prepare(
    `INSERT INTO image_optimisations
       (stored_key, original_key, original_format, original_size_bytes, optimized_size_bytes, savings_bytes, savings_percent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'))
     ON CONFLICT(stored_key) DO UPDATE SET
       original_key = excluded.original_key,
       original_format = excluded.original_format,
       original_size_bytes = excluded.original_size_bytes,
       optimized_size_bytes = excluded.optimized_size_bytes,
       savings_bytes = excluded.savings_bytes,
       savings_percent = excluded.savings_percent,
       created_at = excluded.created_at`,
  )
}

const results = []
let failedCount = 0
let verifiedCount = 0
let appliedCount = 0
let skippedMissing = 0
let skippedUnsafe = 0
let skippedNoSaving = 0
let totalOriginal = 0
let totalOptimized = 0
let totalSaved = 0

for (const [index, entry] of entries.entries()) {
  const { key, kinds } = entry
  const prefix = `[${index + 1}/${entries.length}] ${kinds.map((kind) => KIND_LABEL[kind] ?? kind).join('+')} ${key}`
  const record = { key, kinds, originalSize: 0, optimizedSize: 0, savedBytes: 0, savingsPercent: 0, verified: false, applied: false }

  const livePath = safePath(FILES_DIR, key)
  if (!livePath) {
    skippedUnsafe += 1
    console.log(`${prefix} — SKIPPED: unsafe key`)
    record.error = 'unsafe key'
    results.push(record)
    continue
  }
  if (!existsSync(livePath)) {
    skippedMissing += 1
    console.log(`${prefix} — MISSING in files folder`)
    record.error = 'original file not found'
    results.push(record)
    continue
  }

  const original = readFileSync(livePath)
  const originalSize = original.length
  const originalHash = sha256(original)
  record.originalSize = originalSize
  totalOriginal += originalSize

  // 1. Back up the original (bytes and .type sidecar when present).
  const backupPath = safePath(join(backupDir, 'files'), key)
  mkdirSync(dirname(backupPath), { recursive: true })
  copyFileSync(livePath, backupPath)
  const typePath = livePath + '.type'
  let originalType = ''
  if (existsSync(typePath)) {
    originalType = readFileSync(typePath, 'utf8').trim()
    copyFileSync(typePath, backupPath + '.type')
  }
  const backupOk = sha256(readFileSync(backupPath)) === originalHash
  record.backupPath = backupPath
  if (!backupOk) {
    failedCount += 1
    console.log(`${prefix} — FAILED: backup copy did not match the original`)
    record.error = 'backup hash mismatch'
    results.push(record)
    continue
  }

  // 2. Run the optimizer.
  let result = null
  let optimizeError = ''
  try {
    result = await optimizeAndSaveImage(new Uint8Array(original), key, DATA_DIR)
  } catch (error) {
    optimizeError = error.message
  }
  if (!result) {
    failedCount += 1
    console.log(`${prefix} — FAILED: optimizer returned no result${optimizeError ? ` (${optimizeError})` : ''}`)
    record.error = optimizeError || 'optimizer returned null'
    results.push(record)
    continue
  }

  // 3. Verify the generated WebP versions.
  const problems = verifyOutputs(result)
  record.optimizedSize = result.largeSize
  record.savedBytes = originalSize - result.largeSize
  record.savingsPercent = result.savingsPercentage
  record.originalFormat = result.originalFormat
  totalOptimized += result.largeSize
  totalSaved += record.savedBytes

  if (problems.length > 0) {
    failedCount += 1
    console.log(`${prefix} — VERIFY FAILED: ${problems.join('; ')}`)
    record.error = problems.join('; ')
    results.push(record)
    continue
  }
  record.verified = true
  verifiedCount += 1

  // 4. Apply only when both flags are present, verification passed, and the
  //    optimized file is actually smaller than the original.
  let action = MAY_MODIFY ? 'kept original' : 'dry run — original kept'
  if (MAY_MODIFY) {
    if (record.savedBytes <= 0) {
      skippedNoSaving += 1
      action = 'original kept (optimized file is not smaller)'
    } else {
      try {
        const largePath = safePath(join(DATA_DIR, 'optimized'), result.largeKey)
        if (!largePath || !existsSync(largePath)) throw new Error('large WebP output is missing')
        const largeBytes = readFileSync(largePath)
        if (!isWebP(largeBytes)) throw new Error('large output is not WebP')
        writeFileSync(livePath, largeBytes)
        writeFileSync(livePath + '.type', 'image/webp')
        upsertOptimisation.run(
          key,
          key,
          result.originalFormat,
          originalSize,
          largeBytes.length,
          originalSize - largeBytes.length,
          result.savingsPercentage,
        )
        record.applied = true
        record.optimizedSize = largeBytes.length
        record.savedBytes = originalSize - largeBytes.length
        appliedCount += 1
        action = 'original replaced with optimized WebP'
      } catch (error) {
        failedCount += 1
        record.error = `apply failed: ${error.message}`
        action = `apply failed: ${error.message}`
      }
    }
  }

  console.log(`${prefix} — ${formatBytes(originalSize)} → ${formatBytes(result.largeSize)} ` +
    `(saved ${formatBytes(record.savedBytes)}, ${record.savingsPercent}%)`)
  console.log(`  verify: 3 WebP files OK · action: ${action}`)
  results.push(record)
}

if (writeDb) writeDb.close()

const savingsPercent = totalOriginal > 0 ? Math.round((totalSaved / totalOriginal) * 100) : 0
const manifest = {
  createdAt: new Date().toISOString(),
  database: DB_PATH,
  filesDir: FILES_DIR,
  dataDir: DATA_DIR,
  backupDir,
  applied: MAY_MODIFY,
  totals: {
    keys: entries.length,
    verified: verifiedCount,
    applied: appliedCount,
    failed: failedCount,
    skippedMissing,
    skippedUnsafe,
    skippedNoSaving,
    originalBytes: totalOriginal,
    optimizedBytes: totalOptimized,
    savedBytes: totalSaved,
    savingsPercent,
  },
  entries: results,
}
writeFileSync(join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2))

console.log('')
console.log('Summary')
console.log(`  keys listed     : ${entries.length}`)
console.log(`  verified        : ${verifiedCount}`)
  console.log(`  originals kept  : ${entries.length - appliedCount}`)
console.log(`  originals replaced: ${appliedCount}`)
console.log(`  failed          : ${failedCount}`)
console.log(`  missing files   : ${skippedMissing}`)
console.log(`  unsafe keys     : ${skippedUnsafe}`)
console.log(`  no saving       : ${skippedNoSaving}`)
console.log(`  original size   : ${formatBytes(totalOriginal)}`)
console.log(`  optimized size  : ${formatBytes(totalOptimized)}`)
console.log(`  total saved     : ${formatBytes(totalSaved)} (${savingsPercent}%)`)
console.log(`  backup folder   : ${backupDir}`)
console.log(`  manifest        : ${join(backupDir, 'manifest.json')}`)
if (!MAY_MODIFY) {
  console.log('  originals unchanged: pass both --verify and --apply to replace them')
}
console.log('')
console.log('Originals are backed up in the folder above; nothing there was deleted.')

if (failedCount > 0 || skippedMissing > 0 || skippedUnsafe > 0) process.exit(1)
if (APPLY && !VERIFY) process.exit(2)
process.exit(0)
