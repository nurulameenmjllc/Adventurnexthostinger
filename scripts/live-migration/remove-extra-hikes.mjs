// Removes trips that are NOT on the live schedule.
// This makes the local copy count match the live site exactly.
//
// Source of truth: trips.json fetched from the live public API
// (461 rows: hike 445, urban 9, social 7).
// A trip is removed only when its id is NOT in that live list.
// Nothing on the live list is touched.
//
// Before any delete, the script writes a backup snapshot next to the DB
// (VACUUM INTO) so deleted rows can be brought back.
//
// Usage:
//   node scripts/live-migration/remove-extra-hikes.mjs           (dry run)
//   node scripts/live-migration/remove-extra-hikes.mjs --apply   (delete)

import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const APPLY = process.argv.includes('--apply')
const BACKUPS = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-schedule-2026-12-11'
const DATA_DIR = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data'
const DB = `${DATA_DIR}/adventurnext.db`

console.log(`Data folder: ${DATA_DIR}`)
console.log(`Database: ${DB}`)
console.log(`Source JSON: ${BACKUPS}`)

const tripsPath = `${BACKUPS}/trips.json`
if (!existsSync(DB)) { console.error('DB not found:', DB); process.exit(1) }
if (!existsSync(tripsPath)) { console.error('Live trips file not found:', tripsPath); process.exit(1) }

const live = JSON.parse(readFileSync(tripsPath, 'utf8'))
if (!Array.isArray(live) || live.length === 0) { console.error('Live trips file is empty.'); process.exit(1) }
const liveIds = new Set(live.map((t) => t.id))
const liveByCategory = {}
for (const t of live) liveByCategory[t.category] = (liveByCategory[t.category] ?? 0) + 1

const db = new DatabaseSync(DB)
db.exec('PRAGMA journal_mode=WAL')

const all = db.prepare('SELECT id, title, category, meet_at, status, provenance FROM trips ORDER BY meet_at').all()
const counts = (rows) => {
  const c = {}
  for (const r of rows) c[r.category] = (c[r.category] ?? 0) + 1
  return c
}
console.log('Before:', counts(all), 'total', all.length)
console.log('Live:', liveByCategory, 'total', liveIds.size)

const extra = all.filter((r) => !liveIds.has(r.id))
console.log(`Extra (not on live): ${extra.length}`)
for (const r of extra) {
  console.log(`  ${new Date(r.meet_at).toISOString().slice(0, 10)}  ${r.category}  ${r.title}  [${r.id}] prov=${r.provenance ?? ''} status=${r.status ?? ''}`)
}

// Dependent rows that must go with a trip, if those tables exist.
const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name))
const depTables = ['trip_photos', 'rsvps', 'trip_guides', 'trip_updates', 'trip_comments', 'announcements']
  .filter((t) => tables.has(t))

if (!APPLY) {
  for (const t of depTables) {
    try {
      const n = db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE trip_id IN (${extra.map(() => '?').join(',')})`).get(...extra.map((r) => r.id))?.n ?? 0
      if (n > 0) console.log(`  ${t}: ${n} rows would be removed with these trips`)
    } catch {}
  }
  console.log('\nDry run only. Re-run with --apply to delete.')
  db.close()
  process.exit(0)
}

if (extra.length === 0) { console.log('Nothing to remove.'); db.close(); process.exit(0) }

// Backup first: a full snapshot of the DB before any delete.
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backupPath = join(DATA_DIR, `preview-db-before-remove-extra-${stamp}.db`)
db.prepare("VACUUM INTO ?").run(backupPath)
console.log('Backup saved:', backupPath)

const ids = extra.map((r) => r.id)
const ph = ids.map(() => '?').join(',')
db.exec('BEGIN')
try {
  for (const t of depTables) {
    db.prepare(`DELETE FROM ${t} WHERE trip_id IN (${ph})`).run(...ids)
  }
  const info = db.prepare(`DELETE FROM trips WHERE id IN (${ph})`).run(...ids)
  db.exec('COMMIT')
  console.log('Deleted trips:', info.changes)
} catch (e) {
  db.exec('ROLLBACK')
  console.error('Delete failed, rolled back:', e.message)
  db.close()
  process.exit(1)
}

const after = db.prepare('SELECT id, category FROM trips').all()
console.log('After:', counts(after), 'total', after.length)
const afterIds = new Set(after.map((r) => r.id))
const missing = [...liveIds].filter((id) => !afterIds.has(id))
console.log('Live rows missing locally:', missing.length, missing.slice(0, 5))
db.close()
