import { describe, expect, it } from 'vitest'

import {
  isNavGroup,
  navEntryVisible,
  navSubmenu,
  NAV_LINKS,
  PUBLIC_NAV,
  type NavEntry,
  type NavGroup,
} from './navigation'
import { groupSiteFields, SITE_FIELDS } from './site-content'

/**
 * The Customize site page groups its menu toggles into sections. The whole
 * point is that those sections read in the same order as the sidebar, so the
 * order is pinned here rather than left to whoever edits SITE_FIELDS next.
 */
const sidebarOrder = [
  'Home',
  'Trails',
  'Schedule',
  'Hikers',
  'Logbook',
  'Trailblazers',
  'Social media',
  'Photo Gallery',
  "Hikers' Achievements",
  'News & Updates',
  'Hiking Levels',
  'Leadership',
  'Safety Center',
  'Entertainment',
  'Gear & Equipment',
  'Reviews',
  'About',
]

const navigation = SITE_FIELDS.filter((field) => field.group === 'navigation')

describe('menu toggles in Customize site', () => {
  it('groups into the sidebar sections, in sidebar order', () => {
    const blocks = groupSiteFields(navigation)
    expect(blocks.map((block) => block.title)).toEqual(['Home', 'Hikes & people', 'Resources', 'Club'])
  })

  it('lists every menu item in the order the sidebar shows them', () => {
    const labels = groupSiteFields(navigation)
      .flatMap((block) => block.items)
      .filter((field) => field.type === 'toggle')
      .map((field) => field.label)
    expect(labels).toEqual(sidebarOrder)
  })

  it('keeps the About menu label with the About toggle', () => {
    const club = groupSiteFields(navigation).find((block) => block.title === 'Club')
    expect(club?.items.map((field) => field.key)).toEqual(['showReviews', 'showAbout', 'aboutMenuLabel'])
  })

  it('never drops a field while grouping', () => {
    const grouped = groupSiteFields(navigation).flatMap((block) => block.items)
    expect(grouped).toHaveLength(navigation.length)
    expect(new Set(grouped.map((field) => field.key)).size).toBe(navigation.length)
  })

  it('leaves groups without sections as one untitled block', () => {
    const identity = SITE_FIELDS.filter((field) => field.group === 'identity')
    const blocks = groupSiteFields(identity)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.title).toBeNull()
    expect(blocks[0]?.items).toHaveLength(identity.length)
  })

  it('has a sidebar list that covers every toggle', () => {
    // The sidebar and its Customize site preview both draw NAV_LINKS, so every
    // menu toggle must hide an entry, top level or nested.
    const toggleKeys = navigation.filter((field) => field.type === 'toggle').map((field) => field.key)
    const navKeys = NAV_LINKS.flatMap((entry) =>
      isNavGroup(entry) ? entry.submenu.map((item) => item.key) : [entry.key],
    ).filter(Boolean) as string[]
    expect([...new Set(navKeys.filter((key) => toggleKeys.includes(key)))].sort()).toEqual([...toggleKeys].sort())
    expect(NAV_LINKS[0]).toMatchObject({ to: '/', key: 'showHome' })
  })

  it('nests the reading pages under a heading, not a link to nowhere', () => {
    const group = NAV_LINKS.find(
      (entry): entry is NavGroup => isNavGroup(entry) && entry.label === 'All About Hiking',
    )
    expect(group?.submenu.map((item) => item.to)).toEqual(['/news', '/levels', '/safety', '/entertainment', '/gear'])
    // The heading is not a destination, so every page it lists is a link here.
    const linked = new Set(NAV_LINKS.flatMap((entry) => (isNavGroup(entry) ? [] : [entry.to])))
    for (const item of group?.submenu ?? []) expect(linked.has(item.to)).toBe(false)
  })

  it('hides a link only when its toggle is off', () => {
    const trails = NAV_LINKS.find((entry) => !isNavGroup(entry) && entry.key === 'showTrails')!
    const home = NAV_LINKS[0]!
    expect(navEntryVisible(trails, {})).toBe(true)
    expect(navEntryVisible(trails, { showTrails: '1' })).toBe(true)
    expect(navEntryVisible(trails, { showTrails: '0' })).toBe(false)
    expect(navEntryVisible(home, { showTrails: '0' })).toBe(true)
    expect(navEntryVisible(home, { showHome: '0' })).toBe(false)
    expect(navEntryVisible(home, { showHome: '1' })).toBe(true)
  })

  it('hides a group only when all of its pages are hidden', () => {
    const group = NAV_LINKS.find(
      (entry): entry is NavGroup => isNavGroup(entry) && entry.label === 'All About Hiking',
    )!
    expect(navEntryVisible(group, {})).toBe(true)
    // Every page in the group has a toggle, so the heading can go with them.
    expect(group.submenu.every((item) => item.key)).toBe(true)
    const allOff = Object.fromEntries(group.submenu.map((item) => [item.key as string, '0']))
    expect(navEntryVisible(group, allOff)).toBe(false)
    expect(navEntryVisible(group, { ...allOff, showNews: '1' })).toBe(true)
  })

  it('future-dated hidden feature hides a nav entry, and past-dated reactivates it', () => {
    // Use a top-level nav entry with a toggle key (Gallery)
    const entry = NAV_LINKS.find((e) => !isNavGroup(e) && e.key === 'showGallery')!
    const future = new Date(Date.now() + 60_000).toISOString()
    const past = new Date(Date.now() - 60_000).toISOString()

    // Content with a future-dated hidden feature: the nav entry is hidden
    const futureContent = {
      hiddenFeatures: JSON.stringify({ showGallery: { reason: 'Under development', until: future } }),
    }
    expect(navEntryVisible(entry, futureContent)).toBe(false)

    // Content with a past-dated hidden feature: the nav entry is reactivated
    const pastContent = {
      hiddenFeatures: JSON.stringify({ showGallery: { reason: '', until: past } }),
    }
    expect(navEntryVisible(entry, pastContent)).toBe(true)
  })
})

describe('the public header menu', () => {
  it('is the member pages minus the ones that need a session', () => {
    const tos = PUBLIC_NAV.flatMap((entry) => (isNavGroup(entry) ? entry.submenu.map((item) => item.to) : [entry.to]))
    expect(tos).toEqual([
      '/schedule',
      '/hikers',
      '/social',
      '/gallery',
      '/achievements',
      '/news',
      '/levels',
      '/safety',
      '/entertainment',
      '/gear',
      '/leadership',
      '/reviews',
      '/about',
    ])
    for (const memberOnly of ['/', '/hikes', '/logbook', '/trailblazers']) expect(tos).not.toContain(memberOnly)
  })

  it('carries the same toggle key as the sidebar for every page', () => {
    const page = (entries: NavEntry[], to: string) =>
      entries.flatMap((entry) => (isNavGroup(entry) ? entry.submenu : [entry])).find((item) => item.to === to)!
    for (const to of ['/news', '/levels', '/safety', '/entertainment', '/gear']) {
      expect(page(PUBLIC_NAV, to).key).toBe(page(NAV_LINKS, to).key)
    }
    // A page the admin hid is hidden for a visitor too.
    expect(navEntryVisible(page(PUBLIC_NAV, '/safety'), { showSafety: '0' })).toBe(false)
    expect(navEntryVisible(page(PUBLIC_NAV, '/entertainment'), { showEntertainment: '0' })).toBe(false)
    expect(navEntryVisible(page(PUBLIC_NAV, '/schedule'), { showSchedule: '0' })).toBe(false)
    expect(navEntryVisible(page(PUBLIC_NAV, '/safety'), { showSafety: '1' })).toBe(true)
  })

  it('drops the All About Hiking heading when all five of its pages are off', () => {
    const group = PUBLIC_NAV.find(
      (entry): entry is NavGroup => isNavGroup(entry) && entry.label === 'All About Hiking',
    )!
    expect(group.submenu.map((item) => item.to)).toEqual(['/news', '/levels', '/safety', '/entertainment', '/gear'])
    const allOff = Object.fromEntries(group.submenu.map((item) => [item.key as string, '0']))
    expect(navSubmenu(group, allOff)).toEqual([])
    expect(navEntryVisible(group, allOff)).toBe(false)
    expect(navEntryVisible(group, { ...allOff, showGear: '1' })).toBe(true)
  })
})
