import { describe, expect, it } from 'vitest'

import type { TripInput } from './trips'
import { cleanTrip } from './trips'

describe('trip date and time persistence', () => {
  it('keeps differing start and end epoch values through cleanTrip', () => {
    const meetAt = Date.UTC(2026, 11, 5, 4, 0) // 08:00 Dubai
    const endsAt = Date.UTC(2026, 11, 6, 10, 30) // next day 14:30 Dubai
    const cleaned = cleanTrip({ meetAt, endsAt, timezone: 'Asia/Dubai' } as TripInput)
    expect(cleaned.meetAt).toBe(meetAt)
    expect(cleaned.endsAt).toBe(endsAt)
  })

  it('keeps a same-day hike end after the start', () => {
    const meetAt = Date.UTC(2026, 11, 5, 4, 0)
    const endsAt = Date.UTC(2026, 11, 5, 5, 30)
    const cleaned = cleanTrip({ meetAt, endsAt, timezone: 'Asia/Dubai' } as TripInput)
    expect(cleaned.endsAt).toBeGreaterThan(cleaned.meetAt)
    expect(cleaned.endsAt).toBe(endsAt)
  })

  it('keeps a midnight-crossing hike end after the start', () => {
    const meetAt = Date.UTC(2026, 11, 5, 19, 0) // 23:00 Dubai
    const endsAt = Date.UTC(2026, 11, 5, 21, 0) // 01:00 next day Dubai
    const cleaned = cleanTrip({ meetAt, endsAt, timezone: 'Asia/Dubai' } as TripInput)
    expect(cleaned.endsAt).toBe(endsAt)
  })
})