import type { MiddlewareHandler } from 'hono'

import { isAdminUser, isMasterAdmin } from './admin'
import { currentUser } from './auth'
import type { AppContext } from './env'

/**
 * Reads the actual showCarpool value from the database.
 * Falls back to '0' (unpublished) when the row is missing or the DB is unavailable.
 */
export async function isCarpoolUnpublished(db: D1Database | undefined): Promise<boolean> {
  if (!db) return true
  try {
    const row = await db
      .prepare(`SELECT value FROM site_settings WHERE key = 'showCarpool'`)
      .first<{ value: string }>()
    return row?.value !== '1'
  } catch (error) {
    console.error('[carpool-guard] could not read showCarpool setting', error)
    // Fail closed: treat as unpublished on error
    return true
  }
}

/**
 * Reusable backend guard for member-facing Carpooling APIs.
 *
 * - Unauthenticated users → 401
 * - Ordinary members when Carpooling is unpublished → 403
 * - Admin and Master Admin → allowed (regardless of published status)
 *
 * Reads the actual showCarpool value from the database on every request.
 * Does not rely on frontend redirects.
 */
export const carpoolAccessGuard: MiddlewareHandler<AppContext> = async (c, next) => {
  const user = c.get('user') ?? (await currentUser(c.env, c.req.raw))
  if (!user) {
    return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)
  }

  const db = c.get('db') ?? c.env.DB

  // Admins and master admins bypass the unpublished gate
  if (isAdminUser(c.env, user) || isMasterAdmin(c.env, user)) {
    if (user) c.set('user', user)
    await next()
    return
  }

  // Ordinary members: check the actual database setting
  const unpublished = await isCarpoolUnpublished(db)
  if (unpublished) {
    return c.json(
      { error: 'forbidden', message: 'Carpooling is currently unpublished.' },
      403,
    )
  }

  if (user) c.set('user', user)
  await next()
}

/**
 * Reusable backend guard for Carpooling management APIs.
 *
 * - Unauthenticated users → 401
 * - Only Admin and Master Admin → allowed
 * - Ordinary members → 403
 *
 * Used for management endpoints (hike-wise management, complaints, etc.).
 */
export const carpoolAdminGuard: MiddlewareHandler<AppContext> = async (c, next) => {
  const user = c.get('user') ?? (await currentUser(c.env, c.req.raw))
  if (!user) {
    return c.json({ error: 'unauthorized', message: 'Sign in required.' }, 401)
  }

  if (!isAdminUser(c.env, user) && !isMasterAdmin(c.env, user)) {
    return c.json(
      { error: 'forbidden', message: 'Only an admin or master admin can manage Carpooling.' },
      403,
    )
  }

  if (user) c.set('user', user)
  await next()
}
