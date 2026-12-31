import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import type { AppContext, Env } from './env'
import { app } from './index'
import { LANDING_DESCRIPTION, LANDING_TITLE } from '../shared/landing'
import { PUBLIC_PAGE_PATHS, servePage, serveRobots, serveShellNotFound, serveSitemap } from './public-seo'
import { DAY_MS, sqliteD1 } from './test-d1'

/**
 * A member's shared link gets the shell with the page's own name, summary and
 * card in the HTML — a signed-out request never gets a named page at all, and
 * the sitemap and robots.txt close the site to crawlers (members only).
 */

// Loopback on purpose: the meta tests run as the development member, whom the
// gate only honours on a local address with a local origin. The signed-out
// redirect test below uses a public host instead.
const ORIGIN = 'http://localhost'
const PUBLIC_ORIGIN = 'https://adventurnext.freebuff.site'
const SHELL = [
  '<!doctype html>',
  '<html lang="en">',
  '  <head>',
  '    <meta name="description" content="the old line under every page" />',
  '    <title>Adventur Next · a hiking community</title>',
  '  </head>',
  '  <body><div id="root"></div></body>',
  '</html>',
].join('\n')

const assets = () => ({ fetch: async () => new Response(SHELL, { headers: { 'content-type': 'text/html' } }) }) as unknown as Env['ASSETS']

const env = (db: D1Database) => ({ DB: db, ASSETS: assets(), APP_ORIGIN: ORIGIN }) as unknown as Env

function publicApp() {
  const app = new Hono<AppContext>()
  app.get('/robots.txt', serveRobots)
  app.get('/sitemap.xml', serveSitemap)
  for (const path of PUBLIC_PAGE_PATHS) app.get(path, servePage)
  app.get('/schedule/:id', servePage)
  // The real worker also registers the trail detail route (index.ts).
  app.get('/hikes/:id', servePage)
  app.get('/moments/:id', servePage)
  app.get('/achievements/:id', servePage)
  app.get('/admin/site', servePage)
  return app
}

// Members only: the meta tests run as the loopback development member, so
// the gate lets them through and the shell still gets its named head. The
// sitemap and robots tests below assert the closed side of that change.
const LOOPBACK = 'http://localhost'

// The fixture hike meets a week from today, so the "coming up" page does not
// turn into a past one when a fixed calendar date passes.
const NEXT_AT = (() => {
  const d = new Date(Date.now() + 7 * DAY_MS)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5)
})()

async function seeded(): Promise<D1Database> {
  const sqlite = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(sqlite))
  const run = (sql: string, ...args: unknown[]) =>
    (sqlite.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown }).run(...args)
  const t = Date.UTC(2026, 0, 10, 4)
  run(`INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('leader-1', 'Layla', 140, ?, ?)`, t, t)
  run(
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, summary, created_at, updated_at)
     VALUES ('trail-1', 'leader-1', 'Wadi Shawka & Stairway', 'RAK', 9.11, 320, 180, 'moderate', 'A loop from the dam', ?, ?)`,
    t,
    t,
  )
  const trip = (id: string, meetAt: number, provenance = 'member') =>
    run(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, status, timezone, provenance, created_at, updated_at)
       VALUES (?, 'trail-1', 'leader-1', ?, 'hike', ?, 'open', 'Asia/Dubai', ?, ?, ?)`,
      id,
      `Hike ${id}`,
      meetAt,
      provenance,
      meetAt,
      meetAt,
    )
  trip('trip-next', NEXT_AT)
  trip('trip-past', Date.UTC(2022, 2, 8, 4))
  trip('trip-generated', Date.UTC(2021, 5, 4, 4), 'generated')
  run(
    `INSERT INTO achievements (id, author_sub, title, category, description, preview_image, status, featured, created_at, updated_at)
     VALUES ('ach-1', 'leader-1', 'First summit', 'hiking', 'A sunrise summit of the highest peak.', 'https://example.com/summit.jpg', 'published', 1, ?, ?)`,
    t,
    t,
  )
  run(
    `INSERT INTO achievements (id, author_sub, title, category, status, created_at, updated_at)
     VALUES ('ach-pending', 'leader-1', 'Pending climb', 'hiking', 'pending', ?, ?)`,
    t,
    t,
  )
  return sqliteD1(sqlite)
}

describe('the public page meta', () => {
  it('names a hike in the shell, with the address and the card', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${LOOPBACK}/schedule/trip-next`, {}, env(db))

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-cache, must-revalidate')
    expect(response.headers.get('content-type')).toContain('text/html')
    const html = await response.text()
    expect(html).toContain('<title>Hike trip-next · Adventur Next</title>')
    expect(html).toContain('<meta property="og:title" content="Hike trip-next · Adventur Next" />')
    expect(html).toContain('<meta property="og:type" content="article" />')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/schedule/trip-next" />`)
    expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/brand/og-card.jpg" />`)
    // The description carries the day, the route and its numbers. The day is
    // built from the fixture, so it stays right whenever the suite runs.
    const day = new Date(NEXT_AT)
    const pad = (n: number) => String(n).padStart(2, '0')
    const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day.getUTCDay()]
    expect(html).toContain(`${weekday}, ${pad(day.getUTCDate())}/${pad(day.getUTCMonth() + 1)}/${day.getUTCFullYear()}`)
    expect(html).toContain('Wadi Shawka &amp; Stairway, RAK')
    expect(html).toContain('9.11 km')
    // The shell's generic line and title are gone, and only one description remains.
    expect(html).not.toContain('the old line under every page')
    expect(html.match(/<meta name="description"/g)).toHaveLength(1)
  })


  it('names the archive page it is on, and keeps its address', async () => {
    const db = await seeded()
    const html = await (await publicApp().request(`${LOOPBACK}/schedule?scope=past&year=2021&page=2`, {}, env(db))).text()

    expect(html).toContain('<title>Past hikes · 2021 · page 2 · Adventur Next</title>')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/schedule?scope=past&amp;year=2021&amp;page=2" />`)
    expect(html).toContain('og:type" content="website"')
  })

  it('answers a missing hike with a 404 and noindex, inside the shell', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${LOOPBACK}/schedule/not-a-hike`, {}, env(db))

    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain('text/html')
    // A cached not-found would mask the record once it appears.
    expect(response.headers.get('cache-control')).toBe('no-store')
    const html = await response.text()
    expect(html).toContain('<title>Adventur Next · a hiking community</title>')
    expect(html).toContain('<meta name="robots" content="noindex">')
    // The shell still comes back, so the client can paint its own not-found state.
    expect(html).toContain('<div id="root"></div>')
  })


  it('serves the shell for a bookmarked admin dashboard link', async () => {
    const db = await seeded()
    const response = await app.request(`${LOOPBACK}/admin/dashboard`, {}, env(db))

    // A direct visit or a bookmark must reach the page, not a 404.
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(await response.text()).toContain('<div id="root"></div>')
  })

  it('names a stable page', async () => {
    const db = await seeded()
    const html = await (await publicApp().request(`${LOOPBACK}/news`, {}, env(db))).text()
    expect(html).toContain('<title>News &amp; updates · Adventur Next</title>')
  })

  it('names the achievements wall', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${LOOPBACK}/achievements`, {}, env(db))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain("<title>Hikers' achievements · Adventur Next</title>")
  })

  it('names a shared achievement with its own card', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${LOOPBACK}/achievements/ach-1`, {}, env(db))

    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('<title>First summit · Adventur Next</title>')
    expect(html).toContain('<meta property="og:title" content="First summit · Adventur Next" />')
    expect(html).toContain('<meta property="og:type" content="article" />')
    expect(html).toContain('<meta property="og:description" content="A sunrise summit of the highest peak." />')
    expect(html).toContain('<meta property="og:image" content="https://example.com/summit.jpg" />')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/achievements/ach-1" />`)
  })

  it('answers an unpublished or unknown achievement with a 404 and noindex', async () => {
    const db = await seeded()
    const pending = await publicApp().request(`${LOOPBACK}/achievements/ach-pending`, {}, env(db))
    expect(pending.status).toBe(404)
    expect(await pending.text()).toContain('<meta name="robots" content="noindex">')

    const missing = await publicApp().request(`${LOOPBACK}/achievements/not-an-achievement`, {}, env(db))
    expect(missing.status).toBe(404)
    expect(await missing.text()).toContain('<meta name="robots" content="noindex">')
  })

  // The trail detail page is the one named route with no meta case of its
  // own: like a hike and an achievement, it must name an existing trail
  // with a 200 and answer a missing trail with a real 404, never a soft
  // 200 that a crawler or a cache can keep.
  it('names a trail in the shell, with the address and the card', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${LOOPBACK}/hikes/trail-1`, {}, env(db))

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-cache, must-revalidate')
    expect(response.headers.get('content-type')).toContain('text/html')
    const html = await response.text()
    expect(html).toContain('<title>Wadi Shawka &amp; Stairway · Adventur Next</title>')
    expect(html).toContain('<meta property="og:title" content="Wadi Shawka &amp; Stairway · Adventur Next" />')
    expect(html).toContain('<meta property="og:type" content="article" />')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/hikes/trail-1" />`)
    expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/brand/og-card.jpg" />`)
    expect(html).toContain('A loop from the dam')
  })

  it('answers a missing trail with a 404 and noindex, inside the shell', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${LOOPBACK}/hikes/not-a-trail`, {}, env(db))

    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const html = await response.text()
    expect(html).toContain('<title>Adventur Next · a hiking community</title>')
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).toContain('<div id="root"></div>')
  })
})

describe('the sign-in page', () => {
  // A profile prompt and the achievements wall link here, so the worker must
  // answer with the shell, not a not-found status. This runs against the real
  // worker app: deleting the route makes this test fail.
  it('answers 200 with the shell, its own name and noindex', async () => {
    const response = await app.request(
      `${ORIGIN}/signin`,
      {},
      { ASSETS: assets(), APP_ORIGIN: ORIGIN } as unknown as Env,
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    const html = await response.text()
    expect(html).toContain('<title>Sign in · Adventur Next</title>')
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/signin" />`)
    // The shell comes back, so the client can paint the sign-in page.
    expect(html).toContain('<div id="root"></div>')
  })
})

describe('a signed-out request', () => {
  it('gets the public welcome page at the root, named and indexable', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${PUBLIC_ORIGIN}/`, {}, env(db))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    const html = await response.text()
    expect(html).toContain(`<title>${LANDING_TITLE}</title>`)
    expect(html).toContain(`<meta name="description" content="${LANDING_DESCRIPTION}" />`)
    expect(html).not.toContain('<meta name="robots" content="noindex">')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/" />`)
    expect(html).toContain('<div id="root"></div>')
  })

  it('is redirected to sign-in from a member page, with the page it asked for kept', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${PUBLIC_ORIGIN}/schedule/trip-next`, {}, env(db))
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/signin?returnTo=%2Fschedule%2Ftrip-next')
  })

    it('is redirected to sign-in for a trail page too, keeping the trail id', async () => {
    const db = await seeded()
    const response = await publicApp().request(`${PUBLIC_ORIGIN}/hikes/trail-1`, {}, env(db))
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/signin?returnTo=%2Fhikes%2Ftrail-1')
  })

  it('opens the Moments list and story pages without a sign-in', async () => {
    const db = await seeded()
    for (const path of ['/moments', '/moments/story-1']) {
      const response = await publicApp().request(`${PUBLIC_ORIGIN}${path}`, {}, env(db))
      expect(response.status).toBe(200)
      expect(response.headers.get('location')).toBeNull()
      expect(response.headers.get('content-type')).toContain('text/html')
      expect(await response.text()).toContain('<div id="root"></div>')
    }
  })
})

describe('the trail page route on the real worker', () => {
  // Deleting the /hikes/:id route in index.ts makes these fail: the request
  // then falls to the not-found shell, which answers 404 to everyone. The
  // trail name, card and missing-trail checks are covered above on the
  // test app; here only the wiring of the real worker is proved.
  it('answers 200 with the shell for a finished member', async () => {
    const db = await seeded()
    const response = await app.request(`${LOOPBACK}/hikes/trail-1`, {}, env(db))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    const html = await response.text()
    expect(html).toContain('<div id="root"></div>')
  })

  it('redirects a signed-out visitor to sign-in, keeping the trail id', async () => {
    const db = await seeded()
    const response = await app.request(`${PUBLIC_ORIGIN}/hikes/trail-1`, {}, env(db))
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/signin?returnTo=%2Fhikes%2Ftrail-1')
  })
})

describe('every client page route on the real worker', () => {
  // A page the client router answers must also be a server route. Without
  // one the address falls to the catch-all and answers 404 with the shell:
  // the page still draws, but the status lies. Deleting a route in
  // index.ts makes the matching case fail.
  //
  // Paths come from the real worker source, so a new page that never gets
  // a server route still appears here. Each sample id is a seeded record,
  // so every route answers 200. Only the three record-key heads in
  // pageMetaFor (/schedule/:id, /hikes/:id, /achievements/:id) can answer
  // 404, and only for an id with no record - covered below.
  const workerSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.ts'), 'utf8')
  const memberPaths = [...workerSource.matchAll(/app\.get\(\s*'([^']+)'\s*,\s*servePage\s*\)/g)].map((m) => m[1])
  const arrayBlock = workerSource.match(/for \(const path of \[([\s\S]*?)\]\) app\.get\(path, servePage\)/)?.[1] ?? ''
  const arrayPaths = [...arrayBlock.matchAll(/'([^']+)'/g)].map((m) => m[1])
  const SAMPLES: Record<string, string> = {
    '/schedule/:id': 'trip-next',
    '/hikes/:id': 'trail-1',
    '/achievements/:id': 'ach-1',
    '/rambler/:editionId': '2026',
    '/leader/:id': 'trip-next',
    '/discover/trails/:id': 'trail-1',
    '/hikers/:sub': 'leader-1',
  }
  const PAGE_PATHS = [
    ...PUBLIC_PAGE_PATHS,
    ...arrayPaths,
    ...memberPaths.map((path) => ({
      route: path,
      sample: path.replace(/:[^/]+/g, (token) => SAMPLES[path] ?? token),
    })),
  ]

  it('reads every server page route from index.ts', () => {
    const all = PAGE_PATHS.map((p) => (typeof p === 'string' ? p : p.route))
    expect(all).toContain('/settings')
    expect(all).toContain('/admin/dashboard')
    expect(all.length).toBeGreaterThan(30)
  })

  for (const path of PAGE_PATHS) {
    const label = typeof path === 'string' ? path : path.route
    const requestPath = typeof path === 'string' ? path : path.sample
    it(`answers 200 with the shell for ${label}`, async () => {
      const db = await seeded()
      const response = await app.request(`${LOOPBACK}${requestPath}`, {}, env(db))
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('text/html')
      expect(await response.text()).toContain('<div id="root"></div>')
    })
  }

  it('answers 404 with the shell for an unknown hike id', async () => {
    const db = await seeded()
    const response = await app.request(`${LOOPBACK}/schedule/no-such-trip`, {}, env(db))
    expect(response.status).toBe(404)
    expect(await response.text()).toContain('<div id="root"></div>')
  })
})

describe('the sitemap', () => {
  it('lists only the public welcome page and no member page, hike title, trail name or archive year', async () => {
    const db = await seeded()
    const response = await publicApp().request('/sitemap.xml', {}, env(db))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/xml')
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600')
    const xml = await response.text()
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
    expect(xml).toContain(`<loc>${ORIGIN}/</loc>`)
    expect(xml.match(/<loc>/g)).toHaveLength(1)
    for (const memberPath of ['/schedule', '/hikes', '/hikers', '/gallery', '/admin', '/register', '/about', '/contact', '/terms', '/privacy']) {
      expect(xml).not.toContain(`<loc>${ORIGIN}${memberPath}`)
    }
    expect(xml).not.toContain('Wadi Shawka')
  })

  it('lists the public pages with no database attached too', async () => {
    const response = await publicApp().request('/sitemap.xml', {}, { ASSETS: assets(), APP_ORIGIN: ORIGIN } as unknown as Env)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(`<loc>${ORIGIN}/</loc>`)
  })
})

describe('an unknown path', () => {
  it('answers 404 with the shell and noindex instead of a soft 200', async () => {
    const app = new Hono<AppContext>()
    app.notFound((c) => serveShellNotFound(c))
    const response = await app.request('/no-such-page', {}, env(await seeded()))

    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain('text/html')
    // Nothing may cache a path a real page could occupy later.
    expect(response.headers.get('cache-control')).toBe('no-store')
    const html = await response.text()
    expect(html).toContain('<meta name="robots" content="noindex">')
    // The shell still comes back, so the app paints its own not-found state.
    expect(html).toContain('<div id="root"></div>')
  })
})

describe('robots.txt', () => {
  it('opens only the welcome page at the root, closes every member page and points to the sitemap', async () => {
    const db = await seeded()
    const body = await (await publicApp().request('/robots.txt', {}, env(db))).text()

    expect(body).toContain('User-agent: *')
    expect(body).toContain('Allow: /$')
    expect(body).toContain('Disallow: /')
    expect(body).toContain('Sitemap: https://adventurnext.com/sitemap.xml')
    expect(body).toContain('Content-Signal: search=yes, ai-train=no')
  })
})


describe('Google Analytics 4', () => {
  const gaEnv = (db: D1Database, extra: Record<string, unknown> = {}) =>
    ({ ...(env(db) as unknown as Record<string, unknown>), GA_MEASUREMENT_ID: 'G-TEST123456', ...extra }) as unknown as Env

  it('adds the gtag script to every public page when an ID is configured', async () => {
    const db = await seeded()
    for (const path of PUBLIC_PAGE_PATHS) {
      const response = await publicApp().request(`${LOOPBACK}${path}`, {}, gaEnv(db))
      expect(response.status).toBe(200)
      const html = await response.text()
      expect(html).toContain('https://www.googletagmanager.com/gtag/js?id=G-TEST123456')
      expect(html).toContain('<script src="/ga-init.js" data-ga-id="G-TEST123456"></script>')
      expect(html).not.toContain('<script>window.dataLayer')
    }
  })

  it('reads the saved GA4 measurement ID and enable switch from site content', async () => {
    const db = await seeded()
    await db
      .prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES ('gaMeasurementId', 'g-site123456', 1), ('analyticsEnabled', '1', 1)`)
      .run()
    const html = await (await publicApp().request(`${LOOPBACK}/about`, {}, env(db))).text()
    expect(html).toContain('https://www.googletagmanager.com/gtag/js?id=G-SITE123456')
    expect(html).toContain('<script src="/ga-init.js" data-ga-id="G-SITE123456"></script>')
  })

  it('turns tracking off when the enable switch is off', async () => {
    const db = await seeded()
    await db
      .prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES ('gaMeasurementId', 'G-SITE123456', 1), ('analyticsEnabled', '0', 1)`)
      .run()
    const html = await (await publicApp().request(`${LOOPBACK}/about`, {}, env(db))).text()
    expect(html).not.toContain('googletagmanager.com')
  })

  it('leaves admin pages untracked', async () => {
    const db = await seeded()
    const html = await (await publicApp().request(`${LOOPBACK}/admin/site`, {}, gaEnv(db))).text()
    expect(html).not.toContain('googletagmanager.com')
  })

  it('ignores a malformed measurement ID', async () => {
    const db = await seeded()
    const html = await (await publicApp().request(`${LOOPBACK}/about`, {}, gaEnv(db, { GA_MEASUREMENT_ID: 'not-an-id' }))).text()
    expect(html).not.toContain('googletagmanager.com')
  })
})
