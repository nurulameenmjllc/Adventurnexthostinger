/**
 * Finding the same hike listed twice: an imported AllEvents entry and a hike a
 * member created by hand rarely share a title, so exact matching misses them.
 * Two signals are combined instead — the meetup time, and how many meaningful
 * words the titles share — and only the master admin sees the result, as a
 * suggestion to confirm rather than an automatic merge.
 *
 * Pure and dependency-free so the rule can be tested without a database.
 */

export interface CandidateTrip {
  id: string
  title: string
  meetAt: number
  trailId: string | null
  going: number
  organizer: string
}

export interface DuplicateGroup {
  /** Stable key for React and for logging: the shared day plus the first trip. */
  key: string
  trips: CandidateTrip[]
  reason: string
}

/** Words that say nothing about which hike this is. */
const NOISE = new Set([
  'a', 'an', 'and', 'the', 'with', 'for', 'of', 'to', 'at', 'in', 'on',
  'hike', 'hikes', 'hiking', 'walk', 'walking', 'trek', 'trail', 'trip',
  'free', 'easy', 'moderate', 'hard', 'expert', 'level', 'levels', 'beginner',
  'event', 'events', 'morning', 'evening', 'sunrise', 'sunset', 'night',
  'adventur', 'adventure', 'next', 'anext', 'dxb', 'minimum', 'persons', 'person',
])

export function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((word) => word.length > 2 && !NOISE.has(word)),
  )
}

/** Jaccard overlap of the meaningful words: 1 means the same set, 0 none. */
export function titleSimilarity(a: string, b: string): number {
  const left = titleTokens(a)
  const right = titleTokens(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const word of left) if (right.has(word)) shared += 1
  return shared / (left.size + right.size - shared)
}

/** UAE is UTC+4 all year, so the calendar day needs no time-zone database. */
const DAY_MS = 86_400_000
const UAE_OFFSET_MS = 4 * 60 * 60 * 1000
const dayKey = (ms: number) => Math.floor((ms + UAE_OFFSET_MS) / DAY_MS)

/** Same slot: the same UAE day and a start within 90 minutes of each other. */
const SAME_SLOT_MS = 90 * 60 * 1000

const SIMILAR_ENOUGH = 0.5

export function findDuplicateGroups(trips: CandidateTrip[]): DuplicateGroup[] {
  const sorted = [...trips].sort((a, b) => a.meetAt - b.meetAt)
  // Union-find over indices, so three listings of one hike collapse into one group.
  const parent = sorted.map((_, index) => index)
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])))
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b)
  }

  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      if (dayKey(sorted[i].meetAt) !== dayKey(sorted[j].meetAt)) continue
      if (Math.abs(sorted[i].meetAt - sorted[j].meetAt) > SAME_SLOT_MS) continue
      const sameTrail = Boolean(sorted[i].trailId) && sorted[i].trailId === sorted[j].trailId
      const score = titleSimilarity(sorted[i].title, sorted[j].title)
      if (!sameTrail && score < SIMILAR_ENOUGH) continue
      union(i, j)
    }
  }

  const buckets = new Map<number, CandidateTrip[]>()
  sorted.forEach((trip, index) => {
    const root = find(index)
    buckets.set(root, [...(buckets.get(root) ?? []), trip])
  })

  return [...buckets.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({
      key: `${group[0].meetAt}-${group[0].id}`,
      trips: group,
      reason: group.some((trip) => trip.trailId && trip.trailId === group[0].trailId)
        ? 'Same trail and the same time'
        : 'Similar titles at the same time',
    }))
    .sort((a, b) => a.trips[0].meetAt - b.trips[0].meetAt)
}
