/**
 * A fixed-window counter for the unauthenticated routes.
 *
 * A Worker has many isolates, so this caps one isolate's burst rather than the
 * site's total. That is deliberate: it costs no storage read per request, and it
 * still turns a runaway script into a steady trickle instead of a flood that
 * runs up the database's read quota or a provider bill.
 */
export interface RateLimit {
  /** True when this request is over the limit for the current window. */
  spent(now?: number): boolean
}

export function createRateLimit(limit: number, windowMs: number): RateLimit {
  let startedAt = 0
  let count = 0
  return {
    spent(now = Date.now()): boolean {
      if (now - startedAt >= windowMs) {
        startedAt = now
        count = 1
        return false
      }
      count += 1
      return count > limit
    },
  }
}
