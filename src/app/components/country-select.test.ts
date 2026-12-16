import { describe, expect, it } from 'vitest'

import { isUnlistedCountry } from './country-select'

describe('isUnlistedCountry', () => {
  it('does not treat the country the list used to call Congo as unknown', () => {
    // It has a listed entry (Republic of the Congo), so the picker selects that
    // instead of adding a 'not in the list' option for the old name.
    expect(isUnlistedCountry('Congo')).toBe(false)
    expect(isUnlistedCountry('congo')).toBe(false)
    expect(isUnlistedCountry('DR Congo')).toBe(false)
  })

  it('still marks a value the list genuinely does not have', () => {
    expect(isUnlistedCountry('Kurdistan')).toBe(true)
    expect(isUnlistedCountry(' Atlantis ')).toBe(true)
  })

  it('leaves the empty placeholder alone', () => {
    expect(isUnlistedCountry('')).toBe(false)
    expect(isUnlistedCountry('   ')).toBe(false)
  })
})
