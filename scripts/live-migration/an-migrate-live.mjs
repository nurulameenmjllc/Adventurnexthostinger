// Imports the JSON files written by an-fetch-live.mjs into the local preview
// database. This script reads local files only; it makes no request to the
// live site, so it needs no member sign-in. When a fresh fetch is needed,
// run an-fetch-live.mjs (or an-copy-photos.mjs) with MEMBER_COOKIE set —
// see scripts/member-session.mjs. It targets the live site on purpose
// (LIVE below is only the source label written into the result file).
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'

const BASE = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-schedule-2026-12-11'
const DATA_DIR = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data'
const DB = `${DATA_DIR}/adventurnext.db`
const LIVE = 'https://www.adventurnext.com'

console.log(`Data folder: ${DATA_DIR}`)
console.log(`Database: ${DB}`)
console.log(`Source JSON: ${BASE}`)

const trips = JSON.parse(readFileSync(`${BASE}/trips.json`, 'utf8'))
const trailLibrary = JSON.parse(readFileSync(`${BASE}/trails.json`, 'utf8')).items ?? []
const db = new DatabaseSync(DB)
db.exec('PRAGMA journal_mode=WAL')
const now = Date.now()

const columns = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name))
const tripCols = columns('trips')
const trailCols = columns('trails')

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// Organiser: reuse an existing hiker with the same name, else make a shell
// record for the organiser name so the name is not lost.
const hikersByName = new Map(db.prepare('SELECT sub, name FROM hikers').all().map((h) => [h.name, h.sub]))
function organizerSub(name) {
  const key = name ?? 'Adventur Next'
  if (hikersByName.has(key)) return hikersByName.get(key)
  const sub = `import:${slug(key)}`
  hikersByName.set(key, sub)
  db.prepare('INSERT OR IGNORE INTO hikers (sub, name, hue, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(sub, key, 140, now, now)
  return sub
}

const trailById = new Map(db.prepare('SELECT id, name FROM trails').all().map((t) => [t.id, t.name]))
const trailByName = new Map(db.prepare('SELECT id, name FROM trails').all().map((t) => [t.name.trim().toLowerCase(), t.id]))

function ensureTrail(trail) {
  if (trailById.has(trail.id)) return trail.id
  const byName = trailByName.get(trail.name.trim().toLowerCase())
  if (byName) return byName
  const row = {
    id: trail.id,
    created_by: 'import:live',
    name: trail.name,
    region: trail.region || 'UAE',
    distance_km: trail.distanceKm ?? 0,
    elevation_m: trail.elevationM ?? 0,
    duration_min: trail.durationMin ?? 0,
    difficulty: trail.difficulty || 'moderate',
    parking_url: trail.parkingUrl ?? null,
    four_by_four: trail.fourByFour ?? null,
    family_friendly: trail.familyFriendly ? 1 : 0,
    wikiloc_url: trail.wikilocUrl ?? null,
    hue: trail.hue ?? 140,
    created_at: now,
    updated_at: now,
  }
  const use = Object.keys(row).filter((k) => trailCols.has(k))
  db.prepare(`INSERT INTO trails (${use.join(', ')}) VALUES (${use.map(() => '?').join(', ')})`)
    .run(...use.map((k) => row[k]))
  trailById.set(trail.id, trail.name)
  trailByName.set(trail.name.trim().toLowerCase(), trail.id)
  return trail.id
}

const tripIds = new Set(db.prepare('SELECT id FROM trips').all().map((r) => r.id))
const insertTrip = db.prepare(`INSERT INTO trips (${[
  'id', 'trail_id', 'organizer_sub', 'title', 'category', 'meet_at', 'meeting_point', 'pace', 'capacity',
  'under_18', 'approval_required', 'required_gear', 'details', 'status', 'timezone', 'series_id', 'recurrence',
  'provenance', 'created_at', 'updated_at', 'ends_at', 'whatsapp_url', 'safe_at',
].filter((k) => tripCols.has(k)).join(', ')}) VALUES (${[
  'id', 'trail_id', 'organizer_sub', 'title', 'category', 'meet_at', 'meeting_point', 'pace', 'capacity',
  'under_18', 'approval_required', 'required_gear', 'details', 'status', 'timezone', 'series_id', 'recurrence',
  'provenance', 'created_at', 'updated_at', 'ends_at', 'whatsapp_url', 'safe_at',
].filter((k) => tripCols.has(k)).map(() => '?').join(', ')})`)

let inserted = 0
let skipped = 0
let newTrails = 0
const before = trailById.size

for (const trip of trips) {
  if (tripIds.has(trip.id)) {
    skipped++
    continue
  }
  const trailId = ensureTrail(trip.trail)
  const row = {
    id: trip.id,
    trail_id: trailId,
    organizer_sub: organizerSub(trip.organizer?.name),
    title: trip.title,
    category: trip.category ?? 'hike',
    meet_at: trip.meetAt,
    meeting_point: trip.meetingPoint ?? null,
    pace: trip.pace ?? 'steady',
    capacity: trip.capacity ?? null,
    under_18: trip.under18 ?? null,
    approval_required: trip.approvalRequired ? 1 : 0,
    required_gear: trip.requiredGear?.length ? JSON.stringify(trip.requiredGear) : null,
    // The public page hides descriptions, so none are invented here.
    details: trip.details ?? null,
    status: trip.status ?? 'open',
    timezone: trip.timezone ?? 'Asia/Dubai',
    series_id: null,
    recurrence: trip.recurrence ?? 'none',
    provenance: trip.provenance ?? 'imported',
    created_at: trip.createdAt ?? now,
    updated_at: trip.updatedAt ?? now,
    ends_at: trip.endsAt ?? null,
    whatsapp_url: null,
    safe_at: trip.safeAt ?? null,
  }
  const use = Object.keys(row).filter((k) => tripCols.has(k))
  insertTrip.run(...use.map((k) => row[k]))
  tripIds.add(trip.id)
  inserted++
}
newTrails = trailById.size - before

const counts = db.prepare('SELECT category, COUNT(*) n FROM trips GROUP BY category').all()
const summary = {
  migratedAt: new Date().toISOString(),
  source: `${LIVE}/api/public/schedule`,
  sourceTrips: trips.length,
  inserted,
  skippedAlreadyPresent: skipped,
  trailsCreated: newTrails,
  totalsByCategory: counts,
  notes: {
    details: 'Live public pages hide hike descriptions, so the description field stays empty.',
    participants: 'Participant and RSVP lists are member-only and were not copied.',
    photos: 'Hike and gallery photos are not copied yet.',
  },
}
writeFileSync(`${BASE}/migration-result.json`, JSON.stringify(summary, null, 1))
console.log(JSON.stringify(summary, null, 1))
db.close()
