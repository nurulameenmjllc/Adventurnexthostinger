import { describe, expect, it } from 'vitest'

import { BACKUP_STALE_MS, backupAgeLabel, isBackupStale } from './backup-age'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const now = 1_800_000_000_000

describe('backupAgeLabel', () => {
  it('calls a fresh export "just now"', () => {
    expect(backupAgeLabel(now - 30_000, now)).toBe('just now')
    expect(backupAgeLabel(now, now)).toBe('just now')
  })

  it('counts hours below a day', () => {
    expect(backupAgeLabel(now - 1 * HOUR, now)).toBe('1 hour ago')
    expect(backupAgeLabel(now - 5 * HOUR, now)).toBe('5 hours ago')
    expect(backupAgeLabel(now - 23 * HOUR, now)).toBe('23 hours ago')
  })

  it('counts days from a day up', () => {
    expect(backupAgeLabel(now - 1 * DAY, now)).toBe('1 day ago')
    expect(backupAgeLabel(now - 3 * DAY, now)).toBe('3 days ago')
    expect(backupAgeLabel(now - 12 * DAY, now)).toBe('12 days ago')
  })

  it('never reports a negative age for a clock ahead of now', () => {
    expect(backupAgeLabel(now + 2 * DAY, now)).toBe('just now')
  })
})

describe('isBackupStale', () => {
  it('is quiet inside the week', () => {
    expect(isBackupStale(now - 1 * DAY, now)).toBe(false)
    expect(isBackupStale(now - 7 * DAY, now)).toBe(false)
  })

  it('warns just past a week and for older backups', () => {
    expect(isBackupStale(now - BACKUP_STALE_MS - 1, now)).toBe(true)
    expect(isBackupStale(now - 8 * DAY, now)).toBe(true)
  })
})
