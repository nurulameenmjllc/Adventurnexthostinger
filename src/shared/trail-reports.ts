import type { TrailReport } from './types'

/**
 * How long a condition report stays current. The clock starts at the last time
 * a hiker confirmed it, not when it was first written, so a report the community
 * keeps vouching for never lapses — and one nobody has checked on does.
 */
export const TRAIL_REPORT_VALID_DAYS = 14
export const TRAIL_REPORT_VALID_MS = TRAIL_REPORT_VALID_DAYS * 24 * 60 * 60 * 1000

/** When the report stops counting as the current condition. */
export function trailReportExpiresAt(report: Pick<TrailReport, 'createdAt' | 'lastConfirmedAt'>): number {
  return (report.lastConfirmedAt ?? report.createdAt) + TRAIL_REPORT_VALID_MS
}

/** An unresolved report past its window is unconfirmed, not current. */
export function isTrailReportExpired(
  report: Pick<TrailReport, 'createdAt' | 'lastConfirmedAt'>,
  now = Date.now(),
): boolean {
  return now >= trailReportExpiresAt(report)
}

/**
 * The report the banner should show as current. Expired reports never count, and
 * a resolved report is history. An unresolved hazard or closure outranks a newer
 * clear/caution report; otherwise the newest current report wins.
 */
export function selectCurrentTrailReport(reports: TrailReport[], now = Date.now()): TrailReport | null {
  const current = reports.filter((report) => report.resolvedAt === null && !isTrailReportExpired(report, now))
  return current.find((report) => report.condition === 'hazard' || report.condition === 'closed') ?? current[0] ?? null
}

/**
 * The report to show as unconfirmed: the one that lapsed and still describes the
 * trail. Same safety order as the current pick, so a lapsed hazard is never
 * buried under a lapsed clear.
 */
export function selectUnconfirmedTrailReport(reports: TrailReport[], now = Date.now()): TrailReport | null {
  const lapsed = reports.filter((report) => report.resolvedAt === null && isTrailReportExpired(report, now))
  return lapsed.find((report) => report.condition === 'hazard' || report.condition === 'closed') ?? lapsed[0] ?? null
}
