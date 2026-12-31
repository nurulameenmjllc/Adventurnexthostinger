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

  it('keeps the saved colour when only one of the two is custom', () => {
    const css = themeOverrideCss({ ...alpine, themeHeader: '#14532d' })
    expect(css).toContain('--color-accent:#15803d')
    expect(css).toContain('--color-pine:#14532d')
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
})
