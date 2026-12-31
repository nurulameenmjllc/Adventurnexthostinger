import { describe, expect, it } from 'vitest'
import { directionsCompatible, locationsCompatible, normalizeLocation } from './carpool-match'

describe('directionsCompatible', () => {
  it('offer both covers any request direction', () => {
    expect(directionsCompatible('both', 'going')).toBe(true)
    expect(directionsCompatible('both', 'return')).toBe(true)
    expect(directionsCompatible('both', 'both')).toBe(true)
  })
  it('both-direction request only matches both-direction offer', () => {
    expect(directionsCompatible('going', 'both')).toBe(false)
    expect(directionsCompatible('return', 'both')).toBe(false)
    expect(directionsCompatible('both', 'both')).toBe(true)
  })
  it('single direction matches only same single direction', () => {
    expect(directionsCompatible('going', 'going')).toBe(true)
    expect(directionsCompatible('return', 'return')).toBe(true)
    expect(directionsCompatible('going', 'return')).toBe(false)
    expect(directionsCompatible('return', 'going')).toBe(false)
  })
})

describe('normalizeLocation', () => {
  it('removes leading The and standardises spaces', () => {
    expect(normalizeLocation('The Dubai Mall')).toBe('dubai mall')
    expect(normalizeLocation('Dubai Mall')).toBe('dubai mall')
    expect(normalizeLocation('dubai mall')).toBe('dubai mall')
  })
})

describe('locationsCompatible', () => {
  it('matches Dubai Mall variations', () => {
    expect(locationsCompatible({ pickup_location: 'The Dubai Mall' }, { pickup: 'Dubai Mall' })).toBe(true)
    expect(locationsCompatible({ pickup_location: 'dubai mall' }, { pickup: 'The Dubai Mall' })).toBe(true)
  })
  it('does not match unrelated locations', () => {
    expect(locationsCompatible({ pickup_location: 'Dubai Mall' }, { pickup: 'Mall of the Emirates' })).toBe(false)
  })
})