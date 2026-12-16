/**
 * Fallback refresh for a trip page whose host has no live-update service.
 *
 * TripDetail opens a realtime room (`trip:<id>`). The browser helper reports
 * `unavailable` when the ticket request answers 503, which is what a host
 * without the realtime service does (the Hostinger copy: no binding, no hub).
 * The helper then stops for good, so without a fallback the page only changes
 * on reload.
 *
 * startTripFallbackRefresh runs the callback at once, then on a timer while
 * the page is open, so carpool seats and the manifest stay fresh. It stops
 * when the host reports a live connection again or when the page unmounts.
 * `setTimer` and `clearTimer` are injectable only so tests can drive time
 * without real waits; production uses the global timers.
 */

export type TripLiveStatus = 'connecting' | 'connected' | 'disconnected' | 'unavailable' | 'unauthorized' | 'closed'

export interface TripFallbackRefresh {
  /** Call on every realtime status. `unavailable` starts the timer. */
  onStatus: (status: TripLiveStatus | string) => void
  /** Stop the timer for good. Safe to call more than once. */
  stop: () => void
}

export function startTripFallbackRefresh(
  refresh: () => void,
  intervalMs = 20_000,
  timers: {
    setTimer?: (run: () => void, ms: number) => unknown
    clearTimer?: (handle: unknown) => void
  } = {},
): TripFallbackRefresh {
  const setTimer = timers.setTimer ?? ((run, ms) => setInterval(run, ms))
  const clearTimer = timers.clearTimer ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>))
  let handle: unknown
  let stopped = false

  const stop = () => {
    if (handle !== undefined) {
      clearTimer(handle)
      handle = undefined
    }
  }

  return {
    onStatus(status) {
      if (stopped) return
      if (status === 'unavailable') {
        // Live updates can never connect on this host. Refresh now, then
        // keep the open page fresh on a plain timer.
        if (handle === undefined) {
          refresh()
          handle = setTimer(refresh, intervalMs)
        }
        return
      }
      // A live connection (or a closed/unauthorised one) needs no fallback.
      if (status === 'connected' || status === 'unauthorized' || status === 'closed') stop()
    },
    stop() {
      stopped = true
      stop()
    },
  }
}
