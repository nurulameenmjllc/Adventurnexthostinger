import { isFeatureHidden } from './site-content'

/**
 * The sidebar, in the order it is drawn. Shared so the Customize site preview
 * and the real sidebar can never disagree about order, labels or which toggle
 * hides which page.
 */
export interface SubNavLink {
  to: string
  label: string
  /** Site-content toggle that hides this page; a page without one always shows. */
  key?: string
}

export interface NavLink {
  to: string
  label: string
  /** Site-content toggle that hides this link; a link without one always shows. */
  key?: string
  end?: boolean
  /** Site-content field that can rename the label, falling back to `label`. */
  labelKey?: string
}

/**
 * A heading with pages nested under it. It is a label, not a destination: there
 * is nothing at `/about-hiking`, and a parent link that only exists to be opened
 * would be a route nobody asked for.
 */
export interface NavGroup {
  label: string
  submenu: SubNavLink[]
}

export type NavEntry = NavLink | NavGroup

export const isNavGroup = (entry: NavEntry): entry is NavGroup => 'submenu' in entry

/** A toggle hides a page for good; a scheduled hidden feature hides it until its date. */
const shown = (key: string | undefined, content: Record<string, string>) =>
  !key || (content[key] !== '0' && !isFeatureHidden(key, content))

/** The pages of a group the current toggles leave visible. */
export function navSubmenu(group: NavGroup, content: Record<string, string>): SubNavLink[] {
  return group.submenu.filter((item) => shown(item.key, content))
}

/** A page is drawn while its own toggle is on; a group while it still has one. */
export function navEntryVisible(entry: NavEntry, content: Record<string, string>): boolean {
  return isNavGroup(entry) ? navSubmenu(entry, content).length > 0 : shown(entry.key, content)
}

export const NAV_LINKS: NavEntry[] = [
  { to: '/', label: 'Home', key: 'showHome', end: true },
  { to: '/hikes', label: 'Trails', key: 'showTrails' },
  { to: '/schedule', label: 'Schedule', key: 'showSchedule' },
  { to: '/hikers', label: 'Hikers', key: 'showHikers' },
  { to: '/logbook', label: 'Logbook', key: 'showLogbook' },
  { to: '/trailblazers', label: 'Trailblazers', key: 'showTrailblazers' },
  { to: '/social', label: 'Social media', key: 'showSocial' },
  { to: '/gallery', label: 'Photo Gallery', key: 'showGallery' },
  { to: '/achievements', label: "Hikers' Achievements", key: 'showAchievements' },
  {
    label: 'All About Hiking',
    submenu: [
      { to: '/news', label: 'News & Updates', key: 'showNews' },
      { to: '/levels', label: 'Hiking Levels', key: 'showLevels' },
      { to: '/safety', label: 'Safety Center', key: 'showSafety' },
      { to: '/entertainment', label: 'Entertainment', key: 'showEntertainment' },
      { to: '/gear', label: 'Gear & Equipment', key: 'showGear' },
    ],
  },
  { to: '/leadership', label: 'Leadership', key: 'showLeadership' },
  { to: '/reviews', label: 'Reviews', key: 'showReviews' },
  { to: '/about', label: 'About', key: 'showAbout', labelKey: 'aboutMenuLabel' },
]

/**
 * The reading pages a visitor can reach without an account. Everything else in
 * NAV_LINKS is member-only, so the public header never lists it.
 */
const PUBLIC_PAGES = new Set([
  '/schedule',
  '/hikers',
  '/gallery',
  '/achievements',
  '/social',
  '/news',
  '/levels',
  '/safety',
  '/entertainment',
  '/gear',
  '/leadership',
  '/reviews',
  '/about',
])

/**
 * The public header's copy of NAV_LINKS: same entries, same order, same toggle
 * keys, only the page set differs. Derived rather than restated so the header
 * cannot disagree with the sidebar about what an admin has hidden.
 */
export const PUBLIC_NAV: NavEntry[] = NAV_LINKS.flatMap((entry): NavEntry[] =>
  isNavGroup(entry)
    ? [{ label: entry.label, submenu: entry.submenu.filter((item) => PUBLIC_PAGES.has(item.to)) }]
    : PUBLIC_PAGES.has(entry.to)
      ? [entry]
      : [],
)
