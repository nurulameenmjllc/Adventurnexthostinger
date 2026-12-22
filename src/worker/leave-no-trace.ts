import { formatDmyDate } from '../shared/date'
import { isUnder18 } from '../shared/junior'
import { ENV_KINDS, ENV_KIND_KEYS, envKindLabel, type EnvActivity, type EnvBoard, type EnvCampaign, type EnvCategoryCount, type EnvContribution, type EnvImpact, type EnvImpactPeriod, type EnvImpactSet, type EnvTrendPoint } from '../shared/leave-no-trace'
import { id, now } from './db'
import { syncMemberHall } from './hall'
import { createNotification } from './notifications-helper'

/**
 * LEAVE NO TRACE — the environmental programme, on top of the existing systems.
 *
 * An activity is a normal trip (usually a social event, so it never inflates
 * the hike count). `trip_environment` holds only what a hike does not need.
 * Registration stays in `rsvps`, attendance in `trip_attendance_status`, and
 * photos in `trip_photos`. This module adds no second member, attendance or
 * badge store.
 *
 * A contribution is earned only at the verification step: the organiser (or
 * leader) confirms that the member was present, and that one row is the only
 * thing the badge maths in passport.ts reads.
 */

export interface EnvTripRow {
  trip_id: string
  title: string
  kind: string
  meet_at: number
  ends_at: number | null
  meeting_point: string | null
  trail_id: string | null
  trail_name: string | null
  region: string | null
  emirate: string | null
  organizer_name: string | null
  capacity: number | null
  status: string
  objective: string | null
  area_boundaries: string | null
  supplies: string | null
  disposal: string | null
  safety_notes: string | null
  permissions_checked: number
  report_status: string
  report_text: string | null
  bags_collected: number | null
  waste_weight_kg: number | null
  waste_measured: number
  recycled_note: string | null
  recycled_weight_kg: number | null
  outcomes: string | null
  issues: string | null
  follow_up: string | null
  before_photo_id: string | null
  after_photo_id: string | null
  registered_count: number
  verified_count: number
  photo_ids: string | null
}

const ACTIVITY_SELECT = `SELECT
    e.trip_id, tr.title, e.kind, tr.meet_at, tr.ends_at, tr.meeting_point, tr.trail_id,
    t.name AS trail_name, t.region, t.emirate, h.name AS organizer_name, tr.capacity, tr.status,
    e.objective, e.area_boundaries, e.supplies, e.disposal, e.safety_notes, e.permissions_checked,
    e.report_status, e.report_text, e.bags_collected, e.waste_weight_kg, e.waste_measured,
    e.recycled_note, e.recycled_weight_kg, e.outcomes, e.issues, e.follow_up, e.before_photo_id, e.after_photo_id,
    (SELECT COUNT(*) FROM rsvps r WHERE r.trip_id = e.trip_id AND r.status IN ('accepted','pending','waiting','checked_in')) AS registered_count,
    (SELECT COUNT(*) FROM env_contributions c WHERE c.trip_id = e.trip_id) AS verified_count,
    (SELECT GROUP_CONCAT(id) FROM (SELECT id FROM trip_photos WHERE trip_id = e.trip_id ORDER BY created_at ASC LIMIT 12)) AS photo_ids
  FROM trip_environment e
  JOIN trips tr ON tr.id = e.trip_id
  LEFT JOIN trails t ON t.id = tr.trail_id
  LEFT JOIN hikers h ON h.sub = tr.organizer_sub`

function toActivity(row: EnvTripRow): EnvActivity {
  const approved = row.report_status === 'approved'
  return {
    tripId: row.trip_id,
    title: row.title,
    kind: row.kind as EnvActivity['kind'],
    kindLabel: envKindLabel(row.kind),
    meetAt: Number(row.meet_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
    meetingPoint: row.meeting_point,
    trailName: row.trail_name,
    trailId: row.trail_id,
    region: row.region,
    emirate: row.emirate,
    organizerName: row.organizer_name,
    objective: row.objective,
    areaBoundaries: row.area_boundaries,
    supplies: row.supplies,
    disposal: row.disposal,
    safetyNotes: row.safety_notes,
    permissionsChecked: Number(row.permissions_checked ?? 0) === 1,
    capacity: row.capacity == null ? null : Number(row.capacity),
    registeredCount: Number(row.registered_count ?? 0),
    verifiedCount: Number(row.verified_count ?? 0),
    status: row.status === 'cancelled' ? 'cancelled' : Number(row.meet_at) > Date.now() ? 'upcoming' : 'past',
    reportStatus: approved ? 'approved' : row.report_status === 'submitted' ? 'submitted' : 'none',
    // Only an approved report is part of the public history.
    reportText: approved ? row.report_text : null,
    bagsCollected: approved && row.bags_collected != null ? Number(row.bags_collected) : null,
    wasteWeightKg: approved && Number(row.waste_measured ?? 0) === 1 && row.waste_weight_kg != null ? Number(row.waste_weight_kg) : null,
    wasteMeasured: Number(row.waste_measured ?? 0) === 1,
    recycledNote: approved ? row.recycled_note : null,
    recycledWeightKg: approved && row.recycled_weight_kg != null ? Number(row.recycled_weight_kg) : null,
    outcomes: approved ? row.outcomes : null,
    issues: approved ? row.issues : null,
    followUp: approved ? row.follow_up : null,
    beforePhotoId: approved ? row.before_photo_id : null,
    afterPhotoId: approved ? row.after_photo_id : null,
    photoIds: row.photo_ids ? String(row.photo_ids).split(',').filter(Boolean) : [],
  }
}

export async function loadActivities(db: D1Database, limit = 60): Promise<EnvActivity[]> {
  const rows = (await db.prepare(`${ACTIVITY_SELECT} ORDER BY tr.meet_at DESC LIMIT ?`).bind(limit).all<EnvTripRow>()).results ?? []
  return rows.map(toActivity)
}

export async function loadActivity(db: D1Database, tripId: string): Promise<EnvActivity | null> {
  const row = await db.prepare(`${ACTIVITY_SELECT} WHERE e.trip_id = ?`).bind(tripId).first<EnvTripRow>()
  return row ? toActivity(row) : null
}

function periodRange(period: EnvImpactPeriod, at = Date.now()): { from: number; to: number } {
  const d = new Date(at)
  if (period === 'month') return { from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: at }
  if (period === 'year') return { from: new Date(d.getFullYear(), 0, 1).getTime(), to: at }
  return { from: 0, to: at }
}

const sumOrNull = (value: unknown): number | null => {
  const n = Number(value ?? 0)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : null
}

const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

async function loadImpactForPeriod(db: D1Database, period: EnvImpactPeriod): Promise<EnvImpactSet> {
  const { from, to } = periodRange(period)
  const [bags, weight, recycled, hours, places, cats, volunteersRow, participationsRow, partRows] = await Promise.all([
    db.prepare(
      `SELECT SUM(e.bags_collected) AS n FROM trip_environment e JOIN trips tr ON tr.id = e.trip_id
       WHERE e.report_status = 'approved' AND e.bags_collected IS NOT NULL AND tr.meet_at >= ? AND tr.meet_at < ?`).bind(from, to).first<Record<string, unknown>>().catch(() => null),
    db.prepare(
      `SELECT SUM(e.waste_weight_kg) AS n, COUNT(*) AS reports FROM trip_environment e JOIN trips tr ON tr.id = e.trip_id
       WHERE e.report_status = 'approved' AND e.waste_measured = 1 AND e.waste_weight_kg IS NOT NULL AND tr.meet_at >= ? AND tr.meet_at < ?`).bind(from, to).first<Record<string, unknown>>().catch(() => null),
    db.prepare(
      `SELECT SUM(e.recycled_weight_kg) AS n, COUNT(*) AS reports FROM trip_environment e JOIN trips tr ON tr.id = e.trip_id
       WHERE e.report_status = 'approved' AND e.recycled_weight_kg IS NOT NULL AND tr.meet_at >= ? AND tr.meet_at < ?`).bind(from, to).first<Record<string, unknown>>().catch(() => null),
    db.prepare(
      `SELECT SUM(c.hours) AS n FROM env_contributions c JOIN trips tr ON tr.id = c.trip_id
       WHERE c.hours IS NOT NULL AND tr.meet_at >= ? AND tr.meet_at < ?`).bind(from, to).first<Record<string, unknown>>().catch(() => null),
    db.prepare(
      `SELECT COALESCE(t.name, tr.title) AS name, COUNT(*) AS n
       FROM trip_environment e JOIN trips tr ON tr.id = e.trip_id LEFT JOIN trails t ON t.id = tr.trail_id
       WHERE tr.status != 'cancelled' AND e.report_status = 'approved' AND tr.meet_at >= ? AND tr.meet_at < ?
       GROUP BY COALESCE(t.name, tr.title) ORDER BY n DESC LIMIT 12`).bind(from, to).all<Record<string, unknown>>().catch(() => ({ results: [] })),
    db.prepare(
      `SELECT e.kind, COUNT(*) AS n FROM trip_environment e JOIN trips tr ON tr.id = e.trip_id
       WHERE tr.status != 'cancelled' AND e.report_status = 'approved' AND tr.meet_at >= ? AND tr.meet_at < ?
       GROUP BY e.kind`).bind(from, to).all<Record<string, unknown>>().catch(() => ({ results: [] })),
    db.prepare(
      `SELECT COUNT(DISTINCT c.hiker_sub) AS volunteers FROM env_contributions c JOIN trips tr ON tr.id = c.trip_id WHERE tr.meet_at >= ? AND tr.meet_at < ?`).bind(from, to).first<Record<string, unknown>>().catch(() => null),
    db.prepare(
      `SELECT COUNT(*) AS n FROM env_contributions c JOIN trips tr ON tr.id = c.trip_id WHERE tr.meet_at >= ? AND tr.meet_at < ?`).bind(from, to).first<Record<string, unknown>>().catch(() => null),
    db.prepare(
      `SELECT c.kind, COUNT(*) AS n FROM env_contributions c JOIN trips tr ON tr.id = c.trip_id WHERE tr.meet_at >= ? AND tr.meet_at < ? GROUP BY c.kind`).bind(from, to).all<Record<string, unknown>>().catch(() => ({ results: [] })),
  ])
  const ranged = await db.prepare(
    `SELECT COUNT(CASE WHEN e.report_status = 'approved' AND e.kind IN ('cleanup_hike','trail_cleanup','wadi_cleanup') THEN 1 END) AS cleanups,
            COUNT(CASE WHEN e.report_status = 'approved' AND e.kind IN ('conservation','volunteering','campaign') THEN 1 END) AS conservation,
            COUNT(CASE WHEN e.report_status = 'approved' AND e.kind IN ('awareness','education','wildlife') THEN 1 END) AS awareness,
            SUM(CASE WHEN e.report_status = 'approved' THEN 1 ELSE 0 END) AS approved_reports
     FROM trip_environment e JOIN trips tr ON tr.id = e.trip_id
     WHERE tr.status != 'cancelled' AND tr.meet_at >= ? AND tr.meet_at < ?`).bind(from, to).first<Record<string, unknown>>().catch(() => null)
  const placesRows = (places.results ?? []) as Record<string, unknown>[]
  const catRows = new Map(((cats.results ?? []) as Record<string, unknown>[]).map((r) => [String(r.kind), Number(r.n ?? 0)]))
  const partByKind = new Map(((partRows.results ?? []) as Record<string, unknown>[]).map((r) => [String(r.kind), Number(r.n ?? 0)]))
  const categories: EnvCategoryCount[] = ENV_KINDS.map((k) => ({
    key: k.key,
    label: k.label,
    activities: catRows.get(k.key) ?? 0,
    participations: partByKind.get(k.key) ?? 0,
  }))
  return {
    activitiesCompleted: Number(ranged?.approved_reports ?? 0),
    cleanupActivities: Number(ranged?.cleanups ?? 0),
    conservationActivities: Number(ranged?.conservation ?? 0),
    awarenessActivities: Number(ranged?.awareness ?? 0),
    verifiedVolunteers: Number(volunteersRow?.volunteers ?? 0),
    verifiedParticipations: Number(participationsRow?.n ?? 0),
    recordedHours: sumOrNull(hours?.n),
    bagsCollected: sumOrNull(bags?.n),
    measuredWeightKg: sumOrNull(weight?.n),
    recycledWeightKg: sumOrNull(recycled?.n),
    recyclingReports: Number(recycled?.reports ?? 0),
    measuredReports: Number(weight?.reports ?? 0),
    locationsCovered: placesRows.length,
    locations: placesRows.map((row) => ({ name: String(row.name ?? 'Unknown place'), activities: Number(row.n ?? 0) })),
    categories,
    monthlyTrend: [],
    yearlyTrend: [],
  }
}

async function trendRows(db: D1Database, since: number): Promise<EnvTrendPoint[]> {
  const rows = await db.prepare(
    `SELECT strftime('%Y-%m', tr.meet_at/1000, 'unixepoch') AS period,
            COUNT(DISTINCT CASE WHEN e.report_status='approved' THEN e.trip_id END) AS activities,
            SUM(CASE WHEN e.report_status='approved' THEN e.bags_collected END) AS bags,
            SUM(CASE WHEN e.report_status='approved' AND e.waste_measured=1 THEN e.waste_weight_kg END) AS weight_kg,
            SUM(CASE WHEN e.report_status='approved' THEN e.recycled_weight_kg END) AS recycled_kg
     FROM trip_environment e JOIN trips tr ON tr.id = e.trip_id
     WHERE tr.status != 'cancelled' AND tr.meet_at >= ?
     GROUP BY period ORDER BY period ASC`).bind(since).all<Record<string, unknown>>().catch(() => ({ results: [] }))
  const byPeriod = new Map<string, EnvTrendPoint>()
  for (const r of rows.results ?? []) {
    const period = String(r.period ?? '')
    if (!period) continue
    const [y, m] = period.split('-').map(Number)
    byPeriod.set(period, {
      period,
      label: `${MONTH_NAMES[(m ?? 1) - 1]} ${y}`,
      activities: Number(r.activities ?? 0),
      participations: 0,
      hours: null,
      bags: sumOrNull(r.bags),
      weightKg: sumOrNull(r.weight_kg),
      recycledKg: sumOrNull(r.recycled_kg),
    })
  }
  const partRows = await db.prepare(
    `SELECT strftime('%Y-%m', tr.meet_at/1000, 'unixepoch') AS period, COUNT(*) AS n, SUM(hours) AS hours
     FROM env_contributions c JOIN trips tr ON tr.id = c.trip_id
     WHERE tr.meet_at >= ? GROUP BY period`).bind(since).all<Record<string, unknown>>().catch(() => ({ results: [] }))
  for (const r of partRows.results ?? []) {
    const period = String(r.period ?? '')
    const [y, m] = period.split('-').map(Number)
    const point = byPeriod.get(period) ?? { period, label: `${MONTH_NAMES[(m ?? 1) - 1]} ${y}`, activities: 0, participations: 0, hours: null, bags: null, weightKg: null, recycledKg: null }
    point.participations = Number(r.n ?? 0)
    point.hours = sumOrNull(r.hours)
    byPeriod.set(period, point)
  }
  return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period))
}

async function yearlyTrend(db: D1Database, monthly: EnvTrendPoint[]): Promise<EnvTrendPoint[]> {
  void db
  const byYear = new Map<string, EnvTrendPoint>()
  for (const p of monthly) {
    const year = p.period.slice(0, 4)
    const entry = byYear.get(year) ?? { period: year, label: year, activities: 0, participations: 0, hours: null, bags: null, weightKg: null, recycledKg: null }
    entry.activities += p.activities
    entry.participations += p.participations
    entry.hours = entry.hours == null && p.hours == null ? null : (entry.hours ?? 0) + (p.hours ?? 0)
    entry.bags = entry.bags == null && p.bags == null ? null : (entry.bags ?? 0) + (p.bags ?? 0)
    entry.weightKg = entry.weightKg == null && p.weightKg == null ? null : (entry.weightKg ?? 0) + (p.weightKg ?? 0)
    entry.recycledKg = entry.recycledKg == null && p.recycledKg == null ? null : (entry.recycledKg ?? 0) + (p.recycledKg ?? 0)
    byYear.set(year, entry)
  }
  return [...byYear.values()].sort((a, b) => a.period.localeCompare(b.period))
}

/** Impact comes only from approved reports and verified contribution rows. */
export async function loadImpact(db: D1Database): Promise<EnvImpact> {
  const nowMs = Date.now()
  const since = new Date(nowMs - 365 * 86_400_000).getTime()
  const [month, year, all, monthly] = await Promise.all([
    loadImpactForPeriod(db, 'month'),
    loadImpactForPeriod(db, 'year'),
    loadImpactForPeriod(db, 'all'),
    trendRows(db, since),
  ])
  const yearly = await yearlyTrend(db, monthly)
  for (const set of [month, year, all]) {
    set.monthlyTrend = monthly
    set.yearlyTrend = yearly
  }
  return {
    ...all,
    conservationEvents: all.conservationActivities,
    awarenessCampaigns: all.awarenessActivities,
    periods: { month, year, all },
  }
}

const csvCell = (value: unknown): string => {
  const s = value == null ? '' : String(value)
  return /[",\n]/.test(s) ? `"` + s.replace(/"/g, '""') + `"` : s
}

/** Admin CSV export of environmental activity records. */
export async function loadImpactExportRows(db: D1Database): Promise<Record<string, unknown>[]> {
  const rows = await db.prepare(
    `SELECT tr.id AS trip_id, tr.title, e.kind, tr.meet_at, COALESCE(t.name, tr.title) AS location, t.emirate,
            h.name AS organiser_name, e.report_status, e.bags_collected, e.waste_weight_kg, e.waste_measured,
            e.recycled_weight_kg, e.recycled_note, e.report_text,
            (SELECT COUNT(*) FROM env_contributions c WHERE c.trip_id = e.trip_id) AS verified_participants,
            (SELECT COALESCE(SUM(hours),0) FROM env_contributions c WHERE c.trip_id = e.trip_id AND c.hours IS NOT NULL) AS volunteer_hours,
            (SELECT COUNT(*) FROM env_contributions c WHERE c.trip_id = e.trip_id AND c.hours IS NOT NULL) AS hours_rows
     FROM trip_environment e JOIN trips tr ON tr.id = e.trip_id
     LEFT JOIN trails t ON t.id = tr.trail_id LEFT JOIN hikers h ON h.sub = tr.organizer_sub
     WHERE tr.status != 'cancelled'
     ORDER BY tr.meet_at DESC LIMIT 5000`).all<Record<string, unknown>>()
  return rows.results ?? []
}

export function envImpactToCsv(rows: Record<string, unknown>[]): string {
  const header = ['Activity', 'Category', 'Kind key', 'Date', 'Location', 'Emirate', 'Organiser', 'Verification status', 'Verified participants', 'Volunteer hours (recorded)', 'Waste bags (approved reports)', 'Waste weight kg (measured)', 'Recycled weight kg (measured)', 'Recycling note', 'Report']
  const lines = [header.map(csvCell).join(',')]
  for (const r of rows) {
    lines.push([
      r.title, envKindLabel(String(r.kind ?? '')), r.kind,
      r.meet_at ? formatDmyDate(Number(r.meet_at), 'Asia/Dubai') : '',
      r.location, r.emirate, r.organiser_name,
      r.report_status === 'approved' ? 'Approved report' : r.report_status === 'submitted' ? 'Awaiting approval' : 'Not reported',
      r.verified_participants,
      Number(r.hours_rows ?? 0) > 0 ? r.volunteer_hours : '',
      r.report_status === 'approved' && r.bags_collected != null ? r.bags_collected : '',
      r.report_status === 'approved' && Number(r.waste_measured ?? 0) === 1 && r.waste_weight_kg != null ? r.waste_weight_kg : '',
      r.report_status === 'approved' && r.recycled_weight_kg != null ? r.recycled_weight_kg : '',
      r.report_status === 'approved' ? (r.recycled_note ?? '') : '',
      r.report_status === 'approved' ? (r.report_text ?? '') : '',
    ].map(csvCell).join(','))
  }
  return lines.join('\n')
}

export async function myContributions(db: D1Database, sub: string): Promise<EnvContribution[]> {
  const rows =
    (
      await db
        .prepare(
          `SELECT c.id, c.trip_id, tr.title AS activity_title, c.kind, tr.meet_at AS date,
                  COALESCE(t.name, tr.title) AS location, c.role, c.hours, c.note, c.verified_at
           FROM env_contributions c
           JOIN trips tr ON tr.id = c.trip_id
           LEFT JOIN trails t ON t.id = tr.trail_id
           WHERE c.hiker_sub = ? ORDER BY tr.meet_at DESC`,
        )
        .bind(sub)
        .all<Record<string, unknown>>()
    ).results ?? []
  return rows.map((row) => ({
    id: String(row.id),
    tripId: String(row.trip_id),
    activityTitle: String(row.activity_title ?? 'Environmental activity'),
    kind: String(row.kind ?? 'cleanup_hike') as EnvContribution['kind'],
    date: Number(row.date ?? 0),
    location: (row.location as string | null) ?? null,
    role: String(row.role ?? 'participant'),
    hours: row.hours == null ? null : Number(row.hours),
    note: (row.note as string | null) ?? null,
    verifiedAt: Number(row.verified_at ?? 0),
  }))
}

export function envCountsFrom(contributions: { kind: string }[]): { total: number; cleanups: number; wadi: number; mountain: number; awareness: number } {
  let cleanups = 0
  let wadi = 0
  let mountain = 0
  let awareness = 0
  let total = 0
  for (const c of contributions) {
    total += 1
    if (c.kind === 'cleanup_hike' || c.kind === 'trail_cleanup') { cleanups += 1; mountain += 1 }
    if (c.kind === 'wadi_cleanup') wadi += 1
    if (c.kind === 'awareness' || c.kind === 'education' || c.kind === 'wildlife') awareness += 1
    if (c.kind === 'conservation' || c.kind === 'volunteering' || c.kind === 'campaign') mountain += 1
  }
  return { total, cleanups, wadi, mountain, awareness }
}

/** Create the trip_environment row for a trip. Idempotent. */
export async function ensureEnvironmentRow(
  db: D1Database,
  tripId: string,
  createdBy: string,
  input: { kind?: string; objective?: string | null; areaBoundaries?: string | null; supplies?: string | null; disposal?: string | null; safetyNotes?: string | null; permissionsChecked?: boolean },
): Promise<boolean> {
  const kind = ENV_KIND_KEYS.includes(input.kind as never) ? (input.kind as string) : 'cleanup_hike'
  const at = now()
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO trip_environment
         (trip_id, kind, objective, area_boundaries, supplies, disposal, safety_notes, permissions_checked, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      tripId,
      kind,
      input.objective?.trim().slice(0, 1000) || null,
      input.areaBoundaries?.trim().slice(0, 500) || null,
      input.supplies?.trim().slice(0, 1000) || null,
      input.disposal?.trim().slice(0, 1000) || null,
      input.safetyNotes?.trim().slice(0, 2000) || null,
      input.permissionsChecked ? 1 : 0,
      createdBy,
      at,
      at,
    )
    .run()
  return Number(result.meta.changes ?? 0) > 0
}

/**
 * Verify (or un-verify) one member's contribution to one activity.
 *
 * Rules kept here, in one place:
 * - the member must be marked present/late for that trip (the existing
 *   attendance record is the source of truth);
 * - only one contribution per member per activity (UNIQUE in the table);
 * - the member gets a notification and an optional Hall of Fame environmental
 *   recognition is recorded by the organiser — badges are derived, never
 *   written twice.
 */
export async function verifyContribution(
  db: D1Database,
  input: {
    tripId: string
    hikerSub: string
    verifiedBy: string
    verify: boolean
    role?: string
    hours?: number | null
    note?: string | null
    activityKind?: string
    activityTitle?: string
  },
): Promise<{ ok: true } | { error: string; message: string; status: number }> {
  if (!input.verify) {
    await db.prepare(`DELETE FROM env_contributions WHERE trip_id = ? AND hiker_sub = ?`).bind(input.tripId, input.hikerSub).run()
    return { ok: true }
  }
  const attended = await db
    .prepare(
      `SELECT 1 AS ok FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ? AND status IN ('present','late')`,
    )
    .bind(input.tripId, input.hikerSub)
    .first<{ ok: number }>()
  if (!attended) {
    return { error: 'not_present', message: 'This member is not marked present for this activity, so the contribution cannot be verified.', status: 409 }
  }
  const env = await db.prepare(`SELECT kind FROM trip_environment WHERE trip_id = ?`).bind(input.tripId).first<{ kind: string }>()
  if (!env) return { error: 'not_environmental', message: 'This is not an environmental activity.', status: 409 }
  const hours = input.hours != null && Number.isFinite(Number(input.hours)) && Number(input.hours) > 0 ? Math.min(24, Math.round(Number(input.hours) * 10) / 10) : null
  const role = typeof input.role === 'string' && input.role.trim() ? input.role.trim().slice(0, 40) : 'participant'
  const at = now()
  await db
    .prepare(
      `INSERT INTO env_contributions (id, trip_id, hiker_sub, kind, role, hours, verified_by, verified_at, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(trip_id, hiker_sub) DO UPDATE SET
         kind = excluded.kind, role = excluded.role, hours = excluded.hours,
         verified_by = excluded.verified_by, verified_at = excluded.verified_at, note = excluded.note`,
    )
    .bind(id(), input.tripId, input.hikerSub, env.kind, role, hours, input.verifiedBy, at, input.note?.trim().slice(0, 500) || null)
    .run()

  await createNotification(db, {
    recipientSub: input.hikerSub,
    recipientRole: 'member',
    type: 'env_contribution_verified',
    title: 'Your environmental contribution was verified',
    body: `${input.activityTitle ?? 'Environmental activity'} — thank you for helping to protect nature.`,
    link: '/leave-no-trace',
  }).catch(() => undefined)

  // The member's own badge awards are derived on the next Passport read. The
  // Hall of Fame environmental recognition is recorded here only when the
  // organiser asks for it (handled by the route), never automatically.
  await syncMemberHall(db, input.hikerSub, input.verifiedBy).catch(() => undefined)
  return { ok: true }
}

/** Junior members never appear in the public gallery or counts by name. */
export async function isJuniorSub(db: D1Database, sub: string): Promise<boolean> {
  const row = await db.prepare(`SELECT date_of_birth FROM hikers WHERE sub = ?`).bind(sub).first<{ date_of_birth: string | null }>()
  return isUnder18(row?.date_of_birth ?? null)
}

export type { EnvBoard, EnvCampaign }
