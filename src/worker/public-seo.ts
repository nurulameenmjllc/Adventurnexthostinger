import type { Context } from 'hono'

import { GROUP } from '../shared/community'
import { LANDING_DESCRIPTION, LANDING_TITLE } from '../shared/landing'
import { MOMENT_TAGLINE } from '../shared/moments'
import { pageAccess } from './access'
import type { AppContext } from './env'

/**
 * The shell carries one title and one description, so every page a signed-in
 * member opens is painted by the app before it says what it is. These handlers
 * answer with the same shell the browser gets, but with the page's own name,
 * summary, canonical address and share card already in the head.
 *
 * Public welcome page: the root `/` answers a signed-out visitor with the
 * public welcome page, which is the one page meant for search engines.
 * Every other page stays members only: `servePage` answers a signed-out
 * request with a redirect to sign-in (which keeps its noindex head), and
 * robots.txt allows the root only and closes everything else.
 */

/** The pages the shell serves directly and that deserve their own name. */
export const PUBLIC_PAGE_PATHS = [
  '/',
  '/schedule',
  '/hikes',
  '/hikers',
  '/gallery',
  '/achievements',
  '/social',
  '/news',
  '/levels',
  '/leadership',
  '/safety',
  '/entertainment',
  '/gear',
  '/reviews',
  '/about',
  '/contact',
  '/terms',
  '/privacy',
  '/moments',
] as const

const SITE_TITLE = 'Adventur Next · a hiking community'
const SITE_DESCRIPTION =
  'Adventur Next is a hiking community: schedule group hikes and find your next trail.'

/** What a stable page says about itself when it is not a hike or a trail. */
const PAGE_COPY: Record<string, { title: string; description: string; noIndex?: boolean }> = {
  '/': { title: LANDING_TITLE, description: LANDING_DESCRIPTION },
  '/schedule': {
    title: 'Hike schedule · Adventur Next',
    description: "The club's upcoming hikes, and the archive of every season before them.",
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
  '/levels': { title: 'Hiking Levels · Adventur Next', description: 'What each hiking level means and how to move up.' },
  '/leadership': { title: 'Leadership · Adventur Next', description: 'The organisers who lead Adventur Next hikes.' },
  '/safety': { title: 'Safety center · Adventur Next', description: 'How the club keeps hikes safe, and what to carry.' },
  '/entertainment': { title: 'Entertainment · Adventur Next', description: 'The lighter side of the club.' },
  '/gear': { title: 'Gear & equipment · Adventur Next', description: 'What to bring on a hike.' },
  '/reviews': { title: 'Reviews · Adventur Next', description: 'What hikers say about Adventur Next.' },
  '/about': { title: 'About · Adventur Next', description: 'Who Adventur Next is and how the club runs.' },
  '/contact': { title: 'Contact · Adventur Next', description: 'Get in touch with Adventur Next.' },
  '/terms': { title: 'Terms · Adventur Next', description: 'Legal terms and conditions for Adventur Next.' },
  '/privacy': { title: 'Privacy · Adventur Next', description: 'Privacy policy for Adventur Next.' },
  '/moments': {
    title: 'Moments · Adventur Next',
    description: `The Adventur Next Moments — ${MOMENT_TAGLINE}`,
  },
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

const GA_MEASUREMENT_ID = /^G-[A-Z0-9]{4,20}$/

/**
 * The GA4 measurement ID from saved site content, with the deployment env var
 * as a fallback. Returns null when tracking is off or the ID has a bad shape.
 */
async function googleAnalyticsId(c: Context<AppContext>): Promise<string | null> {
  let id = ''
  let enabled = true
  if (c.env.DB) {
    try {
      const rows = await c.env.DB.prepare(
        `SELECT key, value FROM site_settings WHERE key IN ('gaMeasurementId', 'analyticsEnabled')`,
      ).all<{ key: string; value: string }>()
      for (const row of rows.results ?? []) {
        if (row.key === 'gaMeasurementId') id = String(row.value ?? '').trim()
        else if (row.key === 'analyticsEnabled') enabled = String(row.value ?? '1') !== '0'
      }
    } catch {
      // The site content may not be initialised yet; the env fallback still works.
    }
  }
  if (!id) id = c.env.GA_MEASUREMENT_ID?.trim() ?? ''
  if (!enabled) return null
  const normalized = id.toUpperCase()
  return GA_MEASUREMENT_ID.test(normalized) ? normalized : null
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
  name: string
  region: string | null
  distance_km: number | null
  summary: string | null
}

async function trailMeta(c: Context<AppContext>, id: string, canonical: string): Promise<PageMeta> {
  const fallback: PageMeta = { title: SITE_TITLE, description: SITE_DESCRIPTION, canonical, type: 'website', notFound: true }
  if (!c.env.DB) return fallback
  try {
    const row = await c.env.DB.prepare(
      `SELECT name, region, distance_km, summary
       FROM trails
       WHERE id = ?`,
    )
      .bind(id)
      .first<TrailMetaRow>()
    if (!row) return fallback

    const bits: string[] = []
    if (row.region) bits.push(row.region)
    const distance = Number(row.distance_km)
    if (Number.isFinite(distance) && distance > 0) bits.push(`${distance} km`)
    const description =
      row.summary?.trim() || (bits.length ? bits.join(' · ') : SITE_DESCRIPTION)

    return {
      title: `${row.name} · Adventur Next`,
      description,
      canonical,
      type: 'article',
    }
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

  if (id && path.startsWith('/schedule/')) {
    return hikeMeta(c, id, `${origin}${path}`)
  }
  if (id && path.startsWith('/achievements/')) {
    return achievementMeta(c, id, `${origin}${path}`)
  }
  if (id && path.startsWith('/hikes/')) {
    return trailMeta(c, id, `${origin}${path}`)
  }
  if (id && path.startsWith('/moments/')) {
    return {
      title: 'A moment · Adventur Next',
      description: MOMENT_TAGLINE,
      canonical: `${origin}${path}`,
      type: 'article',
    }
  }
  if (path === '/schedule') return scheduleMeta(c, origin)

  const copy = PAGE_COPY[path] ?? { title: SITE_TITLE, description: SITE_DESCRIPTION }
  return { ...copy, canonical: `${origin}${path}`, type: 'website' }
}

function injectMeta(shell: string, meta: PageMeta, origin: string, verification?: string, gaMeasurementId?: string, pathname?: string): string {
  const scripts: string[] = []
  const sameAs = [GROUP.contact.instagram, GROUP.contact.facebook]
  // Organization schema - always included
  scripts.push(`<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Adventur Next',
    url: 'https://adventurnext.com',
    description: SITE_DESCRIPTION,
    logo: 'https://adventurnext.com/brand/og-card.jpg',
    email: GROUP.contact.email,
    contactPoint: {
      '@type': 'ContactPoint',
      telephone: GROUP.contact.phone,
      contactType: 'customer service'
    },
    sameAs
  })}</script>`)
  // Website schema - only on home page and about page
  if (pathname === '/' || pathname === '/about') {
    scripts.push(`<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'Adventur Next',
      url: 'https://adventurnext.com',
      description: SITE_DESCRIPTION,
      publisher: {
        '@type': 'Organization',
        name: 'Adventur Next',
        sameAs
      }
    })}</script>`)
  }
  const head = [
    // Google Search Console ownership proof, when a token is configured.
    ...(verification ? [`<meta name="google-site-verification" content="${escapeHtml(verification)}" />`] : []),
    // Google Analytics 4 page tracking on public pages.
    ...(gaMeasurementId
      ? [
          `<script async src="https://www.googletagmanager.com/gtag/js?id=${escapeHtml(gaMeasurementId)}"></script>`,
          `<script src="/ga-init.js" data-ga-id="${escapeHtml(gaMeasurementId)}"></script>`,
        ]
      : []),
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
    ...scripts,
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
  const verification = c.env.GOOGLE_SITE_VERIFICATION?.trim() || undefined
  const pathname = new URL(c.req.url).pathname
  const isAdminPage = pathname === '/admin' || pathname.startsWith('/admin/')
  const gaMeasurementId = isAdminPage ? null : await googleAnalyticsId(c)
  const response = new Response(injectMeta(await shell.text(), meta, origin, verification, gaMeasurementId ?? undefined, pathname), {
    status: meta.notFound ? 404 : 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // `no-cache` revalidates on every load. Do not use `public, max-age=0`:
      // a shared proxy may keep that response and serve it without revalidation.
      'cache-control': meta.notFound ? 'no-store' : 'no-cache, must-revalidate',
    },
  })
  if (pathname === '/') {
    response.headers.set('Link', '</llms.txt>; rel="alternate"; type="text/markdown"')
  }
  return response
}

/** The shell, with this page's own head. */
export async function servePage(c: Context<AppContext>) {
  const pathname = new URL(c.req.url).pathname
  const accept = c.req.header('Accept') ?? ''
  if (accept.includes('text/markdown')) {
    return serveLlmsTxt(c)
  }
  // The root is the public welcome page; a signed-in member gets the member
  // Home there from the same shell. The other paths are the sign-in and reset
  // pages, parental approval, and shared passports.
  const open =
    pathname === '/' ||
    pathname === '/signin' ||
    pathname === '/reset-password' ||
    pathname === '/junior-approve' ||
    pathname === '/junior-alternative-approve' ||
    pathname.startsWith('/passport/shared/') ||
    pathname === '/moments' ||
    pathname.startsWith('/moments/')
  if (!open) {
    const { status } = await pageAccess(c.env, c.req.raw, pathname)
    if (status === 'sign_in') {
      const target = `${pathname}${new URL(c.req.url).search}`
      return c.redirect(`/signin?returnTo=${encodeURIComponent(target)}`, 302)
    }
    if (status === 'incomplete') return c.redirect('/register', 302)
    if (status === 'unavailable') return c.json({ error: 'database_missing' }, 503)
  }
  return shellWith(c, await pageMetaFor(c, siteOrigin(c)))
}

/**
 * The shell for a path the app has no page for: a real 404 status, still
 * paintable by the client, and kept out of an index. Members only, like
 * every page: a signed-out visitor goes to sign-in and an unfinished
 * member to /register before any shell is painted.
 */
export async function serveShellNotFound(c: Context<AppContext>) {
  const pathname = new URL(c.req.url).pathname
  const { status } = await pageAccess(c.env, c.req.raw, pathname)
  if (status === 'sign_in') {
    const target = `${pathname}${new URL(c.req.url).search}`
    return c.redirect(`/signin?returnTo=${encodeURIComponent(target)}`, 302)
  }
  if (status === 'incomplete') return c.redirect('/register', 302)
  if (status === 'unavailable') return c.json({ error: 'database_missing' }, 503)
  const origin = siteOrigin(c)
  return shellWith(c, {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    canonical: `${origin}${new URL(c.req.url).pathname}`,
    type: 'website',
    notFound: true,
  })
}

/**
 * Opens only the public welcome page at the root. Every other page is for
 * members, and the member shell is never offered to a crawler.
 */
export function serveRobots() {
  const body = ['User-agent: *', 'Allow: /$', 'Disallow: /', '', 'Sitemap: https://adventurnext.com/sitemap.xml', 'Content-Signal: search=yes, ai-train=no', ''].join('\n')
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'private, max-age=3600' },
  })
}

/**
 * Lists the only public page, the welcome page at the root. Member pages are
 * left out on purpose: they redirect to sign-in for visitors and must not be
 * offered to a search engine.
 */
export async function serveSitemap(c: Context<AppContext>) {
  const origin = c.env.APP_ORIGIN?.trim() ?? 'https://adventurnext.com'
  const pages = ['/']
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...pages.map((path) => [
      '<url>',
      `<loc>${origin}${path}</loc>`,
      '<lastmod>2024-01-01</lastmod>',
      '<changefreq>monthly</changefreq>',
      '<priority>0.5</priority>',
      '</url>',
    ].join('\n')),
    '</urlset>',
  ].join('\n')

  return new Response(xml, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'private, max-age=3600' },
  })
}

/** Serves a Markdown representation when an agent requests Accept: text/markdown.
 * Returns the site description and key links in Markdown format.
 */
export function serveLlmsTxt(c: Context<AppContext>) {
  const origin = c.env.APP_ORIGIN?.trim() ?? 'https://adventurnext.com'
  const body = ['# Adventur Next', '', '## Site', '- Name: Adventur Next', `- Description: ${SITE_DESCRIPTION}`, `- URL: ${origin}`, '', '## Key Pages', `- Home: ${origin}/`, `- About: ${origin}/about`, `- Hikes: ${origin}/hikes`, `- Hikers: ${origin}/hikers`, `- Gallery: ${origin}/gallery`, `- Schedule: ${origin}/schedule`, `- Terms: ${origin}/terms`, `- Privacy: ${origin}/privacy`, `- Contact: ${origin}/contact`, '', '## Structure', '- 12 hikers', '- 462 trips', '- 194 trails', '- 10 gallery photos', '- 2 achievements', '- 32 uploaded files', '', '## Social', `- Instagram: ${GROUP.contact.instagram}`, `- Facebook: ${GROUP.contact.facebook}`, '', '## Contact', `- Email: ${GROUP.contact.email}`, `- Phone: ${GROUP.contact.phone}`, '', '## Technology', '- React + Vite frontend', '- Hono + SQLite backend', '- Hostinger Node.js hosting', '- D1-compatible adapter', '- Organization + WebSite JSON-LD', '', '## Metadata', `- Sitemap: ${origin}/sitemap.xml`, `- Robots: ${origin}/robots.txt`, `- llms.txt: ${origin}/llms.txt`].join('\n')
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
  })
}
