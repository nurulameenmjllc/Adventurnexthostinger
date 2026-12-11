import { describe, expect, it } from 'vitest'

import {
  QUIET_FEED_MS,
  feedNewArticleLabel,
  feedOffersLabel,
  isFeedQuiet,
  isFeedShrinking,
} from './feed-health'

const NOW = Date.UTC(2026, 10, 26, 12, 0, 0)

describe('feed coverage', () => {
  it('calls a payload that halves a shrink, and leaves normal churn alone', () => {
    expect(isFeedShrinking(4, 40)).toBe(true)
    expect(isFeedShrinking(20, 40)).toBe(true)
    expect(isFeedShrinking(21, 40)).toBe(false)
    expect(isFeedShrinking(39, 40)).toBe(false)
  })

  it('ignores the ratio on payloads too small to have a stable size', () => {
    expect(isFeedShrinking(1, 9)).toBe(false)
    expect(isFeedShrinking(0, 9)).toBe(false)
    // Ten is the point where "half of it" starts meaning something.
    expect(isFeedShrinking(0, 10)).toBe(true)
  })

  it('treats an uncounted payload as neither shrinking nor quiet', () => {
    expect(isFeedShrinking(null, 40)).toBe(false)
    expect(isFeedShrinking(4, null)).toBe(false)
    expect(isFeedQuiet(null, NOW)).toBe(false)
  })

  it('calls a feed quiet once it has gone a fortnight without a new article', () => {
    expect(isFeedQuiet(NOW - QUIET_FEED_MS + 1, NOW)).toBe(false)
    expect(isFeedQuiet(NOW - QUIET_FEED_MS, NOW)).toBe(true)
  })
})

describe('feed labels', () => {
  it('reads the offered count back, and says so when none has been counted', () => {
    expect(feedOffersLabel(40)).toBe('40 items offered')
    expect(feedOffersLabel(1)).toBe('1 item offered')
    expect(feedOffersLabel(0)).toBe('0 items offered')
    expect(feedOffersLabel(null)).toBe('items offered not counted yet')
  })

  it('ages the last new article instead of showing the fetch time', () => {
    expect(feedNewArticleLabel(NOW - 30_000, NOW)).toBe('new article just now')
    expect(feedNewArticleLabel(NOW - 3 * 3_600_000, NOW)).toBe('last new article 3h ago')
    expect(feedNewArticleLabel(NOW - 24 * 3_600_000, NOW)).toBe('last new article 1 day ago')
    expect(feedNewArticleLabel(NOW - 2 * 24 * 3_600_000, NOW)).toBe('last new article 2 days ago')
    expect(feedNewArticleLabel(null, NOW)).toBe('no new article yet')
  })
})
