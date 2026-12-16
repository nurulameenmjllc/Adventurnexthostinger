/**
 * Small browser-side preferences. They describe this visitor's own device, so
 * they live in localStorage rather than on the hiker record: a stranger who has
 * never signed in can still be remembered, and signing out does not undo them.
 *
 * Every access is guarded — Safari private mode and some locked-down browsers
 * throw on storage reads and writes, and a preference is never worth an error.
 */

const WIKILOC_MAP_KEY = 'adventur-next:show-wikiloc-map'
const THEME_KEY = 'adventur-next:theme'

export type ThemeChoice = 'light' | 'dark'

/** The visitor's theme, falling back to what the device asks for. */
export function themeChoice(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // Storage disabled: fall through to the device preference.
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

/** Puts the theme on the document, where the CSS tokens switch. */
export function applyTheme(theme: ThemeChoice): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#071f2b' : '#eef2f2')
}

/** Remembers the visitor's theme for every page and this device. */
export function rememberTheme(theme: ThemeChoice): void {
  applyTheme(theme)
  try {
    window.localStorage.setItem(THEME_KEY, theme)
  } catch {
    // Storage disabled: the choice still applies to this page, just not later.
  }
}

/**
 * Whether the Wikiloc map opens straight away. A trail with a recording shows
 * its map on the first visit; only a visitor who closed it gets the compact
 * panel instead, and that choice sticks for later trails.
 */
export function openWikilocMapByDefault(): boolean {
  try {
    return window.localStorage.getItem(WIKILOC_MAP_KEY) !== 'panel'
  } catch {
    return true
  }
}

/** Remembers the visitor's choice for every trail page after this one. */
export function rememberWikilocMap(show: boolean): void {
  try {
    window.localStorage.setItem(WIKILOC_MAP_KEY, show ? 'show' : 'panel')
  } catch {
    // Storage disabled: the choice still applies to this page, just not later.
  }
}
