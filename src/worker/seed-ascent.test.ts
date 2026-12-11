import { describe, expect, it } from 'vitest'

import { estimateAscentForImportedWalk } from './seed'

/**
 * Imported AllEvents walks arrive with no ascent, so their trail pages showed a
 * dash. The estimate is deliberately modest and bounded; these tests pin the
 * bounds and the per-kilometre rule so a later tweak is a visible decision.
 */
describe('ascent estimate for imported walks', () => {
  it('uses about 10 m of climbing per kilometre', () => {
    expect(estimateAscentForImportedWalk(5)).toBe(50)
    expect(estimateAscentForImportedWalk(9)).toBe(90)
    expect(estimateAscentForImportedWalk(7.5)).toBe(75)
  })

  it('never drops below 20 m, so a short city walk still reads as a walk', () => {
    expect(estimateAscentForImportedWalk(0.5)).toBe(20)
    expect(estimateAscentForImportedWalk(1)).toBe(20)
    expect(estimateAscentForImportedWalk(2)).toBe(20)
  })

  it('caps at 120 m so a walk is never dressed up as a mountain', () => {
    expect(estimateAscentForImportedWalk(30)).toBe(120)
    expect(estimateAscentForImportedWalk(130)).toBe(120)
  })

  it('rounds to a tidy five metres', () => {
    for (const distance of [3, 4.2, 6.7, 8.1, 11]) {
      expect(estimateAscentForImportedWalk(distance) % 5).toBe(0)
    }
  })

  it('grows with distance', () => {
    const values = [3, 5, 8, 10].map(estimateAscentForImportedWalk)
    expect([...values].sort((a, b) => a - b)).toEqual(values)
  })
})
