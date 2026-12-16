import { describe, expect, it } from 'vitest'

import { mapsHref, mapsLabel } from './maps'

describe('meeting point maps links', () => {
  it('keeps a pasted Google Maps short link as it is', () => {
    expect(mapsHref('https://maps.app.goo.gl/f6fKmTSGyu7HDNRF8')).toBe('https://maps.app.goo.gl/f6fKmTSGyu7HDNRF8')
    expect(mapsLabel('https://maps.app.goo.gl/f6fKmTSGyu7HDNRF8')).toBe('Google Maps link')
  })

  it('opens a typed address as a Google Maps search', () => {
    expect(mapsHref('Lafayette Place car park')).toBe('https://www.google.com/maps/search/?api=1&query=Lafayette%20Place%20car%20park')
    expect(mapsLabel('Lafayette Place car park')).toBe('Lafayette Place car park')
  })

  it('encodes addresses with commas and non-ASCII characters', () => {
    expect(mapsHref('Wadi Shawkha, Ras Al Khaimah, UAE')).toBe(
      'https://www.google.com/maps/search/?api=1&query=Wadi%20Shawkha%2C%20Ras%20Al%20Khaimah%2C%20UAE',
    )
    expect(mapsHref('Jumeirah 2 – City Walk, Dubai')).toContain('query=Jumeirah%202%20%E2%80%93%20City%20Walk')
  })

  it('links any other pasted URL directly', () => {
    expect(mapsHref('https://www.google.com/maps/place/Hatta+Dam')).toBe('https://www.google.com/maps/place/Hatta+Dam')
    expect(mapsLabel('  https://example.com/meet  ')).toBe('Google Maps link')
  })

  it('trims the text it shows and searches for', () => {
    expect(mapsHref('  Hatta Dam  ')).toBe('https://www.google.com/maps/search/?api=1&query=Hatta%20Dam')
    expect(mapsLabel('  Hatta Dam  ')).toBe('Hatta Dam')
  })
})
