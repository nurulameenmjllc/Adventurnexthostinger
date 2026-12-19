import { describe, expect, it } from 'vitest'

import { CHALLENGE_RULES } from './db'
import { BADGE_THRESHOLDS, badgesFor, nextBadge } from './badges'
import type { HikerStats } from '../shared/types'

const stats = (overrides: Partial<HikerStats> = {}): HikerStats => ({
  hikes: 0,
  distanceKm: 0,
  elevationM: 0,
  durationMin: 0,
  trails: 0,
  hosted: 0,
  hardHikes: 0,
  seasonTrails: 0,
  nightHikes: 0,
  photoWins: 0,
  photoApproved: 0,
  photoBestVotes: 0,
  lastHikeOn: null,
  ...overrides,
})

const keys = (overrides: Partial<HikerStats> = {}, trailsCreated = 0) =>
  badgesFor(stats(overrides), trailsCreated).map((badge) => badge.key)

/**
 * Each rule is pinned at both sides of its boundary: one short of the number
 * earns nothing, exactly the number earns the badge. If someone lowers a
 * threshold or swaps `>=` for `>`, one of these goes red.
 */
// Deliberately literal, not read from BADGE_THRESHOLDS: a rule change should
// break these tests, not quietly rewrite them.
const boundaries: { badge: string; stat: keyof HikerStats; threshold: number }[] = [
  { badge: 'first', stat: 'hikes', threshold: 1 },
  { badge: 'ten', stat: 'hikes', threshold: 10 },
  { badge: 'twentyfive', stat: 'hikes', threshold: 25 },
  { badge: 'fifty', stat: 'hikes', threshold: 50 },
  { badge: 'century', stat: 'hikes', threshold: 100 },
  { badge: 'hundred-km', stat: 'distanceKm', threshold: 100 },
  { badge: 'five-k', stat: 'elevationM', threshold: 5000 },
  { badge: 'collector', stat: 'trails', threshold: 5 },
  { badge: 'season-finisher', stat: 'seasonTrails', threshold: 5 },
  { badge: 'night-hike', stat: 'nightHikes', threshold: 1 },
  { badge: 'peak-bagger', stat: 'hardHikes', threshold: 3 },
  { badge: 'host', stat: 'hosted', threshold: 1 },
]

describe('badge thresholds', () => {
  for (const { badge, stat, threshold } of boundaries) {
    it(`${badge}: needs ${stat} >= ${threshold}`, () => {
      expect(keys({ [stat]: threshold - 1 })).not.toContain(badge)
      expect(keys({ [stat]: threshold })).toContain(badge)
    })
  }

  it('route finder: needs one trail added', () => {
    expect(keys({}, 0)).not.toContain('route-finder')
    expect(keys({}, 1)).toContain('route-finder')
  })

  it('leaves sunrise summit unearnable until a data source exists', () => {
    const everything = keys({
      hikes: 500,
      distanceKm: 5000,
      elevationM: 50000,
      trails: 100,
      hosted: 50,
      hardHikes: 50,
      seasonTrails: 50,
      nightHikes: 50,
    })
    expect(everything).not.toContain('sunrise')
  })

  it('keeps the shipped numbers exactly as published on the challenge cards', () => {
    expect(BADGE_THRESHOLDS).toEqual({
      hikes: { first: 1, ten: 10, seasoned: 25, fifty: 50, century: 100 },
      distanceKm: 100,
      elevationM: 5000,
      trails: 5,
      seasonTrails: 5,
      nightHikes: 1,
      hardHikes: 3,
      hosted: 1,
      trailsCreated: 1,
    })
  })

  it('awards nothing to an empty logbook', () => {
    expect(keys()).toEqual([])
  })

  it('challenge badges stand alone, without the hike-count badge', () => {
    // Four winter trails earn nothing; the fifth earns the season badge even
    // though the hiker has logged no other hikes.
    expect(keys({ seasonTrails: 4, hikes: 0 })).not.toContain('season-finisher')
    const fiveSeasons = keys({ seasonTrails: 5, hikes: 0 })
    expect(fiveSeasons).toContain('season-finisher')
    expect(fiveSeasons).not.toContain('first')
  })

  it('does not turn one night hike into a season badge, or the reverse', () => {
    expect(keys({ nightHikes: 1 })).not.toContain('season-finisher')
    expect(keys({ seasonTrails: 5 })).not.toContain('night-hike')
  })
})

describe('next badge', () => {
  it('picks the badge with the least work left, in that rule’s own unit', () => {
    // 6 of 10 hikes is 4 hikes away; 80 of 100 km is 20 km away. The night hike
    // is 0 of 1, one hike away, so it surfaces despite being 0% done.
    const next = nextBadge(stats({ hikes: 6, distanceKm: 80 }))
    expect(next?.key).toBe('night-hike')
    expect(next?.have).toBe(0)
    expect(next?.need).toBe(1)
    expect(next?.unit).toBe('hikes')
    expect(next?.progress).toBe(0)
    expect(next?.remaining).toBe(1)
    expect(next?.remainingLabel).toBe('1 more night hike')
  })

  it('says the work left in the badge’s own words', () => {
    // Nothing logged yet: one hike away.
    expect(nextBadge(stats())?.remainingLabel).toBe('1 more hike')
    // Every single-unit badge is banked, so the climb left is 3 hard hikes.
    const threeAway = stats({ hikes: 3, nightHikes: 1, hosted: 1 })
    expect(nextBadge(threeAway, 1)?.key).toBe('peak-bagger')
    expect(nextBadge(threeAway, 1)?.remainingLabel).toBe('3 more hard hikes')
    // Every badge but the distance one is earned, so 100 km is all that is left.
    const onlyDistance = stats({ hikes: 100, distanceKm: 0, elevationM: 5000, nightHikes: 1, hosted: 1, trails: 5, seasonTrails: 5, hardHikes: 3 })
    expect(nextBadge(onlyDistance, 1)?.key).toBe('hundred-km')
    expect(nextBadge(onlyDistance, 1)?.remainingLabel).toBe('100 more km')
  })

  it('prefers a shorter step over a long grind that is nearly finished', () => {
    // 95 of 100 km leaves 5 km, but the tenth hike is one hike away.
    const almost = stats({ hikes: 9, distanceKm: 95, nightHikes: 1, hosted: 1 })
    expect(nextBadge(almost, 1)?.key).toBe('ten')
  })

  it('never points at a badge that is already earned', () => {
    // Ten hikes, a night hike, a hosted hike and a trail added are banked, so the
    // closest badge left is Peak bagger at 0 of 3.
    const banked = stats({ hikes: 12, nightHikes: 1, hosted: 1 })
    expect(nextBadge(banked, 1)?.key).toBe('peak-bagger')
  })

  it('starts a new hiker on First steps', () => {
    expect(nextBadge(stats())?.key).toBe('first')
    expect(nextBadge(stats())?.progress).toBe(0)
  })

  it('counts trails added to the library', () => {
    // Four of the five trails, and nothing else is further along.
    expect(nextBadge(stats({ hikes: 1, trails: 4 }), 0)?.key).toBe('collector')
    // Four of five trails is one trail away, the same as each single-step badge,
    // and Collector is further along in its own unit, so it wins the tie.
    expect(nextBadge(stats(), 0)?.key).toBe('first')
  })

  it('has nothing left to suggest once every badge is earned', () => {
    const everything = stats({
      hikes: 500,
      distanceKm: 5000,
      elevationM: 50000,
      trails: 100,
      hosted: 50,
      hardHikes: 50,
      seasonTrails: 50,
      nightHikes: 50,
    })
    expect(nextBadge(everything, 1)).toBeNull()
  })
})

describe('challenge rules behind the badge stats', () => {
  it('counts October through March as the winter season', () => {
    expect([...CHALLENGE_RULES.seasonMonths]).toEqual([10, 11, 12, 1, 2, 3])
  })

  it('treats an 18:00 or later start as a night hike', () => {
    expect(CHALLENGE_RULES.nightStartHour).toBe(18)
  })

  it('treats a start before 05:00 as a night hike, so pre-dawn counts', () => {
    expect(CHALLENGE_RULES.nightEndHour).toBe(5)
  })

  it('reads trip times in UAE time, which has no daylight saving', () => {
    expect(CHALLENGE_RULES.uaeOffsetSeconds).toBe(4 * 60 * 60)
  })
})
