import { describe, expect, it } from 'vitest'

import { canonicalCountry, COUNTRIES } from './community'

describe('canonicalCountry', () => {
  it('maps the country the list used to call Congo to the entry that replaced it', () => {
    expect(canonicalCountry('Congo')).toBe('Republic of the Congo')
    expect(canonicalCountry('  congo ')).toBe('Republic of the Congo')
    // Both successors of the old name are listed, so the mapped value is pickable.
    expect(COUNTRIES).toContain('Republic of the Congo')
  })

  it('leaves the DR Congo entry alone', () => {
    expect(canonicalCountry('DR Congo')).toBe('DR Congo')
  })

  it('keeps any other saved value exactly as it was written', () => {
    expect(canonicalCountry('Kurdistan')).toBe('Kurdistan')
    expect(canonicalCountry(' United Arab Emirates ')).toBe('United Arab Emirates')
    expect(canonicalCountry('')).toBe('')
  })
})
