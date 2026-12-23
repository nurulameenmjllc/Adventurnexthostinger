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
  /** Drawn as the flagship entry: distinct gold styling, still one sidebar row. */
  featured?: boolean
  /** Only show this entry to admin users. */
  adminOnly?: boolean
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

/** A toggle hides a page for good; a scheduled hidden feature hides it until its date.
 *  Master admins still see unpublished pages (toggle value '0'). */
const shown = (key: string | undefined, content: Record<string, string>, isMasterAdmin = false) =>
  !key || ((isMasterAdmin || content[key] !== '0') && !isFeatureHidden(key, content))

/** The pages of a group the current toggles leave visible. */
export function navSubmenu(group: NavGroup, content: Record<string, string>, isMasterAdmin = false): SubNavLink[] {
  return group.submenu.filter((item) => shown(item.key, content, isMasterAdmin))
}

/** A page is drawn while its own toggle is on; a group while it still has one.
 *  Master admins still see unpublished pages. */
export function navEntryVisible(entry: NavEntry, content: Record<string, string>, isMasterAdmin = false): boolean {
  return isNavGroup(entry) ? navSubmenu(entry, content, isMasterAdmin).length > 0 : shown(entry.key, content, isMasterAdmin)
}


/** Whether a page is currently unpublished (toggle set to '0'). */
export function isPageUnpublished(key: string | undefined, content: Record<string, string>): boolean {
  return Boolean(key) && content[key as string] === '0'
}

export const NAV_LINKS: NavEntry[] = [
  { to: '/', label: 'Home', key: 'showHome', end: true },
  { to: '/hikes', label: 'Trails', key: 'showTrails' },
  { to: '/schedule', label: 'Schedule', key: 'showSchedule' },
  { to: '/leader', label: 'Hike Leader Dashboard', key: 'showLeaderDashboard' },
  { to: '/hikers', label: 'Hikers', key: 'showHikers' },
  { to: '/carpool', label: 'Carpool', key: 'showCarpool' },
  { to: '/trailblazers', label: 'Trailblazers', key: 'showTrailblazers' },
  { to: '/social', label: 'Social media', key: 'showSocial' },
  { to: '/gallery', label: 'Photo Gallery', key: 'showGallery' },
  { to: '/achievements', label: 'Adventure Stories', key: 'showAchievements' },
  { to: '/photo-of-month', label: 'Photo of the Month', key: 'showPhotoOfMonth' },
  { to: '/rambler', label: 'RAMBLER', key: 'showRambler', featured: true },
  { to: '/hall-of-fame', label: 'Hall of Fame', key: 'showHallOfFame', featured: true },
  { to: '/leave-no-trace', label: 'Leave No Trace', key: 'showLeaveNoTrace', featured: true },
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
