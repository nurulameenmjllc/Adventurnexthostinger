import { describe, expect, it } from 'vitest'

import { createRateLimit } from './abuse'

describe('the public rate limit', () => {
  it('allows the limit and refuses the request after it', () => {
    const limit = createRateLimit(3, 1_000)
    expect(limit.spent(0)).toBe(false)
    expect(limit.spent(1)).toBe(false)
    expect(limit.spent(2)).toBe(false)
    expect(limit.spent(3)).toBe(true)
    expect(limit.spent(999)).toBe(true)
  })

  it('starts a fresh window once the old one has passed', () => {
    const limit = createRateLimit(2, 1_000)
    expect(limit.spent(0)).toBe(false)
    expect(limit.spent(10)).toBe(false)
    expect(limit.spent(20)).toBe(true)
    // The first request in the new window counts itself and is allowed.
    expect(limit.spent(1_000)).toBe(false)
    expect(limit.spent(1_001)).toBe(false)
    expect(limit.spent(1_002)).toBe(true)
  })
})
