// Types shared by the Worker (src/worker) and the app (src/app).

import type { GearKey } from './gear'

export type Difficulty = 'easy' | 'moderate' | 'hard' | 'expert'
export const DIFFICULTIES: Difficulty[] = ['easy', 'moderate', 'hard', 'expert']
export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: 'Easy',
  moderate: 'Moderate',
  hard: 'Hard',
  expert: 'Expert',
}

/** How the route runs: back to the start, to a turn-around, or onward to a finish. */
export type TrailType = 'loop' | 'out-and-back' | 'point-to-point'
export const TRAIL_TYPES: { key: TrailType; label: string }[] = [
  { key: 'loop', label: 'Loop' },
  { key: 'out-and-back', label: 'Out & back' },
  { key: 'point-to-point', label: 'Point to point' },
]
export const TRAIL_TYPE_LABEL: Record<TrailType, string> = {
  loop: 'Loop',
  'out-and-back': 'Out & back',
  'point-to-point': 'Point to point',
}

/** Whether the route carries waymarks or has to be followed by GPS. */
export type TrailMarking = 'marked' | 'partially_marked' | 'unmarked'
export const TRAIL_MARKINGS: { key: TrailMarking; label: string }[] = [
  { key: 'marked', label: 'Marked' },
  { key: 'partially_marked', label: 'Partially Marked' },
  { key: 'unmarked', label: 'Unmarked' },
]
export const TRAIL_MARKING_LABEL: Record<TrailMarking, string> = {
  marked: 'Marked',
  partially_marked: 'Partially Marked',
  unmarked: 'Unmarked',
}

export const MONTHS = [
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
] as const
export type MonthName = (typeof MONTHS)[number]

/** Grouped terrain types for the trail form's multi-select dropdown. */
export const TRAIL_TERRAIN_GROUPS: { label: string; options: string[] }[] = [
  { label: 'Natural terrain', options: ['Rocky','Boulders','Gravel','Loose Stones','Sandy','Desert Sand','Dunes','Muddy','Clay','Earth / Dirt','Compacted Soil','Loose Soil'] },
  { label: 'Mountain and climbing terrain', options: ['Steep Rocky Slopes','Scrambling','Scree','Slabs / Smooth Rock','Ridge','Mountain Pass','Cliffside','Exposed Rock'] },
  { label: 'Wadi and water-related terrain', options: ['Wadi Bed','Dry Riverbed','Riverbed','Pebbles','Wet Rocks','Stream Crossing','Water Crossing','Shallow Water','Marshy / Wet Ground'] },
  { label: 'Vegetation and natural obstacles', options: ['Vegetated Trail','Grassland','Forest / Woodland','Thorny Bushes','Dense Vegetation','Root-covered Ground'] },
  { label: 'Man-made and developed surfaces', options: ['Paved Road','Asphalt','Concrete','Gravel Road','Dirt Road','Footpath','Steps / Stairs','Wooden Boardwalk','Railway / Track Bed'] },
  { label: 'Other', options: ['Mixed Terrain','Other'] },
]
export const TRAIL_TERRAINS: string[] = TRAIL_TERRAIN_GROUPS.flatMap((g) => g.options)

/** The seven emirates, the UAE's first-level administrative divisions. */
/** Whether reaching the trailhead needs a four-wheel drive. */
export type FourByFour = 'required' | 'not-required'
export const FOUR_BY_FOUR_OPTIONS: { key: FourByFour; label: string }[] = [
  { key: 'required', label: '4x4 required' },
  { key: 'not-required', label: '4x4 not required' },
]
export const FOUR_BY_FOUR_LABEL: Record<FourByFour, string> = {
  required: '4x4 required',
  'not-required': '4x4 not required',
}

export const UAE_EMIRATES = [
  'Abu Dhabi',
  'Dubai',
  'Sharjah',
  'Ajman',
  'Umm Al Quwain',
  'Ras Al Khaimah',
  'Fujairah',
] as const
export type UaeEmirate = (typeof UAE_EMIRATES)[number]

export type Pace = 'relaxed' | 'social' | 'steady' | 'brisk' | 'fast' | 'training'
export const PACES: { key: Pace; label: string; hint: string }[] = [
  { key: 'relaxed', label: 'Relaxed', hint: 'Frequent stops, plenty of photos' },
  { key: 'social', label: 'Social', hint: 'Regroup often, nobody left behind' },
  { key: 'steady', label: 'Steady', hint: 'A comfortable, even pace' },
  { key: 'brisk', label: 'Brisk', hint: 'Early start, few breaks' },
  { key: 'fast', label: 'Fast', hint: 'Strong hikers, short breaks only' },
  { key: 'training', label: 'Training', hint: 'Sustained climbing, minimal stops' },
]

export type TripStatus = 'open' | 'cancelled' | 'postponed'

/** What the organiser has decided about one hiker who joined. */
export type RsvpStatus = 'accepted' | 'pending' | 'rejected' | 'cancelled' | 'checked_in' | 'no_show' | 'waiting'
/**
 * Every status a roster row can hold, in the order the old roster list showed.
 * The roster list itself no longer offers all of these: attendance at the
 * meeting point (`checked_in`, `no_show`) is set only by the meeting-point
 * check. See `RSVP_PLACE_STATUSES`.
 */
export const RSVP_STATUSES: { key: RsvpStatus; label: string }[] = [
  { key: 'accepted', label: 'Accepted' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'checked_in', label: 'Checked In' },
  { key: 'no_show', label: 'No Show' },
  { key: 'waiting', label: 'Waiting' },
]
/**
 * The statuses the roster list may set: the place decisions only. Attendance
 * (`checked_in`, `no_show`) has one control, the meeting-point check, so the
 * roster can never set it or contradict it.
 */
export const RSVP_PLACE_STATUSES: { key: RsvpStatus; label: string }[] = [
  { key: 'accepted', label: 'Accepted' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'waiting', label: 'Waiting' },
]
export const RSVP_STATUS_LABEL: Record<RsvpStatus, string> = {
  accepted: 'Accepted',
  pending: 'Pending approval',
  rejected: 'Rejected',
  waiting: 'Waiting',
  cancelled: 'Cancelled',
  checked_in: 'Checked In',
  no_show: 'No Show',
}

/** The leader's meeting-point result for one participant. */
export type GateStatus = 'cleared' | 'equipment_issue' | 'refused'

export const GATE_STATUS_LABEL: Record<GateStatus, string> = {
  cleared: 'Present and cleared',
  equipment_issue: 'Present – equipment issue',
  refused: 'Participation refused for safety reasons',
}

/**
 * The four choices a leader sets at the meeting point, in that order. Each one
 * also sets the attendee status, so the two controls can never disagree.
 */
export const GATE_CHOICES: { key: GateStatus | 'absent'; label: string; status: RsvpStatus; gateStatus: GateStatus | null }[] = [
  { key: 'cleared', label: 'Present and cleared', status: 'checked_in', gateStatus: 'cleared' },
  { key: 'equipment_issue', label: 'Present – equipment issue', status: 'checked_in', gateStatus: 'equipment_issue' },
  { key: 'absent', label: 'Not present', status: 'no_show', gateStatus: null },
  { key: 'refused', label: 'Participation refused for safety reasons', status: 'rejected', gateStatus: 'refused' },
]

/**
 * The meeting-point result for one person, as words for a leader. An absent
 * person has the no-show status and no gate result. Null means not marked yet.
 */
export function gateResultLabel(status: RsvpStatus, gateStatus?: GateStatus | null): string | null {
  if (status === 'no_show') return 'Not present'
  if (gateStatus) return GATE_STATUS_LABEL[gateStatus]
  return status === 'checked_in' ? GATE_STATUS_LABEL.cleared : null
}

/** A hiker on a hike, with the organiser's attendance decision. */
export interface TripAttendee extends HikerRef {
  rsvpStatus: RsvpStatus
  note: string | null
  dateOfBirth: string | null
  /** Set while a freed place is being held for this waiting hiker. */
  offerExpiresAt?: number | null
  /** The leader's meeting-point result; null until the leader marks it. */
  gateStatus?: GateStatus | null
}

/**
 * The leader's closing checklist for one hike. "Completed" or "stopped early"
 * describes the day; incidents and follow-up notes are free text the leader
 * writes on the spot.
 */
export type HikeOutcome = 'completed' | 'stopped_early'

export const HIKE_OUTCOME_LABEL: Record<HikeOutcome, string> = {
  completed: 'Hike completed',
  stopped_early: 'Stopped early',
}

export interface HikeClosing {
  tripId: string
  allAccounted: boolean
  /** Who was not accounted for, and what the leader did. Only when some person was not accounted for. */
  accountedNote: string | null
  outcome: HikeOutcome
  incidents: boolean
  incidentNotes: string | null
  followUp: boolean
  followUpNotes: string | null
  closedAt: number
  updatedAt: number
}

/**
 * The organiser's pre-hike check: accepted attendees whose emergency contact or
 * medical notes are blank. Sent only to the organiser and master admin.
 */
export interface TripReadiness {
  going: number
  ready: number
  missing: number
  /** Names of the attendees who still need to fill something in. */
  missingNames: string[]
}

/** One participant who still has something to complete before the hike. */
export interface TripChecklistGap {
  sub: string
  name: string
  /** Plain phrases for what is missing, e.g. "Emergency contact phone number". */
  missing: string[]
}

/**
 * The organiser's pre-hike checklist. Counts stay small and private: names and
 * missing items only, never emergency contact details, which live in the leader
 * manifest for the leader and master admin alone.
 */
export interface TripChecklist {
  /** Everyone with a live RSVP: accepted, checked in, pending and waiting. */
  totalRegistered: number
  /** Accepted plus checked in: the people actually coming. */
  confirmed: number
  pendingRequests: number
  waiting: number
  /** Confirmed participants who accepted the participant undertaking in force. */
  safetyAcknowledged: number
  juniors: number
  juniorsSupervisionConfirmed: number
  /** Confirmed participants with at least one missing item. */
  incomplete: number
  gaps: TripChecklistGap[]
  emergencyContactsAvailable: number
  /** The same confirmed people counted only on emergency contact and medical notes, for the small badge at the top of the page. */
  readiness: TripReadiness
}

export type TripRecurrence = 'none' | 'weekly' | 'biweekly' | 'monthly'
export const RECURRENCES: { key: TripRecurrence; label: string; hint: string }[] = [
  { key: 'none', label: 'Just once', hint: 'A single event' },
  { key: 'weekly', label: 'Every week', hint: 'Same day each week' },
  { key: 'biweekly', label: 'Every 2 weeks', hint: 'Same day, every other week' },
  { key: 'monthly', label: 'Every month', hint: 'Same date each month' },
]
export const RECURRENCE_LABEL: Record<TripRecurrence, string> = {
  none: 'One-off event',
  weekly: 'Repeats weekly',
  biweekly: 'Repeats every 2 weeks',
  monthly: 'Repeats monthly',
}

export type TripCategory = 'hike' | 'urban' | 'social'
export const TRIP_CATEGORIES: { key: TripCategory; label: string; hint: string }[] = [
  { key: 'hike', label: 'Hike', hint: 'A trail in the mountains, wadi or desert' },
  { key: 'urban', label: 'Urban Hike', hint: 'Walking a city, corniche, park or promenade' },
  { key: 'social', label: 'Social Event', hint: 'A meetup, dinner or community gathering' },
]
export const TRIP_CATEGORY_LABEL: Record<TripCategory, string> = {
  hike: 'Hike',
  urban: 'Urban Hike',
  social: 'Social Event',
}
/**
 * The schedule's three top-level tabs. Plurals, because each is a list rather
 * than the label of one entry on it.
 */
export const TRIP_CATEGORY_TAB_LABEL: Record<TripCategory, string> = {
  hike: 'Hikes',
  urban: 'Urban hikes',
  social: 'Other social events',
}
export const TRIP_CATEGORY_TABS: TripCategory[] = ['hike', 'urban', 'social']
/**
 * How each list is named in a sentence ("No past urban hikes yet"), so copy
 * that follows the selected tab does not call every list a hike.
 */
export const TRIP_CATEGORY_LIST_NOUN: Record<TripCategory, { one: string; article: string; many: string }> = {
  hike: { one: 'hike', article: 'a hike', many: 'hikes' },
  urban: { one: 'urban hike', article: 'an urban hike', many: 'urban hikes' },
  social: { one: 'social event', article: 'a social event', many: 'social events' },
}

/**
 * The archive is read as a list of entries: a real hike is one entry, and the
 * weekly placeholders that stand in for early seasons are collapsed into one
 * "Historical record" entry per trail and cadence instead of hundreds of cards.
 */
export type HistoricalDate = { id: string; meetAt: number }

export type HistoricalRecord = {
  key: string
  /** "Fridays" — the cadence the placeholders followed. */
  label: string
  trailName: string | null
  timezone: string | null
  /** First and last date in the series, as epoch milliseconds. */
  from: number
  to: number
  count: number
  /** Newest first, so an opened record reads like the archive around it. */
  dates: HistoricalDate[]
}

export type ArchiveEntry = { kind: 'trip' | 'record'; key: string; earlier?: boolean }

export type HikerGender = 'male' | 'female'
export type HikerLevel = 'curious' | 'weekender' | 'regular' | 'veteran' | 'guide' | 'commander' | 'captain' | 'marshal' | 'pathfinder'
export const LEVELS: { key: HikerLevel; label: string }[] = [
  { key: 'curious', label: 'Just getting started' },
  { key: 'weekender', label: 'Weekender' },
  { key: 'regular', label: 'Regular' },
  { key: 'veteran', label: 'Veteran' },
  { key: 'guide', label: 'Guide' },
  { key: 'commander', label: 'Summit Commander' },
  { key: 'captain', label: 'Trail Captain' },
  { key: 'marshal', label: 'Trail Marshal' },
  { key: 'pathfinder', label: 'Pathfinder' },
]
export const LEVEL_LABEL: Record<HikerLevel, string> = {
  curious: 'Just getting started',
  weekender: 'Weekender',
  regular: 'Regular',
  veteran: 'Veteran',
  commander: 'Summit Commander',
  captain: 'Trail Captain',
  marshal: 'Trail Marshal',
  pathfinder: 'Pathfinder',
  guide: 'Guide',
}

export const REQUIRED_HIKER_FIELDS: Record<string, boolean> = {
  name: true,
  email: true,
  dateOfBirth: true,
  nationality: true,
  phone: true,
  mobileNumber: true,
  whatsappNumber: true,
  homeBase: true,
  level: true,
  emergencyName: true,
  emergencyPhone: true,
  emergencyRelation: true,
  medicalNotes: true,
  allergies: true,
  medications: true,
  bloodType: true,
  insuranceProvider: true,
  insurancePolicy: true,
  fitnessNotes: true,
  bio: true
}

export interface HikerStats {
  hikes: number
  distanceKm: number
  elevationM: number
  durationMin: number
  trails: number
  hosted: number
  hardHikes: number
  /** Different trails logged between October and March, across seasons. */
  seasonTrails: number
  /** Hikes logged against a trip that set off after dark. */
  nightHikes: number
  /** Confirmed Photo of the Month wins, from announced results only. */
  photoWins: number
  /** Approved Photo of the Month entries. */
  photoApproved: number
  /** Votes on the member's best winning photograph. */
  photoBestVotes: number
  lastHikeOn: string | null
}

export interface HikerRef {
  sub: string
  name: string
  hue: number
  avatarKey: string | null
  previousAvatarKey: string | null
  previousAvatarExpiresAt: number | null
  picture: string | null
  dateOfBirth?: string | null
  /** Junior status for the Jr. display suffix; absent on older payloads. */
  juniorStatus?: string | null
}

export interface Hiker extends HikerRef {
  bio: string | null
  /** Achievement labels derived from the logbook on read; never stored on the row. */
  badges?: Badge[]
  homeBase: string | null
  level: HikerLevel
  /** Number of years the member has hiked, as they reported it. */
  hikingYears: number | null
  /** Home address, optional. */
  address?: string | null
  /** Answers to admin-added registration questions, keyed by field key. */
  customFields?: Record<string, string | number | boolean | string[] | null>
  phone: string | null
  /** The mobile number; falls back to `phone` on records made before it existed. */
  mobileNumber?: string | null
  /** The WhatsApp number; falls back to `phone` on records made before it existed. */
  whatsappNumber?: string | null
  emergencyName: string | null
  emergencyPhone: string | null
  /** How the primary contact knows the hiker (mother, friend, …). */
  emergencyRelation: string | null
  medicalNotes: string | null
  allergies: string | null
  medications: string | null
  bloodType: string | null
  insuranceProvider: string | null
  insurancePolicy: string | null
  membershipNumber: string | null
  fitnessNotes: string | null
  dateOfBirth: string | null
  email: string | null
  nationality: string | null
  /** Optional; collected at registration and shown only to master admins. */
  gender: HikerGender | null
  /** The member explicitly allowed safety reminders and hike updates on WhatsApp. */
  whatsappOptIn: boolean
  /** Gear ticked on the registration checklist, in checklist order. */
  gear: GearKey[]
  /** The member's own consent history, newest first; never sent publicly. */
  whatsappConsentHistory?: WhatsappConsentEvent[]
  registrationComplete: boolean
  /** Parent sub for under-18 hikers who need approval. */
  parentSub?: string | null
  /** Junior Hiker status; 'adult' once the member turns 18 (or was never a junior). */
  juniorStatus?: string | null
  /** Guardian details supplied at junior registration; admin/master only. */
  guardianName?: string | null
  guardianRelationship?: string | null
  guardianEmail?: string | null
  guardianMobile?: string | null
  registeredAt: number | null
  /** Version of the participant undertaking this member accepted, and when. */
  undertakingVersion: string | null
  undertakingAcceptedAt: number | null
  /** Every version this member accepted, newest first. Owner and admin only. */
  undertakingAcceptances?: UndertakingAcceptance[]
  createdAt: number
}

export interface UndertakingAcceptance {
  version: string
  acceptedAt: number
  source: string
}

export type WhatsappConsentSource = 'registration' | 'settings' | 'sent_stop'

export interface WhatsappConsentEvent {
  granted: boolean
  source: WhatsappConsentSource
  createdAt: number
}

export interface HikerWithStats extends Hiker {
  stats: HikerStats
}

export interface Trail {
  id: string
  createdBy: string
  creator: HikerRef | null
  name: string
  region: string
  country: string | null
  distanceKm: number
  elevationM: number
  elevationLossM: number
  durationMin: number
  difficulty: Difficulty
  trailType: TrailType | null
  trailMarking: TrailMarking | null
  emirate: UaeEmirate | null
  /** Shared map link to where hikers should park. */
  parkingUrl: string | null
  /** Saved parking location name. */
  parkingName?: string | null
  /** Saved parking full address. */
  parkingAddress?: string | null
  /** Saved parking latitude. */
  parkingLat?: number | null
  /** Saved parking longitude. */
  parkingLng?: number | null
  /** Google Maps Place ID for the saved parking location. */
  parkingPlaceId?: string | null
  /** The one uploaded photo that shows hikers what this trail looks like. */
  photoUrl: string | null
  fourByFour: FourByFour | null
  familyFriendly: boolean
  terrain: string | null
  /** Multi-select terrain types; falls back to `terrain` on older rows. */
  terrainTypes?: string[]
  summary: string | null
  description: string | null
  bestSeason: string | null
  /** Start month (1-12) of the best season, when selected. */
  bestSeasonFromMonth?: number | null
  /** End month (1-12) of the best season, when selected. */
  bestSeasonToMonth?: number | null
  /** Shared Wikiloc recording; the trail page previews it as a GPS map. */
  wikilocUrl: string | null
  /** Verified summit destination trail; set by the Master Admin only. */
  isSummit: boolean
  summitName: string | null
  hue: number
  createdAt: number
  updatedAt: number
  ascents: number
  hikers: number
  upcoming: number
  avgRating: number | null
}

export interface TrailRef {
  isSummit?: boolean
  summitName?: string | null
  id: string
  name: string
  region: string | null
  difficulty: Difficulty
  distanceKm: number
  elevationM: number
  durationMin: number
  /** Shared map link to where hikers should park. */
  parkingUrl: string | null
  /** The trail's uploaded photo, so a hike can show it before the day. */
  photoUrl: string | null
  fourByFour: FourByFour | null
  familyFriendly: boolean
  /** Shared Wikiloc recording, so a hike can offer the route before the day. */
  wikilocUrl: string | null
  hue: number
}

/** What a member found on the trail, newest first on the trail page. */
export const TRAIL_CONDITIONS = [
  { key: 'clear', label: 'Clear', hint: 'Open and in good shape', tone: 'success' },
  { key: 'caution', label: 'Caution', hint: 'Passable with care — mud, heat damage, livestock', tone: 'warning' },
  { key: 'hazard', label: 'Hazard', hint: 'Flooding, rockfall or a blocked section', tone: 'danger' },
  { key: 'closed', label: 'Closed', hint: 'Closed by the authority or impassable', tone: 'neutral' },
] as const

export type TrailCondition = (typeof TRAIL_CONDITIONS)[number]['key']

export const TRAIL_CONDITION_LABEL: Record<TrailCondition, string> = {
  clear: 'Clear',
  caution: 'Caution',
  hazard: 'Hazard',
  closed: 'Closed',
}

export interface TrailReport {
  id: string
  trailId: string
  condition: TrailCondition
  note: string | null
  createdAt: number
  /** The last time a hiker said this is still what they found. */
  lastConfirmedAt: number
  /** How many hikers have vouched for it, the author included. */
  confirmedCount: number
  resolvedAt: number | null
  /** The admin who marked the report no longer current. */
  resolvedBy: string | null
  author: HikerRef
}

export type TripProvenance = 'member' | 'seed' | 'imported' | 'generated'

/** Whether a plan welcomes under-18s; null when the organiser has not said. */
/**
 * Who may join a hike, by age:
 * - 'not_allowed' / null: Adults only – 18+ (the default for every hike).
 * - 'allowed': Junior Hikers allowed – under 18.
 * - 'parent_accompanying': Junior Hikers allowed only with a parent/legal
 *   guardian accompanying (the consenting guardian must be on the hike).
 * - 'supervised': Junior Hikers allowed with approved alternative supervision.
 * Older rows carry only 'allowed'/'not_allowed', and NULL reads as adults-only.
 */
export type Under18Policy = 'allowed' | 'not_allowed' | 'parent_accompanying' | 'supervised'

/**
 * The child-safety rule for a hike, seen by the page:
 * - 'parent_mandatory': Junior Hikers may join only with parent/guardian on the hike.
 * - 'alternative_supervision': an approved alternative may apply, hike by hike.
 * - 'adults_only': no Junior Hikers.
 * - 'legacy_unknown': an older setting whose exact rule is unclear; treated as parent_mandatory.
 */
export type JuniorSupervisionMode = 'parent_mandatory' | 'alternative_supervision' | 'adults_only' | 'legacy_unknown'

export interface TripJuniorSupervision {
  mode: JuniorSupervisionMode
  /** The exact route a Junior Hiker can use after all checks. */
  effectiveRoute: 'parent_accompanying' | 'alternative' | 'blocked'
  /** Why registration is blocked, with what is needed next. */
  blockReason: string | null
  alternative: {
    id: string | null
    status: 'none' | 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'revoked' | 'expired'
    /** The designated responsible adult, shown to organisers and admins only. */
    supervisorName: string | null
    /** True once a specific parent consent for this hike is signed. */
    parentConsentSigned: boolean
    /** True once an organiser has approved the record for this hike. */
    organiserApproved: boolean
    /** How many Junior Hikers this approved record covers on this hike. */
    juniorCount: number
    /** When a signed consent expires, if it is time-limited. */
    expiresAt: number | null
  }
  /** The viewer's own supervision state, when the viewer is a Junior Hiker. */
  mine: {
    isJunior: boolean
    approved: boolean
    consentValid: boolean
    parentRegistered: boolean
    alternativeApproved: boolean
    blockReason: string | null
  } | null
  /** Organiser/admin only: the full hike-specific alternative record, when one exists. */
  alternativeRecord?: TripAlternativeSupervision | null
}

/** One Junior Hiker line in the organiser-only supervision list. No date of birth, contacts or medical detail. */
export interface TripJuniorParticipant {
  sub: string
  name: string
  status: string
  parentName: string | null
  parentRegistered: boolean
  route: 'parent_accompanying' | 'alternative' | 'blocked'
  blockReason: string | null
}

/** The hike-specific alternative supervision record, for organisers and admins. */
export interface TripAlternativeSupervision {
  id: string | null
  tripId: string
  status: 'none' | 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'revoked' | 'expired'
  reason: string | null
  supervisorName: string | null
  supervisorRole: string | null
  ageAppropriateness: string | null
  parentConsentSigned: boolean
  organiserApproved: boolean
  proposedBy: string | null
  createdAt: number | null
  updatedAt: number | null
  expiresAt: number | null
  juniorCount: number
}

export interface Trip {
  id: string
  /** The linked trail, or null when the hike was posted without one. */
  trailId: string | null
  title: string
  category: TripCategory
  meetAt: number
  /** Optional finish time; null when the plan does not set one. */
  endsAt: number | null
  /** When the organiser marked the whole group back safely; null until then. */
  safeAt?: number | null
  /** When the organiser officially marked this hike completed; null until then. Attendance opens only after this. */
  completedAt?: number | null
  /** Invite link to the WhatsApp group that belongs to this one hike. */
  whatsappUrl: string | null
  meetingPoint: string | null
  pace: Pace
  capacity: number | null
  /** Under-18 policy for this hike; null on plans that predate the choice. */
  under18?: Under18Policy | null
  /** The child-safety supervision mode stored on this hike; cleanTrip() sets it on writes. */
  supervision?: 'parent_mandatory' | 'alternative_supervision' | null
  supervisionVersion?: number
  /** Organiser-defined sunrise hike; false unless the organiser flagged it. */
  isSunriseHike?: boolean
  /** Optional hike age limits in years; checked for every joiner when set. */
  minAge?: number | null
  maxAge?: number | null
  /** Gear a joiner has to confirm before taking a place on this hike. */
  requiredGear: GearKey[]
  /** Set to true when APPROVAL is required before hikers can join. Defaults to false for hikes. */
  approvalRequired: boolean
  details: string | null
  status: TripStatus
  /** IANA time zone the start time is written in, e.g. "Asia/Dubai". */
  timezone: string | null
  /** Set when the event is one of several generated from a repeating plan. */
  seriesId: string | null
  recurrence: TripRecurrence
  /** How this row entered the calendar; `generated` rows are archive placeholders. */
  provenance: TripProvenance
  createdAt: number
  updatedAt: number
  going: number
  spotsLeft: number | null
  isGoing: boolean
  isOrganizer: boolean
  /** The viewer's own RSVP on this hike, when the list sends it. */
  myRsvpStatus?: RsvpStatus | null
  /** The viewer's own past-hike attendance request, when the list sends it. */
  myClaim?: AscentClaimStatus | null
  /** The viewer marked that they were on this hike, when the list sends it. */
  myAttendance?: boolean
  /** The viewer's attendance verification request status, when the list sends it. */
  myAttendanceVerification?: 'pending' | 'approved' | 'rejected' | null
  /** The reason from a rejected or revoked attendance request, when one was given. */
  myAttendanceVerificationReason?: string | null
  /** The linked trail, or null when the hike was posted without one. */
  trail: TrailRef | null
  organizer: HikerRef
  host?: HikerRef
  lead?: HikerRef
  /** The sub of the person who posted this hike, when it differs from the host. */
  creatorSub?: string
}

export interface LogEntry {
  id: string
  hikerSub: string
  hikerName: string
  hikerHue: number
  hikerPicture: string | null
  hikerAvatarKey: string | null
  hikedOn: string
  trailId: string | null
  trailName: string
  trailDifficulty: Difficulty | null
  trailHue: number | null
  distanceKm: number
  elevationM: number
  durationMin: number
  rating: number
  /** Set on a hike posted by the member themselves; null when it came from a group hike. */
  tripId?: string | null
  difficulty: Difficulty | null
  region: string | null
  conditions: string | null
  notes: string | null
  /** Start of the hike this log came from, and the zone it was written in. */
  tripMeetAt?: number | null
  tripTimezone?: string | null
  createdAt: number
}

export interface Badge {
  key: string
  label: string
  detail: string
}

/** The unearned badge a hiker is nearest to, with how far along they are. */
export interface NextBadge {
  key: string
  label: string
  detail: string
  have: number
  need: number
  /** How the two numbers should be read and formatted. */
  unit: 'hikes' | 'km' | 'm' | 'trails'
  /** 0–1, so a bar can be drawn without knowing the rule. */
  progress: number
  /** Units of work left before the badge is earned. */
  remaining: number
  /** The work left in words, e.g. "1 more night hike". */
  remainingLabel: string
}

export interface Me {
  user: {
    sub: string
    name?: string
    email?: string
    picture?: string
    isAdmin?: boolean
    /** The single master admin: can edit and delete hiker records. */
    isMasterAdmin?: boolean
  }
  hiker: HikerWithStats
  capabilities: { database: boolean; files: boolean; auth: 'freebuff' | 'development' | 'local' }
  /** Setup check for support: booleans and counts, never the configured values. */
  diagnostics: {
    adminEmailsConfigured: boolean
    adminEmailsCount: number
    masterAdminConfigured: boolean
    masterAdminsCount: number
  }
}

export interface CommunityStats {
  members: number
  trails: number
  upcomingTrips: number
  kmLogged: number
  hikesLogged: number
  elevationM: number
  urban: number
  social: number
}

export interface HomeData {
  stats: CommunityStats
  upcoming: Trip[]
  /** The next few trips in each category, so a section never disagrees with its count. */
  urban: Trip[]
  social: Trip[]
  feed: LogEntry[]
  popular: Trail[]
}

export interface TrailDetail {
  trail: Trail
  creator: HikerRef | null
  trips: Trip[]
  ascents: LogEntry[]
  /** Condition reports, newest first; resolved rows are kept as history. */
  reports: TrailReport[]
}

/**
 * One hiker's carpool offer or need on a hike. A driver supplies `offerRide`
 * (their pickup point) and `seats`; a rider supplies `pickup` and `needRide`.
 * `driverSub` is set by the organiser when the rider is assigned to a car.
 */
export interface RideOffer extends HikerRef {
  offerRide: string | null
  /** Passenger seats the driver can take. */
  seats: number
  needRide: number
  /** Where the rider wants to be picked up. */
  pickup: string | null
  /** The driver this rider is assigned to, when the organiser has paired them. */
  driverSub: string | null
  createdAt: number
}

export type AscentClaimStatus = 'pending' | 'accepted' | 'rejected'

/** A hiker asking to be credited for a past group hike. */
export interface TripClaim {
  hiker: HikerRef
  status: AscentClaimStatus
  createdAt: number
  reviewedAt: number | null
  reviewedBy?: string | null
}

export interface TripDetail {
  trip: Trip
  attendees: TripAttendee[]
  /** Organiser-only readiness badge: everyone going has an emergency contact and medical notes. */
  readiness?: TripReadiness | null
  /** The viewer's own RSVP on this hike, so the page can tell a waiting place from none. */
  myRsvpStatus: RsvpStatus | null
  /** The viewer's place in the waitlist, 1-based, when they are waiting. */
  myWaitlistPosition?: number | null
  /** When the viewer's live offer expires, if a place is being held for them. */
  myWaitlistOfferExpiresAt?: number | null
  /** The viewer's own request for this past hike, if they made one. */
  myClaim: AscentClaimStatus | null
  /** The viewer marked that they were on this hike. */
  myAttendance?: boolean
  /** The viewer's attendance verification request status. */
  myAttendanceVerification?: 'pending' | 'approved' | 'rejected' | null
  /** The reason from a rejected or revoked attendance request, when one was given. */
  myAttendanceVerificationReason?: string | null
  /** Admin-only: members who marked attendance, with the time they did. */
  attendance?: { hiker: HikerRef; createdAt: number }[] | null
  /** Admin and Master Admin only: every request made for this hike. */
  claims: TripClaim[] | null
  notes: { sub: string; note: string }[]
  photos: GalleryPhoto[]
  canAddPhoto: boolean
  /** The hike's shareable flyer, if one has been posted. */
  poster: { id: string; src: string; createdAt: number } | null
  /** Organiser or admin: may post, replace or remove the poster. */
  canManagePoster: boolean
  /** Every event of this hike's repeating plan, oldest first. Empty for a one-off. */
  seriesEvents: { id: string; meetAt: number; status: TripStatus }[]
  /** Organiser/admin only: the supervision summary and the alternative record. */
  juniorSupervision?: (TripJuniorSupervision & { alternativeRecord: TripAlternativeSupervision | null }) | null
  /** Organiser/admin only: each Junior Hiker on this hike and their supervision state. */
  juniorParticipants?: TripJuniorParticipant[] | null
  /** Organiser/admin only: the pre-hike checklist counts and gaps. */
  checklist?: TripChecklist | null
  /** The viewer's own open pre-hike items, when the viewer has joined this hike. Null for everyone else. */
  myChecklist?: { missing: string[] } | null
  /** Organiser/admin only: the leader's closing checklist, once it is saved. */
  closing?: HikeClosing | null
}

export interface HikerProfile {
  hiker: HikerWithStats
  logs: LogEntry[]
  upcoming: Trip[]
  trails: Trail[]
  badges: Badge[]
  /** Nearest unearned badge, or null once every badge is earned. */
  nextBadge: NextBadge | null
  /** Photo of the Month record, only when the member shares it or views their own profile. */
  photography?: PhotographyRecord | null
}

export interface PhotographyRecord {
  wins: number
  runnerUps: number
  approved: number
  winningPhotos: { monthKey: string; monthLabel: string; title: string; src: string }[]
}

export type TripScope = 'upcoming' | 'past' | 'going'
export interface PastHikeForMember {
  id: string
  title: string
  meetAt: number
  trailName: string
  trailRegion: string | null
  trailDifficulty: Difficulty | null
  pace: string
  organizerName: string | null
}

export interface GoogleReview {
  name: string
  rating: number
  text: string
  timeDescription?: string
  profilePhotoUrl?: string
  /** Unix seconds from Google, so the client can age the label itself. */
  createdAt?: number
}

export interface ReviewsData {
  live: boolean
  rating: number
  total: number
  listingUrl: string
  writeReviewUrl: string
  reviews: GoogleReview[]
  /** When the snapshot behind this page last came from Google (ms). */
  syncedAt?: number | null
}

/** Admin-only health of the Google reviews sync. */
export interface ReviewsDiagnostics {
  configured: boolean
  placeId: string
  usingDefaultPlaceId: boolean
  cache: {
    live: boolean
    reviews: number
    rating: number
    total: number
    fetchedAt: number | null
    ageHours: number | null
  }
  lastAttemptAt: number | null
  lastSuccessAt: number | null
  lastError: string | null
  lastHttpStatus: number | null
  lastApiStatus: string | null
  lastDurationMs: number | null
  attempts: number
  consecutiveFailures: number
  nextSyncDueAt: number | null
  syncIntervalHours: number
  retryFloorMinutes: number
  stale: boolean
  api: 'places-details'
  note: string
}


export interface GalleryPhoto {
  id: string
  src: string
  static: boolean
  caption: string | null
  createdAt: number | null
  createdBy?: string | null
  tripId?: string | null
  tripTitle?: string | null
  tagged?: { sub: string; name: string }[]
}

export interface GalleryData {
  items: GalleryPhoto[]
  canManage: boolean
  /** Bundled photos an admin has removed; only sent to managers so they can restore them. */
  hidden?: GalleryPhoto[]
}

/** Achievement categories for filtering and UI. */
export type AchievementCategory = 'hiking' | 'running' | 'cycling' | 'mountaineering' | 'fitness' | 'special'

/** Reaction types members can award on an achievement. */
export type AchievementReaction = 'like' | 'congratulations' | 'amazing' | 'inspirational' | 'respect' | 'keep_going'

/** A single achievement record. */
export interface AchievementSummary {
  id: string
  authorSub: string
  title: string
  category: AchievementCategory
  description: string | null
  achievedOn: string | null
  location: string | null
  country: string | null
  sourceUrl: string | null
  sourcePlatform: string | null
  distanceKm: number | null
  elevationM: number | null
  durationMin: number | null
  status: 'pending' | 'published' | 'rejected'
  featured: boolean
  createdAt: number
  author: { sub: string; name: string; avatarKey: string | null; picture: string | null; hue: number }
  reactions?: AchievementReactionCounts
  commentCount?: number
  bookmarked?: boolean
  mine?: AchievementReaction | null
}

/** Form values when a member submits an achievement. */
export interface AchievementFormValues {
  title: string
  category: AchievementCategory
  description?: string
  achievedOn?: string
  location?: string
  country?: string
  sourceUrl?: string
  sourcePlatform?: string
  distanceKm?: number
  elevationM?: number
  durationMin?: number
  extraStats?: string
  previewTitle?: string
  previewImage?: string
  previewSite?: string
  media?: AchievementMediaItem[]
}

/** A single media item in an achievement submission. */
export interface AchievementMediaItem {
  objectKey?: string
  srcUrl?: string
  mediaType: 'image' | 'video'
  caption?: string
}

/** A top-level comment on an achievement. */
export interface AchievementComment {
  id: string
  achievementId: string
  authorSub: string
  parentId?: string | null
  body: string
  createdAt: number
}

/** How many times each reaction type has been awarded. */
export type AchievementReactionCounts = Record<AchievementReaction, number>

/** Full achievement detail, everything needed for the wall page. */
export interface AchievementDetail extends AchievementSummary {
  media: AchievementMediaItem[]
  reactions: AchievementReactionCounts
  comments: AchievementComment[]
}

/** Summary for a single achievement card on the wall. */
export interface AchievementCard {
  id: string
  title: string
  category: AchievementCategory
  authorName: string
  authorAvatarKey: string | null
  authorPicture: string | null
  createdAt: number
  achievedOn?: string
  previewImage?: string | null
  previewTitle?: string | null
  distanceKm?: number | null
  elevationM?: number | null
  durationMin?: number | null
  previewSite?: string | null
  featured: boolean
  status: 'pending' | 'published' | 'rejected'
  commentCount: number
  reactions: AchievementReactionCounts
  bookmarked?: boolean
  mine?: AchievementReaction | null
}

/** Data for the featured carousel at the top of the achievements page. */
export interface FeaturedAchievement {
  achievement: AchievementCard
  authorName: string
  authorAvatarKey: string | null
  authorPicture: string | null
  hikerLevel: string
  badge?: string
}

/** The social sharing payload when a member shares an achievement link. */
export interface AchievementSharePayload {
  title: string
  description: string | null
  image: string | null
  url: string
  site?: string
  titleEncoded?: string
}


// ---------------------------------------------------------------------------
// My Adventure Passport
// ---------------------------------------------------------------------------

export type PassportPlaceKind = 'mountain' | 'wadi' | 'trail' | 'region'

export interface PassportHike {
  id: string
  source: 'log' | 'attendance'
  title: string
  date: string
  tripId: string | null
  trailId: string | null
  region: string | null
  emirate: string | null
  distanceKm: number | null
  elevationM: number | null
  durationMin: number | null
  photoUrl: string | null
  hue: number | null
}

export interface PassportPlace {
  key: string
  name: string
  kind: PassportPlaceKind
  region: string | null
  firstOn: string
  visits: number
}

export interface PassportStats {
  emirates?: number
  summits?: number
  sunriseHikes?: number
  bestMonth?: { month: string; hikes: number } | null
  hikes: number
  distanceKm: number | null
  elevationM: number | null
  durationMin: number | null
  trails: number
  places: number
  regions: number
  firstHike: string | null
  lastHike: string | null
  longestHike: { title: string; date: string; distanceKm: number } | null
  highestClimb: { title: string; date: string; elevationM: number } | null
  /** Verified environmental contributions (env_contributions) only. */
  envTotal?: number
  envCleanup?: number
  envWadi?: number
  envMountain?: number
  envAwareness?: number
  /** Confirmed Photo of the Month wins only. */
  photoWins?: number
  /** Approved Photo of the Month entries. */
  photoApproved?: number
  /** Votes on the member's best winning photograph. */
  photoBestVotes?: number
}

export interface PassportBadge {
  key: string
  label: string
  detail: string
  stat: string
  threshold: number
  earnedOn: string | null
  category?: string
  metal?: 'bronze' | 'silver' | 'gold' | 'special' | string
  icon?: string
  active?: boolean
  progress?: number
  artworkUrl?: string | null
  qualifyingTitle?: string | null
  qualifyingDate?: string | null
  source?: string
  unit?: string
  activeByDefault?: boolean
}

export interface PassportYear {
  year: number
  hikes: number
  distanceKm: number
  elevationM: number
  newTrails: number
}

export interface PassportMilestone {
  yearNumber: number
  from: string
  to: string
  hikes: number
}

export interface PassportIssue {
  hikeTitle: string
  date: string
  issue: string
}

export interface PassportIdentity {
  sub: string
  name: string
  picture: string | null
  avatarKey: string | null
  membershipNumber: string | null
  joinedAt: number
  issuedAt: number
}

export interface PassportShareSettings {
  token: string | null
  showPhoto: boolean
  showMembershipNumber: boolean
  showHistory: boolean
}

export interface PassportData {
  identity: PassportIdentity
  stats: PassportStats
  hikes: PassportHike[]
  places: PassportPlace[]
  badges: PassportBadge[]
  collection?: PassportBadge[]
  notifyBadges?: boolean
  byYear: PassportYear[]
  milestones: PassportMilestone[]
  issues?: PassportIssue[]
  share: PassportShareSettings
}

export interface PassportSharedView {
  name: string
  picture: string | null
  membershipNumber: string | null
  joinedAt: number
  stats: Pick<PassportStats, 'hikes' | 'distanceKm' | 'elevationM' | 'trails' | 'places' | 'regions' | 'envTotal'>
  badges: { key: string; label: string; earnedOn: string | null }[]
  hikes: { title: string; date: string; distanceKm: number | null; elevationM: number | null }[]
}
export interface PassportAdminMember {
  sub: string
  name: string
  membershipNumber: string | null
  joinedAt: number
  logs: number
  marks: number
  logsWithoutDistance: number
}
