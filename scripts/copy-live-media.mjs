// Copies live media files into the local restored-data folder, then recounts how many photo links work.
// Each photo's type companion file ('<photo>.type', see src/server/file-store.ts)
// is copied with it when one is present in the source. Without it the site
// must guess the photo type from the file name.
//
// Run this when the live media files arrive. Expected source:
//   C:/Users/NURUL/Documents/AdventurNext-Backups/live-full-backup/media/
// Files are copied into:
//   C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data/files/
// The database is opened read-only. Nothing is deleted. Files that already
// exist are not overwritten unless --force is given. Keys that point outside
// the source or target folders are skipped. Run it again any time; it only
// copies files that are still missing.
//
// Usage:
//   node scripts/copy-live-media.mjs
//   node scripts/copy-live-media.mjs --dry-run
//   node scripts/copy-live-media.mjs --force
//
// The recount uses the same stored-key list as the site's own backup
// (referencedImageKeys in src/worker/backup.ts): hiker avatars, trail photos,
// gallery and trip photos, achievement media, the brand logo and hero, and
// registration uploads inside hikers.custom_fields. A key can be shared by
// two records; a shared key counts once, like the backup does.
//
// Exit code: 0 when every stored file is in place. 1 when the source folder
// is missing or files stay missing. 2 when the database is missing.

import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const has = (flag) => process.argv.includes(`--${flag}`)
const dryRun = has('dry-run')
const force = has('force')

const SRC = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-full-backup/media'
const DATA_DIR = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data'
const DB = `${DATA_DIR}/adventurnext.db`
const FILES = `${DATA_DIR}/files`

console.log('Live media script')
console.log(`  source folder : ${SRC}`)
console.log(`  data folder   : ${DATA_DIR}`)
console.log(`  files folder  : ${FILES}`)
if (dryRun) console.log('  mode          : dry run (nothing will be copied)')
if (force) console.log('  mode          : force (existing files will be overwritten)')
console.log('')

if (!existsSync(DB)) {
  console.error(`Database not found: ${DB}`)
  console.error('Stop. Nothing was changed.')
  process.exit(2)
}

const hasSource = existsSync(SRC)
if (!hasSource) {
  console.error(`Source folder not found: ${SRC}`)
  console.error('Copy the live media files there first, then run again.')
  console.error('Nothing changed except the count below.')
  console.error('')
}

// The same rule as customFileKey in backup.ts.
const customFileKey = (value) => {
  if (typeof value !== 'string') return null
  const key = value.trim()
  return /^[^/\s]+\/custom_[a-z0-9_]+\/[a-z0-9._-]+$/i.test(key) ? key : null
}

function storedKeys(db) {
  const keys = new Set()
  const add = (key) => {
    if (typeof key === 'string' && key.trim()) keys.add(key.trim())
  }
  const read = (sql, pick) => {
    try {
      for (const row of db.prepare(sql).all()) pick(row)
    } catch {
      // A table or column from an older backup may be absent. Skip it.
    }
  }
  read(
    `SELECT avatar_key AS key FROM hikers WHERE avatar_key IS NOT NULL AND avatar_key <> ''
     UNION SELECT photo_key FROM trails WHERE photo_key IS NOT NULL AND photo_key <> ''
     UNION SELECT object_key FROM gallery_photos WHERE object_key <> ''
     UNION SELECT object_key FROM trip_photos WHERE object_key <> ''
     UNION SELECT object_key FROM achievement_media WHERE object_key IS NOT NULL AND object_key <> ''`,
    (r) => add(r.key),
  )
  for (const setting of ['brand_logo', 'brand_hero', 'brand_logo_mobile', 'brand_favicon', 'brand_logo_login', 'brand_logo_previous', 'brand_logo_mobile_previous', 'brand_favicon_previous', 'brand_logo_login_previous']) {
    try {
      const row = db.prepare('SELECT value FROM site_settings WHERE key = ?').get(setting)
      if (row && typeof row.value === 'string') {
        try {
          add(JSON.parse(row.value)?.key)
        } catch {
          // Not a JSON setting. Skip it.
        }
      }
    } catch {
      // Skip a missing settings table or row.
    }
  }
  read('SELECT custom_fields FROM hikers WHERE custom_fields IS NOT NULL AND custom_fields <> \'\'', (r) => {
    let parsed
    try {
      parsed = JSON.parse(r.custom_fields)
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
    for (const entry of Object.values(parsed)) {
      const single = customFileKey(entry)
      if (single) add(single)
      else if (Array.isArray(entry)) for (const item of entry) add(customFileKey(item))
    }
  })
  return [...keys]
}

const db = new DatabaseSync(DB, { readOnly: true })
const keys = storedKeys(db)
db.close()

const isUnsafe = (key) => key.startsWith('/') || /^[a-zA-Z]:/.test(key) || key.split(/[\\/]/).includes('..')
const fileKeys = keys.filter((k) => !isUnsafe(k))
const unsafeKeys = keys.filter(isUnsafe)

console.log(`Stored files in the database: ${keys.length} (${fileKeys.length} file keys, ${unsafeKeys.length} unsafe)`)

let copied = 0
let kept = 0
let typeCopied = 0
for (const key of fileKeys) {
  const target = join(FILES, key)
  const source = join(SRC, key)
  const photoInSource =
    hasSource && existsSync(source) && !statSync(source).isDirectory()
  if (existsSync(target) && !force) {
    kept++
  } else if (photoInSource) {
    if (dryRun) {
      console.log(`  would copy  ${source} -> ${target}`)
    } else {
      mkdirSync(join(target, '..'), { recursive: true })
      copyFileSync(source, target)
      console.log(`  copied      ${key}`)
    }
    copied++
  }
  // The photo's type companion, when the source has one.
  const sourceType = `${source}.type`
  const targetType = `${target}.type`
  const willHavePhoto = existsSync(target) || photoInSource
  if (
    willHavePhoto &&
    hasSource &&
    existsSync(sourceType) &&
    !statSync(sourceType).isDirectory() &&
    (!existsSync(targetType) || force)
  ) {
    if (dryRun) {
      console.log(`  would copy  ${sourceType} -> ${targetType}`)
    } else {
      mkdirSync(join(targetType, '..'), { recursive: true })
      copyFileSync(sourceType, targetType)
      console.log(`  copied      ${key}.type`)
    }
    typeCopied++
  }
}

// Recount after the copy. This is the number that matters.
const broken = fileKeys.filter((key) => !existsSync(join(FILES, key)))
const works = fileKeys.length - broken.length

// Extra files in the source that no row points to. Listed only, never copied.
const unreferenced = []
if (hasSource) {
  const referenced = new Set(fileKeys)
  const walk = (dir, prefix) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const key = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(join(dir, entry.name), key)
      else if (!key.endsWith('.type') && !referenced.has(key)) unreferenced.push(key)
    }
  }
  walk(SRC, '')
}

console.log('')
console.log(`Copied: ${copied}`)
console.log(`Copied type companions (.type): ${typeCopied}`)
console.log(`Already present, kept: ${kept}`)
console.log(`Still missing after copy: ${broken.length}`)
console.log('')
console.log(`Photo links that work: ${works} of ${fileKeys.length} stored file keys`)
for (const key of broken) console.log(`  BROKEN  ${key}`)
for (const key of unsafeKeys) console.log(`  UNSAFE (not copied, not counted)  ${key}`)
if (unreferenced.length) {
  console.log('')
  console.log(`Files in the source that no row points to (not copied): ${unreferenced.length}`)
  for (const key of unreferenced.slice(0, 20)) console.log(`  ${key}`)
  if (unreferenced.length > 20) console.log(`  ... and ${unreferenced.length - 20} more`)
}

if (dryRun) console.log('\nDry run only. No files were copied.')

process.exit(hasSource && broken.length === 0 && unsafeKeys.length === 0 ? 0 : 1)
