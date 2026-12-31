import { describe, expect, it } from 'vitest'

import {
  isTrailReportExpired,
  selectCurrentTrailReport,
  selectUnconfirmedTrailReport,
  trailReportExpiresAt,
  TRAIL_REPORT_VALID_MS,
} from './trail-reports'
import type { TrailCondition, TrailReport } from './types'

const DAY = 24 * 60 * 60 * 1000
const NOW = 40 * DAY

const report = (
  condition: TrailCondition,
  createdAt: number,
  resolvedAt: number | null = null,
  lastConfirmedAt = createdAt,
): TrailReport => ({
  id: `${condition}-${createdAt}`,
  trailId: 'trail-1',
  condition,
  note: null,
  createdAt,
  lastConfirmedAt,
  confirmedCount: 1,
  resolvedAt,
  resolvedBy: resolvedAt ? 'admin' : null,
  author: { sub: 'hiker-1', name: 'Hiker', hue: 140, avatarKey: null, previousAvatarKey: null, previousAvatarExpiresAt: null, picture: null },
})

describe('selectCurrentTrailReport', () => {
  it('prefers an older unresolved hazard over a fresh clear', () => {
    const reports = [report('clear', NOW - DAY), report('hazard', NOW - 2 * DAY)]
    expect(selectCurrentTrailReport(reports, NOW)?.condition).toBe('hazard')
  })

  it('prefers an older unresolved closure over a fresh caution', () => {
    const reports = [report('caution', NOW - DAY), report('closed', NOW - 3 * DAY)]
    expect(selectCurrentTrailReport(reports, NOW)?.condition).toBe('closed')
  })

  it('uses the newest current clear when there is no hazard or closure', () => {
    const reports = [report('clear', NOW - DAY), report('clear', NOW - 2 * DAY)]
    expect(selectCurrentTrailReport(reports, NOW)?.createdAt).toBe(NOW - DAY)
  })

  it('ignores resolved hazards', () => {
    const reports = [report('clear', NOW - DAY), report('hazard', NOW - 2 * DAY, NOW - DAY)]
    expect(selectCurrentTrailReport(reports, NOW)?.condition).toBe('clear')
  })

  it('returns null when every report is resolved', () => {
    expect(selectCurrentTrailReport([report('hazard', NOW - DAY, NOW)], NOW)).toBeNull()
  })

  it('does not treat an expired report as the current condition', () => {
    const reports = [report('hazard', NOW - 30 * DAY), report('clear', NOW - 2 * DAY)]
    expect(selectCurrentTrailReport(reports, NOW)?.condition).toBe('clear')
  })

  it('returns null when the only unresolved report has lapsed', () => {
    expect(selectCurrentTrailReport([report('clear', NOW - 30 * DAY)], NOW)).toBeNull()
  })

  it('keeps a report current while its last confirmation is inside the window', () => {
    const reconfirmed = report('caution', NOW - 40 * DAY, null, NOW - 2 * DAY)
    expect(selectCurrentTrailReport([reconfirmed], NOW)?.id).toBe(reconfirmed.id)
  })
})

describe('selectUnconfirmedTrailReport', () => {
  it('returns the lapsed report nobody has confirmed', () => {
    const lapsed = report('caution', NOW - 30 * DAY)
    expect(selectUnconfirmedTrailReport([lapsed, report('clear', NOW - DAY)], NOW)?.id).toBe(lapsed.id)
  })

  it('prefers a lapsed hazard over a lapsed clear, like the current pick does', () => {
    const reports = [report('clear', NOW - 20 * DAY), report('hazard', NOW - 30 * DAY)]
    expect(selectUnconfirmedTrailReport(reports, NOW)?.condition).toBe('hazard')
  })

  it('ignores resolved and still-current reports', () => {
    expect(selectUnconfirmedTrailReport([report('hazard', NOW - 30 * DAY, NOW - DAY)], NOW)).toBeNull()
    expect(selectUnconfirmedTrailReport([report('clear', NOW - DAY)], NOW)).toBeNull()
  })
})

describe('isTrailReportExpired', () => {
  it('keeps a report inside the window current', () => {
    expect(isTrailReportExpired(report('clear', NOW - TRAIL_REPORT_VALID_MS + 1), NOW)).toBe(false)
  })

  it('marks a report older than the window expired', () => {
    expect(isTrailReportExpired(report('clear', NOW - TRAIL_REPORT_VALID_MS - 1), NOW)).toBe(true)
  })

  it('restarts the window at the last confirmation, not the first report', () => {
    const old = report('clear', NOW - 40 * DAY, null, NOW - DAY)
    expect(trailReportExpiresAt(old)).toBe(NOW - DAY + TRAIL_REPORT_VALID_MS)
    expect(isTrailReportExpired(old, NOW)).toBe(false)
    // Two weeks after that confirmation it lapses again.
    expect(isTrailReportExpired(old, NOW - DAY + TRAIL_REPORT_VALID_MS)).toBe(true)
  })
})
