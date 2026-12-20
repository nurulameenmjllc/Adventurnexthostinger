import type { Context } from 'hono'

import { maybeRunDueBackup } from './backup'
import { maybeSendWeeklyDigest } from './digest'
import type { AppContext } from './env'
import { maybeSendDueRosterSummaries } from './roster'
import { maybeSendDueSafetyNudges } from './safety-nudge'
import { maybeSendCarpoolDepartureReminders } from './carpool-reminders'
import { maybeSweepWaitlistOffers } from './waitlist'
import { maybeSweepHeatAlerts } from './heat'
import { maybeSweepOverdueTrips } from './overdue'

/**
 * The work this host cannot leave to its cron trigger.
 *
 * The deployment declares cron entries, but a host that never fires them would
 * stop the daily backup, the weekly digest, the pre-hike roster summaries and the
 * safety nudges without a single error. So every request — public or signed in —
 * offers the checks after its response. Each module throttles itself per isolate
 * and gates its own send or run with a row, so the first request after a missed
 * schedule is enough to catch up, and no request sends twice. Reading the news
 * does the same for the RSS sweep.
 */
export function scheduleTrafficWork(c: Context<AppContext>): void {
  const env = c.env
  const db = c.get('db') as D1Database | undefined
  if (!db) return
  let waitUntil: (promise: Promise<unknown>) => void
  try {
    const executionCtx = c.executionCtx
    waitUntil = (promise) => executionCtx.waitUntil(promise)
  } catch {
    // A caller without an ExecutionContext: the work waits for the next one.
    return
  }

  const offer = (label: string, work: Promise<unknown>) => {
    try {
      waitUntil(work)
    } catch (error) {
      console.error(`[${label}] could not hand the traffic check to waitUntil`, error)
    }
  }

  offer(
    'backup',
    maybeRunDueBackup(env, (promise) => {
      offer('backup-report', promise)
    }),
  )
  offer('digest', maybeSendWeeklyDigest(env, db))
  offer('roster', maybeSendDueRosterSummaries(env, db))
  offer('safety-nudge', maybeSendDueSafetyNudges(env, db))
  offer('carpool-departure', maybeSendCarpoolDepartureReminders(db))
  offer(
    'waitlist',
    maybeSweepWaitlistOffers(env, db, (promise) => offer('waitlist-offer', promise)),
  )
  offer('heat', maybeSweepHeatAlerts(env, db))
  offer('overdue', maybeSweepOverdueTrips(env, db))
}
