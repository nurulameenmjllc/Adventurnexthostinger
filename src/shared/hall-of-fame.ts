/**
 * HALL OF FAME — the shared contract.
 *
 * A recognition is a record of something the community verified. Hike and
 * leader milestones are calculated from verified attendance and the official
 * organiser of a completed hike. Volunteer, exploration and community awards
 * are recorded only after an authorised person verifies them.
 */

export type HallCategoryKey = 'hikes' | 'volunteers' | 'leaders' | 'explorers' | 'community' | 'annual' | 'environment'

export const HALL_CATEGORY_LABELS: Record<HallCategoryKey, string> = {
  hikes: 'The 100 Hikes Club',
  volunteers: 'Outstanding Volunteers',
  leaders: 'Outstanding Hike Leaders',
  explorers: 'Trail Explorers',
  community: 'Special Community Achievements',
  annual: 'Annual Community Recognition',
  environment: 'Nature Guardians',
}

/** Every category the current site recognises. Legacy rows are ignored. */
export const HALL_CATEGORY_KEYS = Object.keys(HALL_CATEGORY_LABELS) as HallCategoryKey[]

export function isHallCategoryKey(value: string): value is HallCategoryKey {
  return value in HALL_CATEGORY_LABELS
}

export const HALL_CATEGORY_HINTS: Record<HallCategoryKey, string> = {
  hikes: 'Verified ADVENTUR NEXT hikes, counted from confirmed attendance.',
  volunteers: 'Members who gave their time, verified by an organiser.',
  leaders: 'Official hike organisers with completed hikes on record.',
  explorers: 'Members who reach new trails and places.',
  community: 'Special contributions recognised by the community.',
  annual: 'Yearly awards confirmed by the Master Admin.',
  environment: 'Nature Guardians — verified environmental contributions through Leave No Trace.',
}

/** The suggested hike ladder. The Master Admin can rename or switch any step. */
export const DEFAULT_HIKE_MILESTONES: { key: string; label: string; threshold: number }[] = [
  { key: 'hikes-100', label: 'Century Hiker', threshold: 100 },
  { key: 'hikes-150', label: 'Dedicated Explorer', threshold: 150 },
  { key: 'hikes-200', label: 'Elite Explorer', threshold: 200 },
  { key: 'hikes-250', label: 'Mountain Veteran', threshold: 250 },
  { key: 'hikes-300', label: 'Legendary Explorer', threshold: 300 },
  { key: 'hikes-400', label: 'Ultimate Explorer', threshold: 400 },
  { key: 'hikes-500', label: 'Hall of Fame Legend', threshold: 500 },
]

/** Leader recognition steps, counted from hikes this member organised. */
export const DEFAULT_LEADER_MILESTONES: { key: string; label: string; threshold: number }[] = [
  { key: 'leaders-1', label: 'Trail Leader', threshold: 1 },
  { key: 'leaders-10', label: 'Senior Trail Leader', threshold: 10 },
  { key: 'leaders-25', label: 'Outstanding Hike Leader', threshold: 25 },
  { key: 'leaders-50', label: 'Expedition Leader', threshold: 50 },
]

/** Explorer steps, counted from different trails on verified hikes. */
export const DEFAULT_EXPLORER_MILESTONES: { key: string; label: string; threshold: number }[] = [
  { key: 'explorers-10', label: 'Trail Collector', threshold: 10 },
  { key: 'explorers-25', label: 'Mountain Explorer', threshold: 25 },
  { key: 'explorers-50', label: 'UAE Trail Explorer', threshold: 50 },
]

export interface HallMilestone {
  key: string
  category: HallCategoryKey
  label: string
  threshold: number
  active: boolean
  sort: number
}

export interface HallCategory {
  key: HallCategoryKey
  label: string
  hint: string
  active: boolean
  sort: number
}

export interface HallAward {
  id: string
  memberSub: string
  memberName: string
  membershipNumber: string | null
  picture: string | null
  hue: number
  category: HallCategoryKey
  awardKey: string
  title: string
  achievedAt: number
  verifiedAt: number | null
  status: 'published' | 'hidden' | 'revoked'
  story: string | null
  reference: string
  note: string | null
  /** Verified hikes at the time the award was calculated. */
  hikeCount: number | null
  isJunior: boolean
}

export interface HallTimelineEntry {
  id: string
  memberSub: string
  memberName: string
  category: HallCategoryKey
  title: string
  achievedAt: number
  year: number
}

export interface HallNomination {
  id: string
  nomineeSub: string
  nomineeName: string
  nominatedBy: string
  nominatorName: string
  category: HallCategoryKey
  reason: string
  evidence: string | null
  status: 'pending' | 'approved' | 'rejected' | 'more_info'
  reviewNote: string | null
  reviewedAt: number | null
  createdAt: number
}

export interface HallBoard {
  categories: HallCategory[]
  milestones: HallMilestone[]
  awards: HallAward[]
  timeline: HallTimelineEntry[]
  /** Everyone with at least one verified hike, for the ladder gallery. */
  hikers: {
    sub: string
    name: string
    picture: string | null
    hue: number
    hikeCount: number
    firstHikeAt: number | null
    nextMilestone: { label: string; threshold: number } | null
  }[]
  stats: { members: number; awards: number; centuryHikers: number; leaders: number }
  myAwards: HallAward[]
  canManage: boolean
  years: number[]
}

export interface HallMemberProfile {
  sub: string
  name: string
  membershipNumber: string | null
  picture: string | null
  hue: number
  joinedAt: number | null
  verifiedHikes: number
  firstHikeAt: number | null
  distinctTrails: number
  ledHikes: number
  badges: { key: string; label: string; description: string; earnedAt: number | null }[]
  awards: HallAward[]
}

export const HALL_REFERENCE_PREFIX = 'AN-HOF'

function shortHash(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0')
}

export function hallReference(category: HallCategoryKey, year: number, key: string): string {
  const compact = key.replace(/[^a-z0-9]/gi, '').toUpperCase()
  const prefix = `${HALL_REFERENCE_PREFIX}-${category.toUpperCase()}-${year}`
  // A long key is cut to a readable stem plus a hash of the full key. Without
  // the hash, two milestones for the same member can share the same stem and
  // collide on the UNIQUE reference column.
  if (compact.length <= 40) return `${prefix}-${compact}`
  return `${prefix}-${compact.slice(0, 30)}-${shortHash(compact)}`
}

/** A member's badge for a milestone, drawn from the ladder. */
export function milestoneIcon(threshold: number): string {
  if (threshold >= 500) return 'crown'
  if (threshold >= 300) return 'mountain'
  if (threshold >= 150) return 'peak'
  return 'century'
}
