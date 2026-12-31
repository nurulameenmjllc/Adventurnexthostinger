import { DEFAULT_SITE_CONTENT, type SiteContent } from '../../shared/site-content'

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

function colour(value: string | undefined, fallback: string) {
  const hex = (value ?? '').trim()
  return HEX.test(hex) ? hex : fallback
}

const STYLE_ID = 'site-theme-overrides'

const DWARF_ACCENT = '62%'
const DWARF_HEADER = '80%'
const DWARF_CTA = '62%'
const DWARF_SUCCESS = '62%'
const DWARF_WARNING = '62%'
const DWARF_DANGER = '62%'
// Text and secondary actions are usually chosen as light-mode colours (dark
// text on a pale secondary button). In dark mode they keep their hue but move
// to the right end of the scale: light text, and a surface mixed with the dark
// background so secondary buttons stay dark under light text.
const DARK_TEXT_MIX = '20%'
// Supporting surfaces keep their hue in dark mode by mixing with the dark background.
const DARK_SURFACE_BASE = '#071f2b'

/**
 * Admin colours are an override of the built-in palette, not a replacement for
 * the theme system. Three rules follow from that:
 *
 * 1. Saving the shipped Alpine values is not an override at all — it must apply
 *    nothing, so the design tokens (including their tuned dark-mode variants,
 *    which are brighter than the light values) stay in charge.
 * 2. Each colour is compared with its own default separately. Only the colours
 *    the admin actually changed are written, so changing Danger alone leaves
 *    the built-in accent, header and other tokens in place.
 * 3. A changed colour overrides both themes, with the dark value derived by
 *    lifting the chosen hue towards white. Inline `:root` variables would
 *    otherwise pin a light-mode colour onto near-black surfaces, and the saved
 *    colour would look broken rather than custom.
 *
 * The rules go in a stylesheet, not inline styles: an inline declaration on
 * `:root` beats the `.dark` block, which is exactly how the old blue palette
 * kept winning after the redesign shipped.
 */
export function themeOverrideCss(content: SiteContent): string {
  const accent = colour(content.themeAccent, DEFAULT_SITE_CONTENT.themeAccent)
  const header = colour(content.themeHeader, DEFAULT_SITE_CONTENT.themeHeader)
  const cta = colour(content.themeCta, DEFAULT_SITE_CONTENT.themeCta)
  const success = colour(content.themeSuccess, DEFAULT_SITE_CONTENT.themeSuccess)
  const warning = colour(content.themeWarning, DEFAULT_SITE_CONTENT.themeWarning)
  const danger = colour(content.themeDanger, DEFAULT_SITE_CONTENT.themeDanger)
  const secondary = colour(content.themeSecondary, DEFAULT_SITE_CONTENT.themeSecondary)
  const text = colour(content.themeText, DEFAULT_SITE_CONTENT.themeText)
  const surface = colour(content.themeSurface, DEFAULT_SITE_CONTENT.themeSurface)

  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const accentChanged = !same(accent, DEFAULT_SITE_CONTENT.themeAccent)
  const headerChanged = !same(header, DEFAULT_SITE_CONTENT.themeHeader)
  const ctaChanged = !same(cta, DEFAULT_SITE_CONTENT.themeCta)
  const successChanged = !same(success, DEFAULT_SITE_CONTENT.themeSuccess)
  const warningChanged = !same(warning, DEFAULT_SITE_CONTENT.themeWarning)
  const dangerChanged = !same(danger, DEFAULT_SITE_CONTENT.themeDanger)
  const secondaryChanged = !same(secondary, DEFAULT_SITE_CONTENT.themeSecondary)
  const textChanged = !same(text, DEFAULT_SITE_CONTENT.themeText)
  const surfaceChanged = !same(surface, DEFAULT_SITE_CONTENT.themeSurface)
  if (
    !accentChanged &&
    !headerChanged &&
    !ctaChanged &&
    !successChanged &&
    !warningChanged &&
    !dangerChanged &&
    !secondaryChanged &&
    !textChanged &&
    !surfaceChanged
  )
    return ''

  const light: string[] = []
  const dark: string[] = []

  if (accentChanged) {
    const lightTint = `color-mix(in srgb, ${accent} 14%, var(--color-surface))`
    const darkAccent = `color-mix(in srgb, ${accent} ${DWARF_ACCENT}, white)`
    const darkTint = `color-mix(in srgb, ${accent} 22%, var(--color-surface))`
    light.push(`--color-accent:${accent}`, `--color-info:${accent}`, `--color-accent-soft:${lightTint}`, `--color-info-soft:${lightTint}`, `--color-sand:${lightTint}`)
    dark.push(`--color-accent:${darkAccent}`, `--color-info:${darkAccent}`, `--color-accent-soft:${darkTint}`, `--color-info-soft:${darkTint}`, `--color-sand:${darkTint}`)
  }
  if (headerChanged) {
    const darkHeader = `color-mix(in srgb, ${header} ${DWARF_HEADER}, white)`
    light.push(`--color-pine:${header}`, `--color-pine-2:color-mix(in srgb, ${header} 88%, var(--color-surface))`)
    dark.push(`--color-pine:${darkHeader}`, `--color-pine-2:color-mix(in srgb, ${darkHeader} 88%, var(--color-surface))`)
  }
  if (ctaChanged) {
    const darkCta = `color-mix(in srgb, ${cta} ${DWARF_CTA}, white)`
    light.push(`--color-cta:${cta}`, `--color-cta-2:color-mix(in srgb, ${cta} 88%, var(--color-surface))`)
    dark.push(`--color-cta:${darkCta}`, `--color-cta-2:color-mix(in srgb, ${darkCta} 88%, var(--color-surface))`)
  }
  if (successChanged) {
    const darkSuccess = `color-mix(in srgb, ${success} ${DWARF_SUCCESS}, white)`
    light.push(`--color-success:${success}`, `--color-success-soft:color-mix(in srgb, ${success} 14%, var(--color-surface))`)
    dark.push(`--color-success:${darkSuccess}`, `--color-success-soft:color-mix(in srgb, ${darkSuccess} 14%, var(--color-surface))`)
  }
  if (warningChanged) {
    const darkWarning = `color-mix(in srgb, ${warning} ${DWARF_WARNING}, white)`
    light.push(`--color-warning:${warning}`, `--color-warning-soft:color-mix(in srgb, ${warning} 14%, var(--color-surface))`)
    dark.push(`--color-warning:${darkWarning}`, `--color-warning-soft:color-mix(in srgb, ${darkWarning} 14%, var(--color-surface))`)
  }
  if (dangerChanged) {
    const darkDanger = `color-mix(in srgb, ${danger} ${DWARF_DANGER}, white)`
    light.push(`--color-danger:${danger}`, `--color-danger-soft:color-mix(in srgb, ${danger} 14%, var(--color-surface))`)
    dark.push(`--color-danger:${darkDanger}`, `--color-danger-soft:color-mix(in srgb, ${darkDanger} 14%, var(--color-surface))`)
  }
  if (secondaryChanged) {
    const darkSecondary = `color-mix(in srgb, ${secondary} 22%, ${DARK_SURFACE_BASE})`
    light.push(`--color-secondary:${secondary}`, `--color-secondary-2:color-mix(in srgb, ${secondary} 88%, var(--color-fg))`)
    dark.push(`--color-secondary:${darkSecondary}`, `--color-secondary-2:color-mix(in srgb, ${darkSecondary} 88%, var(--color-fg))`)
  }
  if (textChanged) {
    const darkText = `color-mix(in srgb, ${text} ${DARK_TEXT_MIX}, white)`
    light.push(`--color-fg:${text}`)
    dark.push(`--color-fg:${darkText}`)
  }
  if (surfaceChanged) {
    light.push(`--color-surface-2:${surface}`, `--color-raised:color-mix(in srgb, ${surface} 82%, var(--color-fg))`)
    dark.push(
      `--color-surface-2:color-mix(in srgb, ${surface} 22%, ${DARK_SURFACE_BASE})`,
      `--color-raised:color-mix(in srgb, ${surface} 28%, ${DARK_SURFACE_BASE})`,
    )
  }

  return `:root:not(.dark){${light.join(';')}}.dark{${dark.join(';')}}`
}

/** Applies (or clears) the override stylesheet. Safe to call on every render. */
export function applyTheme(content: SiteContent) {
  const css = themeOverrideCss(content)
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!el) {
    el = document.createElement('style')
    el.id = STYLE_ID
    document.head.appendChild(el)
  }
  if (el.textContent !== css) el.textContent = css
}
