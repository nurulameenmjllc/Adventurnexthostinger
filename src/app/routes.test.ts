import { describe, expect, it } from 'vitest'

/**
 * An in-app link to a path the router does not answer dead-ends the visitor on
 * the not-found screen — which is what happened to /signin while the
 * achievements wall and a profile prompt kept sending people there. The route
 * table lives in App.tsx, so this reads it and checks every literal `to=`,
 * `href=`, `navigate()` and shared sidebar target against it.
 */

// The sources as text, so the router's own table can be read without a build.
const appSources = import.meta.glob('./**/*.{ts,tsx}', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>
const navSources = import.meta.glob('../shared/navigation.ts', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>
const NAV_SOURCE = Object.values(navSources)[0]
const APP_SOURCE = appSources['./App.tsx']
if (!APP_SOURCE || !NAV_SOURCE) throw new Error('could not read App.tsx or the shared navigation')

const routes = new Set<string>()

function addRoute(path: string) {
  const full = path.startsWith('/') ? path : `/${path}`
  routes.add(full === '/' ? full : full.replace(/\/+$/, ''))
}

/** The lazy page map: `'/schedule': loaders.schedule,` */
for (const match of APP_SOURCE.matchAll(/^\s*'(\/[^']*)':\s*loaders\./gm)) addRoute(match[1])
/** The detail-page prefixes: `['/hikes/', loaders.trailDetail],` */
for (const match of APP_SOURCE.matchAll(/^\s*\['(\/[^']*)',\s*loaders\./gm)) addRoute(match[1])
/** The `<Route path="...">` entries of the member shell. */
for (const match of APP_SOURCE.matchAll(/<Route\b[^>]*\bpath="([^"]+)"/g)) {
  if (match[1] !== '*') addRoute(match[1].replace(/\/\*$/, ''))
}
/** The account screens the gate answers directly, outside the Route table. */
addRoute('/signin')
addRoute('/reset-password')

/** The only paths a signed-out visitor may open: the two account screens. */
const SIGNIN_BLOCK = APP_SOURCE.slice(APP_SOURCE.indexOf('function Gate()'))
const ACCOUNT_PATHS = new Set([...SIGNIN_BLOCK.matchAll(/location\.pathname === '([^']+)'/g)].map((m) => m[1]))

function answers(path: string): boolean {
  for (const route of routes) {
    if (!route.includes(':')) {
      if (route === path) return true
      continue
    }
    const pattern = route
      .split('/')
      .map((segment) => (segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('/')
    if (new RegExp(`^${pattern}$`).test(path)) return true
  }
  return false
}

function answersPrefix(prefix: string): boolean {
  return [...routes].some((route) => route.startsWith(prefix))
}

/** Whether a literal link target lands on a page; non-app targets are not ours. */
function resolves(raw: string): boolean {
  const value = raw.trim()
  // Only in-app paths: external, anchor and relative targets are not the router's.
  if (!value.startsWith('/') || value.startsWith('//')) return true
  const path = value.split(/[?#]/)[0]
  if (path.startsWith('/api/') || path.startsWith('/auth/')) return true
  // A template still being built, such as `/hikers/${sub}`: its static part has
  // to reach a page even if the record itself may not exist.
  const dynamicAt = path.indexOf('${')
  if (dynamicAt >= 0) return answersPrefix(path.slice(0, dynamicAt))
  return answers(path)
}

const TARGET_PATTERNS = [
  /\b(?:to|href)=(?:"([^"]*)"|\{`([^`]*)`\}|\{'([^']*)'\})/g,
  /\bnavigate\(\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`)/g,
  /\bto:\s*(?:'([^']*)'|"([^"]*)")/g,
]

function targetsIn(source: string): string[] {
  return TARGET_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)]
      .map((match) => match[1] ?? match[2] ?? match[3])
      .filter((target): target is string => typeof target === 'string'),
  )
}

const links = [
  ...Object.entries(appSources)
    .filter(([file]) => !file.includes('.test.'))
    .flatMap(([file, source]) =>
      targetsIn(source).map((target) => ({ target, file: file.replace(/^\.\//, '') })),
    ),
  // The sidebar/menu targets.
  ...targetsIn(NAV_SOURCE).map((target) => ({ target, file: '../shared/navigation.ts' })),
]

describe('internal links', () => {
  it('reads a route table and the links that point at it', () => {
    expect(routes.size).toBeGreaterThan(20)
    expect(links.length).toBeGreaterThan(50)
  })

  it('points every literal link at a page the router answers', () => {
    const dead = links.filter(({ target }) => !resolves(target)).map(({ target, file }) => `${file} → ${target}`)
    expect(dead).toEqual([])
  })

  it('answers /signin, where the achievements and profile prompts send people', () => {
    expect(routes.has('/signin')).toBe(true)
    // Signed out, the gate has to treat it as a page too, or the visitor still
    // gets the not-found screen instead of the sign-in form.
    expect(ACCOUNT_PATHS.has('/signin')).toBe(true)
    expect(ACCOUNT_PATHS.has('/reset-password')).toBe(true)
    expect(resolves('/signin')).toBe(true)
  })
})

/**
 * TripDetail shows the organiser's Junior Hiker supervision panel only from
 * data.juniorSupervision, the top-level field the trip API sends. A nested
 * data.trip.juniorSupervision read would always be empty, so the panel would
 * never appear for the organiser.
 */
describe('junior supervision panel data path', () => {
  const tripDetailSource = appSources['./pages/TripDetail.tsx']

  it('reads the panel data from the top level, not from trip', () => {
    if (!tripDetailSource) throw new Error('could not read TripDetail.tsx')
    expect(tripDetailSource).toContain('{canManageAttendance && data.juniorSupervision && (')
    expect(tripDetailSource).toContain('supervision={(data.juniorSupervision) as TripJuniorSupervision}')
    expect(tripDetailSource).not.toContain('trip.juniorSupervision')
  })

  it('shows the panel even when checklist is null', () => {
    if (!tripDetailSource) throw new Error('could not read TripDetail.tsx')
    // The panel sits in the leader card. The card must open on supervision
    // data alone, or a null checklist hides a present panel.
    expect(tripDetailSource).toContain('{canManageAttendance && (checklist || data.juniorSupervision) && (')
    expect(tripDetailSource).toContain("canPropose={(data.juniorSupervision)?.mode === 'alternative_supervision'}")
  })
})
