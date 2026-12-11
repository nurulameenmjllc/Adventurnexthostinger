import { describe, expect, it } from 'vitest'

import { tripsQueryString, type TripsQuery } from './trips-query'

/**
 * Every key of TripsQuery, filled. `Required` is half the guard: a field added
 * to the type without a value here fails to compile, and a field the builder
 * drops fails the assertions below.
 */
const everyKey: Required<TripsQuery> = {
  scope: 'going',
  year: 2025,
  q: 'hatta',
  category: 'urban',
  page: 3,
  difficulty: 'hard',
}

describe('tripsQueryString', () => {
  it('puts every field of TripsQuery on the URL', () => {
    const params = new URLSearchParams(tripsQueryString(everyKey))
    for (const [key, value] of Object.entries(everyKey)) {
      expect(params.get(key), `missing ${key} from the URL`).toBe(String(value))
    }
    expect([...params.keys()].sort()).toEqual(Object.keys(everyKey).sort())
  })

  it('leaves out defaults and empty values, so a plain list has a clean URL', () => {
    expect(tripsQueryString({})).toBe('')
    expect(tripsQueryString({ scope: undefined, page: 1, q: '' })).toBe('')
  })

  it('keeps page 2 and later, because the list is paginated', () => {
    expect(tripsQueryString({ scope: 'past', page: 2 })).toBe('scope=past&page=2')
  })

  it('carries the difficulty the schedule buttons set', () => {
    expect(tripsQueryString({ scope: 'upcoming', category: 'hike', difficulty: 'hard' })).toBe(
      'scope=upcoming&category=hike&difficulty=hard',
    )
  })
})
