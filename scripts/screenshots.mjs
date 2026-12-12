// Screenshots the key pages at desktop, tablet and phone widths, so a layout
// regression is visible without the in-app preview panel (which is capped at
// ~425px and cannot show a 1440px page).
//
// `playwright-core` is only a client: it never downloads a browser, so this
// launches the Chrome or Edge already installed on the machine. Point it at
// another copy with CHROME_PATH.
//
// Usage:
//   npm run dev                          # in one terminal
//   npm run screenshots                  # writes qa/<page>-<width>.png
//   npm run screenshots -- http://127.0.0.1:5173/
//
// Members-only since 2026-12-12: every page needs a signed-in finished
// member, so this script signs in through the real form first. Run it
// against a local server (the default) with MEMBER_EMAIL and
// MEMBER_PASSWORD set, or against the live site with MEMBER_COOKIE (a
// saved browser session cookie; see scripts/member-session.mjs). Without
// either, the first page lands on /signin and every shot fails.
import { existsSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

import { chromium } from 'playwright-core'

import { memberFetch } from './member-session.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const outDir = join(root, 'qa')
const base = (process.argv[2] ?? process.env.SCREENSHOT_BASE ?? 'http://127.0.0.1:5173').replace(/\/$/, '')
const MEMBER_EMAIL = process.env.MEMBER_EMAIL?.trim()
const MEMBER_PASSWORD = process.env.MEMBER_PASSWORD
const MEMBER_COOKIE = process.env.MEMBER_COOKIE?.trim()

/** Phone, tablet portrait, desktop. The heights are the usual screen heights. */
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]

const BROWSERS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

function findBrowser() {
  const found = BROWSERS.find((path) => existsSync(path))
  if (!found) {
    throw new Error(`No Chrome or Edge found. Set CHROME_PATH to a browser executable.\nLooked in:\n  ${BROWSERS.join('\n  ')}`)
  }
  return found
}

/** The newest public hike and trail, so the detail pages can be captured too. */
async function detailPaths() {
  const get = async (path) => {
    try {
      const response = await memberFetch(`${base}${path}`)
      if (!response.ok) return null
      return (await response.json())
    } catch {
      return null
    }
  }
  const [trips, trails] = await Promise.all([get('/api/public/trips'), get('/api/public/trails')])
  const tripId = trips?.items?.[0]?.id
  const trailId = trails?.items?.[0]?.id
  return {
    trip: tripId ? `/schedule/${encodeURIComponent(tripId)}` : null,
    trail: trailId ? `/hikes/${encodeURIComponent(trailId)}` : null,
  }
}

/**
 * Waits until the page has painted its data. The app loads its payload through
 * react-query, so "load" fires long before the cards exist; a short settle after
 * the fonts and images are ready is what makes the shot match what a person
 * sees instead of a skeleton screen.
 */
async function settle(page) {
  await page.waitForLoadState('load').catch(() => {})
  // The payload arrives through react-query after load. Wait for the network to
  // go quiet, then for the spinners and skeletons to be replaced by content, so a
  // screenshot cannot catch a loading screen.
  await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {})
  // A page that keeps a spinner somewhere settles on the timeout instead; the
  // short cap keeps a dozen screenshots from taking minutes.
  await page
    .waitForFunction(() => !document.querySelector('.animate-spin, .animate-pulse'), { timeout: 6_000 })
    .catch(() => {})
  await page.evaluate(async () => {
    await document.fonts.ready.catch(() => {})
    // Lazy images below the fold never fire either event, so each wait is capped:
    // the screenshot must not hang on a picture the viewport does not show.
    await Promise.all(
      [...document.images].filter((image) => !image.complete).map((image) => new Promise((resolve) => {
        const done = () => resolve(undefined)
        image.addEventListener('load', done, { once: true })
        image.addEventListener('error', done, { once: true })
        setTimeout(done, 2_500)
      })),
    )
  })
  await page.waitForTimeout(400)
}

/** "name=value; name2=value2" -> [{ name, value }], for context.addCookies. */
function parseCookies(header) {
  return header.split(';').map((part) => {
    const eq = part.indexOf('=')
    if (eq < 0) return null
    const name = part.slice(0, eq).trim()
    return name ? { name, value: part.slice(eq + 1).trim(), domain: new URL(base).hostname, path: '/' } : null
  }).filter(Boolean)
}

/**
 * Signs the context in as a finished member before any page is shot.
 * Email + password goes through the real form (local preview / Hostinger
 * copy). MEMBER_COOKIE is a saved browser session (live site).
 */
async function signIn(context) {
  if (MEMBER_COOKIE) {
    await context.addCookies(parseCookies(MEMBER_COOKIE))
    return true
  }
  if (!MEMBER_EMAIL || !MEMBER_PASSWORD) return false
  const page = await context.newPage()
  try {
    await page.goto(`${base}/signin?returnTo=%2Fschedule`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    await page.getByLabel('Email', { exact: true }).fill(MEMBER_EMAIL)
    await page.getByLabel('Password', { exact: true }).fill(MEMBER_PASSWORD)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL('**/schedule**', { timeout: 30_000 }).catch(() => {})
    return page.url().includes('/schedule')
  } finally {
    await page.close()
  }
}

mkdirSync(outDir, { recursive: true })

const browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
const failures = []
let tripPath = null
let detail = {}
let pages = []
try {
  // A hike page needs a hike. The member list can be empty on a fresh dev
  // database while the schedule still has one, so the link is read from
  // the schedule itself.
  const signedIn = Boolean(MEMBER_COOKIE || (MEMBER_EMAIL && MEMBER_PASSWORD))
  if (!signedIn) {
    throw new Error(
      'No member sign-in is set, so every page will land on /signin. ' +
      'Set MEMBER_EMAIL + MEMBER_PASSWORD (local preview / Hostinger copy), or MEMBER_COOKIE (live site). See scripts/member-session.mjs.',
    )
  }
  const scout = await browser.newContext({ viewport: VIEWPORTS[0] })
  if (!(await signIn(scout))) throw new Error('Member sign-in did not reach /schedule. Check MEMBER_EMAIL and MEMBER_PASSWORD, and that the account finished registration.')
  const scoutPage = await scout.newPage()
  const links = await (async () => {
    try {
      await scoutPage.goto(`${base}/schedule`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await settle(scoutPage)
      return await scoutPage.$$eval('a[href^="/schedule/"]', (anchors) => anchors.map((anchor) => anchor.getAttribute('href')))
    } catch {
      return []
    } finally {
      await scout.close()
    }
  })()
  detail = await detailPaths()
  tripPath = detail.trip ?? links.find(Boolean) ?? null
  pages = [
    { name: 'home', path: '/' },
    { name: 'schedule', path: '/schedule' },
    { name: 'hikes', path: '/hikes' },
    ...(tripPath ? [{ name: 'trip', path: tripPath }] : []),
    ...(detail.trail ? [{ name: 'trail', path: detail.trail }] : []),
  ]

  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
    if (!(await signIn(context))) throw new Error(`Member sign-in did not reach /schedule at ${viewport.width}px.`)
    for (const page of pages) {
      const tab = await context.newPage()
      const errors = []
      tab.on('pageerror', (error) => errors.push(error.message))
      try {
        const response = await tab.goto(`${base}${page.path}`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
        await settle(tab)
        const file = join(outDir, `${page.name}-${viewport.width}.png`)
        await tab.screenshot({ path: file })
        const status = response?.status() ?? 0
        if (!response?.ok()) failures.push(`${page.path} at ${viewport.width}: HTTP ${status}`)
        // A screenshot of an error boundary is worse than no screenshot.
        const crashed = await tab.locator('text=Something went wrong').count()
        if (crashed) failures.push(`${page.path} at ${viewport.width}: the page rendered its error state`)
        if (errors.length) failures.push(`${page.path} at ${viewport.width}: ${errors[0]}`)
        console.log(`${page.path} at ${viewport.width}px -> qa/${page.name}-${viewport.width}.png`)
      } catch (error) {
        failures.push(`${page.path} at ${viewport.width}: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        await tab.close()
      }
    }
    await context.close()
  }
} finally {
  await browser.close()
}

if (!tripPath) console.warn('No hike found on the schedule, so the hike detail page was skipped.')
if (!detail.trail) console.warn('No member trail found, so the trail detail page was skipped.')

if (failures.length) {
  console.error(`\n${failures.length} screenshot(s) failed:`)
  for (const failure of failures) console.error(` - ${failure}`)
  process.exit(1)
}
console.log(`\n${pages.length * VIEWPORTS.length} screenshots written to qa/`)
