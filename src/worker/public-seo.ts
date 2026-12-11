import type { Context } from 'hono'

import { yearIn } from './archive'
import { now } from './db'
import type { AppContext } from './env'

/**
 * The shell carries one title and one description, so every page a crawler or a
 * shared link opens is painted by the app before it says what it is. These
 * handlers answer with the same shell the browser gets, but with the page's own
 * name, summary, canonical address and share card already in the head.
 */

/** The pages the shell serves directly and that deserve their own name. */
export const PUBLIC_PAGE_PATHS = [
  '/',
  '/schedule',
  '/discover',
  '/hikes',
  '/hikers',
  '/gallery',
  '/achievements',
  '/social',
  '/news',
  '/logbook',
  '/levels',
  '/leadership',
  '/safety',
  '/entertainment',
  '/gear',
  '/reviews',
  '/about',
] as const

const SITE_TITLE = 'Adventur Next · a hiking community'
const SITE_DESCRIPTION =
  'Adventur Next is a hiking community: keep a logbook, schedule group hikes, and find your next trail.'

/** What a stable page says about itself when it is not a hike or a trail. */
const PAGE_COPY: Record<string, { title: string; description: string; noIndex?: boolean }> = {
  '/': { title: SITE_TITLE, description: SITE_DESCRIPTION },
  '/schedule': {
    title: 'Hike schedule · Adventur Next',
    description: "The club's upcoming hikes, and the archive of every season before them.",
  },
  '/discover': {
    title: 'Discover hikes and trails · Adventur Next',
    description: 'Browse the upcoming hikes and the trail library, read-only and open to everyone.',
  },
  '/hikes': {
    title: 'Trail library · Adventur Next',
    description: 'Every trail the club has hiked, with its distance, climb and difficulty.',
  },
  '/hikers': { title: 'Hikers · Adventur Next', description: 'The people who hike with Adventur Next.' },
  '/gallery': { title: 'Photo gallery · Adventur Next', description: 'Photos from the club’s hikes and events.' },
  '/achievements': {
    title: "Hikers' achievements · Adventur Next",
    description: 'Milestones, summits and personal bests shared by the Adventur Next community.',
  },
  '/news': { title: 'News & updates · Adventur Next', description: 'Hiking news, weather alerts and club updates.' },
  '/social': {
    title: 'Social media & updates · Adventur Next',
    description: 'Instagram posts, reels, videos and the latest community updates from Adventur Next, in one place.',
  },
  '/logbook': { title: 'Logbook · Adventur Next', description: 'The club’s logged hikes and totals.' },
  '/levels': { title: 'Hiking Levels · Adventur Next', description: 'What each hiking level means and how to move up.' },
  '/leadership': { title: 'Leadership · Adventur Next', description: 'The organisers who lead Adventur Next hikes.' },
  '/safety': { title: 'Safety center · Adventur Next', description: 'How the club keeps hikes safe, and what to carry.' },
  '/entertainment': { title: 'Entertainment · Adventur Next', description: 'The lighter side of the club.' },
  '/gear': { title: 'Gear & equipment · Adventur Next', description: 'What to bring on a hike.' },
  '/reviews': { title: 'Reviews · Adventur Next', description: 'What hikers say about Adventur Next.' },
  '/about': { title: 'About · Adventur Next', description: 'Who Adventur Next is and how the club runs.' },
  // A way in, not a page to find: links on the wall and a profile prompt send
  // people here, so it answers with the shell instead of a 404.
  '/signin': {
    title: 'Sign in · Adventur Next',
    description: 'Sign in to Adventur Next with your Freebuff account, or register as a member.',
    noIndex: true,
  },
}

type PageMeta = {
  title: string
  description: string
  canonical: string
  type: 'website' | 'article'
  /** A share image this record supplies; the site card is used when absent. */
  image?: string
  /** The record a hike or trail page names does not exist, so it answers 404. */
  notFound?: boolean
  /** A working page that should not appear in a search result, such as sign-in. */
  noIndex?: boolean
}

function siteOrigin(c: Context<AppContext>): string {
  const configured = c.env.APP_ORIGIN?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  try {
    return new URL(c.req.url).origin
  } catch {
    return ''
  }
}

/** Escapes text for both element content and a quoted attribute value. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function isoDay(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10)
}

function dayLabel(ts: number, zone?: string | null): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }
  try {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: zone || 'UTC' }).format(new Date(ts))
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(new Date(ts))
  }
}

function scheduleMeta(c: Context<AppContext>, origin: string): PageMeta {
  const url = new URL(c.req.url)
  const scope = url.searchParams.get('scope') === 'past' ? 'past' : 'upcoming'
  const requestedYear = Number(url.searchParams.get('year'))
  const year = Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2100 ? requestedYear : null
  const requestedPage = Math.floor(Number(url.searchParams.get('page') ?? '1'))
  const page = Number.isFinite(requestedPage) && requestedPage >= 1 ? requestedPage : 1

  const parts = [scope === 'past' ? 'Past hikes' : 'Upcoming hikes']
  if (scope === 'past' && year !== null) parts.push(String(year))
  if (page > 1) parts.push(`page ${page}`)

  return {
    title: `${parts.join(' · ')} · Adventur Next`,
    description:
      scope === 'past'
        ? 'The club’s archive of past hikes, season by season.'
        : 'The club’s upcoming hikes, with dates, trails and difficulty.',
    canonical: `${origin}${url.pathname}${url.search}`,
    type: 'website',
  }
}

type TripMetaRow = {
  id: string
  title: string
  meet_at: number
  timezone: string | null
  trail_name: string | null
  trail_region: string | null
  distance_km: number | null
  difficulty: string | null
}

async function hikeMeta(c: Context<AppContext>, id: string, canonical: string): Promise<PageMeta> {
  const fallback: PageMeta = { title: SITE_TITLE, description: SITE_DESCRIPTION, canonical, type: 'website', notFound: true }
  if (!c.env.DB) return fallback
  try {
    const row = await c.env.DB.prepare(
      `SELECT p.id, p.title, p.meet_at, p.timezone,
              tr.name AS trail_name, tr.region AS trail_region, tr.distance_km, tr.difficulty
       FROM trips p LEFT JOIN trails tr ON tr.id = p.trail_id
       WHERE p.id = ?`,
    )
      .bind(id)
      .first<TripMetaRow>()
    if (!row) return fallback

    const meetAt = Number(row.meet_at)
    const bits: string[] = [dayLabel(meetAt, row.timezone)]
    if (row.trail_name) {
      bits.push(row.trail_region ? `${row.trail_name}, ${row.trail_region}` : row.trail_name)
    }
    const distance = Number(row.distance_km)
    if (Number.isFinite(distance) && distance > 0) bits.push(`${distance} km`)

    return {
      title: `${row.title} · Adventur Next`,
      description: bits.join(' · '),
      canonical,
      type: 'article',
    }
  } catch {
    return fallback
  }
}

type TrailMetaRow = {
  id: string
  name: string
  region: string | null
  distance_km: number | null
  elevation_m: number | null
  difficulty: string | null
  summary: string | null
  description: string | null
}

async function trailMeta(c: Context<AppContext>, id: string, canonical: string): Promise<PageMeta> {
  const fallback: PageMeta = { title: SITE_TITLE, description: SITE_DESCRIPTION, canonical, type: 'website', notFound: true }
  if (!c.env.DB) return fallback
  try {
    const row = await c.env.DB.prepare(
      `SELECT id, name, region, distance_km, elevation_m, difficulty, summary, description
       FROM trails WHERE id = ?`,
    )
      .bind(id)
      .first<TrailMetaRow>()
    if (!row) return fallback

    const region = row.region?.trim()
    const title = region ? `${row.name} · ${region} trail · Adventur Next` : `${row.name} · trail · Adventur Next`
    const summary = row.summary?.trim() || row.description?.trim()
    const facts: string[] = []
    const distance = Number(row.distance_km)
    if (Number.isFinite(distance) && distance > 0) facts.push(`${distance} km`)
    const climb = Number(row.elevation_m)
    if (Number.isFinite(climb) && climb > 0) facts.push(`${climb} m climb`)
    if (row.difficulty) facts.push(`${row.difficulty} difficulty`)
    const description = summary || [row.name, region ? `in ${region}` : null, ...facts].filter(Boolean).join(', ')

    return { title, description, canonical, type: 'article' }
  } catch {
    return fallback
  }
}

type AchievementMetaRow = {
  id: string
  title: string
  description: string | null
  category: string | null
  status: string
  author_name: string | null
  preview_image: string | null
}

async function achievementMeta(c: Context<AppContext>, id: string, canonical: string): Promise<PageMeta> {
  const fallback: PageMeta = { title: SITE_TITLE, description: SITE_DESCRIPTION, canonical, type: 'website', notFound: true }
  if (!c.env.DB) return fallback
  try {
    const row = await c.env.DB.prepare(
      `SELECT a.id, a.title, a.description, a.category, a.status, a.preview_image,
              h.name AS author_name
       FROM achievements a JOIN hikers h ON a.author_sub = h.sub
       WHERE a.id = ?`,
    )
      .bind(id)
      .first<AchievementMetaRow>()
    if (!row || row.status !== 'published') return fallback

    const title = `${row.title} · Adventur Next`
    const description =
      row.description?.trim() ||
      `${row.author_name ?? 'A hiker'} shared an achievement on the Adventur Next community wall.`
    // Only use the achievement's own image when it is a public http(s) URL; otherwise
    // fall back to the shared site card so crawlers get a valid image.
    const image =
      row.preview_image && /^https?:\/\//i.test(row.preview_image) ? row.preview_image : undefined

    return { title, description, canonical, type: 'article', image }
  } catch {
    return fallback
  }
}

async function pageMetaFor(c: Context<AppContext>, origin: string): Promise<PageMeta> {
  const url = new URL(c.req.url)
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/'
  const id = c.req.param('id')

  if (id && (path.startsWith('/schedule/') || path.startsWith('/discover/hikes/'))) {
    return hikeMeta(c, id, `${origin}${path}`)
  }
  if (id && path.startsWith('/discover/trails/')) {
    return trailMeta(c, id, `${origin}${path}`)
  }
  if (id && path.startsWith('/achievements/')) {
    return achievementMeta(c, id, `${origin}${path}`)
  }
  if (path === '/schedule') return scheduleMeta(c, origin)

  const copy = PAGE_COPY[path] ?? { title: SITE_TITLE, description: SITE_DESCRIPTION }
  return { ...copy, canonical: `${origin}${path}`, type: 'website' }
}

function injectMeta(shell: string, meta: PageMeta, origin: string): string {
  const head = [
    // A page whose record is gone is answered with a status, not an index entry.
    ...(meta.notFound || meta.noIndex ? ['<meta name="robots" content="noindex">'] : []),
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
    `<link rel="canonical" href="${escapeHtml(meta.canonical)}" />`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    `<meta property="og:type" content="${meta.type}" />`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(meta.canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(meta.image || `${origin}/brand/og-card.jpg`)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
  ].join('\n    ')

  return shell
    .replace(/\s*<meta name="description"[^>]*>/i, '')
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`)
    .replace('</head>', `  ${head}\n  </head>`)
}

/**
 * The app shell with this page's head. A not-found is a real 404, but the shell
 * still goes back so the client can paint its own state instead of a bare worker
 * body. A not-found is never stored: a record created later has to win, so a
 * cached 404 can never mask it.
 */
async function shellWith(c: Context<AppContext>, meta: PageMeta) {
  const origin = siteOrigin(c)
  const shell = await c.env.ASSETS.fetch(new URL('/', c.req.url).toString())
  if (!shell.ok) return shell
  return new Response(injectMeta(await shell.text(), meta, origin), {
    status: meta.notFound ? 404 : 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // `no-cache` revalidates on every load. Do not use `public, max-age=0`:
      // a shared proxy may keep that response and serve it without revalidation.
      'cache-control': meta.notFound ? 'no-store' : 'no-cache, must-revalidate',
    },
  })
}

/** The shell, with this page's own head. */
export async function servePage(c: Context<AppContext>) {
  return shellWith(c, await pageMetaFor(c, siteOrigin(c)))
}

/**
 * The shell for a path the app has no page for: a real 404 status, still
 * paintable by the client, and kept out of an index.
 */
export async function serveShellNotFound(c: Context<AppContext>) {
  const origin = siteOrigin(c)
  return shellWith(c, {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    canonical: `${origin}${new URL(c.req.url).pathname}`,
    type: 'website',
    notFound: true,
  })
}

/** Keeps the signed-in shell out of an index and points at the sitemap. */
export function serveRobots(c: Context<AppContext>) {
  const origin = siteOrigin(c)
  const body = ['User-agent: *', 'Allow: /', 'Disallow: /admin', 'Disallow: /api/', '', `Sitemap: ${origin}/sitemap.xml`].join(
    '\n',
  )
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  })
}

type SitemapEntry = { loc: string; lastmod?: string }

type SitemapTripRow = { id: string; meet_at: number; timezone: string | null }

/**
 * The same projection the pages serve: every open hike (the copied records
 * included, since each is an editable hike of its own), the trail library, the
 * past list and its years.
 */
export async function serveSitemap(c: Context<AppContext>) {
  const origin = siteOrigin(c)
  const entries: SitemapEntry[] = []

  for (const path of PUBLIC_PAGE_PATHS) {
    entries.push({ loc: path === '/' ? `${origin}/` : `${origin}${path}` })
  }

  const db = c.env.DB
  if (db) {
    try {
      const trips = (await db.prepare(`SELECT id, meet_at, timezone FROM trips WHERE status = 'open'`).all())
        .results as SitemapTripRow[]
      const trails = (await db.prepare('SELECT id FROM trails').all()).results as { id: string }[]

      const years = new Set<number>()
      let newestArchive = 0
      for (const row of trips) {
        const meetAt = Number(row.meet_at)
        if (!Number.isFinite(meetAt)) continue
        years.add(yearIn(meetAt, row.timezone))
        if (meetAt > newestArchive) newestArchive = meetAt
        entries.push({ loc: `${origin}/schedule/${row.id}`, lastmod: isoDay(meetAt) })
      }

      if (trips.length) {
        entries.push({
          loc: `${origin}/schedule?scope=past`,
          lastmod: isoDay(newestArchive || now()),
        })
        for (const year of [...years].sort((a, b) => b - a)) {
          entries.push({ loc: `${origin}/schedule?scope=past&year=${year}`, lastmod: isoDay(newestArchive || now()) })
        }
      }

      for (const trail of trails) {
        entries.push({ loc: `${origin}/discover/trails/${trail.id}` })
      }
    } catch (error) {
      // A sitemap that fails because a table is missing is worse than a short
      // one: the stable pages are already listed above.
      console.error('[sitemap] could not read the public rows', error)
    }
  }

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(
      (entry) =>
        `  <url>\n    <loc>${escapeHtml(entry.loc)}</loc>${entry.lastmod ? `\n    <lastmod>${entry.lastmod}</lastmod>` : ''}\n  </url>`,
    ),
    '</urlset>',
  ].join('\n')

  return new Response(xml, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  })
}
