import { Hono } from 'hono'

import { PACES, TRIP_CATEGORIES } from '../../shared/types'
import { masterGuard } from '../admin'
import { recordAudit, rowToAuditEntry } from '../audit'
import type { AppContext } from '../env'

/**
 * Bulk hike transfer for the master admin: one CSV shape, read by the import and
 * written by the export. Every row is checked before anything is written, so a
 * bad file cannot leave half a schedule behind. A trail the file names that the
 * library does not hold yet is created, and the reply says how many were added.
 */

export const hikeTransferRoutes = new Hono<AppContext>()

const MAX_BYTES = 2 * 1024 * 1024
const MAX_ROWS = 500
const HISTORY_LIMIT = 20

const COLUMNS = [
  'title',
  'trail',
  'meet_at',
  'region',
  'category',
  'meeting_point',
  'pace',
  'capacity',
  'details',
  'status',
] as const

type Column = (typeof COLUMNS)[number]

const REQUIRED: Column[] = ['title', 'trail', 'meet_at']

const TEMPLATE_ROW = [
  'Wadi Shawkha Dam Hike',
  'Wadi Shawkha Dam',
  '19/12/2026 06:30',
  'Ras Al Khaimah',
  'hike',
  'Wadi Shawkha Dam car park',
  'steady',
  '20',
  'Bring 3 litres of water.',
  'open',
]

const PACE_KEYS = new Set<string>(PACES.map((pace) => pace.key))
const CATEGORY_KEYS = new Set<string>(TRIP_CATEGORIES.map((category) => category.key))
const STATUS_KEYS = new Set(['open', 'cancelled', 'postponed'])

/** Parse CSV text, including quoted cells, escaped quotes and CRLF line ends. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      quoted = true
      continue
    }
    if (ch === ',') {
      row.push(cell)
      cell = ''
      continue
    }
    if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      continue
    }
    if (ch === '\r') continue
    cell += ch
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((line) => line.some((value) => value.trim() !== ''))
}

/**
 * Accept DD/MM/YYYY HH:mm (day-first, UAE time), plain local `YYYY-MM-DD HH:mm`
 * (UAE time), or a full ISO time. Day-first is the site standard.
 */
export function parseMeetAt(raw: string): number | null {
  const value = raw.trim()
  if (!value) return null
  // DD/MM/YYYY HH:mm (day first) — the site standard.
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value)
  if (dmy) {
    const day = Number(dmy[1])
    const month = Number(dmy[2])
    const year = Number(dmy[3])
    const hour = Number(dmy[4])
    const min = Number(dmy[5])
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || min > 59) return null
    const ms = Date.parse(`${dmy[3]}-${dmy[2]}-${dmy[1]}T${dmy[4]}:${dmy[5]}:00+04:00`)
    if (!Number.isFinite(ms)) return null
    // Reject impossible dates like 31/02/2026.
    const check = new Date(ms + 4 * 60 * 60 * 1000)
    if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) return null
    return ms
  }
  // YYYY-MM-DD HH:mm (local UAE time).
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value)
  if (local) {
    const ms = Date.parse(`${local[1]}-${local[2]}-${local[3]}T${local[4]}:${local[5]}:00+04:00`)
    return Number.isFinite(ms) ? ms : null
  }
  // Full ISO (has timezone or Z).
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

/** UAE wall-clock stamp in DD/MM/YYYY HH:mm, so the export shows the site format. */
export function dubaiStamp(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms))
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  const hour = pick('hour') === '24' ? '00' : pick('hour')
  return `${pick('day')}/${pick('month')}/${pick('year')} ${hour}:${pick('minute')}`
}

function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function csvFile(rows: unknown[][]): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

function text(value: string | undefined, max: number): string | null {
  const trimmed = (value ?? '').trim()
  return trimmed ? trimmed.slice(0, max) : null
}

function headerKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

type PlannedTrip = {
  id: string
  trailId: string
  title: string
  category: string
  meetAt: number
  meetingPoint: string | null
  pace: string
  capacity: number | null
  details: string | null
  status: string
}

/** GET /api/admin/hikes/import-template — the column names with one example row. */
hikeTransferRoutes.get('/hikes/import-template', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  c.header('Content-Type', 'text/csv; charset=utf-8')
  c.header('Content-Disposition', 'attachment; filename="hikes-import-template.csv"')
  c.header('Cache-Control', 'no-store')
  return c.body(csvFile([[...COLUMNS], TEMPLATE_ROW]))
})

/** GET /api/admin/hikes/export — every hike, in the same shape the import reads. */
hikeTransferRoutes.get('/hikes/export', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied

  const rows = await c
    .get('db')
    .prepare(
      `SELECT p.title, t.name AS trail, p.meet_at, t.region, p.category, p.meeting_point,
              p.pace, p.capacity, p.details, p.status
       FROM trips p
       LEFT JOIN trails t ON t.id = p.trail_id
       ORDER BY p.meet_at ASC`,
    )
    .all<Record<string, unknown>>()

  const body = (rows.results ?? []).map((row) => [
    row.title,
    row.trail,
    dubaiStamp(Number(row.meet_at)),
    row.region,
    row.category,
    row.meeting_point,
    row.pace,
    row.capacity,
    row.details,
    row.status,
  ])

  await recordAudit(c.get('db'), {
    actor: c.get('user'),
    action: 'hike.export',
    targetType: 'hikes',
    targetId: `export-${Date.now()}`,
    targetLabel: `${body.length} hikes`,
    details: { hikes: body.length },
  })

  c.header('Content-Type', 'text/csv; charset=utf-8')
  c.header('Content-Disposition', `attachment; filename="hikes-${new Date().toISOString().slice(0, 10)}.csv"`)
  c.header('Cache-Control', 'no-store')
  return c.body(csvFile([[...COLUMNS], ...body]))
})

/** POST /api/admin/hikes/import — read a CSV file and add its hikes. */
hikeTransferRoutes.post('/hikes/import', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied

  const user = c.get('user')
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return c.json({ error: 'Choose a CSV file to import.' }, 400)
  if (!/\.csv$/i.test(file.name)) return c.json({ error: 'Only CSV files are read. Export Excel to CSV first.' }, 400)
  if (file.size > MAX_BYTES) return c.json({ error: 'The file is larger than 2 MB. Split it into smaller files.' }, 400)

  const table = parseCsv(await file.text())
  if (table.length < 2) return c.json({ error: 'The file has no hike rows under its header.' }, 400)
  if (table.length - 1 > MAX_ROWS) return c.json({ error: `Import at most ${MAX_ROWS} hikes at a time.` }, 400)

  // The template names the columns. The header may use any case or spacing.
  const index = new Map<Column, number>()
  table[0].forEach((heading, at) => {
    const column = headerKey(heading) as Column
    if (COLUMNS.includes(column) && !index.has(column)) index.set(column, at)
  })
  const missing = REQUIRED.filter((column) => !index.has(column))
  if (missing.length > 0) {
    return c.json({ error: `The header must include: ${missing.join(', ')}. Download the template for the column names.` }, 400)
  }

  const db = c.get('db')
  const trailRows = await db.prepare(`SELECT id, name FROM trails`).all<{ id: string; name: string }>()
  const trails = new Map((trailRows.results ?? []).map((trail) => [trail.name.trim().toLowerCase(), trail.id]))

  const errors: string[] = []
  const planned: PlannedTrip[] = []
  const newTrails: { id: string; name: string; region: string }[] = []
  const seen = new Set<string>()
  let invalid = 0
  let duplicateRows = 0

  const valueAt = (row: string[], column: Column) => {
    const at = index.get(column)
    return at === undefined ? '' : (row[at] ?? '')
  }

  for (let line = 1; line < table.length; line++) {
    const row = table[line]
    const title = text(valueAt(row, 'title'), 120)
    const trailName = text(valueAt(row, 'trail'), 120)
    const meetAt = parseMeetAt(valueAt(row, 'meet_at'))
    const where = `Row ${line + 1}`

    if (!title) {
      invalid++
      if (errors.length < 20) errors.push(`${where}: add a title.`)
      continue
    }
    if (!trailName) {
      invalid++
      if (errors.length < 20) errors.push(`${where}: add a trail name.`)
      continue
    }
    if (meetAt === null) {
      invalid++
      if (errors.length < 20) errors.push(`${where}: the meet time is not a date. Use DD/MM/YYYY HH:mm, for example 19/12/2026 06:30.`)
      continue
    }

    // The same hike twice in one file is one hike, not two.
    const key = `${title.toLowerCase()}\u0000${meetAt}`
    if (seen.has(key)) {
      duplicateRows++
      continue
    }
    seen.add(key)

    let trailId = trails.get(trailName.toLowerCase())
    if (!trailId) {
      trailId = `import-${crypto.randomUUID()}`
      const region = text(valueAt(row, 'region'), 80) ?? 'UAE'
      trails.set(trailName.toLowerCase(), trailId)
      newTrails.push({ id: trailId, name: trailName, region })
    }

    const categoryInput = valueAt(row, 'category').trim().toLowerCase()
    const paceInput = valueAt(row, 'pace').trim().toLowerCase()
    const statusInput = valueAt(row, 'status').trim().toLowerCase()
    const capacityInput = Number.parseInt(valueAt(row, 'capacity').trim(), 10)

    planned.push({
      id: `import-${crypto.randomUUID()}`,
      trailId,
      title,
      category: CATEGORY_KEYS.has(categoryInput) ? categoryInput : 'hike',
      meetAt,
      meetingPoint: text(valueAt(row, 'meeting_point'), 200),
      pace: PACE_KEYS.has(paceInput) ? paceInput : 'steady',
      capacity: capacityInput > 0 ? capacityInput : null,
      details: text(valueAt(row, 'details'), 5000),
      status: STATUS_KEYS.has(statusInput) ? statusInput : 'open',
    })
  }

  // A hike already on the schedule at the same minute is a duplicate, not a
  // second event. Read that window once instead of one query for every row.
  const times = planned.map((trip) => trip.meetAt)
  const existing = new Set<string>()
  if (times.length > 0) {
    const rows = await db
      .prepare(`SELECT title, meet_at FROM trips WHERE meet_at >= ? AND meet_at <= ?`)
      .bind(Math.min(...times), Math.max(...times))
      .all<{ title: string; meet_at: number }>()
    for (const row of rows.results ?? []) existing.add(`${row.title.trim().toLowerCase()}\u0000${Number(row.meet_at)}`)
  }

  const fresh = planned.filter((trip) => !existing.has(`${trip.title.toLowerCase()}\u0000${trip.meetAt}`))
  const duplicates = duplicateRows + (planned.length - fresh.length)

  const now = Date.now()
  const statements = [
    ...newTrails.map((trail) =>
      db
        .prepare(`INSERT INTO trails (id, created_by, name, region, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(trail.id, user.sub, trail.name, trail.region, now, now),
    ),
    ...fresh.map((trip) =>
      db
        .prepare(
          `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, meeting_point, pace, capacity, details, status, provenance, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', ?, ?)`,
        )
        .bind(
          trip.id,
          trip.trailId,
          user.sub,
          trip.title,
          trip.category,
          trip.meetAt,
          trip.meetingPoint,
          trip.pace,
          trip.capacity,
          trip.details,
          trip.status,
          now,
          now,
        ),
    ),
  ]

  // Keep each batch small, so one large file cannot build an oversized request.
  for (let at = 0; at < statements.length; at += 50) {
    await db.batch(statements.slice(at, at + 50))
  }

  await recordAudit(db, {
    actor: user,
    action: 'hike.import',
    targetType: 'hikes',
    targetId: `import-${Date.now()}`,
    targetLabel: file.name.slice(0, 120),
    details: {
      imported: fresh.length,
      duplicates,
      invalid,
      trailsCreated: newTrails.length,
      rows: table.length - 1,
    },
  })

  return c.json({
    ok: true,
    rows: table.length - 1,
    imported: fresh.length,
    duplicates,
    invalid,
    skipped: duplicates + invalid,
    trailsCreated: newTrails.length,
    errors,
  })
})

/** GET /api/admin/hikes/import-history — recent imports and exports. */
hikeTransferRoutes.get('/hikes/import-history', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied

  const rows = await c
    .get('db')
    .prepare(
      `SELECT id, created_at, actor_sub, actor_email, action, target_type, target_id, target_label, details
       FROM audit_log
       WHERE action IN ('hike.import', 'hike.export')
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .bind(HISTORY_LIMIT)
    .all<Record<string, unknown>>()

  c.header('Cache-Control', 'private, no-store')
  return c.json({ items: (rows.results ?? []).map(rowToAuditEntry) })
})
