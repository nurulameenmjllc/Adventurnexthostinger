/**
 * How old the newest records backup is.
 *
 * Backups are manual — nothing schedules an export — so the age is the only
 * signal that the community's records have stopped being protected. A week is
 * the point where the panel stops treating the last export as recent.
 */
export const BACKUP_STALE_MS = 7 * 24 * 60 * 60 * 1000

/** Human age for a backup taken at `uploaded`: "just now", "5 hours ago", "3 days ago". */
export function backupAgeLabel(uploaded: number, now: number = Date.now()): string {
  const elapsed = Math.max(0, now - uploaded)
  if (elapsed < 60 * 60 * 1000) return 'just now'
  const hours = Math.floor(elapsed / (60 * 60 * 1000))
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.floor(elapsed / (24 * 60 * 60 * 1000))
  return `${days} day${days === 1 ? '' : 's'} ago`
}

/** True once the newest backup is more than a week old. */
export function isBackupStale(uploaded: number, now: number = Date.now()): boolean {
  return now - uploaded > BACKUP_STALE_MS
}
