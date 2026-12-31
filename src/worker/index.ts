import { Hono } from 'hono'

import { authMode, currentUser, getAuth, requireUser, sessionCookiesFor, withSessionCookies } from './auth'
import { requireFinishedRegistration, requireRegisteredMember } from './access'
import { requireDb } from './db'
import type { AppContext, Env } from './env'
import { community } from './routes/community'
import { gallery } from './routes/gallery'
import { achievements, adminCommunity, getAchievement, hikeAlbum, listAchievements, memberSearch, myHikes, myPrefs, putPrefs } from './routes/achievements'
import { reviews } from './routes/reviews'
import { reviewsAdmin } from './routes/reviews-admin'
import { hikers } from './routes/hikers'
import { memberLogs } from './routes/logs'
import { analytics } from './routes/analytics'
import { hikeReviews } from './routes/hike-reviews'
import { avatars, me } from './routes/me'
import { brandAdmin, brandPublic } from './routes/brand'
import { siteSettings } from './routes/site-settings'
import { registrationForm } from './routes/registration-form'
import { siteContent } from './routes/site-content'
import { adminManager, refreshStoredAdmins } from './admin'
import { hikeTransferRoutes } from './routes/hike-transfer'
import { smokeCleanup } from './routes/smoke-cleanup'
import { backupRoutes, backupStatus, scheduledBackup, type BackupStatus } from './backup'
import { storageStatsRoutes } from './routes/storage-stats'
import { fetchAndParseFeed, getActiveFeeds, pruneOldArticles } from './services/rss.service'
import { logRepairRoutes } from './log-repair'
import { leaderRoutes } from './routes/leader'
import { hallRoutes } from './routes/hall'
import { photoMonth } from './routes/photo-month'
import { momentsAdmin, momentsPublic } from './routes/moments'
import { describeError, environmentFor, logServerError, reportError } from './monitoring'
import { BUILD_SHA, BUILD_TIME } from '../shared/build-info'
import { PUBLIC_PAGE_PATHS, servePage, serveLlmsTxt, serveRobots, serveShellNotFound, serveSitemap } from './public-seo'
import { publicRoutes } from './routes/public'
import { search } from './routes/search'
import { trails } from './routes/trails'
import { trips } from './routes/trips'
import { carpool } from './routes/carpool'
import { rssFeeds } from './routes/rss-feeds'
import { scheduleTrafficWork } from './traffic'
import { sweepWaitlistOffers } from './waitlist'
import { sweepHeatAlerts } from './heat'
import { sweepOverdueTrips } from './overdue'
import { changeAlerts } from './whatsapp'
import { realtime } from './routes/realtime'
import { socialAdmin, socialFeed } from './routes/social'
import { notifications } from './routes/notifications'
import { adminRequests } from './routes/admin-requests'
import { juniorAdmin, juniorApproval } from './routes/junior'
import { localAuthRoutes } from './local-auth'
import { passport, publicPassportShare } from './routes/passport'
import { securityHeaders, withSecurityHeaders } from './security-headers'
import { apiLimiter, freebuffAuthLimiter, rateLimit, rateLimitRequest } from './rate-limit'
import { recordAudit, requestAuditMeta } from './audit'
import { auditApiRequests } from './audit-middleware'
import { cors, corsPreflightResponse, withCors } from './cors'
import { serviceWorkerScript } from './sw-script'
export const app = new Hono<AppContext>()

// Security headers: CSP, HSTS and the browser hardening headers apply to every
// response, including API errors, pages, redirects and Node static files.
app.use('*', securityHeaders)
// Strict CORS: only exact configured origins get cross-origin access. Preflight
// requests are answered before auth, rate limits and route handlers run.
app.use('*', cors)
// Audit wraps the API limiter so a 429 is audited too. It logs mutations and
// refused or failed calls; it never reads request bodies or query strings.
app.use('/api/*', auditApiRequests())
// Per-caller volume cap for every API route. Login and registration routes add
// their own tighter limits inside local-auth.ts and the Freebuff handler below.
app.use('/api/*', rateLimit(apiLimiter))
// Private member data must never be stored by a shared cache. Any API answer
// that does not set its own policy defaults to private, no-store. Routes that
// already chose a policy (health no-store, the public window private max-age)
// keep it.
app.use('/api/*', async (c, next) => {
  await next()
  if (c.res && !c.res.headers.has('cache-control')) c.res.headers.set('Cache-Control', 'private, no-store')
})

// A link is shared far more often than a page is typed, and the shell carries a
// single title, so each public page answers with its own name, summary, canonical
// address and share card. The sitemap lists the same projection, and robots.txt
// keeps the signed-in shell out of an index.
// The service worker is served by the app with the current build in its cache
// name and no-cache headers, so a deploy retires the previous cache at once.
app.get('/sw.js', () => {
  return new Response(serviceWorkerScript(), {
    status: 200,
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-cache, must-revalidate',
      'service-worker-allowed': '/',
    },
  })
})
app.get('/robots.txt', serveRobots)
app.get('/sitemap.xml', serveSitemap)
app.get('/llms.txt', serveLlmsTxt)
for (const path of PUBLIC_PAGE_PATHS) app.get(path, servePage)
// Every other member page answers with the shell too. Without a route here
// the address falls to the catch-all below, which is a real 404 — the page
// still draws, but the status lies and a refresh or bookmark reads as
// missing. Add the path here whenever the client router gains a page.
for (const path of [
  '/passport',
  '/badges',
  '/hall-of-fame',
  '/settings',
  '/admin',
  '/admin/site',
  '/admin/import-export',
  '/admin/analytics',
  '/admin/requests',
]) app.get(path, servePage)
app.get('/schedule/:id', servePage)
// A trail page is often opened from a shared link or a bookmark, not in-app
// navigation, so its address must serve the shell with a 200 like a hike does.
app.get('/hikes/:id', servePage)
// Permanent redirect from the old /trails path to the canonical /hikes path.
app.get('/trails', (c) => c.redirect('/hikes', 301))
app.get('/admin/registration-form', servePage)
// The master admin dashboard is reached by a shared link or a bookmark too,
// so its address must serve the shell like the other admin pages.
app.get('/admin/dashboard', servePage)
app.get('/admin/safety-review', servePage)
app.get('/moments/:id', servePage)
// The achievements wall and a profile prompt send a visitor here, so it is a
// page of the shell, not a missing path. It stays out of the sitemap.
app.get('/signin', servePage)
app.get('/reset-password', servePage)
app.get('/hikers/:sub', servePage)
app.get('/passport/shared/:token', servePage)
app.get('/discover/trails/:id', servePage)
// The parental approval page is public-but-tokenised: a signed-out parent
// opens it from the email link, and the token alone authorises the review.
app.get('/junior-approve', servePage)
app.get('/junior-alternative-approve', servePage)
// The door an unfinished member is sent to: the registration form. It stays
// a guarded page, so a signed-out visitor is still sent to sign in first.
app.get('/register', servePage)
// Local email + password sign-in for the Hostinger copy. Mounted before the
// authenticated API; every route inside answers 404 unless LOCAL_AUTH=on.
app.route('/auth/local', localAuthRoutes)

// Public: lets the app know how to sign in before any private call.
app.get('/api/auth/status', (c) => {
  const mode = authMode(c.env, c.req.raw)
  c.header('Cache-Control', 'private, no-store')
  return c.json({ mode, database: Boolean(c.env.DB), files: Boolean(c.env.FILES) })
})

// Realtime ticket endpoint. Publishing stays server-side in routes/trips.ts.
// The realtime router provides /ticket only.
app.route('/api/realtime', realtime)

// The build stamp is what makes "which commit is live?" answerable: postbuild
// replaces these placeholders with the real commit and time, and `check:build`
// refuses a dist/ that does not carry the current one.
//
// The plain check reads nothing, so a frequent uptime monitor costs no D1 rows;
// `?deep=1` adds a single database round-trip for a monitor that wants to prove
// the binding works too.
app.get('/api/health', async (c) => {
  c.header('Cache-Control', 'no-store')
  const environment = environmentFor(c.req.raw)
  const base = { ok: true, commit: BUILD_SHA, builtAt: BUILD_TIME, environment }
  if (c.req.query('deep') !== '1') return c.json(base)
  if (!c.env.DB) return c.json({ ...base, ok: false, db: 'missing' }, 503)
  try {
    await c.env.DB.prepare('SELECT 1 AS ok').first()
    // A backup nobody can see is a backup nobody checks: the deep check reports
    // when the last successful run finished, so a trigger that never fires shows
    // up as an ageing timestamp instead of as silence.
    let backup: BackupStatus | null = null
    try {
      backup = await backupStatus(c.env.DB)
    } catch (error) {
      // A diagnostic must not fail the health check it is reporting on.
      console.error('[health] could not read the backup record', describeError(error).message)
    }
    return c.json({ ...base, db: 'ok', backup })
  } catch (error) {
    const { message, stack } = describeError(error)
    logServerError({
      message,
      stack,
      method: c.req.method,
      path: c.req.path,
      status: 503,
      environment,
      commit: BUILD_SHA,
      requestId: c.req.header('cf-ray') ?? null,
      extra: { check: 'health.db' },
    })
    return c.json({ ...base, ok: false, db: 'error' }, 503)
  }
})
// Every mutating API call notifies the admin's WhatsApp, in one place. Mounted
// before the routes so it wraps each of them.
app.use('/api/*', changeAlerts())

app.route('/api/reviews', reviews)
// THE ADVENTUR NEXT MOMENTS public reads: published posts only, no sign-in
// gate beyond the site's own page rules. Admin management lives under the
// authenticated /api router below.
app.route('/api/moments', momentsPublic)
app.route('/api/site-content', siteContent)
// Members only: the published registration form stays readable so a member
// with an open registration can finish it; the admin sub-router below
// guards its draft, publish and restore actions.
app.route('/api/registration-form', registrationForm)
// Members only and read-only, registered before the authenticated API: a
// registered member can look at the upcoming hikes and the trail library.
app.route('/api/public', publicRoutes)
// The tokenised parental approval routes are public-but-tokenised: a
// signed-out parent opens them from the email link, and the token alone
// authorises the review. The member-only junior actions are guarded
// inside their handlers.
app.use('/api/junior/*', requireDb)
app.use('/api/junior/*', async (c, next) => {
  const user = await currentUser(c.env, c.req.raw)
  if (user) c.set('user', user)
  await next()
})
app.route('/api/junior', juniorApproval)
app.route('/brand', brandPublic)

/**
 * The client-errors route is public by design, so it is the one endpoint anyone
 * can call: these limits keep a script from spending the Sentry quota. 16 KB is
 * comfortably above what the browser reporter sends (a 500-char message, an
 * 8,000-char stack and the page URL).
 */
type ClientErrorBody = { message?: string; stack?: string; source?: string; url?: string }

const CLIENT_ERROR_MAX_BYTES = 16 * 1024
const CLIENT_ERROR_LIMIT = 30
const CLIENT_ERROR_WINDOW_MS = 60_000

// Per isolate: a worker has many of them, so this caps one isolate's burst
// rather than the site's total. Cheap on purpose — no storage read per request.
let clientErrorWindow = { startedAt: 0, count: 0 }

function clientErrorBudgetSpent(now: number): boolean {
  if (now - clientErrorWindow.startedAt >= CLIENT_ERROR_WINDOW_MS) {
    clientErrorWindow = { startedAt: now, count: 1 }
    return false
  }
  clientErrorWindow.count += 1
  return clientErrorWindow.count > CLIENT_ERROR_LIMIT
}

// Public: the browser reports render crashes and unhandled rejections here, so
// they land in the same place as worker errors instead of only in the visitor's
// console.
app.post('/api/client-errors', async (c) => {
  const declared = Number(c.req.header('content-length') ?? 0)
  if (Number.isFinite(declared) && declared > CLIENT_ERROR_MAX_BYTES) {
    return c.json({ error: 'Report too large.' }, 413)
  }
  // Content-Length can lie or be absent, so the read is capped too.
  const raw = await c.req.text()
  if (raw.length > CLIENT_ERROR_MAX_BYTES) return c.json({ error: 'Report too large.' }, 413)
  if (clientErrorBudgetSpent(Date.now())) {
    return c.json({ error: 'Too many reports right now.' }, 429)
  }
  let body: ClientErrorBody | null = null
  try {
    body = JSON.parse(raw) as ClientErrorBody
  } catch {
    return c.json({ error: 'message is required.' }, 400)
  }
  const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 500) : ''
  if (!message) return c.json({ error: 'message is required.' }, 400)
  try {
    c.executionCtx.waitUntil(
      reportError(c.env, {
        message,
        stack: typeof body?.stack === 'string' ? body.stack : null,
        tags: { runtime: 'client', environment: environmentFor(c.req.raw) },
        extra: { source: body?.source ?? null },
        request: { url: (body?.url ?? c.req.header('referer') ?? '').slice(0, 800), method: 'BROWSER' },
      }),
    )
  } catch (error) {
    console.error('[monitoring] could not schedule the client error report', error)
  }
  return c.body(null, 204)
})

/** How many sign-in events one caller may report in a window, and the window. */
const SIGNIN_EVENT_BUDGET = 120
const SIGNIN_EVENT_WINDOW_MS = 10 * 60_000
/** An event name is a log key and a table key, so it is never free text. */
const SIGNIN_EVENT_KEY = /^[a-z][a-z0-9_]{0,39}$/
type SigninEventBody = { event?: unknown; url?: unknown; extra?: { target?: unknown } }
const signinEventWindows = new Map<string, { startedAt: number; count: number }>()

/** One bucket per caller, so one busy visitor cannot silence everyone else. */
function signinEventBudgetSpent(caller: string, now: number): boolean {
  const bucket = signinEventWindows.get(caller)
  if (!bucket || now - bucket.startedAt >= SIGNIN_EVENT_WINDOW_MS) {
    if (signinEventWindows.size > 4096) {
      for (const [key, spent] of signinEventWindows) {
        if (now - spent.startedAt >= SIGNIN_EVENT_WINDOW_MS) signinEventWindows.delete(key)
      }
    }
    signinEventWindows.set(caller, { startedAt: now, count: 1 })
    return false
  }
  bucket.count += 1
  return bucket.count > SIGNIN_EVENT_BUDGET
}

// Public: the sign-in page reports each funnel stage here. It needs no session
// and no database, it must never throw, and its name may not forge a log line.
app.post('/api/signin-analytics', async (c) => {
  const caller =
    c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  if (signinEventBudgetSpent(caller, Date.now())) {
    return c.json({ error: 'Too many events right now.' }, 429)
  }

  let body: SigninEventBody | null = null
  try {
    body = (await c.req.json()) as SigninEventBody
  } catch {
    return c.json({ error: 'Send a JSON body.' }, 400)
  }
  const event = typeof body?.event === 'string' ? body.event.trim() : ''
  if (!SIGNIN_EVENT_KEY.test(event)) {
    return c.json({ error: 'Name the event with lowercase letters, numbers and underscores.' }, 400)
  }
  const target = body?.extra?.target === 'register' ? 'register' : 'login'
  // A crafted url must not start a second log line.
  const flat = (value: unknown) => (typeof value === 'string' ? value.replace(/[\r\n]+/g, ' ').slice(0, 200) : '')
  console.log(`[signin-analytics] event=${event} target=${target} url=${flat(body?.url)}`)

  // The daily table is a counter, not a record: without a database the event is
  // still logged and the page still works.
  try {
    if (c.env.DB) {
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
      await c.env.DB.prepare(
        `INSERT INTO signin_funnel_daily (day, event, target, count) VALUES (?, ?, ?, 1)
         ON CONFLICT(day, event, target) DO UPDATE SET count = count + 1`,
      )
        .bind(day, event, target)
        .run()
    }
  } catch (error) {
    console.error('[signin-analytics] could not count the event', error)
  }
  return c.json({ ok: true })
})

// Privacy-friendly homepage measurement. Anonymous only: no visitor id, cookie
// or personal data is stored. Counts are grouped by Dubai day and action name.
app.post('/api/homepage-funnel', async (c) => {
  const caller =
    c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  if (signinEventBudgetSpent(caller, Date.now())) {
    return c.json({ error: 'Too many events right now.' }, 429)
  }
  let body: { event?: unknown } | null = null
  try {
    body = (await c.req.json()) as { event?: unknown }
  } catch {
    return c.json({ error: 'Send a JSON body.' }, 400)
  }
  const event = typeof body?.event === 'string' ? body.event.trim() : ''
  if (!/^[a-z0-9_]{1,40}$/.test(event)) {
    return c.json({ error: 'Name the event with lowercase letters, numbers and underscores.' }, 400)
  }
  try {
    if (c.env.DB) {
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
      await c.env.DB.prepare(
        `INSERT INTO homepage_funnel_daily (day, event, count) VALUES (?, ?, 1)
         ON CONFLICT(day, event) DO UPDATE SET count = count + 1`,
      )
        .bind(day, event)
        .run()
    }
  } catch (error) {
    console.error('[homepage-funnel] could not count the event', error)
  }
  return c.json({ ok: true })
})

// Members-only search: registered before the authenticated `/api` router so
// the gate here is the one that runs. It still needs the database, which
// requireDb attaches and initialises on its own.
app.get('/api/search', requireRegisteredMember, requireDb, search)

// The social hub's feed is for members: the gate keeps a signed-out visitor
// at the sign-in page. The admin routes under it live inside the
// authenticated router below.
app.get('/api/social', requireRegisteredMember, requireDb, socialFeed)

// The achievement wall and a published permalink are for members: the gate
// refuses a signed-out request. The handlers keep non-published statuses to
// admins, so a member's ?status=pending still answers with the published wall.
// The literal-segment reads are registered BEFORE the :id permalink so Hono
// never mistakes "me", "members", "hike" or "admin" for
// an achievement id; each handler enforces its own member/admin rules.
app.get('/api/achievements', requireRegisteredMember, requireDb, listAchievements)
app.get('/api/achievements/me/prefs', requireRegisteredMember, requireDb, myPrefs)
app.put('/api/achievements/me/prefs', requireRegisteredMember, requireDb, putPrefs)
app.get('/api/achievements/me/hikes', requireRegisteredMember, requireDb, myHikes)
app.get('/api/achievements/members/search', requireRegisteredMember, requireDb, memberSearch)
app.get('/api/achievements/hike/:tripId/album', requireRegisteredMember, requireDb, hikeAlbum)
app.get('/api/achievements/admin/community', requireRegisteredMember, requireDb, adminCommunity)
app.get('/api/achievements/:id', requireRegisteredMember, requireDb, getAchievement)

// A shared passport link is opened by family and friends who are not signed in,
// so this one read sits outside the member gate. It answers only while the
// member keeps sharing on (see routes/passport.ts).
app.get('/api/passport/public/:token', requireDb, publicPassportShare)

const api = new Hono<AppContext>()
api.use('*', requireUser, requireDb)
// Members only: a signed-in member whose registration is still open may
// finish it (the /me paths stay open in access.ts) and nothing else.
api.use('*', requireFinishedRegistration)
// Promoted admins live in site_settings rather than the deployment's env, so the
// allowlist is loaded once per isolate (cached for a minute) before any route —
// including isAdminUser checks — decides who is an admin.
api.use('*', async (c, next) => {
  await refreshStoredAdmins(c.get('db'))
  await next()
})
// No cron trigger can be trusted on this host: the daily backup, the weekly
// master-admin digest, the pre-hike roster summaries and the hiker safety
// reminders all ride along with traffic (see traffic.ts). Each is throttled per
// isolate and gated in its module, and none may delay or fail the response.
api.use('*', async (c, next) => {
  await next()
  scheduleTrafficWork(c)
})
api.route('/me', me)
api.route('/passport', passport)
api.route('/avatars', avatars)
api.route('/community', community)
api.route('/social', socialAdmin)
api.route('/gallery', gallery)
api.route('/achievements', achievements)
api.route('/trails', trails)
api.route('/trips', trips)
api.route('/carpool', carpool)
api.route('/hall', hallRoutes)
api.route('/leader', leaderRoutes)
api.route('/photo-month', photoMonth)
api.route('/moments', momentsAdmin)
api.route('/rss-feeds', rssFeeds)
api.route('/hikers', hikers)
api.route('/analytics', analytics)
api.route('/hike-reviews', hikeReviews)
api.route('/hikers', memberLogs)
api.route('/brand', brandAdmin)
api.route('/site-settings', siteSettings)
api.route('/admin/registration-form', registrationForm)
api.route('/admin/reviews', reviewsAdmin)
// Mounted before the master-guarded /admin routers so both Admins and Master
// Admins can use the shared Requests & Notifications Centre.
api.route('/admin/requests', adminRequests)
api.route('/admin', smokeCleanup)
api.route('/admin', hikeTransferRoutes)
api.route('/admin', adminManager)
api.route('/admin', storageStatsRoutes)
api.route('/admin', backupRoutes)
api.route('/admin', logRepairRoutes)
api.route('/admin', juniorAdmin)
api.route('/notifications', notifications)
app.route('/api', api)

app.onError((error, c) => {
  const { message, stack } = describeError(error)
  const environment = environmentFor(c.req.raw)
  logServerError({
    message,
    stack,
    method: c.req.method,
    path: c.req.path,
    status: 500,
    environment,
    commit: BUILD_SHA,
    requestId: c.req.header('cf-ray') ?? null,
  })
  try {
    c.executionCtx.waitUntil(
      reportError(c.env, {
        message,
        stack,
        tags: { runtime: 'worker', environment },
        request: { url: c.req.url, method: c.req.method },
      }),
    )
  } catch (reportFailure) {
    console.error('[monitoring] could not schedule the error report', reportFailure)
  }
  return c.json({ error: 'Something went wrong.' }, 500)
})

app.notFound(async (c) => {
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not found.' }, 404)
  const lastSegment = c.req.path.split('/').pop() ?? ''
  // A file the build does not carry must not come back as the HTML shell: ask
  // the assets binding, and turn its SPA fallback into a plain 404.
  if (lastSegment.includes('.')) {
    const asset = await c.env.ASSETS.fetch(c.req.raw)
    if ((asset.headers.get('content-type') ?? '').includes('text/html')) return c.text('Not found', 404)
    return asset
  }
  // Any other path is a navigation: a real 404 status with the shell, so the
  // client can paint its own not-found state instead of a soft 200.
  return serveShellNotFound(c)
})

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // Sign in with Freebuff owns /auth/freebuff/*. Sessions are refreshed by
    // currentUser() and the resulting cookies are attached below; doing this
    // ourselves means a failed lookup is a clean 401, not an SDK wrapper error.
    // Without a client ID the app falls back to the loopback development user
    // (see auth.ts).
    const preflight = corsPreflightResponse(request, env)
    if (preflight) return withSecurityHeaders(preflight)
    const auth = getAuth(env, request)
    // Sign in with Freebuff owns /auth/freebuff/* outside Hono, so limit that
    // prefix here before the SDK does any work.
    let pathname = ''
    try {
      pathname = new URL(request.url).pathname
      if (pathname.startsWith('/auth/freebuff')) {
        const limited = rateLimitRequest(request, freebuffAuthLimiter)
        if (limited) {
          if (env.DB) {
            const meta = requestAuditMeta(request)
            await recordAudit(env.DB, {
              action: 'auth.rate_limited',
              targetType: 'auth',
              targetId: pathname,
              details: { method: meta.method, path: pathname, status: 429, outcome: 'rate_limited' },
              ...meta,
              status: 429,
              outcome: 'rate_limited',
            })
          }
          return withSecurityHeaders(withCors(request, env, limited))
        }
      }
    } catch {
      // An unreadable URL falls through to the normal handler.
    }
    try {
      const own = auth ? await auth.handle(request) : null
      if (own) {
        if (env.DB && pathname.startsWith('/auth/freebuff') && !pathname.startsWith('/auth/freebuff/session')) {
          const route = pathname.slice('/auth/freebuff'.length).replace(/^\/+/, '').split('/')[0] || 'request'
          const meta = requestAuditMeta(request)
          await recordAudit(env.DB, {
            action: `auth.freebuff.${route}`,
            targetType: 'auth',
            targetId: pathname,
            details: { method: meta.method, path: pathname, status: own.status },
            ...meta,
            status: own.status,
            outcome: own.status < 400 ? 'success' : 'failed',
          })
        }
        return withSecurityHeaders(withCors(request, env, own))
      }
      const response = await app.fetch(request, env, ctx)
      return withSecurityHeaders(withCors(request, env, withSessionCookies(response, sessionCookiesFor(request))))
    } catch (error) {
      // Only failures thrown outside Hono reach here (the auth wrapper and
      // anything catastrophic); Hono's own errors are handled by onError.
      const { message, stack } = describeError(error)
      const environment = environmentFor(request)
      let path = ''
      try {
        path = new URL(request.url).pathname
      } catch {
        path = ''
      }
      logServerError({
        message,
        stack,
        method: request.method,
        path,
        status: 500,
        environment,
        commit: BUILD_SHA,
        requestId: request.headers.get('cf-ray'),
      })
      ctx.waitUntil(
        reportError(env, {
          message,
          stack,
          tags: { runtime: 'worker', environment },
          request: { url: request.url, method: request.method },
        }),
      )
      return withSecurityHeaders(
        withCors(
          request,
          env,
          new Response(JSON.stringify({ error: 'Something went wrong.' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      )
    }
  },

  /**
   * Two cron entries in wrangler.jsonc land here. The daily 03:00 UTC run takes
   * the records backup; the every-20-minutes run syncs feeds. A deployment
   * without those triggers simply never calls this, and the master admin's
   * export button remains the manual backup path.
   */
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // Only the daily entry backs up: the feed timer must not dump the database
    // 72 times a day.
    if (event.cron === '0 3 * * *') {
      await scheduledBackup(env, (promise) => ctx.waitUntil(promise))
    }

    try {
    try {
      const db = env.DB
      if (db) await sweepWaitlistOffers(env, db, (promise) => ctx.waitUntil(promise))
      if (db) await sweepHeatAlerts(env, db)
      if (db) await sweepOverdueTrips(env, db)
    } catch (error) {
      console.error('[sweeps] scheduled sweep failed:', error)
    }

      await fetchRSSFeeds(env)
    } catch (error) {
      console.error('[rss] scheduled feed fetch failed:', error)
    }
  },
}

/**
 * Scheduled RSS feed fetch - runs via cron trigger in wrangler.jsonc
 * Fetches all active RSS feeds and stores new articles in the database.
 */
async function fetchRSSFeeds(env: Env): Promise<void> {
  const db = env.DB
  
  // Get all active feeds from the database
  // Drop what has aged out first, so this run does not add rows the retention
  // window would remove on the next pass.
  await pruneOldArticles(db)

  const activeFeeds = await getActiveFeeds(db)
  
  // Fetch and parse each feed
  for (const feed of activeFeeds) {
    try {
      const result = await fetchAndParseFeed(feed.url, feed.id, db, feed.category, {
        include: feed.includeKeywords,
        exclude: feed.excludeKeywords,
      })
      console.log(`[rss] Feed ${feed.id}: ${result.articleCount} new articles, success: ${result.success}`)
    } catch (error) {
      console.error(`[rss] Feed ${feed.id} fetch failed:`)
    }
  }
}

export { scheduledBackup } from './backup'
