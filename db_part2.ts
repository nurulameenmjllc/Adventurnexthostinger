/** The Hall of Fame starts with the suggested categories and ladder. Each row
 *  is created once; a renamed title or a switched-off step stays as the admin
 *  left it. */
export async function seedHallDefaults(db: D1Database, at = Date.now()): Promise<void> {
  const categories: [string, string, number][] = [
    ['hikes', 'The 100 Hikes Club', 1],
    ['volunteers', 'Outstanding Volunteers', 2],
    ['leaders', 'Outstanding Hike Leaders', 3],
    ['explorers', 'Trail Explorers', 4],
    ['rambler', 'RAMBLER Achievers', 5],
    ['community', 'Special Community Achievements', 6],
    ['annual', 'Annual Community Recognition', 7],
    ['environment', 'Nature Guardians', 8],
  ]
  const milestones: [string, string, string, number, number][] = [
    ['hikes-100', 'hikes', 'Century Hiker', 100, 1],
    ['hikes-150', 'hikes', 'Dedicated Explorer', 150, 2],
    ['hikes-200', 'hikes', 'Elite Explorer', 200, 3],
    ['hikes-250', 'hikes', 'Mountain Veteran', 250, 4],
    ['hikes-300', 'hikes', 'Legendary Explorer', 300, 5],
    ['hikes-400', 'hikes', 'Ultimate Explorer', 400, 6],
    ['hikes-500', 'hikes', 'Hall of Fame Legend', 500, 7],
    ['leaders-1', 'leaders', 'Trail Leader', 1, 11],
    ['leaders-10', 'leaders', 'Senior Trail Leader', 10, 12],
    ['leaders-25', 'leaders', 'Outstanding Hike Leader', 25, 13],
    ['leaders-50', 'leaders', 'Expedition Leader', 50, 14],
    ['explorers-10', 'explorers', 'Trail Collector', 10, 21],
    ['explorers-25', 'explorers', 'Mountain Explorer', 25, 22],
    ['explorers-50', 'explorers', 'UAE Trail Explorer', 50, 23],
  ]
  await db.batch([
    ...categories.map(([key, label, sort]) =>
      db.prepare(`INSERT OR IGNORE INTO hall_categories (key, label, sort, active) VALUES (?, ?, ?, 1)`).bind(key, label, sort),
    ),
    ...milestones.map(([key, category, label, threshold, sort]) =>
      db
        .prepare(`INSERT OR IGNORE INTO hall_milestones (key, category, label, threshold, sort, active, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)`)
        .bind(key, category, label, threshold, sort, at),
    ),
  ])
}

export function ensureSchema(db: D1Database): Promise<void> {
  const running = schemaRuns.get(db)
  if (running) return running
  const run = runSchema(db).then(
    async () => {
      await seedHallDefaults(db)
    },
    (error) => {
      schemaRuns.delete(db)
      throw error
    },
  )
  schemaRuns.set(db, run)
  return run
}

/** Rejects early with a clear message when the database binding is missing. */
export const requireDb: MiddlewareHandler<AppContext> = async (c, next) => {
  const db = c.env.DB
  if (!db) {
    return c.json(
      { error: 'database_missing', message: 'No database is attached yet. Add D1 storage named DB and redeploy.' },
      503,
    )
  }
  await ensureSchema(db)
  c.set('db', db)
  await next()
}

export const id = () => crypto.randomUUID()
export const now = () => Date.now()

export function hueFor(text: string): number {
  let h = 0
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

type Row = Record<string, unknown>

/** Stored as a JSON string; expose it as an array for the client. */
function parseCustomFields(value: unknown): Record<string, string | number | boolean | string[] | null> | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const out: Record<string, string | number | boolean | string[] | null> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v as never
      else if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string').slice(0, 60)
    }
    return out
  } catch {
    return undefined
  }
}

export function mapHiker(r: Row) {
  const storedName = formatHikerName(r.name as string)
  const dob = (r.date_of_birth as string | null) ?? null
  const juniorStatus = (r.junior_status as string | null) ?? null
  return {
    sub: r.sub as string,
    // The Jr. suffix is a display label only; the stored legal name is untouched.
    name: displayNameWithJr(storedName, dob, juniorStatus),
    bio: (r.bio as string | null) ?? null,
    homeBase: (r.home_base as string | null) ?? null,
    level: ((r.level as string | null) ?? 'curious') as HikerLevel,
    hikingYears: r.hiking_years == null || r.hiking_years === '' ? null : Math.max(0, Math.min(80, Math.floor(Number(r.hiking_years)))),
    address: (r.address as string | null) ?? null,
    customFields: parseCustomFields(r.custom_fields),
    phone: (r.phone as string | null) ?? null,
    mobileNumber: (r.mobile_number as string | null) ?? (r.phone as string | null) ?? null,
    whatsappNumber: (r.whatsapp_number as string | null) ?? (r.phone as string | null) ?? null,
    emergencyName: (r.emergency_name as string | null) ?? null,
    emergencyPhone: (r.emergency_phone as string | null) ?? null,
    emergencyRelation: (r.emergency_relation as string | null) ?? null,
    medicalNotes: (r.medical_notes as string | null) ?? null,
    allergies: (r.allergies as string | null) ?? null,
    medications: (r.medications as string | null) ?? null,
    bloodType: (r.blood_type as string | null) ?? null,
    insuranceProvider: (r.insurance_provider as string | null) ?? null,
    insurancePolicy: (r.insurance_policy as string | null) ?? null,
    membershipNumber: (r.membership_number as string | null) ?? null,
    fitnessNotes: (r.fitness_notes as string | null) ?? null,
    dateOfBirth: (r.date_of_birth as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    nationality: (r.nationality as string | null) ?? null,
    gender: ((r.gender as string | null) === 'male' || (r.gender as string | null) === 'female'
      ? (r.gender as 'male' | 'female')
      : null),
    whatsappOptIn: Boolean(r.whatsapp_opt_in),
    gear: parseGear(r.gear),
    registrationComplete: Boolean(r.registration_complete),
    registeredAt: r.registered_at == null ? null : Number(r.registered_at),
    undertakingVersion: (r.undertaking_version as string | null) ?? null,
    undertakingAcceptedAt: r.undertaking_accepted_at == null ? null : Number(r.undertaking_accepted_at),
    avatarKey: (r.avatar_key as string | null) ?? null,
    picture: (r.picture as string | null) ?? null,
    hue: Number(r.hue ?? 140),
    createdAt: Number(r.created_at),
    parentSub: (r.parent_sub as string | null) ?? null,
    juniorStatus: juniorStatus ?? (isUnder18(dob) ? 'pending_parent_approval' : 'adult'),
    guardianName: (r.guardian_name as string | null) ?? null,
    guardianRelationship: (r.guardian_relationship as string | null) ?? null,
    guardianEmail: (r.guardian_email as string | null) ?? null,
    guardianMobile: (r.guardian_mobile as string | null) ?? null,
  }
}

/**
 * Public view: omits contact, emergency, medical, fitness, insurance and
 * membership details.
 */
export function mapHikerPublic(r: Row) {
  const h = mapHiker(r)
  return {
    ...h,
    phone: null,
    mobileNumber: null,
    whatsappNumber: null,
    emergencyName: null,
    emergencyPhone: null,
    emergencyRelation: null,
    medicalNotes: null,
    allergies: null,
    medications: null,
    bloodType: null,
    insuranceProvider: null,
    insurancePolicy: null,
    // Fitness notes name injuries and limits as often as medical notes do, so
    // they leave the record under the same rule.
    fitnessNotes: null,
    membershipNumber: null,
    parentSub: null,
    guardianName: null,
    guardianRelationship: null,
    guardianEmail: null,
    guardianMobile: null,
    dateOfBirth: null,
    email: null,
    gender: null,
    whatsappOptIn: false,
    // Consent evidence stays between the member and the master admin.
    undertakingVersion: null,
    undertakingAcceptedAt: null,
  }
}

export function mapRef(r: Row) {
  return {
    sub: r.sub as string,
    name: displayNameWithJr(
      formatHikerName(r.name as string),
      (r.date_of_birth as string | null) ?? null,
      (r.junior_status as string | null) ?? null,
    ),
    hue: Number(r.hue ?? 140),
    avatarKey: (r.avatar_key as string | null) ?? null,
    picture: (r.picture as string | null) ?? null,
  }
}

export function emptyStats(): HikerStats {
  return {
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
  }
}

export function mapStats(r: Row | undefined | null): HikerStats {
  if (!r) return emptyStats()
  return {
    hikes: Number(r.hike_count ?? 0),
    distanceKm: Math.round(Number(r.hike_km ?? 0) * 10) / 10,
    elevationM: Number(r.hike_elev ?? 0),
    durationMin: Number(r.hike_min ?? 0),
    trails: Number(r.trail_count ?? 0),
    hosted: Number(r.hosted_count ?? 0),
    hardHikes: Number(r.hard_count ?? 0),
    seasonTrails: Number(r.season_trails ?? 0),
    nightHikes: Number(r.night_count ?? 0),
    photoWins: Number(r.photo_wins ?? 0),
    photoApproved: Number(r.photo_approved ?? 0),
    photoBestVotes: Number(r.photo_best_votes ?? 0),
    lastHikeOn: (r.last_hike_on as string | null) ?? null,
  }
}

export function mapTrail(r: Row) {
  return {
    id: r.id as string,
    createdBy: r.created_by as string,
    name: r.name as string,
    region: r.region as string,
    country: (r.country as string | null) ?? null,
    distanceKm: Number(r.distance_km ?? 0),
    elevationM: Number(r.elevation_m ?? 0),
    elevationLossM: Number(r.elevation_loss_m ?? 0),
    durationMin: Number(r.duration_min ?? 0),
    difficulty: ((r.difficulty as string | null) ?? 'moderate') as Difficulty,
    trailType: (r.trail_type as string | null) === 'loop' || r.trail_type === 'out-and-back' || r.trail_type === 'point-to-point' ? (r.trail_type as TrailType) : null,
    trailMarking:
      r.trail_marking === 'marked' || r.trail_marking === 'partially_marked' || r.trail_marking === 'unmarked'
        ? (r.trail_marking as TrailMarking)
        : null,
    emirate: typeof r.emirate === 'string' && UAE_EMIRATES.some((name) => name === r.emirate) ? (r.emirate as UaeEmirate) : null,
    parkingUrl: (r.parking_url as string | null) ?? null,
    photoUrl: r.photo_key ? `/api/public/trails/${r.id}/photo?v=${Number(r.updated_at ?? 0)}` : null,
    fourByFour: (r.four_by_four as string | null) === 'required' || r.four_by_four === 'not-required' ? (r.four_by_four as FourByFour) : null,
    familyFriendly: Boolean(r.family_friendly),
    terrain: (r.terrain as string | null) ?? null,
    summary: (r.summary as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    bestSeason: (r.best_season as string | null) ?? null,
    wikilocUrl: (r.wikiloc_url as string | null) ?? null,
    isSummit: Boolean(r.is_summit),
    summitName: (r.summit_name as string | null) ?? null,
    hue: Number(r.hue ?? 140),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    ascents: Number(r.log_count ?? 0),
    hikers: Number(r.hiker_count ?? 0),
    upcoming: Number(r.upcoming_count ?? 0),
    avgRating: r.avg_rating === null || r.avg_rating === undefined ? null : Math.round(Number(r.avg_rating) * 10) / 10,
  }
}

/** Unknown values fall back to a hike; older rows used "community". */
function categoryValue(value: unknown): TripCategory {
  const key = typeof value === 'string' ? value : ''
  if (key === 'urban' || key === 'social' || key === 'hike') return key
  return key === 'community' ? 'social' : 'hike'
}

export function mapTrip(r: Row) {
  const going = Number(r.going_count ?? 0) + 1
  const capacity = r.capacity === null || r.capacity === undefined ? null : Number(r.capacity)
  return {
    id: r.id as string,
    trailId: r.trail_id as string,
    title: r.title as string,
    category: categoryValue(r.category),
    meetAt: Number(r.meet_at),
    endsAt: r.ends_at === null || r.ends_at === undefined ? null : Number(r.ends_at),
    safeAt: r.safe_at === null || r.safe_at === undefined ? null : Number(r.safe_at),
    completedAt: r.completed_at === null || r.completed_at === undefined ? null : Number(r.completed_at),
    whatsappUrl: (r.whatsapp_url as string | null) ?? null,
    meetingPoint: (r.meeting_point as string | null) ?? null,
    pace: ((r.pace as string | null) ?? 'steady') as Pace,
    capacity,
    under18:
      r.under_18 === 'allowed' || r.under_18 === 'not_allowed' || r.under_18 === 'parent_accompanying' || r.under_18 === 'supervised'
        ? (r.under_18 as Under18Policy)
        : null,
    supervision:
      r.supervision === 'parent_mandatory' || r.supervision === 'alternative_supervision'
        ? (r.supervision as 'parent_mandatory' | 'alternative_supervision')
        : null,
    supervisionVersion: Number(r.supervision_version ?? 0),
    isSunriseHike: Boolean(r.is_sunrise_hike),
    minAge: r.min_age == null ? null : Number(r.min_age),
    maxAge: r.max_age == null ? null : Number(r.max_age),
    approvalRequired: Boolean(r.approval_required),
    requiredGear: parseGear(r.required_gear),
    details: (r.details as string | null) ?? null,
    status: ((r.status as string | null) ?? 'open') as TripStatus,
    timezone: (r.timezone as string | null) ?? null,
    seriesId: (r.series_id as string | null) ?? null,
    recurrence: ((r.recurrence as string | null) ?? 'none') as TripRecurrence,
    provenance: ((r.provenance as string | null) ?? 'member') as TripProvenance,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    going,
    spotsLeft: capacity ? Math.max(0, capacity - going) : null,
    isGoing: Boolean(r.is_going),
    isOrganizer: Boolean(r.is_organizer),
    trail: {
      id: r.trail_id as string,
      name: (r.trail_name as string | null) ?? 'Trail',
      region: (r.trail_region as string | null) ?? null,
      difficulty: ((r.trail_difficulty as string | null) ?? 'moderate') as Difficulty,
      distanceKm: Number(r.trail_distance ?? 0),
      elevationM: Number(r.trail_elevation ?? 0),
      durationMin: Number(r.trail_duration ?? 0),
      parkingUrl: (r.trail_parking_url as string | null) ?? null,
      photoUrl: r.trail_photo_key ? `/api/public/trails/${r.trail_id}/photo?v=${Number(r.trail_updated_at ?? 0)}` : null,
      fourByFour: (r.trail_four_by_four as string | null) === 'required' || r.trail_four_by_four === 'not-required' ? (r.trail_four_by_four as FourByFour) : null,
      familyFriendly: Boolean(r.trail_family_friendly),
      wikilocUrl: (r.trail_wikiloc as string | null) ?? null,
      isSummit: Boolean(r.trail_is_summit),
      summitName: (r.trail_summit_name as string | null) ?? null,
      hue: Number(r.trail_hue ?? 140),
    },
    organizer: {
      sub: r.organizer_sub as string,
      name: r.organizer_name == null ? 'Organiser' : displayNameWithJr(formatHikerName(r.organizer_name as string), (r.organizer_date_of_birth as string | null) ?? null, (r.organizer_junior_status as string | null) ?? null),
      hue: Number(r.organizer_hue ?? 140),
      avatarKey: (r.organizer_avatar as string | null) ?? null,
      picture: (r.organizer_picture as string | null) ?? null,
    },
  }
}

export function mapLog(r: Row) {
  return {
    id: r.id as string,
    hikerSub: r.hiker_sub as string,
    hikerName: r.hiker_name == null ? 'A hiker' : displayNameWithJr(formatHikerName(r.hiker_name as string), (r.hiker_date_of_birth as string | null) ?? null, (r.hiker_junior_status as string | null) ?? null),
    hikerHue: Number(r.hiker_hue ?? 140),
    hikerPicture: (r.hiker_picture as string | null) ?? null,
    hikerAvatarKey: (r.hiker_avatar as string | null) ?? null,
    hikedOn: r.hiked_on as string,
    trailId: (r.trail_id as string | null) ?? null,
    trailName: r.trail_name as string,
    trailDifficulty: ((r.trail_difficulty as string | null) ?? null) as Difficulty | null,
    trailHue: r.trail_hue === null || r.trail_hue === undefined ? null : Number(r.trail_hue),
    distanceKm: Number(r.distance_km ?? 0),
    elevationM: Number(r.elevation_m ?? 0),
    durationMin: Number(r.duration_min ?? 0),
    tripId: (r.trip_id as string | null) ?? null,
    // The start time shown for a log that came from a hike, in the hike's zone.
    tripMeetAt: r.trip_meet_at === null || r.trip_meet_at === undefined ? null : Number(r.trip_meet_at),
    tripTimezone: (r.trip_timezone as string | null) ?? null,
    rating: Number(r.rating ?? 0),
    difficulty: (r.difficulty as string | null) === 'easy' || r.difficulty === 'moderate' || r.difficulty === 'hard' || r.difficulty === 'expert' ? (r.difficulty as Difficulty) : null,
    region: (r.region as string | null) ?? null,
    conditions: (r.conditions as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    createdAt: Number(r.created_at),
    parentSub: (r.parent_sub as string | null) ?? null,
  }
}

export function mapReview(r: Row) {
  return {
    id: r.id as string,
    tripId: (r.trip_id as string | null) ?? null,
    trailId: (r.trail_id as string | null) ?? null,
    hikerSub: r.hiker_sub as string,
    hikerName: r.hiker_name == null ? 'A hiker' : displayNameWithJr(formatHikerName(r.hiker_name as string), (r.hiker_date_of_birth as string | null) ?? null, (r.hiker_junior_status as string | null) ?? null),
    hikerHue: Number(r.hiker_hue ?? 140),
    hikerPicture: (r.hiker_picture as string | null) ?? null,
    hikerAvatarKey: (r.hiker_avatar as string | null) ?? null,
    difficultyRating: Number(r.difficulty_rating ?? 0),
    conditionRating: Number(r.condition_rating ?? 0),
    reviewText: (r.review_text as string | null) ?? null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }
}

/**
 * The one definition of a social event: a meetup, dinner or donation drive.
 * `community` is the legacy name still on earlier imported rows, which mapTrip()
 * also reports as social. Every rule below reads this list, so they cannot
 * drift. `category` is NOT NULL in the schema, and comparison is case- and
 * whitespace-tolerant because imported rows predate the current validator.
 */
const SOCIAL_EVENT_CATEGORIES: readonly string[] = ['social', 'community']

const SOCIAL_EVENT_SQL = `(${SOCIAL_EVENT_CATEGORIES.map((key) => `'${key}'`).join(', ')})`

/** SQL, for a joined trips row: this event is not a hike. */
export const isSocialEventSql = (alias: string) => `LOWER(TRIM(${alias}.category)) IN ${SOCIAL_EVENT_SQL}`

/** Escape a member search term for a LIKE pattern with ESCAPE '\'.
 *  Without this, "%" matches every row and "_" matches any one character. */
export const likeContains = (term: string): string => `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`

/** SQL, for a joined trips row: this is a real hike. */
export const notSocialEventSql = (alias: string) => `NOT ${isSocialEventSql(alias)}`

/**
 * SQL for trips that actually happened or were planned: an imported event or a
 * member's plan. Generated historical placeholders fill gaps in the archive, but
 * they are not events and must not count as hosted hikes or appear in a public
 * list. Rows from before the provenance column default to 'member'.
 */
export const notGeneratedTripSql = (alias: string) => `COALESCE(${alias}.provenance, 'member') <> 'generated'`

/**
 * A generated placeholder stands in for one trail on one past date, so it is
 * named after that trail and its note says so. An older generator copied the
 * title from the source hike instead, and a trail can be renamed afterwards, so
 * this is the one statement that puts every generated row back in step: the
 * schema pass runs it once for the rows already wrong, and a trail edit runs it
 * again for that trail. A row whose title and note already agree is not touched,
 * so calling this on every edit costs one no-op statement rather than a churn of
 * `updated_at`.
 */
export async function realignGeneratedTitles(db: D1Database, trailId?: string, at = Date.now()): Promise<number> {
  const scoped = trailId ? 'AND trail_id = ?' : ''
  const statement = db.prepare(
    `UPDATE trips
     SET title = (SELECT name FROM trails WHERE trails.id = trips.trail_id),
         details = CASE
           WHEN details LIKE 'Historical past hike generated from %'
           THEN 'Historical past hike generated from ' || (SELECT name FROM trails WHERE trails.id = trips.trail_id) || '.'
           ELSE details
         END,
         updated_at = ?
     WHERE provenance = 'generated'
       AND trail_id IS NOT NULL
       ${scoped}
       AND EXISTS (
         SELECT 1 FROM trails
         WHERE trails.id = trips.trail_id
           AND (trails.name <> trips.title
             OR (trips.details LIKE 'Historical past hike generated from %'
               AND trips.details <> 'Historical past hike generated from ' || trails.name || '.'))
       )`,
  )
  const result = trailId ? await statement.bind(at, trailId).run() : await statement.bind(at).run()
  return Number(result.meta.changes ?? 0)
}

/**
 * SQL that maps a stored category to the value mapTrip() reports: legacy
 * `community` rows are social, anything unrecognised is a hike. Aggregates use
 * this so a category count can never disagree with the trips it describes.
 */
export const normalizedCategorySql = (column: string) =>
  `CASE
     WHEN LOWER(TRIM(${column})) = 'urban' THEN 'urban'
     WHEN LOWER(TRIM(${column})) IN ${SOCIAL_EVENT_SQL} THEN 'social'
     ELSE 'hike'
   END`

/** The TypeScript twin, for code that already holds a category value. */
export function isSocialCategory(category: string | null | undefined): boolean {
  return SOCIAL_EVENT_CATEGORIES.includes(String(category ?? 'hike').trim().toLowerCase())
}

/**
 * A logbook row for a social event is attendance only: it never counts as a
 * hike, a trail, a night hike or a hard route, so it cannot earn a hiking badge.
 * A manually logged walk has no trip id, matches no trip here, and stays a hike.
 */
export const NOT_SOCIAL_EVENT_LOG = `NOT EXISTS (SELECT 1 FROM trips p WHERE p.id = l.trip_id AND ${isSocialEventSql('p')})`

/**
 * Imported social events do not always arrive with a social category: the
 * preview's "PAINT BALL WITH ADVENTUR NEXT" is stored as a hike and only gives
 * itself away by its title and a 40 km "distance". These are the words that mark
 * an event rather than a route, so a bogus length cannot put one in the library.
 * The list is deliberately about activities, not places: "Hatta" and "Wadi"
 * never appear here.
 *
 * Hiding a real route is worse than showing one event, so the words are split.
 * A strong word names an activity that cannot be a hike and hides the title on
 * its own. A context word is ordinary route language too ("dinner", "clean-up"),
 * so it only hides a title that has no route word in it — a "Beach Clean-up
 * Hike" or an "Iftar Hike at Wadi Shawkha" stays listed.
 *
 * Bare "social", "movie", "cinema" and "yoga" are left out on purpose: they
 * turn up in real route names ("Sunrise Yoga at Fossil Rock", "The Social
 * Path") and one ambiguous word is not enough evidence to hide a trail. Their
 * unambiguous event forms are listed instead ("movie night", "yoga class").
 */
export const SOCIAL_EVENT_WORDS: readonly string[] = [
  'paintball',
  'paint ball',
  'bowling',
  'karaoke',
  'board game',
  'meet and greet',
  'meet & greet',
  'fundrais',
  'seminar',
]

export const SOCIAL_CONTEXT_WORDS: readonly string[] = [
  'brunch',
  'dinner',
  'lunch',
  'iftar',
  'suhoor',
  'barbecue',
  'bbq',
  'picnic',
  'potluck',
  'party',
  'birthday',
  'movie night',
  'movie screening',
  'cinema night',
  'quiz',
  'game night',
  'meetup',
  'networking',
  'workshop',
  'donation',
  'charity',
  'clean-up',
  'clean up',
  'beach clean',
  'yoga class',
  'yoga session',
  'social night',
  'social evening',
  'gathering',
  'get-together',
  'celebration',
  'anniversary',
]

/**
 * Words that make a title read as a route. They outrank a context word, so
 * "Wadi Shees Nature Walk" or "Clean-up Hike - Kite Beach" is never hidden.
 */
export const ROUTE_TITLE_WORDS: readonly string[] = [
  'hike',
  'trek',
  'trail',
  'walk',
  'route',
  'summit',
  'loop',
  'dam',
  'wadi',
  'mountain',
  'peak',
  'ridge',
  'canyon',
  'gorge',
  'valley',
  'path',
  'track',
  'circuit',
  'creek',
  'cave',
  'falls',
  'dune',
  'jebel',
  'jabal',
  'viewpoint',
  'springs',
  'exploration',
  'expedition',
  'ascent',
  'scrambl',
]

const likeAnySql = (alias: string, column: 'name' | 'title', words: readonly string[]) =>
  `(${words.map((keyword) => `LOWER(${alias}.${column}) LIKE '%${keyword}%'`).join(' OR ')})`

/** SQL for "this title is an event, not a route". */
export const isSocialTitleSql = (alias: string, column: 'name' | 'title' = 'name') =>
  `(${likeAnySql(alias, column, SOCIAL_EVENT_WORDS)} OR (NOT ${likeAnySql(alias, column, ROUTE_TITLE_WORDS)} AND ${likeAnySql(alias, column, SOCIAL_CONTEXT_WORDS)}))`

/** The TypeScript twin, for code that already holds a title. */
export function isSocialTitle(title: string | null | undefined): boolean {
  const lower = String(title ?? '').toLowerCase()
  const has = (words: readonly string[]) => words.some((word) => lower.includes(word))
  if (has(SOCIAL_EVENT_WORDS)) return true
  return !has(ROUTE_TITLE_WORDS) && has(SOCIAL_CONTEXT_WORDS)
}

/**
 * The library hides a trail when its name reads as an event, or when every trip
 * on it is a social event — by category or by title, so an imported paintball
 * stored as a hike cannot pass. A real route that also hosted a dinner stays
 * listed, and so does a trail with no trips at all, since a route whose length
 * nobody recorded is still a route. Distance is not the test.
 */
export const NOT_SOCIAL_EVENT_TRAIL = `(
  COALESCE(t.library_override, 0) = 1
  OR NOT (
    ${isSocialTitleSql('t')}
    OR EXISTS (
      SELECT 1 FROM trips p WHERE p.trail_id = t.id
      GROUP BY p.trail_id
      HAVING COUNT(*) = SUM(${isSocialEventSql('p')} OR ${isSocialTitleSql('p', 'title')})
    )
  )
)`

// UAE is UTC+4 all year, so a trip's local start hour is fixed arithmetic and
// needs no time-zone data.
/**
 * The logbook rules behind the two challenge badges. Exported so the tests can
 * pin them: changing a month or an hour here is a rule change, not a refactor.
 * UAE has no daylight saving, so a fixed offset is exact.
 */
export const CHALLENGE_RULES = {
  seasonMonths: [10, 11, 12, 1, 2, 3],
  uaeOffsetSeconds: 4 * 60 * 60,
  nightStartHour: 18,
  nightEndHour: 5,
} as const

const NIGHT_START_SQL = `CAST(strftime('%H', pt.meet_at / 1000 + ${CHALLENGE_RULES.uaeOffsetSeconds}, 'unixepoch') AS INTEGER)`

/**
 * Aggregates one hiker's logbook into the numbers shown on their profile: the
 * totals and the four badge counters. They used to be five statements, each
 * scanning the same logbook rows again; this reads the hiker's logs once and
 * folds the badge rules into conditional aggregates. The joins are primary-key
 * lookups, so they add no scans of their own.
 */
export const HIKER_STATS_SQL = `
  SELECT COUNT(l.id) AS hike_count,
    COALESCE(SUM(l.distance_km), 0) AS hike_km,
    COALESCE(SUM(l.elevation_m), 0) AS hike_elev,
    COALESCE(SUM(l.duration_min), 0) AS hike_min,
    COUNT(DISTINCT l.trail_id) AS trail_count,
    MAX(l.hiked_on) AS last_hike_on,
    COALESCE(SUM(CASE WHEN t.difficulty IN ('hard', 'expert') THEN 1 ELSE 0 END), 0) AS hard_count,
    COUNT(DISTINCT CASE
      WHEN l.trail_id IS NOT NULL
        AND CAST(strftime('%m', l.hiked_on) AS INTEGER) IN (${CHALLENGE_RULES.seasonMonths.join(', ')})
      THEN l.trail_id END) AS season_trails,
    COALESCE(SUM(CASE
      WHEN pt.meet_at IS NOT NULL
        AND (${NIGHT_START_SQL} >= ${CHALLENGE_RULES.nightStartHour} OR ${NIGHT_START_SQL} < ${CHALLENGE_RULES.nightEndHour})
      THEN 1 ELSE 0 END), 0) AS night_count
  FROM logs l
  LEFT JOIN trails t ON t.id = l.trail_id
  LEFT JOIN trips pt ON pt.id = l.trip_id
  WHERE l.hiker_sub = ? AND ${NOT_SOCIAL_EVENT_LOG}
`


/**
 * The totals and the badge counters in a single read: the logbook once.
 * The badge rules are folded into conditional aggregates, so a refactor of
 * one counter cannot silently break another.
 */
export async function hikerStats(db: D1Database, sub: string): Promise<HikerStats> {
  const [row, photo] = await db.batch([
    db.prepare(HIKER_STATS_SQL).bind(sub),
    // Photography counters come from confirmed results and approved entries, so
    // a badge can never come from a story, a claim or an unconfirmed tally.
    db.prepare(PHOTO_STATS_SQL).bind(sub, sub, sub),
  ])
  const base = mapStats(row.results[0] as Row | undefined)
  const counts = (photo.results[0] ?? {}) as Row
  return {
    ...base,
    photoWins: Number(counts.photo_wins ?? 0),
    photoApproved: Number(counts.photo_approved ?? 0),
    photoBestVotes: Number(counts.photo_best_votes ?? 0),
  }
}

export const PHOTO_STATS_SQL = `
  SELECT
    (SELECT COUNT(*) FROM photo_contests c
      WHERE c.results_confirmed_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM photo_contest_entries e WHERE e.id = c.winner_entry_id AND e.submitter_sub = ?)) AS photo_wins,
    (SELECT COUNT(*) FROM photo_contest_entries e WHERE e.submitter_sub = ? AND e.status = 'approved') AS photo_approved,
    (SELECT COALESCE(MAX((SELECT COUNT(*) FROM photo_contest_votes v WHERE v.entry_id = c.winner_entry_id)), 0)
       FROM photo_contests c
      WHERE c.results_confirmed_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM photo_contest_entries e WHERE e.id = c.winner_entry_id AND e.submitter_sub = ?)) AS photo_best_votes
`

export const TRAIL_SELECT = `
  SELECT t.*,
    COALESCE(lc.log_count, 0) AS log_count,
    COALESCE(lc.hiker_count, 0) AS hiker_count,
    COALESCE(uc.upcoming_count, 0) AS upcoming_count,
    lc.avg_rating
  FROM trails t
  LEFT JOIN (
    SELECT trail_id,
           COUNT(*) AS log_count,
           COUNT(DISTINCT hiker_sub) AS hiker_count,
           AVG(rating) AS avg_rating
    FROM logs
    GROUP BY trail_id
  ) lc ON lc.trail_id = t.id
  LEFT JOIN (
    SELECT trail_id, COUNT(*) AS upcoming_count
    FROM trips
    WHERE meet_at > ? AND status = 'open' AND COALESCE(provenance, 'member') <> 'generated'
    GROUP BY trail_id
  ) uc ON uc.trail_id = t.id
`

export const TRIP_SELECT = `
  SELECT p.*,
    t.name AS trail_name, t.region AS trail_region, t.difficulty AS trail_difficulty,
    t.distance_km AS trail_distance, t.elevation_m AS trail_elevation, t.duration_min AS trail_duration,
    t.wikiloc_url AS trail_wikiloc, t.parking_url AS trail_parking_url,
    t.photo_key AS trail_photo_key, t.updated_at AS trail_updated_at,
    t.four_by_four AS trail_four_by_four, t.family_friendly AS trail_family_friendly,
    t.hue AS trail_hue, t.is_summit AS trail_is_summit, t.summit_name AS trail_summit_name,
    h.name AS organizer_name, h.date_of_birth AS organizer_date_of_birth, h.junior_status AS organizer_junior_status, h.hue AS organizer_hue, h.avatar_key AS organizer_avatar, h.picture AS organizer_picture,
    COALESCE(gc.going_count, 0) AS going_count,
    EXISTS(SELECT 1 FROM rsvps r WHERE r.trip_id = p.id AND r.hiker_sub = ? AND r.status IN ('accepted', 'checked_in')) AS is_going,
    (p.organizer_sub = ?) AS is_organizer
  FROM trips p
  JOIN trails t ON t.id = p.trail_id
  JOIN hikers h ON h.sub = p.organizer_sub
  LEFT JOIN (
    SELECT trip_id, COUNT(*) AS going_count
    FROM rsvps
    WHERE status IN ('accepted', 'checked_in')
    GROUP BY trip_id
  ) gc ON gc.trip_id = p.id
`
export const HIKES_SELECT = `SELECT h.*, t.name AS trail_name, t.region AS trail_region, t.difficulty AS trail_difficulty,
  t.distance_km AS trail_distance, t.elevation_m AS trail_elevation, t.duration_min AS trail_duration,
  t.wikiloc_url AS trail_wikiloc, t.parking_url AS trail_parking_url,
  t.photo_key AS trail_photo_key, t.updated_at AS trail_updated_at,
  t.four_by_four AS trail_four_by_four, t.family_friendly AS trail_family_friendly,
  t.hue AS trail_hue,
  organ.name AS organizer_name, organ.date_of_birth AS organizer_date_of_birth, organ.junior_status AS organizer_junior_status, organ.hue AS organizer_hue, organ.avatar_key AS organizer_avatar, organ.picture AS organizer_picture,
  COALESCE(hc.going_count, 0) AS going_count,
  EXISTS(SELECT 1 FROM rsvps r WHERE r.trip_id = h.id AND r.hiker_sub = ? AND r.status IN ('accepted', 'checked_in')) AS is_going,
  (h.organizer_sub = ?) AS is_organizer
  FROM hikes h
  JOIN trails t ON t.id = h.trail_id
  JOIN hikers organ ON organ.sub = h.organizer_sub
  LEFT JOIN (
    SELECT trip_id, COUNT(*) AS going_count
    FROM rsvps
    WHERE status IN ('accepted', 'checked_in')
    GROUP BY trip_id
  ) hc ON hc.trip_id = h.id
`

export const URBAN_HIKES_SELECT = `SELECT uh.*, t.name AS trail_name, t.region AS trail_region, t.difficulty AS trail_difficulty,
  t.distance_km AS trail_distance, t.elevation_m AS trail_elevation, t.duration_min AS trail_duration,
  t.wikiloc_url AS trail_wikiloc, t.parking_url AS trail_parking_url,
  t.photo_key AS trail_photo_key, t.updated_at AS trail_updated_at,
  t.four_by_four AS trail_four_by_four, t.family_friendly AS trail_family_friendly,
  t.hue AS trail_hue,
  organ.name AS organizer_name, organ.date_of_birth AS organizer_date_of_birth, organ.junior_status AS organizer_junior_status, organ.hue AS organizer_hue, organ.avatar_key AS organizer_avatar, organ.picture AS organizer_picture,
  COALESCE(uhc.going_count, 0) AS going_count,
  EXISTS(SELECT 1 FROM rsvps r WHERE r.trip_id = uh.id AND r.hiker_sub = ? AND r.status IN ('accepted', 'checked_in')) AS is_going,
  (uh.organizer_sub = ?) AS is_organizer
  FROM urban_hikes uh
  JOIN trails t ON t.id = uh.trail_id
  JOIN hikers organ ON organ.sub = uh.organizer_sub
  LEFT JOIN (
    SELECT trip_id, COUNT(*) AS going_count
    FROM rsvps
    WHERE status IN ('accepted', 'checked_in')
    GROUP BY trip_id
  ) uhc ON uhc.trip_id = uh.id
`

export const LOG_SELECT = `
  SELECT l.*, h.name AS hiker_name, h.date_of_birth AS hiker_date_of_birth, h.junior_status AS hiker_junior_status, h.hue AS hiker_hue, h.picture AS hiker_picture, h.avatar_key AS hiker_avatar,
    t.difficulty AS trail_difficulty, t.hue AS trail_hue,
    p.meet_at AS trip_meet_at, p.timezone AS trip_timezone
  FROM logs l
  JOIN hikers h ON h.sub = l.hiker_sub
  LEFT JOIN trails t ON t.id = l.trail_id
  LEFT JOIN trips p ON p.id = l.trip_id
`
