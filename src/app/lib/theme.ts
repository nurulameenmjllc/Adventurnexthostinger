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

/**
 * Admin colours are an override of the built-in palette, not a replacement for
 * the theme system. Two rules follow from that:
 *
 * 1. Saving the shipped Alpine values is not an override at all — it must apply
 *    nothing, so the design tokens (including their tuned dark-mode variants,
 *    which are brighter than the light values) stay in charge.
 * 2. Any other saved colour overrides both themes, with the dark value derived
 *    by lifting the chosen hue towards white. Inline `:root` variables would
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

  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const allDefault =
    same(accent, DEFAULT_SITE_CONTENT.themeAccent) &&
    same(header, DEFAULT_SITE_CONTENT.themeHeader) &&
    same(cta, DEFAULT_SITE_CONTENT.themeCta) &&
    same(success, DEFAULT_SITE_CONTENT.themeSuccess) &&
    same(warning, DEFAULT_SITE_CONTENT.themeWarning) &&
    same(danger, DEFAULT_SITE_CONTENT.themeDanger)
  if (allDefault) return ''

  const vars = (a: string, h: string, c: string, s: string, w: string, d: string, tint: string) =>
    [
      `--color-accent:${a}`,
      `--color-info:${a}`,
      `--color-accent-soft:${tint}`,
      `--color-info-soft:${tint}`,
      `--color-sand:${tint}`,
      `--color-pine:${h}`,
      `--color-pine-2:color-mix(in srgb, ${h} 88%, var(--color-surface))`,
      `--color-cta:${c}`,
      `--color-cta-2:color-mix(in srgb, ${c} 88%, var(--color-surface))`,
      `--color-success:${s}`,
      `--color-success-soft:color-mix(in srgb, ${s} 14%, var(--color-surface))`,
      `--color-warning:${w}`,
      `--color-warning-soft:color-mix(in srgb, ${w} 14%, var(--color-surface))`,
      `--color-danger:${d}`,
      `--color-danger-soft:color-mix(in srgb, ${d} 14%, var(--color-surface))`,
    ].join(';')

  const lightTint = `color-mix(in srgb, ${accent} 14%, var(--color-surface))`
  const darkAccent = `color-mix(in srgb, ${accent} ${DWARF_ACCENT}, white)`
  const darkHeader = `color-mix(in srgb, ${header} ${DWARF_HEADER}, white)`
  const darkTint = `color-mix(in srgb, ${accent} 22%, var(--color-surface))`
  const darkCta = `color-mix(in srgb, ${cta} ${DWARF_CTA}, white)`
  const darkSuccess = `color-mix(in srgb, ${success} ${DWARF_SUCCESS}, white)`
  const darkWarning = `color-mix(in srgb, ${warning} ${DWARF_WARNING}, white)`
  const darkDanger = `color-mix(in srgb, ${danger} ${DWARF_DANGER}, white)`

  const light = vars(accent, header, cta, success, warning, danger, lightTint)
  const dark = vars(darkAccent, darkHeader, darkCta, darkSuccess, darkWarning, darkDanger, darkTint)

  return `:root:not(.dark){${light}}.dark{${dark}}`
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