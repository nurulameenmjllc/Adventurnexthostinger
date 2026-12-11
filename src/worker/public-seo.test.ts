import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import type { AppContext, Env } from './env'
import { app } from './index'
import { PUBLIC_PAGE_PATHS, servePage, serveRobots, serveShellNotFound, serveSitemap } from './public-seo'
import { sqliteD1 } from './test-d1'

/**
 * A shared link and a crawler both get the shell the browser gets, so the page's
 * own name, summary, canonical address and card have to be in that HTML — not
 * painted by the app afterwards.
 */

const ORIGIN = 'https://adventurnext.freebuff.site'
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
  app.get('/discover/hikes/:id', servePage)
  app.get('/discover/trails/:id', servePage)
  app.get('/achievements/:id', servePage)
  return app
}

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
  trip('trip-next', Date.UTC(2026, 11, 15, 5))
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
    const response = await publicApp().request('/schedule/trip-next', {}, env(db))

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-cache, must-revalidate')
    expect(response.headers.get('content-type')).toContain('text/html')
    const html = await response.text()
    expect(html).toContain('<title>Hike trip-next · Adventur Next</title>')
    expect(html).toContain('<meta property="og:title" content="Hike trip-next · Adventur Next" />')
    expect(html).toContain('<meta property="og:type" content="article" />')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/schedule/trip-next" />`)
    expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/brand/og-card.jpg" />`)
    // The description carries the day, the route and its numbers.
    expect(html).toContain('Tuesday, 15/12/2026')
    expect(html).toContain('Wadi Shawka &amp; Stairway, RAK')
    expect(html).toContain('9.11 km')
    // The shell's generic line and title are gone, and only one description remains.
    expect(html).not.toContain('the old line under every page')
    expect(html.match(/<meta name="description"/g)).toHaveLength(1)
  })

  it('names a trail from the library', async () => {
    const db = await seeded()
    const html = await (await publicApp().request('/discover/trails/trail-1', {}, env(db))).text()

    expect(html).toContain('<title>Wadi Shawka &amp; Stairway · RAK trail · Adventur Next</title>')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/discover/trails/trail-1" />`)
    expect(html).toContain('A loop from the dam')
  })

  it('names the archive page it is on, and keeps its address', async () => {
    const db = await seeded()
    const html = await (await publicApp().request('/schedule?scope=past&year=2021&page=2', {}, env(db))).text()

    expect(html).toContain('<title>Past hikes · 2021 · page 2 · Adventur Next</title>')
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/schedule?scope=past&amp;year=2021&amp;page=2" />`)
    expect(html).toContain('og:type" content="website"')
  })

  it('answers a missing hike with a 404 and noindex, inside the shell', async () => {
    const db = await seeded()
    const response = await publicApp().request('/schedule/not-a-hike', {}, env(db))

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

  it('answers a missing trail with a 404 and noindex too', async () => {
    const db = await seeded()
    const response = await publicApp().request('/discover/trails/not-a-trail', {}, env(db))

    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const html = await response.text()
    expect(html).toContain('<title>Adventur Next · a hiking community</title>')
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).toContain('<div id="root"></div>')
  })

  it('names a public page that is neither a hike nor a trail', async () => {
    const db = await seeded()
    const html = await (await publicApp().request('/news', {}, env(db))).text()
    expect(html).toContain('<title>News &amp; updates · Adventur Next</title>')
  })

  it('names the achievements wall', async () => {
    const db = await seeded()
    const response = await publicApp().request('/achievements', {}, env(db))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain("<title>Hikers' achievements · Adventur Next</title>")
  })

  it('names a shared achievement with its own card', async () => {
    const db = await seeded()
    const response = await publicApp().request('/achievements/ach-1', {}, env(db))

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
    const pending = await publicApp().request('/achievements/ach-pending', {}, env(db))
    expect(pending.status).toBe(404)
    expect(await pending.text()).toContain('<meta name="robots" content="noindex">')

    const missing = await publicApp().request('/achievements/not-an-achievement', {}, env(db))
    expect(missing.status).toBe(404)
    expect(await missing.text()).toContain('<meta name="robots" content="noindex">')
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

describe('the sitemap', () => {
  it('lists the open hikes, the library and every copied record', async () => {
    const db = await seeded()
    const response = await publicApp().request('/sitemap.xml', {}, env(db))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/xml')
    const xml = await response.text()
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
    expect(xml).toContain(`<loc>${ORIGIN}/schedule/trip-next</loc>`)
    expect(xml).toContain(`<loc>${ORIGIN}/schedule/trip-past</loc>`)
    expect(xml).toContain(`<loc>${ORIGIN}/discover/trails/trail-1</loc>`)
    expect(xml).toContain(`<loc>${ORIGIN}/news</loc>`)
    expect(xml).toContain(`${ORIGIN}/schedule?scope=past</loc>`)
    // One archive page holds both entries, so no second page is listed; the years are.
    expect(xml).not.toContain('scope=past&amp;page=2')
    expect(xml).toContain(`${ORIGIN}/schedule?scope=past&amp;year=2022`)
    expect(xml).toContain(`${ORIGIN}/schedule?scope=past&amp;year=2021`)
    expect(xml).toContain('<lastmod>')
    // A copied record is an editable hike, so it gets a page of its own too.
    expect(xml).toContain(`<loc>${ORIGIN}/schedule/trip-generated</loc>`)
  })

  it('still names the stable pages when the database is not attached', async () => {
    const response = await publicApp().request('/sitemap.xml', {}, { ASSETS: assets(), APP_ORIGIN: ORIGIN } as unknown as Env)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(`<loc>${ORIGIN}/schedule</loc>`)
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
  it('opens the public window, closes the signed-in shell and points at the sitemap', async () => {
    const db = await seeded()
    const body = await (await publicApp().request('/robots.txt', {}, env(db))).text()

    expect(body).toContain('User-agent: *')
    expect(body).toContain('Allow: /')
    expect(body).toContain('Disallow: /admin')
    expect(body).toContain('Disallow: /api/')
    expect(body).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`)
  })
})
