import type { HistoricalRecord } from '../shared/types'

/**
 * The club's past list. Every stored row is a hike of its own — whether a member
 * logged it or it was copied in from the old records. The copied rows are being
 * corrected one at a time with the edit form, so they have to stay visible as
 * ordinary hikes: collapsing them into one "Historical record" would hide the
 * very entries an editor needs to open and fix.
 */

export type ArchiveRow = {
  id: string
  meet_at: number
  provenance?: string | null
  trail_id?: string | null
  trail_name?: string | null
  timezone?: string | null
}

/**
 * The rows the past list is built from. Every schedule reader selects the same
 * columns, so a hike is counted identically wherever it is read.
 */
export const ARCHIVE_SELECT = `
  SELECT p.id, p.meet_at, p.provenance, p.series_id, p.trail_id, p.timezone, tr.name AS trail_name
  FROM trips p LEFT JOIN trails tr ON tr.id = p.trail_id`

export type ArchiveRowEntry =
  | { kind: 'trip'; key: string; sortAt: number }
  | { kind: 'record'; key: string; sortAt: number; record: HistoricalRecord; earlier?: boolean }

/** A part of the date in the trip's own zone, not the server's. */
function inTripZone(ts: number, zone: string | null | undefined, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: zone || 'Asia/Dubai' }).format(new Date(ts))
  } catch {
    // An unknown zone falls back to UTC.
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(ts))
  }
}

/**
 * The year a date belongs to in the trip's own zone, so the year picker agrees
 * with the weekday: a New Year's Eve hike in Dubai is a January hike.
 */
export function yearIn(ts: number, zone?: string | null): number {
  return Number(inTripZone(ts, zone, { year: 'numeric' })) || new Date(ts).getUTCFullYear()
}

/**
 * Every past row as its own entry, newest first. Rows copied from the old
 * records are read exactly like logged hikes, so the Past tab lists all of them
 * and each one opens in the editor to be corrected.
 */
export function buildArchive(rows: ArchiveRow[]): { entries: ArchiveRowEntry[] } {
  const entries: ArchiveRowEntry[] = []
  for (const row of rows) {
    const meetAt = Number(row.meet_at)
    if (!Number.isFinite(meetAt)) continue
    entries.push({ kind: 'trip', key: row.id, sortAt: meetAt })
  }
  entries.sort((a, b) => b.sortAt - a.sortAt)
  return { entries }
}

export function archivePage<T>(entries: T[], page: number, pageSize: number) {
  const offset = (page - 1) * pageSize
  return {
    slice: entries.slice(offset, offset + pageSize),
    total: entries.length,
    hasMore: offset + pageSize < entries.length,
  }
}
