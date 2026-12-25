// The portable entry point: the same Hono app, served by Node.
//
// Cloudflare Workers runs `src/worker/index.ts` (a fetch handler plus a
// scheduled handler). A plain Node host — a VPS, a container, a PaaS that runs
// Node — runs this file instead. It builds the same `Env` the Worker gets (a
// SQLite database under the D1 name, a directory under the R2 name, the static
// client under the ASSETS name) and hands every request to the same handler,
// so the routes, sign-in and scheduled jobs behave the same on either host.
//
// Settings (environment variables):
//   PORT            Port to listen on. Default 3000.
//   HOST            Address to bind. Default 0.0.0.0 (containers need this).
//   APP_ORIGIN      Public address, e.g. https://adventurnext.example.
//   DATA_DIR        Writable folder for the database file and uploads.
//   CLIENT_DIR      Built static site. Default ./dist/client.
//   DB_PATH         Database file. Default $DATA_DIR/adventurnext.db.
//   FILES_DIR       Upload folder. Default $DATA_DIR/files.
//   FREEBUFF_CLIENT_ID / FREEBUFF_ISSUER   Sign in with Freebuff.
//   ADMIN_EMAILS, MASTER_ADMIN_EMAIL       Admin mailboxes (comma separated).
//   All other optional keys the Worker accepts work the same way.
//
// Two things change shape on this host:
//   - Realtime (live updates) has no Cloudflare Durable Object here, so this
//     file supplies an in-process hub (shared/realtime.ts). The app polls it
//     with long requests instead of WebSockets. Hostinger refuses inbound
//     WebSocket upgrades, so polling is the path that works there.
//   - The Workers cron trigger. This file runs the same scheduled() on timers
//     instead, so the daily backup and the feed and safety sweeps still run.
//
// Sign-in does travel: @freebuff/auth supports Workers, Bun and Node, so a
// member signs in with the same Freebuff account on any host. The Hostinger
// copy instead sets LOCAL_AUTH=on and uses local email + password accounts
// (src/worker/local-auth.ts), with no Freebuff sign-in at all.
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'

import { serve } from '@hono/node-server'

import worker from '../worker/index'
import { missingAdminEnvWarnings } from '../worker/admin-env'
import type { Env } from '../worker/env'
import { realtimeHub } from '../shared/realtime'
import { dataDirProblem } from './data-dir'
import { openSqliteDatabase } from './sqlite-db'
import { openFileStore } from './file-store'

// --- Settings ----------------------------------------------------------------

const assignedPort = Number(process.env.PORT)
const PORT = Number.isInteger(assignedPort) && assignedPort > 0 ? assignedPort : 3000
const HOST = process.env.HOST ?? '0.0.0.0'
const APP_ORIGIN = (process.env.APP_ORIGIN ?? `http://localhost:${PORT}`).replace(/\/+$/, '')
const DATA_DIR = resolve(process.env.DATA_DIR ?? join(process.cwd(), 'data'))
const CLIENT_DIR = resolve(process.env.CLIENT_DIR ?? join(process.cwd(), 'dist', 'client'))
const DB_PATH = resolve(process.env.DB_PATH ?? join(DATA_DIR, 'adventurnext.db'))
const FILES_DIR = resolve(process.env.FILES_DIR ?? join(DATA_DIR, 'files'))

// Hostinger replaces public_html and the build folder on every deploy. Refuse
// to start before creating files when the data folder is inside either one.
const dataPathProblem = dataDirProblem({ dataDir: DATA_DIR, dbPath: DB_PATH, filesDir: FILES_DIR, clientDir: CLIENT_DIR })
if (dataPathProblem) {
  console.error(`[server] refusing to start: ${dataPathProblem}`)
  process.exit(1)
}

mkdirSync(DATA_DIR, { recursive: true })
mkdirSync(FILES_DIR, { recursive: true })

// --- Static files ------------------------------------------------------------
// The Worker asks ASSETS.fetch for the shell ('/') and, in its not-found
// branch, for missing files. Answer both from CLIENT_DIR, falling back to the
// shell for page paths, exactly as the Cloudflare assets binding does. The
// app's not-found branch turns the shell fallback for a dotted path into a
// plain 404, so a missing file never comes back as HTML.

const MIME: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

const shellPath = join(CLIENT_DIR, 'index.html')

/** The file for a URL path inside CLIENT_DIR, or null when it escapes or is absent. */
function clientFile(pathname: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const parts = decoded.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.includes('..')) return null
  const root = join(CLIENT_DIR)
  const path = join(root, ...parts)
  // Compare with the OS separator: join() uses '\\' on Windows and '/' on
  // Linux, so a hard-coded '/' check wrongly refuses every file on Windows.
  if (path !== root && !path.startsWith(root + sep)) return null
  if (!existsSync(path) || !statSync(path).isFile()) return null
  return path
}

// Built files do not change while the server runs, so each one is read from
// disk once and answered from memory. A stat() per request notices a replaced
// file (a new build copied in place) and reloads it. Bounded so a large
// gallery cannot use all the memory.
const FILE_CACHE_MAX_ENTRIES = 256
const FILE_CACHE_MAX_BYTES = 2 * 1024 * 1024
type CachedBody = Uint8Array<ArrayBuffer>
const fileCache = new Map<string, { mtimeMs: number; size: number; body: CachedBody }>()

function cachedFile(path: string, mtimeMs: number, size: number): CachedBody {
  const hit = fileCache.get(path)
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.body
  const body: CachedBody = new Uint8Array(readFileSync(path))
  if (body.byteLength <= FILE_CACHE_MAX_BYTES) {
    fileCache.delete(path)
    fileCache.set(path, { mtimeMs, size, body })
    if (fileCache.size > FILE_CACHE_MAX_ENTRIES) {
      const oldest = fileCache.keys().next().value
      if (oldest) fileCache.delete(oldest)
    }
  }
  return body
}

function fileResponse(path: string, mtimeMs?: number, size?: number, request?: Request): Response {
  const type = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'
  const stats: { mtimeMs: number; size: number } =
    mtimeMs !== undefined && size !== undefined
      ? { mtimeMs, size }
      : (() => {
          const s = statSync(path)
          return { mtimeMs: s.mtime.getTime(), size: s.size }
        })()
  // The HTML shell must revalidate so a new deploy is picked up; hashed
  // assets carry their name in the file name and may be cached forever.
  const cacheControl = path.endsWith('index.html')
    ? 'no-cache, must-revalidate'
    : /-[A-Za-z0-9_-]{8,}\.\w+$/i.test(path)
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600'
  const etag = `W/"${stats.size.toString(16)}-${Math.round(stats.mtimeMs).toString(16)}"`
  const headers = {
    'Content-Type': type,
    'Cache-Control': cacheControl,
    ETag: etag,
    'Last-Modified': new Date(stats.mtimeMs).toUTCString(),
  }
  // A browser that already has this exact file asks again with If-None-Match;
  // answer 304 with no body instead of sending the bytes a second time.
  if (request?.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers })
  }
  return new Response(cachedFile(path, stats.mtimeMs, stats.size), { headers })
}

const assets: Fetcher = {
  async fetch(request: Request): Promise<Response> {
    // The Worker passes a request object in one place and a plain address
    // string in the shell code (public-seo.ts ASSETS.fetch(url.toString())).
    // Cloudflare's assets binding accepts both, so accept both here too.
    const urlText = typeof request === 'string' ? request : request instanceof URL ? request.href : request?.url
    const url = new URL(urlText, APP_ORIGIN)
    const req = typeof request === 'object' && request !== null && 'headers' in request ? (request as Request) : undefined
    const file = clientFile(url.pathname)
    if (file) return fileResponse(file, undefined, undefined, req)
    if (existsSync(shellPath)) return fileResponse(shellPath, undefined, undefined, req)
    return new Response('Not found', { status: 404 })
  },
} as unknown as Fetcher

// --- Bindings in the shapes the app already expects --------------------------
// Opening the database and scanning uploads are not needed to open the port.
// Hostinger stops an app that does not call listen() within 3 seconds, so both
// are done lazily, after the listener is up (see the serve callback below).

let database: D1Database | null = null
let files: (R2Bucket & { backfillTypesInBackground(): Promise<number> }) | null = null
let env: Env | null = null

function createEnv(): Env {
  database = openSqliteDatabase(DB_PATH)
  const store = openFileStore({ dir: FILES_DIR })
  files = store
  return {
    ASSETS: assets,
    DB: database,
    FILES: store,
    APP_ORIGIN,
    // A public host must not sign visitors in as the development user. A
    // container runs with NODE_ENV=production, so the local APP_ORIGIN default
    // above cannot open the local sign-in by itself (src/worker/auth.ts).
    DEV_SIGN_IN: process.env.NODE_ENV === 'production' ? 'off' : undefined,
    FREEBUFF_CLIENT_ID: process.env.FREEBUFF_CLIENT_ID,
    LOCAL_AUTH: process.env.LOCAL_AUTH,
    FREEBUFF_ISSUER: process.env.FREEBUFF_ISSUER,
    ADMIN_EMAILS: process.env.ADMIN_EMAILS,
    MASTER_ADMIN_EMAIL: process.env.MASTER_ADMIN_EMAIL,
    GOOGLE_PLACES_API_KEY: process.env.GOOGLE_PLACES_API_KEY,
    GOOGLE_PLACE_ID: process.env.GOOGLE_PLACE_ID,
    GOOGLE_SITE_VERIFICATION: process.env.GOOGLE_SITE_VERIFICATION,
    GA_MEASUREMENT_ID: process.env.GA_MEASUREMENT_ID,
    SENT_API_KEY: process.env.SENT_API_KEY,
    SENT_TEMPLATE_ID: process.env.SENT_TEMPLATE_ID,
    SENT_REMINDER_TEMPLATE_ID: process.env.SENT_REMINDER_TEMPLATE_ID,
    SENT_WEBHOOK_SECRET: process.env.SENT_WEBHOOK_SECRET,
    ADMIN_WHATSAPP_NUMBER: process.env.ADMIN_WHATSAPP_NUMBER,
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    SENTRY_DSN: process.env.SENTRY_DSN,
    INSTAGRAM_USER_ID: process.env.INSTAGRAM_USER_ID,
    INSTAGRAM_ACCESS_TOKEN: process.env.INSTAGRAM_ACCESS_TOKEN,
    INSTAGRAM_API_VERSION: process.env.INSTAGRAM_API_VERSION,
    YOUTUBE_CHANNEL_ID: process.env.YOUTUBE_CHANNEL_ID,
    // REALTIME (the Cloudflare Durable Object) is absent on this host. The
    // in-process hub below carries the same rooms over long polling instead.
    REALTIME_HUB: realtimeHub,
  }
}

function getEnv(): Env {
  if (!env) env = createEnv()
  return env
}

// --- Execution context -------------------------------------------------------
// Workers give each request a context with waitUntil for background work.
// Several routes call it, so Node provides one: run the promise, log failures.
// The process stays alive, so the work finishes the same way.

function nodeContext(): ExecutionContext {
  return {
    waitUntil(promise: Promise<unknown>) {
      promise.catch((error) => console.error('[server] background work failed', error))
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext
}

// --- Server ------------------------------------------------------------------
// Every request goes to the Worker handler, exactly as on Cloudflare with
// run_worker_first: pages, the API, sign-in routes and static files (through
// the ASSETS fetcher above) all take the same path on both hosts.

const server = serve(
  {
    // getEnv() opens the database on the first call. No database or file work
    // runs before listen(), so the port opens at once.
    fetch: (request) => worker.fetch(request, getEnv(), nodeContext()),
    port: PORT,
    hostname: HOST,
  },
  () => {
    console.log(`[server] Adventur Next listening on http://${HOST}:${PORT}`)
    console.log(`[server] app origin ${APP_ORIGIN}`)
    console.log(`[server] database ${DB_PATH}`)
    console.log(`[server] files ${FILES_DIR}`)
    console.log(`[server] client ${CLIENT_DIR}`)
    if (!existsSync(shellPath)) {
      console.warn('[server] WARNING: no client build found; run the build first (bun run build).')
    }
    console.log('[server] live updates on (long polling, in-process hub); everything else works.')
    if (!process.env.RESEND_API_KEY?.trim()) {
      console.warn('[server] WARNING: RESEND_API_KEY is not set. Email is off on this host: Junior Hiker approval and reminder emails cannot be sent. Set RESEND_API_KEY (and EMAIL_FROM) to turn email on.')
    }
    if (process.env.LOCAL_AUTH?.trim() === 'on') {
      console.log('[server] LOCAL_AUTH=on: members sign in with email and password on this host.')
    } else if (!process.env.FREEBUFF_CLIENT_ID) {
      console.log('[server] no FREEBUFF_CLIENT_ID: sign-in is off except the local development user, never behind a proxy or in production.')
    }
    for (const warning of missingAdminEnvWarnings({
      ADMIN_EMAILS: process.env.ADMIN_EMAILS,
      MASTER_ADMIN_EMAIL: process.env.MASTER_ADMIN_EMAIL,
    })) {
      console.warn(warning)
    }
    // Non-essential work runs after the listener is open. The backfill walks
    // the upload folder in small async steps, so requests are not blocked.
    setImmediate(() => {
      try {
        getEnv()
        files
          ?.backfillTypesInBackground()
          .then((count) => {
            if (count > 0) console.log(`[server] wrote ${count} missing file type(s) from the file bytes.`)
          })
          .catch((error) => console.error('[server] file type backfill failed', error))
      } catch (error) {
        console.error('[server] background start failed', error)
      }
    })
  },
)

// --- Scheduled work ----------------------------------------------------------
// The Worker cron fires scheduled() on a timer. Node has no cron here, so run
// the same handler on timers: the frequent one sweeps and refreshes feeds, the
// daily one backs up. The handler checks which entry it is, so each timer is
// safe to fire and the backup only runs on the daily call.

async function runScheduled(cron: string): Promise<void> {
  const event = { cron, scheduledTime: Date.now() } as unknown as ScheduledController
  try {
    await worker.scheduled(event, getEnv(), nodeContext())
  } catch (error) {
    console.error('[server] scheduled work failed', error)
  }
}

setInterval(() => void runScheduled('*/20 * * * *'), 20 * 60 * 1000)
setInterval(() => void runScheduled('0 3 * * *'), 24 * 60 * 60 * 1000)

// --- Graceful shutdown -------------------------------------------------------

function shutdown(signal: string): void {
  console.log(`[server] ${signal} received; shutting down`)
  server.close(() => {
    try {
      ;(database as unknown as { close?: () => void } | null)?.close?.()
    } catch {
      // Already closed.
    }
    process.exit(0)
  })
  setTimeout(() => process.exit(0), 10_000)
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

export { env }
