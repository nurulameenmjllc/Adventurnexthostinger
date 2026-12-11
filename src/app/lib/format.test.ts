import { describe, expect, it } from 'vitest'

import { km } from './format'

describe('km', () => {
  it('keeps a two-decimal distance as imported', () => {
    expect(km(9.11)).toBe('9.11 km')
  })

  it('trims a trailing zero instead of printing it', () => {
    expect(km(9.1)).toBe('9.1 km')
    expect(km(9.5)).toBe('9.5 km')
  })

  it('shows whole kilometres without a decimal point', () => {
    expect(km(12)).toBe('12 km')
    expect(km(0)).toBe('0 km')
  })

  it('rounds float noise from an import rather than printing it', () => {
    expect(km(9.109999999)).toBe('9.11 km')
    expect(km(12.3449)).toBe('12.34 km')
  })
})
