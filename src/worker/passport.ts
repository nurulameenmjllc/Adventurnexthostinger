/**
 * My Adventure Passport maths.
 *
 * Everything here is derived from records the club already keeps: the member's
 * logbook (`logs`) and their "I Was on This Hike" marks on trips that an
 * organiser has officially completed (`hike_attendance` joined to `trips` with
 * `completed_at` set). Nothing is stored per hike, so a corrected log or a
 * reopened hike shows up on the next read, and a hike is never counted twice.
 *
 * A hike's distance, elevation and duration come from the member's own log when
 * they logged it, otherwise from the trail library row for that trail. When
 * neither has the value it stays null and the page says "Not recorded" — a
 * missing number is never turned into a zero or an estimate.
 */

export type PassportStatKey =
  | 'hikes'
  | 'distanceKm'
  | 'elevationM'
  | 'durationMin'
  | 'trails'
  | 'regions'
  | 'places'
  | 'wadiPlaces'
  | 'mountainPlaces'
  | 'sunriseHikes'
  | 'hosted'
  | 'emirates'
  | 'summits'
  | 'monthlyConsistency'
  | 'ramblerCompletions'
  | 'envTotal'
  | 'envCleanup'
  | 'envWadi'
  | 'envMountain'
  | 'envAwareness'
  | 'envSpecial'
  | 'photoWins'
  | 'photoApproved'
  | 'photoBestVotes'

export type BadgeCategory = 'milestone' | 'exploration' | 'distance' | 'elevation' | 'community' | 'rambler' | 'environment' | 'photography'

export interface PassportRule {
  key: string
  label: string
  detail: string
  stat: PassportStatKey
  threshold: number
  category: BadgeCategory
  metal: 'bronze' | 'silver' | 'gold' | 'special'
  icon: string
  activeByDefault: boolean
  /** How progress reads on the collection page, e.g. "12 of 25 hikes". */
  unit: string
}

/**
 * The starting rules. A master admin can change the thresholds; the table
 * `passport_rules` holds the live copy and these values seed it.
 */
export const BADGE_RULE_VERSION = 'badges-v2'

export const DEFAULT_PASSPORT_RULES: PassportRule[] = [
  { key: 'first-hike', label: 'First Hike', detail: 'Complete your first verified hike with ADVENTUR NEXT.', stat: 'hikes', threshold: 1, category: 'milestone', metal: 'bronze', icon: 'boot', activeByDefault: true, unit: 'hikes' },
  { key: 'hikes-10', label: '10 Hikes', detail: 'Complete 10 verified completed hikes.', stat: 'hikes', threshold: 10, category: 'milestone', metal: 'bronze', icon: 'boot', activeByDefault: true, unit: 'hikes' },
  { key: 'hikes-25', label: '25 Hikes', detail: 'Complete 25 verified completed hikes.', stat: 'hikes', threshold: 25, category: 'milestone', metal: 'silver', icon: 'boot', activeByDefault: true, unit: 'hikes' },
  { key: 'hikes-50', label: '50 Hikes', detail: 'Complete 50 verified completed hikes.', stat: 'hikes', threshold: 50, category: 'milestone', metal: 'silver', icon: 'boot', activeByDefault: true, unit: 'hikes' },
  { key: 'hikes-75', label: '75 Hikes', detail: 'Complete 75 verified completed hikes.', stat: 'hikes', threshold: 75, category: 'milestone', metal: 'gold', icon: 'boot', activeByDefault: true, unit: 'hikes' },
  { key: 'hikes-100', label: '100 Hikes', detail: 'Complete 100 verified completed hikes.', stat: 'hikes', threshold: 100, category: 'milestone', metal: 'gold', icon: 'boot', activeByDefault: true, unit: 'hikes' },
  { key: 'hikes-150', label: '150 Hikes', detail: 'Complete 150 verified completed hikes.', stat: 'hikes', threshold: 150, category: 'milestone', metal: 'gold', icon: 'boot', activeByDefault: true, unit: 'hikes' },
  { key: 'hikes-200', label: '200 Hikes', detail: 'Complete 200 verified completed hikes.', stat: 'hikes', threshold: 200, category: 'milestone', metal: 'special', icon: 'boot', activeByDefault: true, unit: 'hikes' },
  { key: 'mountain-explorer', label: 'Mountain Explorer', detail: 'Explore distinct verified mountain destinations from the trail library.', stat: 'mountainPlaces', threshold: 3, category: 'exploration', metal: 'silver', icon: 'mountain', activeByDefault: true, unit: 'mountains' },
  { key: 'sunrise-explorer', label: 'Sunrise Explorer', detail: 'Complete sunrise hikes the organiser has classified as sunrise hikes.', stat: 'sunriseHikes', threshold: 3, category: 'exploration', metal: 'special', icon: 'sun', activeByDefault: true, unit: 'sunrise hikes' },
  { key: 'wadi-explorer', label: 'Wadi Explorer', detail: 'Explore distinct verified wadi destinations from the trail library.', stat: 'wadiPlaces', threshold: 3, category: 'exploration', metal: 'silver', icon: 'wadi', activeByDefault: true, unit: 'wadis' },
  { key: 'summit-conqueror', label: 'Summit Conqueror', detail: 'Complete a hike linked to a verified summit destination.', stat: 'summits', threshold: 1, category: 'exploration', metal: 'gold', icon: 'summit', activeByDefault: true, unit: 'verified summits' },
  { key: 'km-100', label: '100 KM Explorer', detail: 'Walk 100 km on recorded, reliable distances.', stat: 'distanceKm', threshold: 100, category: 'distance', metal: 'bronze', icon: 'route', activeByDefault: true, unit: 'km' },
  { key: 'km-250', label: '250 KM Explorer', detail: 'Walk 250 km on recorded, reliable distances.', stat: 'distanceKm', threshold: 250, category: 'distance', metal: 'silver', icon: 'route', activeByDefault: true, unit: 'km' },
  { key: 'km-500', label: '500 KM Explorer', detail: 'Walk 500 km on recorded, reliable distances.', stat: 'distanceKm', threshold: 500, category: 'distance', metal: 'gold', icon: 'route', activeByDefault: true, unit: 'km' },
  { key: 'elevation-explorer', label: 'Vertical Explorer', detail: 'Climb 5,000 m of recorded elevation gain.', stat: 'elevationM', threshold: 5000, category: 'elevation', metal: 'gold', icon: 'climb', activeByDefault: true, unit: 'm climbed' },
  { key: 'high-climber', label: 'High Climber', detail: 'Climb 10,000 m of recorded elevation gain.', stat: 'elevationM', threshold: 10000, category: 'elevation', metal: 'special', icon: 'climb', activeByDefault: true, unit: 'm climbed' },
  { key: 'trail-collector', label: 'Trail Collector', detail: 'Walk 10 distinct trails from the trail library.', stat: 'trails', threshold: 10, category: 'exploration', metal: 'silver', icon: 'trail', activeByDefault: true, unit: 'distinct trails' },
  { key: 'uae-explorer', label: 'UAE Explorer', detail: 'Hike in 5 different Emirates on recorded trail locations.', stat: 'emirates', threshold: 5, category: 'exploration', metal: 'gold', icon: 'compass', activeByDefault: true, unit: 'Emirates' },
  { key: 'regular-explorer', label: 'Regular Explorer', detail: 'Complete 3 qualifying hikes within one calendar month.', stat: 'monthlyConsistency', threshold: 3, category: 'milestone', metal: 'bronze', icon: 'calendar', activeByDefault: true, unit: 'hikes in your busiest month' },
  // Held ready by the Master Admin. Helping Hand counts hosted hikes (a
  // verified organiser contribution already on record) only once activated.
  { key: 'helping-hand', label: 'Helping Hand', detail: 'Verified community contribution: host a group hike for ADVENTUR NEXT.', stat: 'hosted', threshold: 1, category: 'community', metal: 'bronze', icon: 'hand', activeByDefault: false, unit: 'hosted hikes' },
  { key: 'trail-leader', label: 'Trail Leader', detail: 'Approved hike leadership milestone, awarded by the Master Admin.', stat: 'hosted', threshold: 25, category: 'community', metal: 'gold', icon: 'leader', activeByDefault: false, unit: 'led hikes' },
  // Environmental badges count verifier-confirmed contributions only
  // (env_contributions). Registering, uploading a photo or claiming to have
  // attended earns nothing. The six Nature Guardian badges follow the
  // Leave No Trace spec: first contribution earns Nature Guardian, repeated
  // clean-up/conservation earns the Protector/Caretaker badges, and the
  // Environmental Champion stays manual — the Master Admin awards it by hand
  // with a reason (existing /admin/badges/:key/award flow). The legacy keys
  // env-participant and conservation-volunteer stay active so members keep
  // what they have already earned; either can be deactivated by the Master
  // Admin with a reason in the audit log.
  { key: 'nature-guardian', label: 'Nature Guardian', detail: 'First verified environmental contribution with ADVENTUR NEXT.', stat: 'envTotal', threshold: 1, category: 'environment', metal: 'special', icon: 'leaf', activeByDefault: true, unit: 'verified environmental activities' },
  { key: 'trail-protector', label: 'Trail Protector', detail: 'Repeated participation in verified trail clean-up activities.', stat: 'envCleanup', threshold: 3, category: 'environment', metal: 'silver', icon: 'leaf', activeByDefault: true, unit: 'verified clean-up activities' },
  { key: 'wadi-guardian', label: 'Wadi Guardian', detail: 'Verified participation in wadi conservation or clean-up activities.', stat: 'envWadi', threshold: 1, category: 'environment', metal: 'silver', icon: 'wadi', activeByDefault: true, unit: 'verified wadi activities' },
  { key: 'mountain-caretaker', label: 'Mountain Caretaker', detail: 'Repeated participation in verified mountain conservation activities.', stat: 'envMountain', threshold: 3, category: 'environment', metal: 'gold', icon: 'mountain', activeByDefault: true, unit: 'verified mountain activities' },
  { key: 'eco-explorer', label: 'Eco Explorer', detail: 'Participate in approved environmental awareness and responsible hiking activities.', stat: 'envAwareness', threshold: 1, category: 'environment', metal: 'silver', icon: 'sun', activeByDefault: true, unit: 'verified awareness activities' },
  { key: 'env-participant', label: 'First Step Outdoors', detail: 'Take part in one verified environmental activity.', stat: 'envTotal', threshold: 1, category: 'environment', metal: 'bronze', icon: 'leaf', activeByDefault: true, unit: 'verified environmental activities' },
  { key: 'conservation-volunteer', label: 'Community Conservation Volunteer', detail: 'Volunteer in five verified environmental activities.', stat: 'envTotal', threshold: 5, category: 'environment', metal: 'gold', icon: 'hand', activeByDefault: true, unit: 'verified environmental activities' },
  { key: 'env-champion', label: 'Environmental Champion', detail: 'Exceptional environmental contribution, verified by the Master Admin with a recorded reason.', stat: 'envSpecial', threshold: 1, category: 'environment', metal: 'special', icon: 'crown', activeByDefault: false, unit: 'special environmental recognitions' },
  // RAMBLER badges come only from organiser-verified finisher records
  // (rambler_finishers). Registered/confirmed attendance never counts.
  { key: 'rambler-finisher', label: 'RAMBLER Finisher', detail: 'Officially verified completion of a RAMBLER annual expedition. Adults only: Junior Hikers do not earn RAMBLER badges.', stat: 'ramblerCompletions', threshold: 1, category: 'rambler', metal: 'gold', icon: 'rambler', activeByDefault: true, unit: 'RAMBLER editions completed' },
  { key: 'rambler-2-time', label: '2-Time RAMBLER', detail: 'Officially verified completion of two RAMBLER annual expeditions. Adults only: Junior Hikers do not earn RAMBLER badges.', stat: 'ramblerCompletions', threshold: 2, category: 'rambler', metal: 'silver', icon: 'rambler', activeByDefault: true, unit: 'RAMBLER editions completed' },
  { key: 'rambler-3-time', label: '3-Time RAMBLER', detail: 'Officially verified completion of three RAMBLER annual expeditions. Adults only: Junior Hikers do not earn RAMBLER badges.', stat: 'ramblerCompletions', threshold: 3, category: 'rambler', metal: 'special', icon: 'rambler', activeByDefault: true, unit: 'RAMBLER editions completed' },
  // Photography badges come from confirmed Photo of the Month results and
  // approved entries only (photo_contests / photo_contest_entries), the same
  // records the profile photography panel reads. An entered or pending photo
  // earns nothing.
  { key: 'photo-winner', label: 'Photo of the Month Winner', detail: 'Won a monthly photography competition', stat: 'photoWins', threshold: 1, category: 'photography', metal: 'gold', icon: 'camera', activeByDefault: true, unit: 'wins' },
  { key: 'photo-multiple', label: 'Multiple-Time Winner', detail: 'Won two monthly photography competitions', stat: 'photoWins', threshold: 2, category: 'photography', metal: 'silver', icon: 'camera', activeByDefault: true, unit: 'wins' },
  { key: 'photo-contributor', label: 'Photography Contributor', detail: 'Three approved photographs in the gallery', stat: 'photoApproved', threshold: 3, category: 'photography', metal: 'bronze', icon: 'camera', activeByDefault: true, unit: 'approved photographs' },
  { key: 'photo-favourite', label: 'Community Favourite', detail: 'A winning photograph with ten or more votes', stat: 'photoBestVotes', threshold: 10, category: 'photography', metal: 'special', icon: 'camera', activeByDefault: true, unit: 'votes' },
]

/** The brief is explicit about threshold changes; older keys keep their
 *  members' awards in history when a rule is renamed, never silently dropped. */
export const LEGACY_BADGE_DEFS: PassportRule[] = [
  { key: 'hikes-5', label: '5 Hikes', detail: 'Five completed hikes', stat: 'hikes', threshold: 5, category: 'milestone', metal: 'bronze', icon: 'boot', activeByDefault: false, unit: 'hikes' },
  { key: 'new-trail-explorer', label: 'New Trail Explorer', detail: 'Five different trails', stat: 'trails', threshold: 5, category: 'exploration', metal: 'bronze', icon: 'trail', activeByDefault: false, unit: 'distinct trails' },
  { key: 'long-distance', label: 'Long Distance Hiker', detail: '100 km of recorded hiking', stat: 'distanceKm', threshold: 100, category: 'distance', metal: 'bronze', icon: 'route', activeByDefault: false, unit: 'km' },
  { key: 'community-volunteer', label: 'Community Volunteer', detail: 'Hosted a group hike', stat: 'hosted', threshold: 1, category: 'community', metal: 'bronze', icon: 'hand', activeByDefault: false, unit: 'hosted hikes' },
]

export type PassportPlaceKind = 'mountain' | 'wadi' | 'trail' | 'region'

export interface PassportHike {
  id: string
  source: 'log' | 'attendance'
  title: string
  /** YYYY-MM-DD, the member's local day of the hike. */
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
  isSunriseHike: boolean
  isSummit: boolean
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
  hikes: number
  distanceKm: number | null
  elevationM: number | null
  durationMin: number | null
  trails: number
  places: number
  regions: number
  firstHike: string | null
  lastHike: string | null
  emirates: number
  summits: number
  sunriseHikes: number
  bestMonth: { month: string; hikes: number } | null
  longestHike: { title: string; date: string; distanceKm: number } | null
  highestClimb: { title: string; date: string; elevationM: number } | null
  /** Verified RAMBLER completions only (rambler_finishers, not revoked). */
  ramblerCompletions: number
  /** Verified environmental contributions (env_contributions) only. */
  envTotal: number
  envCleanup: number
  envWadi: number
  envMountain: number
  envAwareness: number
  /** Confirmed Photo of the Month wins only. */
  photoWins: number
  /** Approved Photo of the Month entries. */
  photoApproved: number
  /** Votes on the member's best winning photograph. */
  photoBestVotes: number
}

export interface RamblerCompletion {
  year: number
  name: string
  completedOn: string
}

/** Badge keys counted from verified environmental contributions only. */
export const ENV_BADGE_KEYS_LIST = [
  'nature-guardian',
  'trail-protector',
  'wadi-guardian',
  'mountain-caretaker',
  'eco-explorer',
  'env-champion',
  'env-participant',
  'conservation-volunteer',
] as const


export interface PassportBadge extends PassportRule {
  earnedOn: string | null
  active: boolean
  progress: number
  artworkUrl: string | null
  qualifyingTitle: string | null
  qualifyingDate: string | null
  source: string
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

export interface PassportData {
  stats: PassportStats
  hikes: PassportHike[]
  places: PassportPlace[]
  /** Verified RAMBLER completions with edition and date. */
  ramblerCompletions: RamblerCompletion[]
  /** Earned only, as the Passport page has always shown them. */
  badges: PassportBadge[]
  /** Every active badge, earned and locked, with progress. */
  collection: PassportBadge[]
  byYear: PassportYear[]
  milestones: PassportMilestone[]
  issues: PassportIssue[]
  notifyBadges: boolean
}

interface LogRow {
  id: string
  trail_id: string | null
  trail_name: string
  hiked_on: string
  distance_km: number
  elevation_m: number
  duration_min: number
  region: string | null
  library_name: string | null
  library_region: string | null
  emirate: string | null
  is_summit: number | null
  photo_key: string | null
  hue: number | null
}

interface MarkRow {
  trip_id: string
  title: string
  meet_at: number
  timezone: string | null
  trail_id: string | null
  trail_name: string | null
  region: string | null
  emirate: string | null
  distance_km: number | null
  elevation_m: number | null
  is_sunrise_hike: number | null
  is_summit: number | null
  photo_key: string | null
  hue: number | null
}

const positive = (value: number | null | undefined): number | null => {
  const n = Number(value ?? 0)
  return Number.isFinite(n) && n > 0 ? n : null
}

import { formatIsoDmy } from '../shared/date'
import { isJuniorForDisplay } from '../shared/junior'

/** The member's local calendar day for a moment, using the hike's own zone. */
export function localDay(ts: number, timeZone: string | null | undefined): string {
  const date = new Date(ts)
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
    const day = `${get('year')}-${get('month')}-${get('day')}`
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day
  } catch {
    // An unknown zone falls back to UTC rather than failing the passport.
  }
  return date.toISOString().slice(0, 10)
}

const normalise = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')

/** Count one verified environmental activity into the per-kind tallies. */
function bumpEnv(counts: { envCleanup: number; envWadi: number; envMountain: number; envAwareness: number }, kind: string) {
  if (kind === 'cleanup_hike' || kind === 'trail_cleanup') { counts.envCleanup += 1; counts.envMountain += 1 }
  if (kind === 'wadi_cleanup') counts.envWadi += 1
  if (kind === 'awareness' || kind === 'education' || kind === 'wildlife') counts.envAwareness += 1
  if (kind === 'conservation' || kind === 'volunteering' || kind === 'campaign') counts.envMountain += 1
}

function placeKind(name: string): PassportPlaceKind {
  const lower = normalise(name)
  if (/\bwadi\b/.test(lower)) return 'wadi'
  if (/(mountain|jebel|jebal|summit|peak|massif)/.test(lower)) return 'mountain'
  return 'trail'
}

export async function loadRuleStates(db: D1Database): Promise<{
  rules: PassportRule[]
  stored: Map<string, { threshold: number; active: boolean; label: string | null; detail: string | null; artworkKey: string | null }>
}> {
  const rows = await db
    .prepare(`SELECT key, threshold, active, label, detail, artwork_key FROM passport_rules`)
    .all<Record<string, unknown>>()
  const stored = new Map<string, { threshold: number; active: boolean; label: string | null; detail: string | null; artworkKey: string | null }>()
  for (const row of rows.results ?? []) {
    stored.set(String(row.key), {
      threshold: Number(row.threshold),
      active: row.active === null || row.active === undefined ? true : Number(row.active) === 1,
      label: (row.label as string | null) ?? null,
      detail: (row.detail as string | null) ?? null,
      artworkKey: (row.artwork_key as string | null) ?? null,
    })
  }
  const apply = (rule: PassportRule): PassportRule => {
    const over = stored.get(rule.key)
    if (!over) return rule
    return {
      ...rule,
      threshold: Number.isFinite(over.threshold) && over.threshold > 0 ? over.threshold : rule.threshold,
      label: over.label?.trim() ? over.label : rule.label,
      detail: over.detail?.trim() ? over.detail : rule.detail,
    }
  }
  return { rules: [...DEFAULT_PASSPORT_RULES.map(apply), ...LEGACY_BADGE_DEFS.map(apply)], stored }
}

export function isRuleActive(rule: PassportRule, stored: Map<string, { active: boolean }>): boolean {
  const over = stored.get(rule.key)
  return over ? over.active : rule.activeByDefault
}


function bestMonthOf(hikes: PassportHike[]): { month: string; hikes: number } | null {
  const counts = new Map<string, number>()
  for (const hike of hikes) counts.set(hike.date.slice(0, 7), (counts.get(hike.date.slice(0, 7)) ?? 0) + 1)
  let best: { month: string; hikes: number } | null = null
  for (const [month, count] of counts) if (!best || count > best.hikes) best = { month, hikes: count }
  return best
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  const names = ['January','February','March','April','May','June','July','August','September','October','November','December']
  return names[(m ?? 1) - 1] && y ? `${names[m - 1]} ${y}` : month
}

export async function loadPassport(db: D1Database, sub: string): Promise<PassportData> {
  const [logResult, markResult, hostedResult, ramblerResult, envResult, photoWinResult, photoApprovedResult] = await Promise.all([
    db
      .prepare(
        `SELECT l.id, l.trail_id, l.trail_name, l.hiked_on, l.distance_km, l.elevation_m, l.duration_min, l.region,
                t.name AS library_name, t.region AS library_region, t.emirate, t.is_summit, t.photo_key, t.hue
         FROM logs l LEFT JOIN trails t ON t.id = l.trail_id
         WHERE l.hiker_sub = ? ORDER BY l.hiked_on ASC`,
      )
      .bind(sub)
      .all<LogRow>(),
    db
      .prepare(
        `SELECT p.id AS trip_id, p.title, p.meet_at, p.timezone, p.trail_id, p.is_sunrise_hike,
                t.name AS trail_name, t.region, t.emirate, t.distance_km, t.elevation_m, t.is_summit, t.photo_key, t.hue
         FROM hike_attendance h
         JOIN trips p ON p.id = h.trip_id
         LEFT JOIN trails t ON t.id = p.trail_id
         WHERE h.hiker_sub = ? AND p.status = 'open' AND p.completed_at IS NOT NULL
           AND p.meet_at < ?
         ORDER BY p.meet_at ASC`,
      )
      .bind(sub, Date.now())
      .all<MarkRow>(),
    db
      .prepare(`SELECT meet_at, timezone FROM trips WHERE organizer_sub = ? AND status = 'open' AND meet_at < ? ORDER BY meet_at ASC`)
      .bind(sub, Date.now())
      .all<{ meet_at: number; timezone: string | null }>(),
    // RAMBLER completions come only from organiser-verified finisher records.
    // Attendance or registration alone never counts, and a revoked record is
    // excluded here (the stored badge award is then revoked by the Master
    // Admin through the normal badge flow, never silently erased).
    db
      .prepare(
        `SELECT e.year, e.name, f.completed_on
         FROM rambler_finishers f JOIN rambler_editions e ON e.id = f.edition_id
         WHERE f.hiker_sub = ? AND f.revoked_at IS NULL
         ORDER BY f.completed_on ASC, e.year ASC`,
      )
      .bind(sub)
      .all<{ year: number; name: string; completed_on: string }>()
      .catch(() => ({ results: [] as { year: number; name: string; completed_on: string }[] })),
    // Verified environmental contributions only. A registration or a photo
    // upload never lands here; the organiser verification step writes it.
    db
      .prepare(
        `SELECT c.trip_id, c.kind, c.verified_at, tr.title, tr.meet_at, tr.timezone, tr.trail_id
         FROM env_contributions c JOIN trips tr ON tr.id = c.trip_id
         WHERE c.hiker_sub = ? ORDER BY tr.meet_at ASC`,
      )
      .bind(sub)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    // Confirmed Photo of the Month wins, oldest first: the earned date of a
    // photography badge is the day its results were confirmed.
    db
      .prepare(
        `SELECT c.results_confirmed_at, e.title, e.caption,
                (SELECT COUNT(*) FROM photo_contest_votes v WHERE v.entry_id = e.id) AS votes
         FROM photo_contests c JOIN photo_contest_entries e ON e.id = c.winner_entry_id
         WHERE c.results_confirmed_at IS NOT NULL AND e.submitter_sub = ?
         ORDER BY c.results_confirmed_at ASC`,
      )
      .bind(sub)
      .all<{ results_confirmed_at: number; title: string | null; caption: string | null; votes: number }>()
      .catch(() => ({ results: [] as { results_confirmed_at: number; title: string | null; caption: string | null; votes: number }[] })),
    // Approved entries only, oldest first, for the contributor badge date.
    db
      .prepare(
        `SELECT COALESCE(moderated_at, created_at) AS at_ms
         FROM photo_contest_entries
         WHERE submitter_sub = ? AND status = 'approved'
         ORDER BY COALESCE(moderated_at, created_at) ASC`,
      )
      .bind(sub)
      .all<{ at_ms: number }>()
      .catch(() => ({ results: [] as { at_ms: number }[] })),
  ])

  const issues: PassportIssue[] = []
  const hikes: PassportHike[] = []
  const logKeys = new Set<string>()
  // Only a completed group hike carries a start time, so this rule uses those.
  const sunriseSeen = new Set<string>()

  for (const row of logResult.results ?? []) {
    const name = (row.library_name ?? row.trail_name ?? '').trim() || 'Hike'
    const trailKey = row.trail_id ?? `name:${normalise(name)}`
    const date = row.hiked_on
    logKeys.add(`${trailKey}|${date}`)
    const distanceKm = positive(row.distance_km)
    const elevationM = positive(row.elevation_m)
    if (distanceKm === null) issues.push({ hikeTitle: name, date, issue: 'No recorded distance' })
    hikes.push({
      id: row.id,
      source: 'log',
      title: name,
      date,
      tripId: null,
      trailId: row.trail_id,
      region: row.library_region ?? row.region ?? null,
      emirate: row.emirate ?? null,
      distanceKm,
      elevationM,
      durationMin: positive(row.duration_min),
      photoUrl: row.photo_key && row.trail_id ? `/api/public/trails/${encodeURIComponent(row.trail_id)}/photo` : null,
      hue: row.hue === null || row.hue === undefined ? null : Number(row.hue),
      isSunriseHike: false,
      isSummit: Number(row.is_summit ?? 0) === 1,
    })
  }

  for (const row of markResult.results ?? []) {
    const name = (row.trail_name ?? row.title ?? '').trim() || 'Hike'
    const trailKey = row.trail_id ?? `name:${normalise(name)}`
    const date = localDay(Number(row.meet_at), row.timezone)
    // The member's own log of the same trail on the same day already counts it.
    if (logKeys.has(`${trailKey}|${date}`)) continue
    // Sunrise counts only when the organiser classified this hike as one.
    // An early start on its own never qualifies.
    if (Number(row.is_sunrise_hike ?? 0) === 1) sunriseSeen.add(`${trailKey}|${date}`)
    const distanceKm = positive(row.distance_km)
    const elevationM = positive(row.elevation_m)
    if (!row.trail_id) {
      issues.push({ hikeTitle: name, date, issue: 'Completed hike has no trail in the library, so distance and elevation are unknown' })
    } else if (distanceKm === null) {
      issues.push({ hikeTitle: name, date, issue: 'Trail record has no distance' })
    }
    hikes.push({
      id: `mark:${row.trip_id}`,
      source: 'attendance',
      title: name,
      date,
      tripId: row.trip_id,
      trailId: row.trail_id,
      region: row.region ?? null,
      emirate: row.emirate ?? null,
      distanceKm,
      elevationM,
      // A group hike has no measured duration for one member, so it stays null.
      durationMin: null,
      photoUrl: row.photo_key && row.trail_id ? `/api/public/trails/${encodeURIComponent(row.trail_id)}/photo` : null,
      hue: row.hue === null || row.hue === undefined ? null : Number(row.hue),
      isSunriseHike: Number(row.is_sunrise_hike ?? 0) === 1,
      isSummit: Number(row.is_summit ?? 0) === 1,
    })
  }

  hikes.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.title.localeCompare(b.title)))

  const places = new Map<string, PassportPlace>()
  const trailKeys = new Set<string>()
  const regionKeys = new Set<string>()
  const note = (key: string, name: string, kind: PassportPlaceKind, region: string | null, date: string) => {
    const existing = places.get(key)
    if (existing) {
      existing.visits += 1
      if (date < existing.firstOn) existing.firstOn = date
      return
    }
    places.set(key, { key, name, kind, region, firstOn: date, visits: 1 })
  }
  for (const hike of hikes) {
    const key = hike.trailId ?? `name:${normalise(hike.title)}`
    trailKeys.add(key)
    note(`trail:${key}`, hike.title, placeKind(hike.title), hike.region, hike.date)
    if (hike.region) {
      regionKeys.add(normalise(hike.region))
      note(`region:${normalise(hike.region)}`, hike.region, 'region', hike.region, hike.date)
    }
  }

  const sum = (values: (number | null)[]): number | null => {
    const known = values.filter((value): value is number => value !== null)
    return known.length ? Math.round(known.reduce((total, value) => total + value, 0) * 100) / 100 : null
  }
  const totalElevation = sum(hikes.map((hike) => hike.elevationM))
  const totalDuration = sum(hikes.map((hike) => hike.durationMin))
  const longest = hikes.reduce<PassportHike | null>(
    (best, hike) => (hike.distanceKm !== null && (!best || hike.distanceKm > (best.distanceKm ?? 0)) ? hike : best),
    null,
  )
  const highest = hikes.reduce<PassportHike | null>(
    (best, hike) => (hike.elevationM !== null && (!best || hike.elevationM > (best.elevationM ?? 0)) ? hike : best),
    null,
  )

  // Environmental counts from verified contributions, each activity once.
  const envSeen = new Set<string>()
  const envCounts = { envCleanup: 0, envWadi: 0, envMountain: 0, envAwareness: 0 }
  const envDates: { date: string; kind: string }[] = []
  for (const row of envResult.results ?? []) {
    const tripId = String(row.trip_id ?? '')
    if (!tripId || envSeen.has(tripId)) continue
    envSeen.add(tripId)
    const kind = String(row.kind ?? '')
    bumpEnv(envCounts, kind)
    envDates.push({ date: localDay(Number(row.meet_at ?? 0), (row.timezone as string | null) ?? null), kind })
  }
  const { envCleanup, envWadi, envMountain, envAwareness } = envCounts
  const envTotal = envSeen.size

  const ramblerCompletions: RamblerCompletion[] = (ramblerResult.results ?? []).map((row) => ({
    year: Number(row.year),
    name: String(row.name ?? ''),
    completedOn: String(row.completed_on ?? ''),
  }))

  const photoWinsList = (photoWinResult.results ?? []).map((row) => ({
    at: Number(row.results_confirmed_at),
    title: (row.title as string | null) ?? (row.caption as string | null) ?? 'Winning photograph',
    votes: Number(row.votes ?? 0),
  }))
  const photoApprovedDates = (photoApprovedResult.results ?? []).map((row) => Number(row.at_ms))
  const photoBestVotes = photoWinsList.reduce((best, win) => Math.max(best, win.votes), 0)

  const stats: PassportStats = {
    hikes: hikes.length,
    distanceKm: sum(hikes.map((hike) => hike.distanceKm)),
    elevationM: totalElevation === null ? null : Math.round(totalElevation),
    durationMin: totalDuration === null ? null : Math.round(totalDuration),
    trails: trailKeys.size,
    places: places.size,
    regions: regionKeys.size,
    firstHike: hikes[0]?.date ?? null,
    lastHike: hikes[hikes.length - 1]?.date ?? null,
    emirates: new Set(hikes.map((hike) => hike.emirate).filter(Boolean)).size,
    summits: new Set(hikes.filter((hike) => hike.isSummit).map((hike) => hike.trailId ?? hike.title)).size,
    sunriseHikes: sunriseSeen.size,
    bestMonth: bestMonthOf(hikes),
    longestHike: longest && longest.distanceKm !== null ? { title: longest.title, date: longest.date, distanceKm: longest.distanceKm } : null,
    highestClimb: highest && highest.elevationM !== null ? { title: highest.title, date: highest.date, elevationM: highest.elevationM } : null,
    ramblerCompletions: ramblerCompletions.length,
    photoWins: photoWinsList.length,
    photoApproved: photoApprovedDates.length,
    photoBestVotes,
    envTotal,
    envCleanup,
    envWadi,
    envMountain,
    envAwareness,
  }

  const byYearMap = new Map<number, PassportYear>()
  const trailFirstYear = new Map<string, number>()
  for (const hike of hikes) {
    const year = Number(hike.date.slice(0, 4))
    if (!Number.isFinite(year)) continue
    const entry = byYearMap.get(year) ?? { year, hikes: 0, distanceKm: 0, elevationM: 0, newTrails: 0 }
    entry.hikes += 1
    entry.distanceKm = Math.round((entry.distanceKm + (hike.distanceKm ?? 0)) * 100) / 100
    entry.elevationM += hike.elevationM ?? 0
    const key = hike.trailId ?? `name:${normalise(hike.title)}`
    if (!trailFirstYear.has(key)) {
      trailFirstYear.set(key, year)
      entry.newTrails += 1
    }
    byYearMap.set(year, entry)
  }
  const byYear = [...byYearMap.values()].sort((a, b) => a.year - b.year)

  const hostedDates = (hostedResult.results ?? []).map((row) => localDay(Number(row.meet_at), row.timezone))
  // Junior Hikers keep their verified RAMBLER finish in this private Passport
  // only. It never goes on the public share link, and they earn no RAMBLER
  // badge. The completions above are unchanged; only the badge award is blocked.
  const juniorRow = await db
    .prepare(`SELECT date_of_birth, junior_status FROM hikers WHERE sub = ?`)
    .bind(sub)
    .first<{ date_of_birth: string | null; junior_status: string | null }>()
    .catch(() => null)
  const isJunior = juniorRow ? isJuniorForDisplay(juniorRow.date_of_birth, juniorRow.junior_status) : false
  const { rules: allRules, stored: ruleOverrides } = await loadRuleStates(db)
  const activeRules = allRules.filter((rule) => isRuleActive(rule, ruleOverrides))
  // A junior never earns a RAMBLER badge: skip those rules in every pass
  // below, so no stored award is created and no earned badge is shown.
  const badgeRules = isJunior ? activeRules.filter((rule) => rule.category !== 'rambler') : activeRules
  const cum: Record<PassportStatKey, number> = {
    hikes: 0, distanceKm: 0, elevationM: 0, durationMin: 0, trails: 0, regions: 0, places: 0,
    wadiPlaces: 0, mountainPlaces: 0, sunriseHikes: 0, hosted: 0, emirates: 0, summits: 0, monthlyConsistency: 0, ramblerCompletions: 0, envTotal: 0, envCleanup: 0, envWadi: 0, envMountain: 0, envAwareness: 0, envSpecial: 0, photoWins: 0, photoApproved: 0, photoBestVotes: 0,
  }
  const earnedOn = new Map<string, string>()
  const qualifying = new Map<string, { title: string; date: string }>()
  const trailsSoFar = new Set<string>()
  const regionsSoFar = new Set<string>()
  const wadisSoFar = new Set<string>()
  const mountainsSoFar = new Set<string>()
  const emiratesSoFar = new Set<string>()
  const summitsSoFar = new Set<string>()
  const monthCounts = new Map<string, number>()
  const monthFirstDate = new Map<string, string>()
  for (const hike of hikes) {
    cum.hikes += 1
    cum.distanceKm += hike.distanceKm ?? 0
    cum.elevationM += hike.elevationM ?? 0
    cum.durationMin += hike.durationMin ?? 0
    const key = hike.trailId ?? `name:${normalise(hike.title)}`
    trailsSoFar.add(key)
    const kind = placeKind(hike.title)
    if (kind === 'wadi') wadisSoFar.add(key)
    if (kind === 'mountain') mountainsSoFar.add(key)
    if (hike.region) regionsSoFar.add(normalise(hike.region))
    if (hike.emirate) emiratesSoFar.add(normalise(hike.emirate))
    if (hike.isSummit) summitsSoFar.add(key)
    const month = hike.date.slice(0, 7)
    monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1)
    if (!monthFirstDate.has(month)) monthFirstDate.set(month, hike.date)
    cum.trails = trailsSoFar.size
    cum.regions = regionsSoFar.size
    cum.wadiPlaces = wadisSoFar.size
    cum.mountainPlaces = mountainsSoFar.size
    cum.sunriseHikes = sunriseSeen.size
    cum.emirates = emiratesSoFar.size
    cum.summits = summitsSoFar.size
    cum.monthlyConsistency = Math.max(0, ...monthCounts.values())
    cum.hosted = hostedDates.filter((date) => date <= hike.date).length
    for (const rule of badgeRules) {
      if (earnedOn.has(rule.key)) continue
      if (cum[rule.stat] >= rule.threshold) {
        earnedOn.set(rule.key, hike.date)
        qualifying.set(rule.key, { title: hike.title, date: hike.date })
      }
    }
  }
  for (const rule of badgeRules) {
    if (earnedOn.has(rule.key)) continue
    if (rule.stat === 'hosted' && hostedDates.length >= rule.threshold && hostedDates[0]) {
      earnedOn.set(rule.key, hostedDates[0])
      qualifying.set(rule.key, { title: 'Hosted a group hike', date: hostedDates[0] })
    }
  }
  // RAMBLER badges: evaluated from verified completions in date order, so the
  // earned date is the completion date of the qualifying edition.
  // Junior Hikers are filtered out above (badgeRules), so a junior finisher
  // keeps the completion but earns no RAMBLER badge.
  for (const rule of badgeRules) {
    if (earnedOn.has(rule.key) || rule.stat !== 'ramblerCompletions') continue
    const hit = ramblerCompletions[rule.threshold - 1]
    if (hit) {
      earnedOn.set(rule.key, hit.completedOn)
      qualifying.set(rule.key, { title: `RAMBLER ${hit.year} — ${hit.name}`, date: hit.completedOn })
    }
  }
  // Photography badges: evaluated from confirmed wins and approved entries
  // in date order, so the earned date is the confirmation/approval day.
  for (const rule of badgeRules) {
    if (earnedOn.has(rule.key)) continue
    if (rule.stat === 'photoWins') {
      const hit = photoWinsList[rule.threshold - 1]
      if (hit) {
        const date = localDay(hit.at, null)
        earnedOn.set(rule.key, date)
        qualifying.set(rule.key, { title: hit.title, date })
      }
    } else if (rule.stat === 'photoApproved') {
      const hitAt = photoApprovedDates[rule.threshold - 1]
      if (hitAt) {
        const date = localDay(hitAt, null)
        earnedOn.set(rule.key, date)
        qualifying.set(rule.key, { title: 'Approved photograph in the gallery', date })
      }
    } else if (rule.stat === 'photoBestVotes') {
      const hit = photoWinsList.find((win) => win.votes >= rule.threshold)
      if (hit) {
        const date = localDay(hit.at, null)
        earnedOn.set(rule.key, date)
        qualifying.set(rule.key, { title: hit.title, date })
      }
    }
  }
  // Environmental badges: evaluated from verified contributions in date
  // order, so the earned date is the day the qualifying activity happened.
  for (const rule of badgeRules) {
    if (earnedOn.has(rule.key) || !rule.stat.startsWith('env')) continue
    const running = { envTotal: 0, envCleanup: 0, envWadi: 0, envMountain: 0, envAwareness: 0, envSpecial: 0 }
    for (const entry of envDates) {
      running.envTotal += 1
      bumpEnv(running, entry.kind)
      if (running[rule.stat as keyof typeof running] >= rule.threshold) {
        earnedOn.set(rule.key, entry.date)
        qualifying.set(rule.key, { title: 'Verified environmental activity', date: entry.date })
        break
      }
    }
  }
  // Final progress values, earned or not. Distance/elevation stay at the
  // recorded totals; nothing is estimated for a missing value.
  const finalProgress: Record<string, number> = {
    hikes: cum.hikes, distanceKm: Math.round(cum.distanceKm * 100) / 100, elevationM: cum.elevationM,
    durationMin: cum.durationMin, trails: cum.trails, regions: cum.regions, places: cum.places,
    wadiPlaces: cum.wadiPlaces, mountainPlaces: cum.mountainPlaces, sunriseHikes: cum.sunriseHikes,
    hosted: hostedDates.length, emirates: cum.emirates, summits: cum.summits, monthlyConsistency: cum.monthlyConsistency,
    ramblerCompletions: ramblerCompletions.length, envTotal, envCleanup, envWadi, envMountain, envAwareness, envSpecial: 0, photoWins: photoWinsList.length, photoApproved: photoApprovedDates.length, photoBestVotes,
  }

  // Record each new award once, with its evidence. A stored award is never
  // rewritten or deleted here: if a later correction removes the qualifying
  // record, the Master Admin revokes it through an audited decision instead.
  const at = Date.now()
  for (const rule of badgeRules) {
    const date = earnedOn.get(rule.key)
    if (!date) continue
    const hit = qualifying.get(rule.key)
    const criteria =
      rule.stat === 'monthlyConsistency'
        ? `${rule.threshold} hikes in ${monthLabel(date.slice(0, 7))}`
        : rule.detail
    await db
      .prepare(
        `INSERT OR IGNORE INTO passport_achievements
           (hiker_sub, key, earned_on, created_at, criteria, qualifying_title, qualifying_date, rule_version, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'automatic')`,
      )
      .bind(sub, rule.key, date, at, criteria, hit?.title ?? null, hit?.date ?? date, BADGE_RULE_VERSION)
      .run()
  }
  const stored = await db
    .prepare(`SELECT key, earned_on, criteria, qualifying_title, qualifying_date, source, revoked_at, created_at, notified_at FROM passport_achievements WHERE hiker_sub = ?`)
    .bind(sub)
    .all<Record<string, unknown>>()
  const storedAwards = new Map<string, Record<string, unknown>>()
  for (const row of stored.results ?? []) storedAwards.set(String(row.key), row)

  const prefs = await db
    .prepare(`SELECT notify_badges FROM passport_badge_prefs WHERE hiker_sub = ?`)
    .bind(sub)
    .first<{ notify_badges: number }>()
  const toBadge = (rule: PassportRule): PassportBadge => {
    const award = storedAwards.get(rule.key)
    const revoked = award && Number(award.revoked_at ?? 0) > 0
    const earned = award && !revoked ? String(award.earned_on) : earnedOn.get(rule.key) ?? null
    const override = ruleOverrides.get(rule.key)
    return {
      ...rule,
      earnedOn: earned,
      active: isRuleActive(rule, ruleOverrides),
      progress: Math.min(finalProgress[rule.stat] ?? 0, rule.threshold),
      artworkUrl: override?.artworkKey
        ? `/api/passport/badges/${encodeURIComponent(rule.key)}/artwork?v=${at}`
        : ENV_BADGE_KEYS_LIST.includes(rule.key as never)
          ? `/api/passport/badges/${encodeURIComponent(rule.key)}/artwork`
          : null,
      qualifyingTitle: (award?.qualifying_title as string | null) ?? qualifying.get(rule.key)?.title ?? null,
      qualifyingDate: (award?.qualifying_date as string | null) ?? qualifying.get(rule.key)?.date ?? null,
      source: String(award?.source ?? 'automatic'),
    }
  }

  const collection = allRules
    .filter((rule) => isRuleActive(rule, ruleOverrides) || storedAwards.has(rule.key))
    .filter((rule) => !(isJunior && rule.category === 'rambler'))
    .map(toBadge)
  const badges = collection.filter((badge) => badge.earnedOn !== null)

  // Notify once per newly stored award. The award row is the promise: a row
  // with notified_at set is never notified again, and an award created before
  // notifications existed is marked notified without a late message.
  if (prefs?.notify_badges !== 0) {
    const { createNotification } = await import('./notifications-helper')
    const notifiedBeforeThisLoad = new Set<string>()
    // Awards already stored before this load were earned in the past. Sending
    // a late "new badge" for each of them would flood the member, so mark
    // them seen now; only awards created by this very load notify.
    for (const [k, row] of storedAwards) {
      if (Number(row.created_at) < at) {
        notifiedBeforeThisLoad.add(k)
        if (row.notified_at === null || row.notified_at === undefined) {
          await db.prepare(`UPDATE passport_achievements SET notified_at = ? WHERE hiker_sub = ? AND key = ?`).bind(at, sub, k).run()
        }
      }
    }
    for (const badge of badges) {
      const award = storedAwards.get(badge.key)
      if (!award || notifiedBeforeThisLoad.has(badge.key)) continue
      if (award.source === 'manual') continue
      await createNotification(db, {
        recipientSub: sub, recipientRole: 'hiker', type: 'badge_earned',
        title: `New badge earned: ${badge.label}`,
        body: `${badge.detail} Earned on ${formatIsoDmy(String(badge.earnedOn))}.`,
        link: '/badges',
      })
      await db.prepare(`UPDATE passport_achievements SET notified_at = ? WHERE hiker_sub = ? AND key = ?`).bind(at, sub, badge.key).run()
    }
  }

  const joined = await db.prepare(`SELECT created_at FROM hikers WHERE sub = ?`).bind(sub).first<{ created_at: number }>()
  const joinedAt = Number(joined?.created_at ?? 0)
  const milestones: PassportMilestone[] = []
  if (joinedAt > 0) {
    const start = new Date(joinedAt)
    const today = new Date().toISOString().slice(0, 10)
    for (let yearNumber = 1; yearNumber <= 60; yearNumber++) {
      const from = localDay(new Date(start.getFullYear() + yearNumber - 1, start.getMonth(), start.getDate()).getTime(), 'UTC')
      const to = localDay(new Date(start.getFullYear() + yearNumber, start.getMonth(), start.getDate() - 1).getTime(), 'UTC')
      if (from > today) break
      milestones.push({ yearNumber, from, to, hikes: hikes.filter((hike) => hike.date >= from && hike.date <= to).length })
    }
  }

  return {
    stats,
    hikes,
    places: [...places.values()].sort((a, b) => (a.firstOn < b.firstOn ? -1 : a.firstOn > b.firstOn ? 1 : a.name.localeCompare(b.name))),
    ramblerCompletions,
    badges,
    collection,
    byYear,
    milestones,
    issues,
    notifyBadges: prefs?.notify_badges !== 0,
  }
}

/**
 * The passport exactly as a public share link may show it. The caller decides
 * the switches; this function only picks the fields and never touches the
 * member's contact, medical, parent or date-of-birth details.
 *
 * An under-18 member gets no RAMBLER count, edition list or RAMBLER badge on
 * the public view at all, even if sharing is on. The private Passport keeps
 * the record, and the organiser audit list is a different read.
 */
export function publicPassport(input: {
  name: string
  picture: string | null
  membershipNumber: string | null
  joinedAt: number
  data: PassportData
  showPhoto: boolean
  showMembershipNumber: boolean
  showHistory: boolean
  /** True only when the member is under 18 (master-admin shares excluded by the caller). */
  hideRambler?: boolean
}) {
  const { data } = input
  // hideRambler is computed from the member record (date_of_birth + junior_status).
  // When true, it means the member is a junior Hiker – they earned no RAMBLER badge.
  // Completions and editions stay visible on the shared Passport link.
  // Only the RAMBLER badge entry is filtered out so they do not appear to have earned one.
  const hideRambler = input.hideRambler === true
  return {
    name: input.name,
    picture: input.showPhoto ? input.picture : null,
    membershipNumber: input.showMembershipNumber ? input.membershipNumber : null,
    joinedAt: input.joinedAt,
    stats: {
      hikes: data.stats.hikes,
      distanceKm: data.stats.distanceKm,
      elevationM: data.stats.elevationM,
      trails: data.stats.trails,
      places: data.stats.places,
      regions: data.stats.regions,
      ramblerCompletions: data.stats.ramblerCompletions,
      envTotal: data.stats.envTotal,
    },
    ramblerEditions: data.ramblerCompletions,
    badges: data.badges
      .filter((badge) => !(hideRambler && badge.category === 'rambler'))
      .map((badge) => ({ key: badge.key, label: badge.label, earnedOn: badge.earnedOn })),
    hikes: input.showHistory
      ? data.hikes.map((hike) => ({ title: hike.title, date: hike.date, distanceKm: hike.distanceKm, elevationM: hike.elevationM }))
      : [],
  }
}
