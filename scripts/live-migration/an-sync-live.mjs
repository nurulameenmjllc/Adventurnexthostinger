import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

const BASE = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-schedule-2026-12-11'
const DATA_DIR = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data'
const DB = `${DATA_DIR}/adventurnext.db`

console.log(`Data folder: ${DATA_DIR}`)
console.log(`Database: ${DB}`)
console.log(`Source JSON: ${BASE}`)

const trips = JSON.parse(readFileSync(`${BASE}/trips.json`, 'utf8'))
const db = new DatabaseSync(DB)
db.exec('PRAGMA journal_mode=WAL')

const existing = new Map(db.prepare('SELECT * FROM trips').all().map((r) => [r.id, r]))
const update = db.prepare(
  `UPDATE trips SET trail_id = ?, title = ?, category = ?, meet_at = ?, meeting_point = ?, pace = ?,
     capacity = ?, under_18 = ?, approval_required = ?, required_gear = ?, status = ?, timezone = ?,
     ends_at = ?, safe_at = ? WHERE id = ?`,
)

let changed = 0
for (const trip of trips) {
  const row = existing.get(trip.id)
  if (!row) continue
  const same =
    String(row.trail_id) === String(trip.trailId) &&
    row.title === trip.title &&
    row.category === trip.category &&
    Number(row.meet_at) === Number(trip.meetAt) &&
    (row.meeting_point ?? null) === (trip.meetingPoint ?? null) &&
    (row.pace ?? 'steady') === (trip.pace ?? 'steady') &&
    (row.capacity ?? null) === (trip.capacity ?? null) &&
    (row.under_18 ?? null) === (trip.under18 ?? null) &&
    Number(row.approval_required ?? 0) === (trip.approvalRequired ? 1 : 0) &&
    Number(row.ends_at ?? 0) === Number(trip.endsAt ?? 0) &&
    Number(row.safe_at ?? 0) === Number(trip.safeAt ?? 0) &&
    (row.status ?? 'open') === (trip.status ?? 'open')
  if (same) continue
  const trailExists = db.prepare('SELECT id FROM trails WHERE id = ?').get(trip.trailId)
  if (!trailExists) continue
  update.run(
    trip.trailId,
    trip.title,
    trip.category ?? 'hike',
    trip.meetAt,
    trip.meetingPoint ?? null,
    trip.pace ?? 'steady',
    trip.capacity ?? null,
    trip.under18 ?? null,
    trip.approvalRequired ? 1 : 0,
    trip.requiredGear?.length ? JSON.stringify(trip.requiredGear) : null,
    trip.status ?? 'open',
    trip.timezone ?? 'Asia/Dubai',
    trip.endsAt ?? null,
    trip.safeAt ?? null,
    trip.id,
  )
  changed++
}
console.log('updated to live values:', changed)
console.log(JSON.stringify(db.prepare('SELECT category, COUNT(*) n FROM trips GROUP BY category').all()))
db.close()
