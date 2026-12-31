import { describe, expect, it } from 'vitest'

import { DEFAULT_SITE_CONTENT } from '../../shared/site-content'
import { themeOverrideCss } from './theme'

const alpine = { ...DEFAULT_SITE_CONTENT }

describe('theme overrides', () => {
  it('applies nothing when the saved colours are the shipped Alpine values', () => {
    // The Alpine tokens must stay in charge, including their dark-mode variants.
    expect(DEFAULT_SITE_CONTENT.themeAccent).toBe('#15803d')
    expect(DEFAULT_SITE_CONTENT.themeHeader).toBe('#166534')
    expect(DEFAULT_SITE_CONTENT.themeCta).toBe('#da6f4d')
    expect(DEFAULT_SITE_CONTENT.themeSuccess).toBe('#256b58')
    expect(DEFAULT_SITE_CONTENT.themeWarning).toBe('#b4551f')
    expect(DEFAULT_SITE_CONTENT.themeDanger).toBe('#a83a2a')
    expect(DEFAULT_SITE_CONTENT.themeSecondary).toBe('#ffffff')
    expect(DEFAULT_SITE_CONTENT.themeText).toBe('#313432')
    expect(DEFAULT_SITE_CONTENT.themeSurface).toBe('#e3eaea')
    expect(themeOverrideCss(alpine)).toBe('')
  })

  it('treats the Alpine values as no override even when they differ in case', () => {
    expect(themeOverrideCss({ ...alpine, themeAccent: '#15803D', themeHeader: '#166534' })).toBe('')
  })

  it('overrides both themes with a distinct dark value for a custom palette', () => {
    const css = themeOverrideCss({ ...alpine, themeAccent: '#0284c7', themeHeader: '#075985' })
    expect(css).toContain(':root:not(.dark)')
    expect(css).toContain('.dark')
    expect(css).toContain('--color-accent:#0284c7')
    expect(css).toContain('--color-pine:#075985')
    // Dark mode lifts the saved hue rather than reusing the light value.
    expect(css).toContain('color-mix(in srgb, #0284c7 62%, white)')
    expect(css).toContain('color-mix(in srgb, #075985 80%, white)')
  })

  it('overrides only the header when only the header is custom', () => {
    const css = themeOverrideCss({ ...alpine, themeHeader: '#14532d' })
    expect(css).toContain('--color-pine:#14532d')
    expect(css).not.toContain('--color-accent')
  })

  it('changes only Danger when Danger alone differs from the defaults', () => {
    const css = themeOverrideCss({ ...alpine, themeDanger: '#b91c1c' })
    expect(css).toContain('--color-danger:#b91c1c')
    expect(css).toContain('--color-danger-soft:color-mix(in srgb, #b91c1c 14%, var(--color-surface))')
    expect(css).toContain('color-mix(in srgb, #b91c1c 62%, white)')
    // The built-in accent, header and other status tokens must not be written.
    expect(css).not.toContain('--color-accent')
    expect(css).not.toContain('--color-info')
    expect(css).not.toContain('--color-sand')
    expect(css).not.toContain('--color-pine')
    expect(css).not.toContain('--color-cta')
    expect(css).not.toContain('--color-success')
    expect(css).not.toContain('--color-warning')
    expect(css).not.toContain('--color-secondary')
    expect(css).not.toContain('--color-fg:')
    expect(css).not.toContain('--color-surface-2')
  })

  it('changes only secondary actions when that colour alone differs', () => {
    const css = themeOverrideCss({ ...alpine, themeSecondary: '#1e293b' })
    expect(css).toContain('--color-secondary:#1e293b')
    expect(css).toContain('--color-secondary:color-mix(in srgb, #1e293b 22%, #071f2b)')
    expect(css).not.toContain('--color-accent')
    expect(css).not.toContain('--color-pine')
    expect(css).not.toContain('--color-danger')
    expect(css).not.toContain('--color-fg:')
    expect(css).not.toContain('--color-surface-2')
  })

  it('changes only general text when that colour alone differs', () => {
    const css = themeOverrideCss({ ...alpine, themeText: '#1e293b' })
    expect(css).toContain('--color-fg:#1e293b')
    expect(css).toContain('color-mix(in srgb, #1e293b 20%, white)')
    expect(css).not.toContain('--color-accent')
    expect(css).not.toContain('--color-pine')
    expect(css).not.toContain('--color-secondary')
    expect(css).not.toContain('--color-surface-2')
  })

  it('changes only supporting surfaces when that colour alone differs', () => {
    const css = themeOverrideCss({ ...alpine, themeSurface: '#dbeafe' })
    expect(css).toContain('--color-surface-2:#dbeafe')
    expect(css).toContain('--color-raised:color-mix(in srgb, #dbeafe 82%, var(--color-fg))')
    expect(css).toContain('--color-surface-2:color-mix(in srgb, #dbeafe 22%, #071f2b)')
    expect(css).toContain('--color-raised:color-mix(in srgb, #dbeafe 28%, #071f2b)')
    expect(css).not.toContain('--color-accent')
    expect(css).not.toContain('--color-pine')
    expect(css).not.toContain('--color-secondary')
    expect(css).not.toContain('--color-fg:')
  })

  it('overrides cta, success, warning and danger vars when customised', () => {
    const css = themeOverrideCss({ ...alpine, themeCta: '#ff0000', themeSuccess: '#00ff00', themeWarning: '#ffff00', themeDanger: '#0000ff' })
    expect(css).toContain('--color-cta:#ff0000')
    expect(css).toContain('--color-success:#00ff00')
    expect(css).toContain('--color-warning:#ffff00')
    expect(css).toContain('--color-danger:#0000ff')
    expect(css).toContain('.dark')
  })

  it('falls back to Alpine for an invalid hex rather than emitting broken CSS', () => {
    expect(themeOverrideCss({ ...alpine, themeAccent: 'blue' })).toBe('')
  })

  it('still changes only another colour when one hex is invalid', () => {
    const css = themeOverrideCss({ ...alpine, themeAccent: 'blue', themeDanger: '#b91c1c' })
    expect(css).toContain('--color-danger:#b91c1c')
    expect(css).not.toContain('--color-accent')
  })
})
