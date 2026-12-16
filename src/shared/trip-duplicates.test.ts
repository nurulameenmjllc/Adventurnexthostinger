import { describe, expect, it } from 'vitest'

import { findDuplicateGroups, titleSimilarity, type CandidateTrip } from './trip-duplicates'

const at = (iso: string) => Date.parse(iso)

const trip = (over: Partial<CandidateTrip> & { id: string; title: string }): CandidateTrip => ({
  meetAt: at('2026-11-15T05:00:00+04:00'),
  trailId: null,
  going: 0,
  organizer: 'Nurul Ameen',
  ...over,
})

const imported = trip({ id: 'imported', title: 'Suhayla Lakes Hike - Hatta - Dubai (Easy)' })
const member = trip({ id: 'member', title: 'Easy Hike Suhayla Lakes - Hatta' })

describe('duplicate hike detection', () => {
  it('matches the two Suhayla Lakes listings from the schedule', () => {
    const groups = findDuplicateGroups([imported, member])
    expect(groups).toHaveLength(1)
    expect(groups[0].trips.map((t) => t.id)).toEqual(['imported', 'member'])
  })

  it('ignores the words that every hike title has', () => {
    expect(titleSimilarity(imported.title, member.title)).toBeGreaterThan(0.6)
    expect(titleSimilarity('Easy Hike Hatta', 'Hike Hatta')).toBe(1)
  })

  it('leaves the same hike at a different hour alone', () => {
    const evening = trip({ id: 'evening', title: 'Easy Hike Suhayla Lakes - Hatta', meetAt: at('2026-11-15T17:00:00+04:00') })
    expect(findDuplicateGroups([imported, evening])).toEqual([])
  })

  it('leaves two different hikes that start together alone', () => {
    const other = trip({ id: 'other', title: 'Wadi Shawkha ridge walk' })
    expect(findDuplicateGroups([imported, other])).toEqual([])
  })

  it('collapses three listings of one hike into a single group', () => {
    const third = trip({ id: 'third', title: 'Suhayla lakes, Hatta - easy level 1', meetAt: at('2026-11-15T05:20:00+04:00') })
    const groups = findDuplicateGroups([imported, member, third])
    expect(groups).toHaveLength(1)
    expect(groups[0].trips.map((t) => t.id).sort()).toEqual(['imported', 'member', 'third'])
  })

  it('groups by trail when titles differ but the trail is the same', () => {
    const a = trip({ id: 'a', title: 'Sunrise at the lakes', trailId: 'trail-suhayla' })
    const b = trip({ id: 'b', title: 'Hatta kayak morning', trailId: 'trail-suhayla' })
    const groups = findDuplicateGroups([a, b])
    expect(groups).toHaveLength(1)
    expect(groups[0].reason).toBe('Same trail and the same time')
  })

  it('does not match a listing on the previous day', () => {
    const yesterday = trip({ id: 'yesterday', title: member.title, meetAt: at('2026-11-14T05:00:00+04:00') })
    expect(findDuplicateGroups([imported, yesterday])).toEqual([])
  })
})
