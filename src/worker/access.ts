import type { FreebuffUser } from '@freebuff/auth'
import type { MiddlewareHandler } from 'hono'

import { masterEmails } from './admin'
import { currentUser } from './auth'
import type { AppContext, Env } from './env'

/**
 * The members-only gate. The site is for registered members: signed in AND
 * registration finished (`registration_complete = 1`).
 *
 * One decision, `memberStatus`, backs every guard below. A member whose
 * registration is still open keeps only INCOMPLETE_MEMBER_PATHS (the profile
 * calls and the published form needed to finish, plus the /register page).
 * Everything else answers 403 `registration_incomplete`.
 *
 * Safety exits so the gate can never lock the club out of its own site:
 *   - `DEV_USER` never reaches a public host, and on loopback it stays open.
 *   - A master admin or a deployment ADMIN_EMAILS address passes even when
 *     the matching hiker row is missing or incomplete. Admins promoted
 *     inside the site do NOT get this exit — their hiker row is what the
 *     gate reads.
 *   - A database failure answers 503, never a bare 200.
 */

/** Paths an unfinished member may still use to finish registering. */
const INCOMPLETE_MEMBER_PATHS = [
  '/api/me',
  '/api/me/avatar',
  '/api/me/registration-file',
  '/api/me/lookup-parent',
  '/api/me/stop',
  '/api/me/export',
  '/api/me/data',
  '/api/registration-form',
  // The registration page itself, so the page guard opens it for an
  // unfinished member instead of sending them back to /register.
  '/register',
]

function incompleteAllowed(path: string): boolean {
  return INCOMPLETE_MEMBER_PATHS.some((allowed) => path === allowed || path.startsWith(`${allowed}/`))
}

/** True when the deployment itself vouches for this identity. */
function isPrivileged(env: Env, user: FreebuffUser): boolean {
  if (user.sub === 'dev-user') return true
  const email = user.email?.trim().toLowerCase()
  if (!email) return false
  if (masterEmails(env).has(email)) return true
  return (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .includes(email)
}

async function isRegistered(db: D1Database, sub: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT registration_complete FROM hikers WHERE sub = ?`)
    .bind(sub)
    .first<{ registration_complete: number | null }>()
  return Number(row?.registration_complete ?? 0) === 1
}

export type MemberStatus = 'open' | 'sign_in' | 'incomplete' | 'unavailable'

/**
 * The one decision. `user` is the caller when known (the authenticated
 * router has already signed them in); pass a request to read the session.
 * `db` is the attached database when known, else the guard reads env.DB.
 */
async function memberStatus(
  env: Env,
  path: string,
  user: FreebuffUser | null | undefined,
  db: D1Database | undefined,
): Promise<MemberStatus> {
  if (!user) return 'sign_in'
  if (isPrivileged(env, user)) return 'open'
  if (incompleteAllowed(path)) return 'open'
  const database = db ?? env.DB
  if (!database) return 'unavailable'
  try {
    return (await isRegistered(database, user.sub)) ? 'open' : 'incomplete'
  } catch (error) {
    console.error('[access] could not check registration', error)
    return 'unavailable'
  }
}

function denied(c: Parameters<MiddlewareHandler<AppContext>>[0], status: Exclude<MemberStatus, 'open'>) {
  if (status === 'sign_in') return c.json({ error: 'Sign in required.' }, 401)
  if (status === 'incomplete') {
    return c.json(
      {
        error: 'registration_incomplete',
        message: 'Finish your registration to use the site.',
        redirect: '/register',
      },
      403,
    )
  }
  return c.json(
    { error: 'database_missing', message: 'No database is attached yet. Add D1 storage named DB and redeploy.' },
    503,
  )
}

/**
 * For routes mounted before the authenticated router. Reads the session
 * itself, refuses a stranger before any member data is read, and sets
 * `user` for handlers that still read it. Must run before `requireDb`,
 * so it reads env.DB directly.
 */
export const requireRegisteredMember: MiddlewareHandler<AppContext> = async (c, next) => {
  const user = await currentUser(c.env, c.req.raw)
  const status = await memberStatus(c.env, c.req.path, user, undefined)
  if (status !== 'open') return denied(c, status)
  if (user) c.set('user', user)
  await next()
}

/**
 * The same gate inside the authenticated router, where `requireUser` and
 * `requireDb` have already run, so it reuses both instead of re-reading.
 */
export const requireFinishedRegistration: MiddlewareHandler<AppContext> = async (c, next) => {
  const status = await memberStatus(c.env, c.req.path, c.get('user'), c.get('db'))
  if (status !== 'open') return denied(c, status)
  await next()
}

/**
 * For the page guard in public-seo.ts: the shell decision for a request.
 * Returns the signed-in user with the status, so callers that need the
 * user do not read the session twice.
 */
export async function pageAccess(
  env: Env,
  request: Request,
  path: string,
): Promise<{ status: MemberStatus; user: FreebuffUser | null }> {
  const user = await currentUser(env, request)
  return { status: await memberStatus(env, path, user, undefined), user }
}
