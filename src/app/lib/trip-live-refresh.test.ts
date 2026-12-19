import { describe, expect, it, vi } from 'vitest'

import { startTripFallbackRefresh } from './trip-live-refresh'

function fakeTimers() {
  let next = 0
  const scheduled = new Map<number, () => void>()
  return {
    setTimer(run: () => void) {
      const id = ++next
      scheduled.set(id, run)
      return id
    },
    clearTimer(handle: unknown) {
      scheduled.delete(handle as number)
    },
    tick() {
      for (const run of [...scheduled.values()]) run()
    },
    count() {
      return scheduled.size
    },
  }
}

describe('trip page fallback refresh (no realtime service on this host)', () => {
  it('refreshes at once on unavailable, then on each timer tick', () => {
    const timers = fakeTimers()
    const refresh = vi.fn()
    const fallback = startTripFallbackRefresh(refresh, 20_000, timers)

    fallback.onStatus('unavailable')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(timers.count()).toBe(1)

    timers.tick()
    timers.tick()
    expect(refresh).toHaveBeenCalledTimes(3)
  })

  it('starts only one timer if unavailable repeats', () => {
    const timers = fakeTimers()
    const refresh = vi.fn()
    const fallback = startTripFallbackRefresh(refresh, 20_000, timers)

    fallback.onStatus('unavailable')
    fallback.onStatus('unavailable')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(timers.count()).toBe(1)
  })

  it('does nothing while live updates connect', () => {
    const timers = fakeTimers()
    const refresh = vi.fn()
    const fallback = startTripFallbackRefresh(refresh, 20_000, timers)

    fallback.onStatus('connecting')
    fallback.onStatus('connected')
    timers.tick()
    expect(refresh).not.toHaveBeenCalled()
    expect(timers.count()).toBe(0)
  })

  it('stops the timer when a live connection arrives', () => {
    const timers = fakeTimers()
    const refresh = vi.fn()
    const fallback = startTripFallbackRefresh(refresh, 20_000, timers)

    fallback.onStatus('unavailable')
    fallback.onStatus('connected')
    timers.tick()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(timers.count()).toBe(0)
  })

  it('stops for good on stop(), even if unavailable comes again', () => {
    const timers = fakeTimers()
    const refresh = vi.fn()
    const fallback = startTripFallbackRefresh(refresh, 20_000, timers)

    fallback.onStatus('unavailable')
    fallback.stop()
    fallback.onStatus('unavailable')
    timers.tick()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(timers.count()).toBe(0)
  })
})
