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

export interface RateLimitResult {
  /** True when this request is inside the caller's allowance. */
  allowed: boolean
  /** Whole seconds until the caller's window resets (at least 1). */
  retryAfterSeconds: number
  /** Requests left in the current window after this one. */
  remaining: number
}

export interface KeyedRateLimit {
  /** Count one request for this caller key. */
  hit(key: string, now?: number): RateLimitResult
}

/**
 * A fixed-window counter with one bucket per caller.
 *
 * Like createRateLimit, it lives in one isolate: no storage read per request.
 * The bucket key is normally the client address, so one noisy caller cannot
 * spend the allowance of every other member. Old buckets are pruned so the map
 * cannot grow without bound.
 */
export function createKeyedRateLimit(limit: number, windowMs: number, maxKeys = 10_000): KeyedRateLimit {
  const buckets = new Map<string, { startedAt: number; count: number }>()
  const result = (allowed: boolean, bucket: { startedAt: number; count: number }, now: number): RateLimitResult => ({
    allowed,
    retryAfterSeconds: Math.max(1, Math.ceil((bucket.startedAt + windowMs - now) / 1000)),
    remaining: Math.max(0, limit - bucket.count),
  })
  return {
    hit(key: string, now = Date.now()): RateLimitResult {
      let bucket = buckets.get(key)
      if (!bucket || now - bucket.startedAt >= windowMs) {
        if (!bucket && buckets.size >= maxKeys) {
          for (const [oldKey, oldBucket] of buckets) {
            if (now - oldBucket.startedAt >= windowMs) buckets.delete(oldKey)
          }
          while (buckets.size >= maxKeys) {
            const oldest = buckets.keys().next().value
            if (oldest === undefined) break
            buckets.delete(oldest)
          }
        }
        bucket = { startedAt: now, count: 0 }
        buckets.set(key, bucket)
      }
      bucket.count += 1
      return result(bucket.count <= limit, bucket, now)
    },
  }
}
