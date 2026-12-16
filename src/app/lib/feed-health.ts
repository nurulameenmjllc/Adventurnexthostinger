/**
 * Reading the news feed list at a glance.
 *
 * A publisher that quietly trims its payload, or stops adding stories while
 * still answering with the same healthy document, looks exactly like a working
 * feed in a list that only carries the last fetch time and a skipped-date count.
 * These helpers turn the coverage numbers the sweep records into the two
 * judgements an admin needs. Kept pure so the thresholds are testable.
 */

/** No new article for this long: the feed still answers, but it is no longer news. */
export const QUIET_FEED_MS = 14 * 24 * 60 * 60 * 1000

/** Half its previous payload or less is a shrink, not the usual churn. */
export const SHRINK_RATIO = 0.5
/** Below this many items a payload swings too much for a ratio to mean anything. */
export const SHRINK_FLOOR = 10

/** True when the last payload carried no more than half of the one before it. */
export function isFeedShrinking(itemsOffered: number | null, previousItemsOffered: number | null): boolean {
  if (itemsOffered === null || previousItemsOffered === null) return false
  if (previousItemsOffered < SHRINK_FLOOR) return false
  return itemsOffered <= previousItemsOffered * SHRINK_RATIO
}

/** True when the feed has stored no new article for a fortnight. */
export function isFeedQuiet(lastNewAt: number | null, now: number = Date.now()): boolean {
  return lastNewAt !== null && now - lastNewAt >= QUIET_FEED_MS
}

/** "40 items offered", or a note that no payload has been counted yet. */
export function feedOffersLabel(itemsOffered: number | null): string {
  if (itemsOffered === null) return 'items offered not counted yet'
  return `${itemsOffered} item${itemsOffered === 1 ? '' : 's'} offered`
}

/** "last new article 3 days ago" — the publisher's silence, not its last reply. */
export function feedNewArticleLabel(lastNewAt: number | null, now: number = Date.now()): string {
  if (lastNewAt === null) return 'no new article yet'
  const elapsed = Math.max(0, now - lastNewAt)
  const hours = Math.floor(elapsed / (60 * 60 * 1000))
  if (hours < 1) return 'new article just now'
  if (hours < 24) return `last new article ${hours}h ago`
  const days = Math.floor(hours / 24)
  return `last new article ${days} day${days === 1 ? '' : 's'} ago`
}
