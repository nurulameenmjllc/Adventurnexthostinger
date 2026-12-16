/** LEAVE NO TRACE — the shared wording and types for the environmental programme. */

export const ENV_KINDS = [
  { key: 'cleanup_hike', label: 'Mountain Clean-up Hike' },
  { key: 'wadi_cleanup', label: 'Wadi Clean-up' },
  { key: 'trail_cleanup', label: 'Trail Clean-up Campaign' },
  { key: 'conservation', label: 'Nature Conservation Activity' },
  { key: 'awareness', label: 'Responsible Hiking Awareness' },
  { key: 'wildlife', label: 'Wildlife and Habitat Protection Awareness' },
  { key: 'education', label: 'Environmental Education' },
  { key: 'volunteering', label: 'Community Volunteering' },
  { key: 'campaign', label: 'Special Environmental Campaign' },
] as const

export type EnvKind = (typeof ENV_KINDS)[number]['key']

export const ENV_KIND_KEYS: EnvKind[] = ENV_KINDS.map((k) => k.key)

export function envKindLabel(kind: string | null | undefined): string {
  return ENV_KINDS.find((k) => k.key === kind)?.label ?? 'Environmental activity'
}

/** The seven Leave No Trace principles, written for our members. */
export const LEAVE_NO_TRACE_PRINCIPLES: { title: string; body: string }[] = [
  {
    title: 'Plan ahead and prepare',
    body: 'Know the route, the weather and the rules of the place. Take the right gear, enough water and a bag for your own rubbish — including food scraps and tissues.',
  },
  {
    title: 'Travel and stay on durable surfaces',
    body: 'Walk on established trails and hard ground. In wadis and on loose rock, spread your steps so the surface is not worn away.',
  },
  {
    title: 'Dispose of waste properly',
    body: 'Carry everything out with you — wrappers, bottles, cans, cigarette ends and tissues. Never leave collected rubbish behind at another spot.',
  },
  {
    title: 'Leave what you find',
    body: 'Leave rocks, plants, shells and natural objects where they are. Do not build cairns, walls or clearings, and do not move stones.',
  },
  {
    title: 'Be careful with fire',
    body: 'Follow local restrictions. Use only designated fire places, keep fires small, and make sure a fire is fully out before you leave. Never burn rubbish.',
  },
  {
    title: 'Respect wildlife',
    body: 'Watch from a distance. Never feed wild animals, touch nests or eggs, or follow animals for a photograph. Keep noise low near wildlife and other people.',
  },
  {
    title: 'Be considerate of other visitors',
    body: 'Yield to others on the trail, keep groups together, and leave gates, signs and facilities as you found them.',
  },
]

/** The safety checklist every clean-up organiser works through before the day. */
export const CLEANUP_CHECKLIST: string[] = [
  'Location and access reviewed',
  'Permissions checked for this area',
  'Safety briefing prepared',
  'Gloves, bags and collection supplies arranged',
  'Waste disposal arrangements confirmed',
  'Volunteers briefed',
  'Collection area and activity boundaries defined',
  'Weather and flood risk checked — wadis are not entered in dangerous weather',
]

export const HAZARD_WARNING =
  'Never handle sharp, chemical, medical or unidentified hazardous waste. Leave it where it is, note the place, and report it to the organiser or the proper authority. Do not disturb wildlife, nests, plants or habitats, and do not enter restricted or protected areas without permission.'

export interface EnvActivity {
  tripId: string
  title: string
  kind: EnvKind
  kindLabel: string
  meetAt: number
  endsAt: number | null
  meetingPoint: string | null
  trailName: string | null
  trailId: string | null
  region: string | null
  emirate: string | null
  organizerName: string | null
  objective: string | null
  areaBoundaries: string | null
  supplies: string | null
  disposal: string | null
  safetyNotes: string | null
  permissionsChecked: boolean
  capacity: number | null
  registeredCount: number
  verifiedCount: number
  status: 'upcoming' | 'past' | 'cancelled'
  reportStatus: 'none' | 'submitted' | 'approved'
  reportText: string | null
  bagsCollected: number | null
  /** Only shown when the organiser measured it. Null means "not recorded". */
  wasteWeightKg: number | null
  wasteMeasured: boolean
  /** Measured recycling weight in kg, only where an organiser recorded it. */
  recycledWeightKg: number | null
  recycledNote: string | null
  outcomes: string | null
  issues: string | null
  followUp: string | null
  beforePhotoId: string | null
  afterPhotoId: string | null
  /** Photos uploaded for this trip, for the before-and-after gallery. */
  photoIds: string[]
}

export type EnvImpactPeriod = 'month' | 'year' | 'all'

export interface EnvTrendPoint {
  period: string
  label: string
  activities: number
  participations: number
  hours: number | null
  bags: number | null
  weightKg: number | null
  recycledKg: number | null
}

export interface EnvCategoryCount {
  key: EnvKind
  label: string
  activities: number
  participations: number
}

export interface EnvImpactSet {
  activitiesCompleted: number
  cleanupActivities: number
  conservationActivities: number
  awarenessActivities: number
  verifiedVolunteers: number
  verifiedParticipations: number
  recordedHours: number | null
  bagsCollected: number | null
  measuredWeightKg: number | null
  recycledWeightKg: number | null
  recyclingReports: number
  measuredReports: number
  locationsCovered: number
  locations: { name: string; activities: number }[]
  categories: EnvCategoryCount[]
  monthlyTrend: EnvTrendPoint[]
  yearlyTrend: EnvTrendPoint[]
}

export interface EnvImpact extends Omit<EnvImpactSet, 'locations' | 'categories' | 'monthlyTrend' | 'yearlyTrend'> {
  conservationEvents: number
  awarenessCampaigns: number
  locations: { name: string; activities: number }[]
  categories: EnvCategoryCount[]
  monthlyTrend: EnvTrendPoint[]
  yearlyTrend: EnvTrendPoint[]
  periods: Record<EnvImpactPeriod, EnvImpactSet>
}

export interface EnvContribution {
  id: string
  tripId: string
  activityTitle: string
  kind: EnvKind
  date: number
  location: string | null
  role: string
  hours: number | null
  note: string | null
  verifiedAt: number
}

export interface EnvCampaign {
  id: string
  title: string
  objective: string
  startsAt: number
  endsAt: number
  instructions: string | null
  resultSummary: string | null
  active: boolean
  joinedCount: number
  verifiedCount: number
  myJoined: boolean
  myVerified: boolean
}

export interface EnvArticle {
  id: string | null
  title: string
  body: string
  topic: string
  sort: number
  published: boolean
}

export interface EnvBoard {
  activities: EnvActivity[]
  campaigns: EnvCampaign[]
  articles: EnvArticle[]
  impact: EnvImpact
  myContributions: EnvContribution[]
  myCounts: { total: number; cleanups: number; wadi: number; mountain: number; awareness: number }
  canManage: boolean
  isMaster: boolean
}

/** Badge rules counted from verified contributions only (src/worker/passport.ts). */
export const ENV_BADGE_KEYS = [
  'env-participant',
  'trail-protector',
  'wadi-guardian',
  'mountain-caretaker',
  'nature-guardian',
  'eco-explorer',
  'env-champion',
  'conservation-volunteer',
] as const
