/**
 * AllEvents CSV -> SQL generator (manual import).
 *
 * Usage:
 *   node scripts/import-csv-manual.mjs [csv-path] > import.sql
 *   npx wrangler d1 execute trailhead --local --config wrangler.jsonc < import.sql
 *
 * Default CSV: allevents-registrations.csv (project root, git-ignored).
 * Shape samples: examples/*.example.csv. Output import.sql is generated.
 *
 * meet_at stores RAW UTC epoch seconds. The badge SQL in db.ts converts to UAE
 * local time with +14400, so never pre-add the offset here.
 */

import { createReadStream, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import path from 'node:path'

const CSV_FILE = path.resolve(process.cwd(), process.argv[2] ?? 'allevents-registrations.csv')

/** CSV header -> meaning. Change the right side to match a different export. */
const COLUMN_MAP = {
  eventTitle: 'Event Title',
  startDate: 'Start Date',
  endDate: 'End Date',
  organizer: 'Organizer',
  attendee: 'Name',
  venue: 'Venue',
  city: 'City',
  country: 'Country',
  eventId: 'Event ID',
  distanceKm: 'Distance (km)',
  elevationM: 'Elevation (m)',
  durationMin: 'Duration (min)',
  category: 'Category',
}

const escape = (value) => String(value ?? '').replace(/'/g, "''").trim()

function parseDate(value) {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/** Minutes between start and end, or the supplied duration, or 120. */
function durationOf(record, start, end) {
  const supplied = Number(record[COLUMN_MAP.durationMin])
  if (Number.isFinite(supplied) && supplied > 0) return Math.round(supplied)
  if (start && end) return Math.max(1, Math.round((end.getTime() - start.getTime()) / 60000))
  return 120
}

function categoryOf(record, title) {
  const supplied = record[COLUMN_MAP.category]
  if (supplied) return supplied === 'dinner' ? 'event' : supplied
  const lower = title.toLowerCase()
  return /hike|walk|trail|trek/.test(lower) ? 'hike' : 'event'
}

function generateSql(record, index) {
  const title = record[COLUMN_MAP.eventTitle] || ''
  if (!title) return null

  const start = parseDate(record[COLUMN_MAP.startDate])
  if (!start) return null
  const end = parseDate(record[COLUMN_MAP.endDate])

  const organizer = record[COLUMN_MAP.organizer] || 'Adventur Next'
  const attendee = record[COLUMN_MAP.attendee] || organizer
  const venue = record[COLUMN_MAP.venue] || title
  const eventId = record[COLUMN_MAP.eventId]

  // Raw UTC epoch seconds - badge SQL adds +14400 for UAE local time.
  const meetAt = Math.round(start.getTime() / 1000)
  const hikedOn = start.toISOString().slice(0, 10)

  const distanceKm = Number(record[COLUMN_MAP.distanceKm]) || 0
  const elevationM = Number(record[COLUMN_MAP.elevationM]) || 0
  const durationMin = durationOf(record, start, end)
  const category = categoryOf(record, title)

  const suffix = eventId ? `ae-${eventId}` : `ae-csv-${index}`
  const tripId = suffix
  const logId = `log-${suffix}`

  return `
-- ${index + 1}. ${title} (${hikedOn} UTC start, ${meetAt})
INSERT OR REPLACE INTO trips (id, trail_id, title, category, meet_at, pace, organizer_sub, created_at, updated_at)
VALUES ('${tripId}', '${tripId}', '${escape(title)}', '${category}', ${meetAt}, 'steady', '${escape(organizer)}', ${Math.floor(Date.now() / 1000)}, ${Math.floor(Date.now() / 1000)});

INSERT OR REPLACE INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, conditions, notes, created_at, trip_id)
VALUES ('${logId}', '${escape(attendee)}', '${tripId}', '${escape(venue)}', '${hikedOn}', ${distanceKm}, ${elevationM}, ${durationMin}, 3,
        NULL, NULL, ${Math.floor(Date.now() / 1000)}, '${tripId}');`
}

function splitCsvLine(line) {
  const values = []
  let value = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"'
        i++
      } else {
        quoted = !quoted
      }
    } else if (char === ',' && !quoted) {
      values.push(value)
      value = ''
    } else {
      value += char
    }
  }
  values.push(value)
  return values.map((v) => v.trim())
}

async function readCsv(file) {
  const records = []
  let header = null

  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim() || line.startsWith('/*') || line.startsWith('//')) continue
    if (!header) {
      header = splitCsvLine(line).map((h) => h.replace(/^"|"$/g, ''))
      console.error(`Headers (${header.length}): ${header.map((h) => `"${h}"`).join(', ')}`)
      continue
    }
    const values = splitCsvLine(line)
    const record = {}
    header.forEach((name, i) => {
      record[name] = values[i] ?? ''
    })
    records.push(record)
  }
  return records
}

const records = await readCsv(CSV_FILE)
const statements = records.map(generateSql).filter(Boolean)

if (statements.length === 0) {
  console.error(`No rows to import from ${CSV_FILE}`)
  process.exit(1)
}

const sql = statements.join('\n')
writeFileSync(path.resolve(process.cwd(), 'import.sql'), sql + '\n')
console.error(`Read ${records.length} rows, wrote ${statements.length} trip+log pairs to import.sql`)
console.log(sql)
