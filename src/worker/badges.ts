import type { Badge, HikerStats, NextBadge } from '../shared/types'

/**
 * Every badge rule lives here, so raising or lowering one is a single visible
 * edit rather than a number buried in a route. `badges.test.ts` pins each of
 * these boundaries.
 */
export const BADGE_THRESHOLDS = {
  hikes: { first: 1, ten: 10, seasoned: 25, fifty: 50, century: 100 },
  distanceKm: 100,
  elevationM: 5000,
  trails: 5,
  seasonTrails: 5,
  nightHikes: 1,
  hardHikes: 3,
  hosted: 1,
  trailsCreated: 1,
} as const

/**
 * One rule per earnable badge. Keeping the stat, the number and the wording
 * together is what lets a single list drive both the earned badges and the
 * "next badge" progress, so the two can never disagree.
 */
export interface BadgeRule {
  key: string
  label: string
  detail: string
  stat: keyof HikerStats | 'trailsCreated'
  need: number
  unit: NextBadge['unit']
  /** What one unit of this badge's work is called, for "1 more night hike". */
  noun: string
  /** Plural, when it is not just the noun with an s. */
  plural?: string
}

export const BADGE_RULES: BadgeRule[] = [
  { key: 'first', label: 'First steps', detail: 'Logged a first hike', stat: 'hikes', need: BADGE_THRESHOLDS.hikes.first, unit: 'hikes', noun: 'hike' },
  { key: 'ten', label: 'Ten deep', detail: 'Ten hikes in the logbook', stat: 'hikes', need: BADGE_THRESHOLDS.hikes.ten, unit: 'hikes', noun: 'hike' },
  { key: 'twentyfive', label: 'Seasoned', detail: 'Twenty-five hikes logged', stat: 'hikes', need: BADGE_THRESHOLDS.hikes.seasoned, unit: 'hikes', noun: 'hike' },
  { key: 'fifty', label: 'Fifty hikes', detail: 'Fifty hikes logged', stat: 'hikes', need: BADGE_THRESHOLDS.hikes.fifty, unit: 'hikes', noun: 'hike' },
  { key: 'century', label: 'Century', detail: 'Hundred hikes logged', stat: 'hikes', need: BADGE_THRESHOLDS.hikes.century, unit: 'hikes', noun: 'hike' },
  { key: 'hundred-km', label: 'Hundred k', detail: '100 km on foot', stat: 'distanceKm', need: BADGE_THRESHOLDS.distanceKm, unit: 'km', noun: 'km', plural: 'km' },
  { key: 'five-k', label: 'Five thousand', detail: '5,000 m of climbing', stat: 'elevationM', need: BADGE_THRESHOLDS.elevationM, unit: 'm', noun: 'm of climbing', plural: 'm of climbing' },
  { key: 'collector', label: 'Trail collector', detail: 'Five different trails', stat: 'trails', need: BADGE_THRESHOLDS.trails, unit: 'trails', noun: 'trail' },
  // Sunrise summit has no data source yet, so it has no rule and stays unearned.
  { key: 'season-finisher', label: 'Season finisher', detail: 'Five different trails logged between October and March', stat: 'seasonTrails', need: BADGE_THRESHOLDS.seasonTrails, unit: 'trails', noun: 'season trail' },
  { key: 'night-hike', label: 'After dark', detail: 'Logged a hike that set off after dark', stat: 'nightHikes', need: BADGE_THRESHOLDS.nightHikes, unit: 'hikes', noun: 'night hike' },
  { key: 'peak-bagger', label: 'Peak bagger', detail: 'Three hard routes', stat: 'hardHikes', need: BADGE_THRESHOLDS.hardHikes, unit: 'hikes', noun: 'hard hike' },
  { key: 'host', label: 'Trail host', detail: 'Hosted a group hike', stat: 'hosted', need: BADGE_THRESHOLDS.hosted, unit: 'hikes', noun: 'hosted hike' },
  { key: 'route-finder', label: 'Route finder', detail: 'Added a trail to the library', stat: 'trailsCreated', need: BADGE_THRESHOLDS.trailsCreated, unit: 'trails', noun: 'trail' },
]

function progressOn(rule: BadgeRule, stats: HikerStats, trailsCreated: number): number {
  if (rule.stat === 'trailsCreated') return trailsCreated
  const value = stats[rule.stat]
  return typeof value === 'number' ? value : 0
}

/**
 * Badges are derived from the logbook on every read, never stored, so they can
 * never go stale.
 */
export function badgesFor(stats: HikerStats, trailsCreated: number): Badge[] {
  return BADGE_RULES.filter((rule) => progressOn(rule, stats, trailsCreated) >= rule.need).map((rule) => ({
    key: rule.key,
    label: rule.label,
    detail: rule.detail,
  }))
}

/**
 * The badge with the least work left, counted in steps of that badge's own
 * unit, so a single night hike (0 of 1) outranks 80 of 100 km (20 km to go).
 * Ranking by percentage hid those one-step badges behind long grinds; equal
 * effort is broken by the larger share already banked, then by rule order.
 * Null once every badge is earned.
 */
export function nextBadge(stats: HikerStats, trailsCreated = 0): NextBadge | null {
  let best: NextBadge | null = null
  let bestLeft = Infinity
  for (const rule of BADGE_RULES) {
    const have = progressOn(rule, stats, trailsCreated)
    if (have >= rule.need) continue
    const left = rule.need - have
    const progress = Math.max(0, Math.min(1, have / rule.need))
    if (best && (left > bestLeft || (left === bestLeft && progress <= best.progress))) continue
    // "1 more night hike" says what is left far better than "0 of 1 hikes".
    const noun = left === 1 ? rule.noun : (rule.plural ?? `${rule.noun}s`)
    best = {
      key: rule.key,
      label: rule.label,
      detail: rule.detail,
      have,
      need: rule.need,
      unit: rule.unit,
      progress,
      remaining: left,
      remainingLabel: `${left.toLocaleString('en-US')} more ${noun}`,
    }
    bestLeft = left
  }
  return best
}
