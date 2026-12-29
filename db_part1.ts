import type { MiddlewareHandler } from 'hono'

import type { AppContext } from './env'
import type {
  Difficulty,
  HikerLevel,
  HikerStats,
  Pace,
  TripCategory,
  TripProvenance,
  TripRecurrence,
  FourByFour,
  TrailMarking,
  TrailType,
  UaeEmirate,
  TripStatus,
  Under18Policy,
} from '../shared/types'
import { UAE_EMIRATES } from '../shared/types'
import { parseGear } from '../shared/gear'
import { formatHikerName } from '../shared/hiker-name'
import { displayNameWithJr, isUnder18 } from '../shared/junior'

// Schema lives with the Worker: D1 has no migration tool on Freebuff Sites, so
// tables are created on the first request of each isolate (cheap: one batch of
// IF NOT EXISTS statements). Append new statements for new tables or columns.
const SCHEMA = [
  // Junior Hiker parental consent: one signed record per approval. The PDF
  // copy lives in FILES under consent_file_key; this row is the evidence.
  `CREATE TABLE IF NOT EXISTS junior_consents (
    id TEXT PRIMARY KEY,
    hiker_sub TEXT NOT NULL,
    parent_sub TEXT,
    guardian_name TEXT NOT NULL,
    guardian_email TEXT NOT NULL,
    guardian_mobile TEXT,
    relationship TEXT NOT NULL,
    signature TEXT NOT NULL,
    document_version TEXT NOT NULL,
    consent_file_key TEXT,
    consented_at INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'parent_link'
  )`,
  `CREATE INDEX IF NOT EXISTS junior_consents_hiker ON junior_consents(hiker_sub, consented_at)`,
  // Single-use, hashed, expiring parental approval links. Only the hash is
  // stored, so a database copy cannot be used to approve a child.
  `CREATE TABLE IF NOT EXISTS junior_approval_tokens (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    hiker_sub TEXT NOT NULL,
    parent_sub TEXT,
    guardian_email TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS junior_tokens_hiker ON junior_approval_tokens(hiker_sub, created_at)`,
  // One alternative supervision record per hike. It never carries across hikes, and a
  // Junior Hiker joins through it only after a specific parent consent for that hike.
  `CREATE TABLE IF NOT EXISTS junior_alternative_supervision (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL UNIQUE,
    reason TEXT NOT NULL,
    supervisor_sub TEXT,
    supervisor_name TEXT NOT NULL,
    supervisor_role TEXT,
    age_appropriateness TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    proposed_by TEXT NOT NULL,
    organiser_approved_by TEXT,
    organiser_approved_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    expires_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS junior_alternative_consents (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    arrangement_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    parent_sub TEXT,
    guardian_name TEXT NOT NULL,
    guardian_email TEXT NOT NULL,
    guardian_mobile TEXT,
    relationship TEXT NOT NULL,
    signature TEXT NOT NULL,
    document_version TEXT NOT NULL,
    arrangement_version INTEGER NOT NULL,
    consented_at INTEGER NOT NULL,
    withdrawn_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS junior_alt_consents_hiker ON junior_alternative_consents(hiker_sub, trip_id, consented_at)`,
  `CREATE TABLE IF NOT EXISTS junior_alternative_tokens (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    trip_id TEXT NOT NULL,
    arrangement_id TEXT NOT NULL,
    arrangement_version INTEGER NOT NULL,
    hiker_sub TEXT NOT NULL,
    parent_sub TEXT,
    guardian_email TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS junior_alt_tokens_hiker ON junior_alternative_tokens(hiker_sub, trip_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS community_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS hikers (
    sub TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    bio TEXT,
    home_base TEXT,
    level TEXT NOT NULL DEFAULT 'curious',
    hiking_years INTEGER,
    address TEXT,
    custom_fields TEXT,
    avatar_key TEXT,
    picture TEXT,
    hue INTEGER NOT NULL DEFAULT 140,
    phone TEXT,
    emergency_name TEXT,
    emergency_phone TEXT,
    medical_notes TEXT,
    fitness_notes TEXT,
    date_of_birth TEXT,
    email TEXT,
    nationality TEXT,
    gender TEXT,
    whatsapp_opt_in INTEGER NOT NULL DEFAULT 0,
    registration_complete INTEGER NOT NULL DEFAULT 0,
    registered_at INTEGER,
    parent_sub TEXT,
    gear TEXT,
    undertaking_version TEXT,
    undertaking_accepted_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS trails (
    id TEXT PRIMARY KEY,
    created_by TEXT NOT NULL,
    name TEXT NOT NULL,
    region TEXT NOT NULL,
    country TEXT,
    distance_km REAL NOT NULL DEFAULT 0,
    elevation_m INTEGER NOT NULL DEFAULT 0,
    elevation_loss_m INTEGER NOT NULL DEFAULT 0,
    duration_min INTEGER NOT NULL DEFAULT 0,
    difficulty TEXT NOT NULL DEFAULT 'moderate',
    trail_type TEXT,
    trail_marking TEXT,
    emirate TEXT,
    parking_url TEXT,
    four_by_four TEXT,
    family_friendly INTEGER NOT NULL DEFAULT 0,
    terrain TEXT,
    summary TEXT,
    description TEXT,
    best_season TEXT,
    wikiloc_url TEXT,
    photo_key TEXT,
    photo_content_type TEXT,
    hue INTEGER NOT NULL DEFAULT 140,
    library_override INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trails_region ON trails(region)`,
  // What members find on the ground: a condition, a short note and who said it.
  // A report stays current for TRAIL_REPORT_VALID_MS after the last hiker
  // confirmed it; admins resolve a report once it is no longer true, and resolved
  // rows stay as history instead of being deleted.
  `CREATE TABLE IF NOT EXISTS trail_reports (
    id TEXT PRIMARY KEY,
    trail_id TEXT NOT NULL,
    author_sub TEXT NOT NULL,
    condition TEXT NOT NULL CHECK (condition IN ('clear', 'caution', 'hazard', 'closed')),
    note TEXT,
    created_at INTEGER NOT NULL,
    last_confirmed_at INTEGER,
    confirmed_count INTEGER NOT NULL DEFAULT 1,
    resolved_at INTEGER,
    resolved_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS trail_reports_trail ON trail_reports(trail_id, created_at)`,
  // One row per member, report and UTC day: the "still like this" tap is
  // idempotent, so a single hiker cannot keep a report alive by tapping it, while
  // a different hiker that day still counts.
  `CREATE TABLE IF NOT EXISTS trail_report_confirmations (
    report_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    confirmed_day INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (report_id, hiker_sub, confirmed_day)
  )`,
  `CREATE TABLE IF NOT EXISTS trips (
    id TEXT PRIMARY KEY,
    trail_id TEXT NOT NULL,
    organizer_sub TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'hike',
    meet_at INTEGER NOT NULL,
    meeting_point TEXT,
    pace TEXT NOT NULL DEFAULT 'steady',
    capacity INTEGER,
    under_18 TEXT,
    approval_required INTEGER NOT NULL DEFAULT 0,
    required_gear TEXT,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled', 'postponed')),
    timezone TEXT,
    series_id TEXT,
    recurrence TEXT NOT NULL DEFAULT 'none',
    provenance TEXT NOT NULL DEFAULT 'member',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trips_meet ON trips(meet_at)`,
  // The trail library reads its counters per trail row, and the library filter
  // asks whether every trip on this trail was an event. Without this index each
  // of those correlated subqueries scanned the whole trips table once per trail.
  `CREATE INDEX IF NOT EXISTS trips_trail ON trips(trail_id, meet_at)`,
  // Hosted-hike counts and the public roster look trips up by organiser, again
  // once per row without an index.
  `CREATE INDEX IF NOT EXISTS trips_organizer ON trips(organizer_sub)`,
  `CREATE TABLE IF NOT EXISTS ascent_claims (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT,
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    UNIQUE(trip_id, hiker_sub)
  )`,
  `CREATE TABLE IF NOT EXISTS rsvps (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'accepted',
    offer_ride TEXT,
    need_ride INTEGER DEFAULT 0,
    ride_seats INTEGER DEFAULT 0,
    ride_pickup TEXT,
    ride_driver_sub TEXT,
    offer_expires_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS rsvps_unique ON rsvps(trip_id, hiker_sub)`,
  // The leader's closing checklist, one row per hike. It is written after the
  // hike and never feeds the going counts; it is the safety record of the day.
  `CREATE TABLE IF NOT EXISTS hike_closings (
    trip_id TEXT PRIMARY KEY,
    leader_sub TEXT NOT NULL,
    all_accounted INTEGER NOT NULL DEFAULT 0,
    accounted_note TEXT,
    outcome TEXT NOT NULL,
    incidents INTEGER NOT NULL DEFAULT 0,
    incident_notes TEXT,
    follow_up INTEGER NOT NULL DEFAULT 0,
    follow_up_notes TEXT,
    closed_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS hike_attendance (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(trip_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS hike_attendance_trip ON hike_attendance(trip_id)`,
  `CREATE INDEX IF NOT EXISTS hike_attendance_hiker ON hike_attendance(hiker_sub)`,
  // Operational access for the Hike Leader Dashboard. The organiser of a hike
  // always has it; this table adds a leader the master admin has assigned. It
  // grants nothing else: no member row, no attendance row, no RSVP.
  `CREATE TABLE IF NOT EXISTS hike_leader_access (
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    granted_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (trip_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS hike_leader_access_hiker ON hike_leader_access(hiker_sub)`,
  // Per-hike equipment verification, one row per participant and mandatory item.
  // It never changes the hike's required list and never rewrites the member's
  // registration gear: it records what the leader saw at the meeting point.
  `CREATE TABLE IF NOT EXISTS trip_equipment_checks (
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    item TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT,
    checked_by TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (trip_id, hiker_sub, item)
  )`,
  // The leader's pre-departure briefing ticks, one row per hike and item.
  `CREATE TABLE IF NOT EXISTS trip_briefing (
    trip_id TEXT NOT NULL,
    item TEXT NOT NULL,
    done_by TEXT NOT NULL,
    done_at INTEGER NOT NULL,
    PRIMARY KEY (trip_id, item)
  )`,
  // Timestamped operational updates the leader enters by hand. No location is
  // ever recorded or inferred.
  `CREATE TABLE IF NOT EXISTS trip_operations (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    note TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trip_operations_trip ON trip_operations(trip_id, created_at DESC)`,
  // HALL OF FAME. A recognition records something the community verified. Hike
  // and leader milestones are calculated from records that already exist, so no
  // attendance or badge row is copied here.
  `CREATE TABLE IF NOT EXISTS hall_categories (
    key TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS hall_milestones (
    key TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    label TEXT NOT NULL,
    threshold INTEGER NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT,
    updated_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS hall_recognitions (
    id TEXT PRIMARY KEY,
    member_sub TEXT NOT NULL,
    category TEXT NOT NULL,
    award_key TEXT NOT NULL,
    title TEXT NOT NULL,
    achieved_at INTEGER NOT NULL,
    verified_by TEXT,
    verified_at INTEGER,
    status TEXT NOT NULL DEFAULT 'published',
    story TEXT,
    reference TEXT NOT NULL UNIQUE,
    note TEXT,
    hike_count INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(member_sub, category, award_key)
  )`,
  `CREATE INDEX IF NOT EXISTS hall_recognitions_member ON hall_recognitions(member_sub, status)`,
  `CREATE INDEX IF NOT EXISTS hall_recognitions_category ON hall_recognitions(category, status, achieved_at DESC)`,
  `CREATE TABLE IF NOT EXISTS hall_nominations (
    id TEXT PRIMARY KEY,
    nominee_sub TEXT NOT NULL,
    nominated_by TEXT NOT NULL,
    category TEXT NOT NULL,
    reason TEXT NOT NULL,
    evidence TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    reviewed_by TEXT,
    reviewed_at INTEGER,
    review_note TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS hall_nominations_status ON hall_nominations(status, created_at DESC)`,
  // Who verified, changed or revoked a recognition, and why.
  `CREATE TABLE IF NOT EXISTS hall_events (
    id TEXT PRIMARY KEY,
    actor_sub TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    detail TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS hall_events_created ON hall_events(created_at DESC)`,
  // LEAVE NO TRACE. An environmental activity is a normal trip; this single
  // row per trip holds only what a hike does not need (what kind of work, the
  // supply and safety lists, the measured result). Registration, attendance
  // and photos stay in rsvps, trip_attendance_status and trip_photos.
  `CREATE TABLE IF NOT EXISTS trip_environment (
    trip_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'cleanup_hike',
    objective TEXT,
    area_boundaries TEXT,
    supplies TEXT,
    disposal TEXT,
    safety_notes TEXT,
    permissions_checked INTEGER NOT NULL DEFAULT 0,
    report_status TEXT NOT NULL DEFAULT 'none',
    report_text TEXT,
    bags_collected INTEGER,
    waste_weight_kg REAL,
    waste_measured INTEGER NOT NULL DEFAULT 0,
    recycled_note TEXT,
    outcomes TEXT,
    issues TEXT,
    follow_up TEXT,
    report_by TEXT,
    report_at INTEGER,
    approved_by TEXT,
    approved_at INTEGER,
    before_photo_id TEXT,
    after_photo_id TEXT,
    recycled_weight_kg REAL,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trip_environment_kind ON trip_environment(kind, report_status)`,
  // One verified contribution per member per activity. The row is written by
  // the organiser verification step, never by registration or by a photo.
  `CREATE TABLE IF NOT EXISTS env_contributions (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    kind TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'participant',
    hours REAL,
    verified_by TEXT NOT NULL,
    verified_at INTEGER NOT NULL,
    note TEXT,
    UNIQUE(trip_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS env_contributions_member ON env_contributions(hiker_sub, verified_at DESC)`,
  `CREATE TABLE IF NOT EXISTS env_campaigns (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    objective TEXT NOT NULL,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    instructions TEXT,
    result_summary TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS env_campaign_joins (
    campaign_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (campaign_id, hiker_sub)
  )`,
  `CREATE TABLE IF NOT EXISTS env_articles (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT 'guidance',
    sort INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // SMART CARPOOLING. The seat counts stay on `rsvps`; these tables add the
  // details a ride needs and the request history. One offer per driver per hike.
  `CREATE TABLE IF NOT EXISTS trip_carpool_settings (
    trip_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1,
    booking_mode TEXT NOT NULL DEFAULT 'driver_approval',
    max_seats INTEGER NOT NULL DEFAULT 6,
    booking_deadline INTEGER,
    allow_waitlist INTEGER NOT NULL DEFAULT 1,
    require_pickup INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS trip_ride_offers (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    driver_sub TEXT NOT NULL,
    start_location TEXT NOT NULL,
    meeting_point TEXT,
    departure_at INTEGER,
    vehicle_make TEXT,
    vehicle_model TEXT,
    vehicle_colour TEXT,
    seats INTEGER NOT NULL,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    cancel_reason TEXT,
    cancelled_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(trip_id, driver_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS trip_ride_offers_trip ON trip_ride_offers(trip_id, status)`,
  `CREATE TABLE IF NOT EXISTS trip_ride_stops (
    id TEXT PRIMARY KEY,
    offer_id TEXT NOT NULL,
    name TEXT NOT NULL,
    pickup_at INTEGER,
    note TEXT,
    sort INTEGER NOT NULL DEFAULT 0,
    UNIQUE(offer_id, name)
  )`,
  `CREATE INDEX IF NOT EXISTS trip_ride_stops_offer ON trip_ride_stops(offer_id, sort)`,
  `CREATE TABLE IF NOT EXISTS trip_ride_requests (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    offer_id TEXT NOT NULL,
    passenger_sub TEXT NOT NULL,
    seats INTEGER NOT NULL DEFAULT 1,
    pickup TEXT,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    decided_by TEXT,
    decided_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(trip_id, passenger_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS trip_ride_requests_offer ON trip_ride_requests(offer_id, status)`,
  `CREATE INDEX IF NOT EXISTS trip_ride_requests_trip ON trip_ride_requests(trip_id, status)`,
  // Every offer change, cancellation and organiser correction, kept for audit.
  `CREATE TABLE IF NOT EXISTS trip_ride_events (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    offer_id TEXT,
    actor_sub TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trip_ride_events_trip ON trip_ride_events(trip_id, created_at DESC)`,
  // The leader's attendance decision for one participant, kept apart from the
  // RSVP and from hike_attendance so a "not arrived" mark never inflates the
  // attendance count. A present mark also writes the existing hike_attendance
  // row; a correction removes it again.
  `CREATE TABLE IF NOT EXISTS trip_attendance_status (
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT,
    recorded_by TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (trip_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS trip_attendance_status_trip ON trip_attendance_status(trip_id)`,
  // Every correction of an attendance mark, with the reason the leader gave.
  `CREATE TABLE IF NOT EXISTS trip_attendance_changes (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    from_status TEXT,
    to_status TEXT NOT NULL,
    reason TEXT,
    changed_by TEXT NOT NULL,
    changed_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trip_attendance_changes_trip ON trip_attendance_changes(trip_id, changed_at DESC)`,
  // A short-lived, participant-specific check-in code. Only its hash is stored,
  // so a database copy cannot be used to check anyone in.
  `CREATE TABLE IF NOT EXISTS trip_checkin_codes (
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    PRIMARY KEY (trip_id, hiker_sub)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS trip_checkin_codes_hash ON trip_checkin_codes(code_hash)`,
  // Incident reports. Restricted to the operational roles of that one hike.
  `CREATE TABLE IF NOT EXISTS trip_incidents (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    people TEXT,
    immediate_action TEXT,
    escalation TEXT,
    follow_up TEXT,
    occurred_at INTEGER NOT NULL,
    photo_key TEXT,
    photo_type TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trip_incidents_trip ON trip_incidents(trip_id, occurred_at DESC)`,
  // Private operational notes and handover notes. Never part of the public hike.
  `CREATE TABLE IF NOT EXISTS trip_notes (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    participant_sub TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trip_notes_trip ON trip_notes(trip_id, created_at DESC)`,
  // The leader's post-hike report. One row per hike, so a report is replaced, not
  // duplicated. Submitting it never marks the hike complete: completion keeps
  // its existing organiser/admin rule.
  `CREATE TABLE IF NOT EXISTS trip_reports (
    trip_id TEXT PRIMARY KEY,
    headcount INTEGER,
    withdrawn INTEGER,
    incidents INTEGER NOT NULL DEFAULT 0,
    incidents_note TEXT,
    lost_gear TEXT,
    observations TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    submitted_by TEXT NOT NULL,
    submitted_at INTEGER NOT NULL,
    verified_by TEXT,
    verified_at INTEGER,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    recipient_sub TEXT NOT NULL,
    recipient_role TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    link TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read_at INTEGER
  )`,
  // Web Push subscriptions: one per browser and member. push-sender.ts and the
  // push route write them when a member turns notifications on, and the trip
  // reminders read them back. The endpoint and member pair is unique, so the
  // same browser subscribing again replaces its row instead of adding another.
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_sub TEXT NOT NULL,
    trip_id TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE(endpoint, user_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS push_subscriptions_trip ON push_subscriptions(trip_id)`,
  `CREATE TABLE IF NOT EXISTS heat_alerts (
    trip_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    max_c INTEGER NOT NULL,
    PRIMARY KEY (trip_id, kind)
  )`,
  // One row per member per document version: together they are the consent
  // history, which the single hikers.undertaking_* columns cannot keep. The
  // unique index makes accepting the same version twice a no-op.
  `CREATE TABLE IF NOT EXISTS waiver_acceptances (
    id TEXT PRIMARY KEY,
    hiker_sub TEXT NOT NULL,
    version TEXT NOT NULL,
    accepted_at INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'registration'
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS waiver_acceptances_unique ON waiver_acceptances(hiker_sub, version)`,
  `CREATE INDEX IF NOT EXISTS waiver_acceptances_hiker ON waiver_acceptances(hiker_sub, accepted_at DESC)`,
  // Append-only consent history for WhatsApp safety reminders and hike updates. The hikers row
  // keeps the current choice; this table keeps every grant and withdrawal with
  // the screen it happened on, for the member's own record.
  `CREATE TABLE IF NOT EXISTS whatsapp_consent_events (
    id TEXT PRIMARY KEY,
    hiker_sub TEXT NOT NULL,
    granted INTEGER NOT NULL,
    source TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS whatsapp_consent_events_hiker ON whatsapp_consent_events(hiker_sub, created_at DESC)`,
  // The sign-in funnel, counted per Dubai day, event and target. The sign-in
  // page posts each stage to /api/signin-analytics, which increments one row, so
  // the totals stay small whatever the traffic. A repeat of the same day, event
  // and target updates the row instead of adding another.
  `CREATE TABLE IF NOT EXISTS signin_funnel_daily (
    day TEXT NOT NULL,
    event TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT 'login',
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, event, target)
  )`,
  // Privacy-friendly homepage counters: one row per Dubai day and anonymous action.
  // No visitor id, cookie or personal data is stored.
  `CREATE TABLE IF NOT EXISTS homepage_funnel_daily (
    day TEXT NOT NULL,
    event TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, event)
  )`,
  `CREATE TABLE IF NOT EXISTS logs (
    id TEXT PRIMARY KEY,
    hiker_sub TEXT NOT NULL,
    trail_id TEXT,
    trail_name TEXT NOT NULL,
    hiked_on TEXT NOT NULL,
    distance_km REAL NOT NULL DEFAULT 0,
    elevation_m INTEGER NOT NULL DEFAULT 0,
    duration_min INTEGER NOT NULL DEFAULT 0,
    rating INTEGER NOT NULL DEFAULT 0,
    conditions TEXT,
    notes TEXT,
    difficulty TEXT,
    region TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS logs_hiker ON logs(hiker_sub, hiked_on DESC)`,
  `CREATE INDEX IF NOT EXISTS logs_trail ON logs(trail_id, hiked_on DESC)`,
  `CREATE TABLE IF NOT EXISTS hike_reviews (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    trail_id TEXT,
    hiker_sub TEXT NOT NULL,
    difficulty_rating INTEGER NOT NULL DEFAULT 0 CHECK (difficulty_rating BETWEEN 0 AND 5),
    condition_rating INTEGER NOT NULL DEFAULT 0 CHECK (condition_rating BETWEEN 0 AND 5),
    rating INTEGER CHECK (rating BETWEEN 1 AND 5),
    review_text TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    hidden_by TEXT,
    hidden_at INTEGER,
    hidden_reason TEXT,
    moderation_note TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(trip_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS hike_reviews_trail ON hike_reviews(trail_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS hike_reviews_trip ON hike_reviews(trip_id)`,
  `CREATE TABLE IF NOT EXISTS gallery_photos (
    id TEXT PRIMARY KEY,
    object_key TEXT NOT NULL,
    caption TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS gallery_photos_created ON gallery_photos(created_at DESC)`,
  // Photos uploaded from a scheduled hike. The gallery and trip pages both
  // read this, so it has to exist before either can show an upload.
  // One of these rows per hike can be marked as the poster (the shareable
  // flyer), which is shown on the hike page and kept out of the photo gallery.
  `CREATE TABLE IF NOT EXISTS trip_photos (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    object_key TEXT NOT NULL,
    caption TEXT,
    uploader_sub TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    is_poster INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS trip_photos_trip ON trip_photos(trip_id)`,
  // The gallery is read newest-first, and the home page asks for a handful. The
  // index lets that read stop after the few rows it needs instead of sorting the
  // whole table.
  `CREATE INDEX IF NOT EXISTS trip_photos_created ON trip_photos(created_at DESC)`,
  // Hikers tagged in a trip photo.
  `CREATE TABLE IF NOT EXISTS trip_photo_tags (
    photo_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    PRIMARY KEY (photo_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS trip_photo_tags_photo ON trip_photo_tags(photo_id)`,
  // Bundled photos ship inside the site build, so an admin cannot delete the
  // file at runtime. Removing one records it here and the gallery hides it.
  `CREATE TABLE IF NOT EXISTS hidden_gallery_photos (
    photo_id TEXT PRIMARY KEY,
    hidden_by TEXT NOT NULL,
    hidden_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS achievements (
    id TEXT PRIMARY KEY,
    author_sub TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'hiking',
    description TEXT,
    achieved_on TEXT,
    location TEXT,
    country TEXT,
    source_url TEXT,
    source_platform TEXT,
    distance_km REAL,
    elevation_m INTEGER,
    duration_min INTEGER,
    extra_stats TEXT,
    preview_title TEXT,
    preview_image TEXT,
    preview_site TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    featured INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS achievements_author ON achievements(author_sub, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS achievements_status ON achievements(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS achievements_category ON achievements(category, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS achievement_media (
    id TEXT PRIMARY KEY,
    achievement_id TEXT NOT NULL,
    object_key TEXT,
    src_url TEXT,
    media_type TEXT NOT NULL DEFAULT 'image',
    caption TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS achievement_media_ach ON achievement_media(achievement_id, sort_order)`,
  `CREATE TABLE IF NOT EXISTS achievement_reactions (
    achievement_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    reaction TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (achievement_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS achievement_reactions_ach ON achievement_reactions(achievement_id)`,
  `CREATE TABLE IF NOT EXISTS achievement_comments (
    id TEXT PRIMARY KEY,
    achievement_id TEXT NOT NULL,
    author_sub TEXT NOT NULL,
    parent_id TEXT,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS achievement_comments_ach ON achievement_comments(achievement_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS achievement_bookmarks (
    achievement_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (achievement_id, hiker_sub)
  )`,

  // ADVENTURE STORIES extensions (the achievements tables above are the post
  // records; these hang off them). One like per member per comment, mentions,
  // member reports, the moderation history and each member's story choices.
  `CREATE TABLE IF NOT EXISTS achievement_comment_likes (
    comment_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (comment_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS achievement_comment_likes_comment ON achievement_comment_likes(comment_id)`,
  `CREATE TABLE IF NOT EXISTS story_mentions (
    id TEXT PRIMARY KEY,
    achievement_id TEXT NOT NULL,
    comment_id TEXT,
    mentioned_sub TEXT NOT NULL,
    author_sub TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS story_mentions_member ON story_mentions(mentioned_sub, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS story_reports (
    id TEXT PRIMARY KEY,
    reporter_sub TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    achievement_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolved_by TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS story_reports_unique ON story_reports(reporter_sub, target_type, target_id)`,
  `CREATE INDEX IF NOT EXISTS story_reports_status ON story_reports(status, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS story_moderation_log (
    id TEXT PRIMARY KEY,
    actor_sub TEXT,
    actor_email TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    achievement_id TEXT,
    reason TEXT,
    details TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS story_moderation_created ON story_moderation_log(created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS story_member_prefs (
    hiker_sub TEXT PRIMARY KEY,
    notify_likes INTEGER NOT NULL DEFAULT 1,
    notify_comments INTEGER NOT NULL DEFAULT 1,
    notify_replies INTEGER NOT NULL DEFAULT 1,
    notify_mentions INTEGER NOT NULL DEFAULT 1,
    notify_moderation INTEGER NOT NULL DEFAULT 1,
    show_liked_by INTEGER NOT NULL DEFAULT 1,
    share_posts_publicly INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS story_post_restrictions (
    hiker_sub TEXT PRIMARY KEY,
    restricted_until INTEGER NOT NULL,
    reason TEXT,
    restricted_by TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS photo_contests (
    id TEXT PRIMARY KEY,
    month_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    submission_deadline INTEGER NOT NULL,
    voting_deadline INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    winner_entry_id TEXT,
    created_by TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS photo_contest_entries (
    id TEXT PRIMARY KEY,
    contest_id TEXT NOT NULL,
    achievement_id TEXT NOT NULL,
    media_id TEXT NOT NULL,
    submitter_sub TEXT NOT NULL,
    caption TEXT,
    status TEXT NOT NULL DEFAULT 'submitted',
    created_at INTEGER NOT NULL,
    UNIQUE(contest_id, media_id)
  )`,
  `CREATE INDEX IF NOT EXISTS photo_contest_entries_contest ON photo_contest_entries(contest_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS photo_contest_votes (
    entry_id TEXT NOT NULL,
    voter_sub TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (entry_id, voter_sub)
  )`,
  // A monthly contest reads its entries by submitter (the monthly limit) and by
  // status (the public gallery and voting). Both are plain index lookups.
  `CREATE INDEX IF NOT EXISTS photo_contest_entries_submitter ON photo_contest_entries(contest_id, submitter_sub)`,
  `CREATE INDEX IF NOT EXISTS photo_contest_entries_status ON photo_contest_entries(contest_id, status)`,
  // RAMBLER – the annual mountain expedition. Editions are permanent records;
  // unverified fields stay NULL and read as "Not yet announced"/"Not recorded".
  // Finishers are only from organiser verification — never from attendance.
  `CREATE TABLE IF NOT EXISTS rambler_editions (
    id TEXT PRIMARY KEY,
    year INTEGER NOT NULL,
    name TEXT NOT NULL,
    edition_at INTEGER,
    timezone TEXT,
    location TEXT,
    meeting_point TEXT,
    description TEXT,
    route_name TEXT,
    route_url TEXT,
    trail_id TEXT,
    trip_id TEXT,
    distance_km REAL,
    elevation_m INTEGER,
    duration_min INTEGER,
    expected_duration_text TEXT,
    difficulty TEXT,
    required_equipment TEXT,
    eligibility TEXT,
    safety_instructions TEXT,
    registration_status TEXT NOT NULL DEFAULT 'not_announced',
    registration_url TEXT,
    report_text TEXT,
    published INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS rambler_editions_year ON rambler_editions(year DESC)`,
  `CREATE TABLE IF NOT EXISTS rambler_finishers (
    id TEXT PRIMARY KEY,
    edition_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    completed_on TEXT NOT NULL,
    verified_by TEXT NOT NULL,
    verified_at INTEGER NOT NULL,
    verification_note TEXT,
    revoked_at INTEGER,
    revoked_by TEXT,
    revoke_reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(edition_id, hiker_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS rambler_finishers_hiker ON rambler_finishers(hiker_sub)`,
  `CREATE INDEX IF NOT EXISTS rambler_finishers_edition ON rambler_finishers(edition_id)`,
  `CREATE TABLE IF NOT EXISTS rambler_organisers (
    id TEXT PRIMARY KEY,
    edition_id TEXT NOT NULL,
    hiker_sub TEXT,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS rambler_organisers_edition ON rambler_organisers(edition_id, sort_order)`,
  `CREATE TABLE IF NOT EXISTS rambler_announcements (
    id TEXT PRIMARY KEY,
    edition_id TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    published_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS rambler_announcements_edition ON rambler_announcements(edition_id, published_at DESC)`,
  `CREATE TABLE IF NOT EXISTS rambler_photos (
    id TEXT PRIMARY KEY,
    edition_id TEXT NOT NULL,
    object_key TEXT NOT NULL,
    caption TEXT,
    is_banner INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    uploaded_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS rambler_photos_edition ON rambler_photos(edition_id, sort_order)`,
  `CREATE TABLE IF NOT EXISTS site_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // Single-use tokens for the member's ZIP export, so a download link cannot be
  // replayed. `used` flips to 1 on the first read and the row expires a day later.
  `CREATE TABLE IF NOT EXISTS export_tokens (
    token TEXT PRIMARY KEY,
    created_at INTEGER,
    used INTEGER DEFAULT 0
  )`,
  // When each weekly admin email last went out, so a digest is never sent twice
  // in a week (see digest.ts).
  `CREATE TABLE IF NOT EXISTS digest_state (
    key TEXT PRIMARY KEY,
    last_sent_at INTEGER NOT NULL
  )`,
  // One row per participant and hike that has already raised a safety alert, so
  // joining and then reopening the hike cannot email the leader twice (safety.ts).
  `CREATE TABLE IF NOT EXISTS safety_alerts (
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (trip_id, hiker_sub)
  )`,
  // One row per hike once its pre-hike roster summary email has gone out, so a
  // hike never emails its organiser twice (see roster.ts).
  `CREATE TABLE IF NOT EXISTS roster_summaries (
    trip_id TEXT PRIMARY KEY,
    sent_at INTEGER NOT NULL
  )`,
  // One row per hiker and hike once the pre-hike safety reminder has gone out,
  // so nobody is nudged twice about the same hike (see safety-nudge.ts).
  `CREATE TABLE IF NOT EXISTS safety_nudges (
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (trip_id, hiker_sub)
  )`,
  // Append-only record of master-only actions: who did it, what the target was,
  // and when. Rows are never updated or deleted, so a change in the totals can
  // be traced to a person (see audit.ts).
  `CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    actor_sub TEXT,
    actor_email TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    target_label TEXT,
    details TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS audit_log_created ON audit_log(created_at DESC)`,
  // One row, maintained by triggers on `logs`, so the home stats read a single
  // row instead of scanning the whole logbook on every rebuild.
  `CREATE TABLE IF NOT EXISTS log_totals (
    id INTEGER PRIMARY KEY,
    hikes_logged INTEGER NOT NULL DEFAULT 0,
    km_logged REAL NOT NULL DEFAULT 0,
    elevation_m INTEGER NOT NULL DEFAULT 0
  )`,
  // Backfill once for databases that already hold logs; idempotent on re-run.
  // `HAVING` (not `WHERE`) so the aggregate row is dropped entirely when a row
  // already exists, instead of inserting a zero-count row that conflicts.
  `INSERT INTO log_totals (id, hikes_logged, km_logged, elevation_m)
     SELECT 1, COUNT(*), COALESCE(SUM(distance_km), 0), COALESCE(SUM(elevation_m), 0)
     FROM logs
     HAVING NOT EXISTS (SELECT 1 FROM log_totals)`,
  `CREATE TRIGGER IF NOT EXISTS logs_ai AFTER INSERT ON logs BEGIN
     INSERT INTO log_totals (id, hikes_logged, km_logged, elevation_m)
       VALUES (1, 1, NEW.distance_km, NEW.elevation_m)
       ON CONFLICT(id) DO UPDATE SET
         hikes_logged = hikes_logged + 1,
         km_logged = km_logged + NEW.distance_km,
         elevation_m = elevation_m + NEW.elevation_m;
   END`,
  `CREATE TRIGGER IF NOT EXISTS logs_ad AFTER DELETE ON logs BEGIN
     UPDATE log_totals SET
       hikes_logged = hikes_logged - 1,
       km_logged = km_logged - OLD.distance_km,
       elevation_m = elevation_m - OLD.elevation_m
     WHERE id = 1;
   END`,
  `CREATE TRIGGER IF NOT EXISTS logs_au AFTER UPDATE ON logs BEGIN
     UPDATE log_totals SET
       km_logged = km_logged - OLD.distance_km + NEW.distance_km,
       elevation_m = elevation_m - OLD.elevation_m + NEW.elevation_m
     WHERE id = 1;
   END`,
  `CREATE TABLE IF NOT EXISTS hikes (
    id TEXT PRIMARY KEY,
    trail_id TEXT NOT NULL,
    organizer_sub TEXT NOT NULL,
    title TEXT NOT NULL,
    meet_at INTEGER NOT NULL,
    meeting_point TEXT,
    pace TEXT NOT NULL DEFAULT 'steady',
    capacity INTEGER,
    under_18 TEXT,
    required_gear TEXT,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled', 'postponed')),
    timezone TEXT,
    series_id TEXT,
    recurrence TEXT NOT NULL DEFAULT 'none',
    provenance TEXT NOT NULL DEFAULT 'member',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS hikes_meet ON hikes(meet_at)`,
  `CREATE INDEX IF NOT EXISTS hikes_organizer ON hikes(organizer_sub)`,

  `CREATE TABLE IF NOT EXISTS urban_hikes (
    id TEXT PRIMARY KEY,
    trail_id TEXT NOT NULL,
    organizer_sub TEXT NOT NULL,
    title TEXT NOT NULL,
    meet_at INTEGER NOT NULL,
    meeting_point TEXT,
    pace TEXT NOT NULL DEFAULT 'steady',
    capacity INTEGER,
    under_18 TEXT,
    required_gear TEXT,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled', 'postponed')),
    timezone TEXT,
    series_id TEXT,
    recurrence TEXT NOT NULL DEFAULT 'none',
    provenance TEXT NOT NULL DEFAULT 'member',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS urban_hikes_meet ON urban_hikes(meet_at)`,
  `CREATE INDEX IF NOT EXISTS urban_hikes_organizer ON urban_hikes(organizer_sub)`,

  `CREATE TABLE IF NOT EXISTS social_events (
    id TEXT PRIMARY KEY,
    venue TEXT NOT NULL,
    organizer_sub TEXT NOT NULL,
    title TEXT NOT NULL,
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    meeting_point TEXT,
    capacity INTEGER,
    under_18 TEXT,
    required_gear TEXT,
    details TEXT,
    programme TEXT,
    ticket_fee TEXT,
    payment_info TEXT,
    age_categories TEXT,
    family_participation TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled', 'postponed')),
    timezone TEXT,
    series_id TEXT,
    recurrence TEXT NOT NULL DEFAULT 'none',
    provenance TEXT NOT NULL DEFAULT 'member',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS social_events_start ON social_events(start_at)`,
  `CREATE INDEX IF NOT EXISTS social_events_organizer ON social_events(organizer_sub)`,

]

const schemaRuns = new WeakMap<D1Database, Promise<void>>()

const HIKER_ALTERS = [
  // The note a leader writes when someone is not accounted for at closing.
  `ALTER TABLE hike_closings ADD COLUMN accounted_note TEXT`,
  `ALTER TABLE hikers ADD COLUMN phone TEXT`,
  `ALTER TABLE hikers ADD COLUMN emergency_name TEXT`,
  `ALTER TABLE hikers ADD COLUMN emergency_phone TEXT`,
  `ALTER TABLE hikers ADD COLUMN medical_notes TEXT`,
  `ALTER TABLE hikers ADD COLUMN fitness_notes TEXT`,
  `ALTER TABLE hikers ADD COLUMN registration_complete INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE hikers ADD COLUMN registered_at INTEGER`,
  `ALTER TABLE hikers ADD COLUMN date_of_birth TEXT`,
  `ALTER TABLE hikers ADD COLUMN email TEXT`,
  `ALTER TABLE hikers ADD COLUMN nationality TEXT`,
  `ALTER TABLE hikers ADD COLUMN gender TEXT`,
  `ALTER TABLE hikers ADD COLUMN parent_sub TEXT`,
  // Explicit permission to message this number on WhatsApp. Absent means no:
  // Meta requires opt-in before a business messages someone on WhatsApp.
  `ALTER TABLE hikers ADD COLUMN whatsapp_opt_in INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE hikers ADD COLUMN emergency_relation TEXT`,
  // JSON array of the gear keys ticked on the registration form.
  `ALTER TABLE hikers ADD COLUMN gear TEXT`,
  `ALTER TABLE hikers ADD COLUMN allergies TEXT`,
  `ALTER TABLE hikers ADD COLUMN medications TEXT`,
  `ALTER TABLE hikers ADD COLUMN blood_type TEXT`,
  `ALTER TABLE hikers ADD COLUMN insurance_provider TEXT`,
  `ALTER TABLE hikers ADD COLUMN insurance_policy TEXT`,
  `ALTER TABLE hikers ADD COLUMN membership_number TEXT`,
  // Mobile and WhatsApp numbers kept apart, as the registration form asks.
  // Older rows leave them empty and read falls back to `phone`.
  `ALTER TABLE hikers ADD COLUMN mobile_number TEXT`,
  `ALTER TABLE hikers ADD COLUMN whatsapp_number TEXT`,
  // Which version of the participant undertaking the member accepted, and when.
  `ALTER TABLE hikers ADD COLUMN undertaking_version TEXT`,
  `ALTER TABLE hikers ADD COLUMN undertaking_accepted_at INTEGER`,
  // How many years the member has hiked; self-reported, optional.
  `ALTER TABLE hikers ADD COLUMN hiking_years INTEGER`,
  // Optional home address, and answers to admin-added registration questions.
  // The bag is JSON; removing a question hides its answer, never deletes it.
  `ALTER TABLE hikers ADD COLUMN address TEXT`,
  `ALTER TABLE hikers ADD COLUMN custom_fields TEXT`,
  // Live-only fields seen in the 2026-12-12 backup: keep them on restore.
  // The local screens do not write them yet, but dropping them would lose data.
  `ALTER TABLE hikers ADD COLUMN registration_approval_status TEXT`,
  `ALTER TABLE hikers ADD COLUMN email_opt_in INTEGER`,
  `ALTER TABLE hikers ADD COLUMN in_app_opt_in INTEGER`,
  // Junior Hiker system: status plus the guardian details given at junior
  // registration. junior_approved_at / junior_consent_version copy the latest
  // signed consent for quick reads; junior_consents stays the evidence.
  `ALTER TABLE hikers ADD COLUMN junior_status TEXT`,
  `ALTER TABLE hikers ADD COLUMN guardian_name TEXT`,
  `ALTER TABLE hikers ADD COLUMN guardian_relationship TEXT`,
  `ALTER TABLE hikers ADD COLUMN guardian_email TEXT`,
  `ALTER TABLE hikers ADD COLUMN guardian_mobile TEXT`,
  `ALTER TABLE hikers ADD COLUMN junior_approved_at INTEGER`,
  `ALTER TABLE hikers ADD COLUMN junior_consent_version TEXT`,
  `ALTER TABLE hikers ADD COLUMN junior_withdrawn_at INTEGER`,
]

const LOG_ALTERS = [
  `ALTER TABLE logs ADD COLUMN trip_id TEXT`,
  `ALTER TABLE logs ADD COLUMN difficulty TEXT`,
  `ALTER TABLE logs ADD COLUMN region TEXT`,
]

const TRIP_PHOTO_ALTERS = [`ALTER TABLE trip_photos ADD COLUMN is_poster INTEGER NOT NULL DEFAULT 0`]

// Columns the app no longer writes or reads, dropped from databases that still
// have them. On hikers, the secondary emergency contact was removed from every
// form and payload, and `badges` held a stored copy of a hiker's badges; badges
// are derived from the logbook on every read (see badges.ts), so the copy was
// never written by any screen. On trip_photos, `uploader_name` copied the
// hiker's name at upload and was never displayed — the name comes from
// `uploader_sub` when it is needed. Retirements are logged in
// docs/schema-history.md.
const RETIRED_COLUMNS: Record<string, string[]> = {
  hikers: ['emergency_name_2', 'emergency_phone_2', 'emergency_relation_2', 'badges'],
  trip_photos: ['uploader_name'],
}

const RSVP_ALTERS = [`ALTER TABLE rsvps ADD COLUMN status TEXT NOT NULL DEFAULT 'accepted'`,
  `ALTER TABLE rsvps ADD COLUMN offer_ride TEXT`,
  `ALTER TABLE rsvps ADD COLUMN need_ride INTEGER DEFAULT 0`,
  // Carpool seats, rider pickup and the organiser's driver assignment.
  `ALTER TABLE rsvps ADD COLUMN ride_seats INTEGER DEFAULT 0`,
  `ALTER TABLE rsvps ADD COLUMN ride_pickup TEXT`,
  `ALTER TABLE rsvps ADD COLUMN ride_driver_sub TEXT`,
  // A freed place held for one waitlisted hiker until this moment.
  `ALTER TABLE rsvps ADD COLUMN offer_expires_at INTEGER`,
  // Live RSVP fields with values in the 2026-12-12 backup. Keep them on
  // restore even though the local screens do not write them yet. The other
  // live invitee fields were empty in every row, so they are not kept here;
  // the restore skips columns this copy does not know (see backup.ts).
  `ALTER TABLE rsvps ADD COLUMN parent_approval TEXT`,
  `ALTER TABLE rsvps ADD COLUMN invite_status TEXT`,
  // The leader's meeting-point result: 'cleared', 'equipment_issue' or 'refused'.
  // NULL means not checked yet; 'no_show' is the RSVP status for not present.
  `ALTER TABLE rsvps ADD COLUMN gate_status TEXT`,
]

// A report's expiry is measured from the last confirmation, so databases that
// predate reconfirmation need both columns. Existing rows confirm themselves once
// (last_confirmed_at stays NULL and reads fall back to created_at).
const TRAIL_REPORT_ALTERS = [
  `ALTER TABLE trail_reports ADD COLUMN last_confirmed_at INTEGER`,
  `ALTER TABLE trail_reports ADD COLUMN confirmed_count INTEGER NOT NULL DEFAULT 1`,
]

const TRIP_ALTERS = [
  `ALTER TABLE trips ADD COLUMN category TEXT NOT NULL DEFAULT 'hike'`,
  `ALTER TABLE trips ADD COLUMN series_id TEXT`,
  `ALTER TABLE trips ADD COLUMN timezone TEXT`,
  `ALTER TABLE trips ADD COLUMN recurrence TEXT NOT NULL DEFAULT 'none'`,
  `ALTER TABLE trips ADD COLUMN ends_at INTEGER`,
  `ALTER TABLE trips ADD COLUMN whatsapp_url TEXT`,
  // Where a row came from: a member's plan, the starter seed, an AllEvents
  // import, or a generated historical placeholder. Existing rows are backfilled
  // below once the column exists.
  `ALTER TABLE trips ADD COLUMN provenance TEXT NOT NULL DEFAULT 'member'`,
  // Whether under-18s may join: 'allowed' / 'not_allowed', NULL on older plans.
  `ALTER TABLE trips ADD COLUMN under_18 TEXT`,
  // JSON array of gear keys a joiner must confirm they carry.
  `ALTER TABLE trips ADD COLUMN required_gear TEXT`,
  // 1 when the organiser must approve every joiner. Existing rows default to 0.
  `ALTER TABLE trips ADD COLUMN approval_required INTEGER NOT NULL DEFAULT 0`,
  // End-of-hike check-in: when the organiser marked the whole group back safe.
  `ALTER TABLE trips ADD COLUMN safe_at INTEGER`,
  // One-time overdue escalation, so cron and traffic cannot both alert.
  `ALTER TABLE trips ADD COLUMN overdue_alerted_at INTEGER`,
  // Optional hike age limits in years. NULL means no extra limit beyond the
  // under-18 policy above.
  `ALTER TABLE trips ADD COLUMN min_age INTEGER`,
  `ALTER TABLE trips ADD COLUMN max_age INTEGER`,
  // Official completion, set by hand by the organiser or an admin. NULL until
  // then; reopening a hike clears only this marker, never attendance rows.
  `ALTER TABLE trips ADD COLUMN completed_at INTEGER`,
  // Child-safety supervision for a hike: 'parent_mandatory' (default) or
  // 'alternative_supervision'. Legacy rows keep under_18 only and read through it.
  `ALTER TABLE trips ADD COLUMN supervision TEXT`,
  `ALTER TABLE trips ADD COLUMN supervision_version INTEGER NOT NULL DEFAULT 0`,
  // My Adventure Passport: one row per member once they switch sharing on. The
  // token is created only for a share link; deleting the row turns the link off.
  `CREATE TABLE IF NOT EXISTS passport_shares (
    hiker_sub TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    show_photo INTEGER NOT NULL DEFAULT 1,
    show_membership_number INTEGER NOT NULL DEFAULT 0,
    show_history INTEGER NOT NULL DEFAULT 1,
    enabled_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // Awards are written once so the earned date survives later corrections.
  // The figures behind them are always recalculated from logs and marks.
  `CREATE TABLE IF NOT EXISTS passport_achievements (
    hiker_sub TEXT NOT NULL,
    key TEXT NOT NULL,
    earned_on TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (hiker_sub, key)
  )`,
  `CREATE INDEX IF NOT EXISTS passport_achievements_hiker ON passport_achievements(hiker_sub)`,
  // Live achievement thresholds. Labels and order stay in code so the wording
  // is reviewed like any other text; only the numbers are configurable.
  `CREATE TABLE IF NOT EXISTS passport_rules (
    key TEXT PRIMARY KEY,
    threshold REAL NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // Organiser-defined sunrise classification. A hike is a sunrise hike only
  // when its organiser says so when planning it; the start time alone never
  // counts (see passport.ts).
  `ALTER TABLE trips ADD COLUMN is_sunrise_hike INTEGER NOT NULL DEFAULT 0`,
  // Award evidence, kept with the award so a correction can be explained.
  // Existing awards keep their earned date; new columns start empty.
  `ALTER TABLE passport_achievements ADD COLUMN criteria TEXT`,
  `ALTER TABLE passport_achievements ADD COLUMN qualifying_title TEXT`,
  `ALTER TABLE passport_achievements ADD COLUMN qualifying_date TEXT`,
  `ALTER TABLE passport_achievements ADD COLUMN rule_version TEXT`,
  `ALTER TABLE passport_achievements ADD COLUMN source TEXT NOT NULL DEFAULT 'automatic'`,
  `ALTER TABLE passport_achievements ADD COLUMN awarded_by TEXT`,
  `ALTER TABLE passport_achievements ADD COLUMN award_reason TEXT`,
  `ALTER TABLE passport_achievements ADD COLUMN notified_at INTEGER`,
  `ALTER TABLE passport_achievements ADD COLUMN revoked_at INTEGER`,
  `ALTER TABLE passport_achievements ADD COLUMN revoke_reason TEXT`,
  // Master-Admin overrides for a badge: on/off, wording and uploaded artwork.
  `ALTER TABLE passport_rules ADD COLUMN active INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE passport_rules ADD COLUMN label TEXT`,
  `ALTER TABLE passport_rules ADD COLUMN detail TEXT`,
  `ALTER TABLE passport_rules ADD COLUMN artwork_key TEXT`,
  // Member choices for badges: favourite badges for the profile, and whether
  // achievement notifications and public celebrations are wanted.
  `CREATE TABLE IF NOT EXISTS passport_badge_prefs (
    hiker_sub TEXT PRIMARY KEY,
    favourite_keys TEXT NOT NULL DEFAULT '[]',
    notify_badges INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  )`,
  // One Adventure Story celebration per badge, offered only with consent.
  `CREATE TABLE IF NOT EXISTS passport_badge_celebrations (
    hiker_sub TEXT NOT NULL,
    badge_key TEXT NOT NULL,
    achievement_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (hiker_sub, badge_key)
  )`,
]

const STORY_ALTERS = [
  // ADVENTURE STORIES columns on the existing post/comment records.
  `ALTER TABLE achievements ADD COLUMN trip_id TEXT`,
  `ALTER TABLE achievements ADD COLUMN comments_disabled INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE achievements ADD COLUMN hidden_at INTEGER`,
  `ALTER TABLE achievements ADD COLUMN hidden_by TEXT`,
  `ALTER TABLE achievements ADD COLUMN moderation_reason TEXT`,
  `ALTER TABLE achievement_comments ADD COLUMN hidden_at INTEGER`,
]

const TRAIL_ALTERS = [
  `ALTER TABLE trails ADD COLUMN library_override INTEGER NOT NULL DEFAULT 0`,
  // A shared Wikiloc recording the trail page previews as a GPS map.
  `ALTER TABLE trails ADD COLUMN wikiloc_url TEXT`,
  // Descent is measured separately: a loop can climb and lose very different
  // amounts, and hikers plan knees and time around the way down too.
  `ALTER TABLE trails ADD COLUMN elevation_loss_m INTEGER NOT NULL DEFAULT 0`,
  // Whether the route suits children and less experienced family members.
  `ALTER TABLE trails ADD COLUMN family_friendly INTEGER NOT NULL DEFAULT 0`,
  // Loop, out & back or point to point; NULL when nobody has said yet.
  `ALTER TABLE trails ADD COLUMN trail_type TEXT`,
  // Marked or unmarked; NULL when nobody has said yet.
  `ALTER TABLE trails ADD COLUMN trail_marking TEXT`,
  // The emirate the trail sits in; NULL for trails outside the UAE or unset.
  `ALTER TABLE trails ADD COLUMN emirate TEXT`,
  // A shared map link to the parking spot, so hikers can navigate straight there.
  `ALTER TABLE trails ADD COLUMN parking_url TEXT`,
  // Whether the trailhead needs a 4x4; NULL when nobody has said yet.
  `ALTER TABLE trails ADD COLUMN four_by_four TEXT`,
  // The one uploaded photo that shows what this hike looks like.
  `ALTER TABLE trails ADD COLUMN photo_key TEXT`,
  `ALTER TABLE trails ADD COLUMN photo_content_type TEXT`,
  // Live trail rows carry optional start/end times; keep them on restore.
  `ALTER TABLE trails ADD COLUMN start_at INTEGER`,
  `ALTER TABLE trails ADD COLUMN end_at INTEGER`,
  // Verified summit destination: set by the Master Admin on the trail library
  // record, never from a member claim alone (see passport.ts).
  `ALTER TABLE trails ADD COLUMN is_summit INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE trails ADD COLUMN summit_name TEXT`,
]

// Photo of the Month adds fields to the two contest tables that already exist.
const ENV_ALTERS = [
  // Measured recycling weight (kg). NULL means nobody recorded it; the free-
  // text recycled_note stays for detail, and no figure is ever inferred.
  `ALTER TABLE trip_environment ADD COLUMN recycled_weight_kg REAL`,
]

// Photo of the Month adds fields to the two contest tables that already exist.
// Columns are added, never replaced, so existing contests, entries and votes
// keep their values.
// The leader dashboard adds detail to two tables it already owns.
const LEADER_ALTERS = [
  // Which participant an operational update is about, when it names one.
  `ALTER TABLE trip_operations ADD COLUMN subject_sub TEXT`,
  // The leader's own remark on an equipment item. The exception note stays the
  // organiser's, in its own column.
  `ALTER TABLE trip_equipment_checks ADD COLUMN remarks TEXT`,
]

const POTM_ALTERS = [
  `ALTER TABLE photo_contest_votes ADD COLUMN contest_id TEXT`,
  `ALTER TABLE photo_contest_votes ADD COLUMN updated_at INTEGER`,
  `ALTER TABLE photo_contest_votes ADD COLUMN changes INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE photo_contests ADD COLUMN description TEXT`,
  `ALTER TABLE photo_contests ADD COLUMN submission_opens_at INTEGER`,
  `ALTER TABLE photo_contests ADD COLUMN voting_opens_at INTEGER`,
  `ALTER TABLE photo_contests ADD COLUMN max_entries INTEGER NOT NULL DEFAULT 3`,
  `ALTER TABLE photo_contests ADD COLUMN max_bytes INTEGER NOT NULL DEFAULT 10485760`,
  `ALTER TABLE photo_contests ADD COLUMN show_votes INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE photo_contests ADD COLUMN allow_vote_change INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE photo_contests ADD COLUMN tie_rule TEXT NOT NULL DEFAULT 'earliest'`,
  `ALTER TABLE photo_contests ADD COLUMN runner_up_entry_id TEXT`,
  `ALTER TABLE photo_contests ADD COLUMN third_entry_id TEXT`,
  `ALTER TABLE photo_contests ADD COLUMN results_confirmed_at INTEGER`,
  `ALTER TABLE photo_contests ADD COLUMN results_confirmed_by TEXT`,
  `ALTER TABLE photo_contests ADD COLUMN archived_at INTEGER`,
  `ALTER TABLE photo_contests ADD COLUMN featured_on_home INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE photo_contests ADD COLUMN updated_at INTEGER`,
  `ALTER TABLE photo_contest_entries ADD COLUMN title TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN description TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN category TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN location TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN trip_id TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN object_key TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN content_type TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN file_size INTEGER`,
  `ALTER TABLE photo_contest_entries ADD COLUMN own_work INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE photo_contest_entries ADD COLUMN rules_accepted INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE photo_contest_entries ADD COLUMN junior_permission INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE photo_contest_entries ADD COLUMN rejection_reason TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN moderated_by TEXT`,
  `ALTER TABLE photo_contest_entries ADD COLUMN moderated_at INTEGER`,
  `ALTER TABLE photo_contest_entries ADD COLUMN withdrawn_at INTEGER`,
  `ALTER TABLE photo_contest_entries ADD COLUMN disqualified_reason TEXT`,
]

async function runSchema(db: D1Database): Promise<void> {
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)))
  for (const sql of [
    ...HIKER_ALTERS,
    ...TRIP_ALTERS,
    ...TRAIL_ALTERS,
    ...RSVP_ALTERS,
    ...LOG_ALTERS,
    ...TRIP_PHOTO_ALTERS,
    ...TRAIL_REPORT_ALTERS,
    ...STORY_ALTERS,
    ...POTM_ALTERS,
    ...LEADER_ALTERS,
    ...ENV_ALTERS,
  ]) {
    try {
      await db.prepare(sql).run()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/duplicate column name/i.test(message)) throw error
    }
  }
  // One ballot per member per monthly contest: the unique index is the real
  // guard, so a repeated click, a refresh or a direct API call cannot add a
  // second vote. Old rows keep a NULL contest_id and are backfilled by a read.
  try {
    await db
      .prepare(`CREATE UNIQUE INDEX IF NOT EXISTS photo_contest_votes_ballot ON photo_contest_votes(contest_id, voter_sub)`)
      .run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/unique|constraint/i.test(message)) throw error
  }
  // One AN Membership Number per member. Upper case so AN00125 and an00125
  // cannot both exist. Empty values are allowed. If old data already holds a
  // duplicate, index creation is skipped and no existing number is changed.
  try {
    await db
      .prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS hikers_membership_number_unique
         ON hikers(upper(membership_number))
         WHERE membership_number IS NOT NULL AND trim(membership_number) <> ''`,
      )
      .run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/unique|constraint/i.test(message)) throw error
  }
  // Anyone who accepted before acceptances were kept per version still has the
  // evidence on their hikers row, so seed the history from it. The unique index
  // makes every later pass a no-op.
  await db
    .prepare(
      `INSERT OR IGNORE INTO waiver_acceptances (id, hiker_sub, version, accepted_at, source)
       SELECT 'seed-' || sub || '-' || undertaking_version, sub, undertaking_version, undertaking_accepted_at, 'imported'
       FROM hikers
       WHERE undertaking_version IS NOT NULL AND undertaking_accepted_at IS NOT NULL`,
    )
    .run()
  // Provenance was added after the imported history, so classify the rows that
  // predate the column once. The claim keeps this off every later schema pass.
  const provenanceClaim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('trip_provenance_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(provenanceClaim.meta.changes ?? 0) > 0) {
    try {
      await db
        .prepare(
          `UPDATE trips SET provenance = CASE
             WHEN id LIKE 'historical-past-%' OR details LIKE 'Historical past hike generated from %' THEN 'generated'
             WHEN id LIKE 'ae-trip-%' OR details LIKE '%AllEvents:%' THEN 'imported'
             WHEN id LIKE 'seed-trip-%' THEN 'seed'
             ELSE 'member'
           END`,
        )
        .run()
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'trip_provenance_v1'`).run()
      throw error
    }
  }
  // A generated placeholder is a stand-in for a trail on a date; its title is
  // that trail's name. Older generator runs could copy the wrong title, so
  // realign any mismatched generated row once and keep the generated template
  // details in step. Idempotent by condition; the claim keeps it off later passes.
  const generatedTitleClaim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('generated_title_trail_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(generatedTitleClaim.meta.changes ?? 0) > 0) {
    try {
      await realignGeneratedTitles(db)
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'generated_title_trail_v1'`).run()
      throw error
    }
  }
  // The country list used to hold one 'Congo' entry; it has since been split
  // into DR Congo and Republic of the Congo. Rows saved under the old name are
  // renamed once to the entry it stood for, so nobody's nationality or trail
  // reads as a country the list does not know. The claim keeps this off later
  // passes and lets a failed run retry.
  const congoClaim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('country_congo_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(congoClaim.meta.changes ?? 0) > 0) {
    try {
      await db.prepare(`UPDATE hikers SET nationality = 'Republic of the Congo' WHERE lower(nationality) = 'congo'`).run()
      await db.prepare(`UPDATE trails SET country = 'Republic of the Congo' WHERE lower(country) = 'congo'`).run()
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'country_congo_v1'`).run()
      throw error
    }
  }
  // Hiker names saved before the name rule keep their spelling; only the
  // first letter of each part is put in upper case and the ends are trimmed.
  // The claim keeps this to one pass. It reads the names back through the
  // shared rule, so the stored value matches what every screen shows, and it
  // touches no other column, record or ID.
  const nameClaim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('hiker_name_case_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(nameClaim.meta.changes ?? 0) > 0) {
    try {
      const rows = await db.prepare(`SELECT sub, name FROM hikers`).all<{ sub: string; name: string }>()
      const updates: D1PreparedStatement[] = []
      for (const row of rows.results ?? []) {
        const formatted = formatHikerName(String(row.name ?? ''))
        if (formatted && formatted !== row.name) {
          updates.push(db.prepare(`UPDATE hikers SET name = ? WHERE sub = ?`).bind(formatted, row.sub))
        }
      }
      // One batch is one query, so a full member list does not spend a query
      // per row on the first request after this deploy.
      for (let index = 0; index < updates.length; index += 100) {
        await db.batch(updates.slice(index, index + 100))
      }
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'hiker_name_case_v1'`).run()
      throw error
    }
  }
  // Guarded: a fresh database never had the retired columns, and SQLite's
  // DROP COLUMN fails when the column is already gone.
  for (const [table, retired] of Object.entries(RETIRED_COLUMNS)) {
    const columns = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()
    const existing = new Set((columns.results ?? []).map((column) => column.name))
    for (const name of retired.filter((column) => existing.has(column))) {
      await db.prepare(`ALTER TABLE ${table} DROP COLUMN ${name}`).run()
    }
  }
  // Create RSS & News feed tables if they don't exist (idempotent)
  await db.prepare(`CREATE TABLE IF NOT EXISTS rss_feeds (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    category TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`).run()
  // A feed that is mostly outdoor news still carries the odd boxing match or
  // Metro item, and the feed's category cannot tell them apart. Each feed keeps
  // its own keyword lists: an item is dropped when an exclude word appears, or
  // when an include list exists and none of its words appear.
  for (const column of [
    `include_keywords TEXT NOT NULL DEFAULT ''`,
    `exclude_keywords TEXT NOT NULL DEFAULT ''`,
  ]) {
    try {
      await db.prepare(`ALTER TABLE rss_feeds ADD COLUMN ${column}`).run()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/duplicate column name/i.test(message)) throw error
    }
  }
  // What the keyword rules dropped, kept short so an admin can see the effect of
  // a rule instead of guessing. One row per link, so a feed that keeps offering
  // the same item does not fill the list with copies of it.
  await db.prepare(`CREATE TABLE IF NOT EXISTS rss_filtered (
    id TEXT PRIMARY KEY,
    feed_id TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    published_at INTEGER NOT NULL,
    reason TEXT NOT NULL,
    keyword TEXT,
    filtered_at INTEGER NOT NULL,
    UNIQUE(feed_id, url)
  )`).run()
  await db.prepare(`CREATE INDEX IF NOT EXISTS rss_filtered_feed ON rss_filtered(feed_id, filtered_at)`).run()
  await db.prepare(`CREATE TABLE IF NOT EXISTS rss_articles (
    id TEXT PRIMARY KEY,
    feed_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    url TEXT NOT NULL,
    guid TEXT,
    published_at INTEGER NOT NULL,
    category TEXT NOT NULL,
    source_name TEXT,
    thumbnail_url TEXT,
    image_checked_at INTEGER,
    fetched_at INTEGER NOT NULL,
    UNIQUE(feed_id, guid),
    UNIQUE(feed_id, url)
  )`).run()
  // The news page orders by this column and the retention prune deletes by it.
  await db.prepare(`CREATE INDEX IF NOT EXISTS rss_articles_published ON rss_articles(published_at)`).run()
  // Every refresh reads one feed's articles back over the duplicate window; without
  // this the lookup scans that feed's whole stored history, so the read cost grows
  // with every article the feed has ever published.
  await db.prepare(
    `CREATE INDEX IF NOT EXISTS rss_articles_feed_published ON rss_articles(feed_id, published_at)`,
  ).run()
  // Databases created before the og:image fallback need the marker added. A
  // fresh table already has it, so the duplicate-column error is expected.
  try {
    await db.prepare(`ALTER TABLE rss_articles ADD COLUMN image_checked_at INTEGER`).run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/duplicate column name/i.test(message)) throw error
  }
  await db.prepare(`CREATE TABLE IF NOT EXISTS rss_feed_status (
    feed_id TEXT PRIMARY KEY,
    last_fetched_at INTEGER NOT NULL,
    last_success_at INTEGER,
    error_count INTEGER NOT NULL DEFAULT 0,
    skipped_count INTEGER NOT NULL DEFAULT 0,
    offered_count INTEGER,
    offered_prev_count INTEGER,
    last_new_at INTEGER,
    UNIQUE(feed_id)
  )`).run()
  // Databases created before the skipped-date report and the coverage guard need
  // these columns added. A fresh table already has them, so each duplicate-column
  // error is expected and the column is simply already in place.
  for (const column of [
    'skipped_count INTEGER NOT NULL DEFAULT 0',
    'offered_count INTEGER',
    'offered_prev_count INTEGER',
    'last_new_at INTEGER',
  ]) {
    try {
      await db.prepare(`ALTER TABLE rss_feed_status ADD COLUMN ${column}`).run()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/duplicate column name/i.test(message)) throw error
    }
  }
  await db.prepare(`CREATE TABLE IF NOT EXISTS manual_news (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT,
    description TEXT,
    category TEXT NOT NULL,
    source_name TEXT,
    published_at INTEGER,
    thumbnail_url TEXT,
    is_featured INTEGER NOT NULL DEFAULT 0,
    expiry_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`).run()
  // The social hub keeps a copy of what each platform publishes, so a page view
  // is a D1 read rather than an API call, and the cache survives an outage. The
  // media URL is a pointer, not a copy: the club's own posts stay on the platform
  // and are shown through its official embed.
  await db.prepare(`CREATE TABLE IF NOT EXISTS social_posts (
    platform TEXT NOT NULL,
    remote_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    media_url TEXT,
    thumbnail_url TEXT,
    permalink TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'hiking',
    category_locked INTEGER NOT NULL DEFAULT 0,
    posted_at INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL,
    featured INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (platform, remote_id)
  )`).run()
  await db.prepare(`CREATE INDEX IF NOT EXISTS social_posts_feed ON social_posts(posted_at DESC)`).run()
  await db.prepare(`CREATE INDEX IF NOT EXISTS social_posts_category ON social_posts(category, posted_at DESC)`).run()
  // One row per platform: when it was last read, whether that worked, and why.
  await db.prepare(`CREATE TABLE IF NOT EXISTS social_sync (
    platform TEXT PRIMARY KEY,
    last_attempt_at INTEGER,
    last_success_at INTEGER,
    last_error TEXT,
    post_count INTEGER NOT NULL DEFAULT 0
  )`).run()
  // The public profile card: name, bio, avatar and follower count, when the API
  // gives them. Stored as the API's own fields rather than a rendered string.
  await db.prepare(`CREATE TABLE IF NOT EXISTS social_profile (
    platform TEXT PRIMARY KEY,
    username TEXT NOT NULL DEFAULT '',
    biography TEXT NOT NULL DEFAULT '',
    profile_picture_url TEXT,
    followers_count INTEGER,
    media_count INTEGER,
    fetched_at INTEGER NOT NULL
  )`).run()
  // Local email + password sign-in (Hostinger copy only, LOCAL_AUTH=on).
  // Passwords are PBKDF2 hashes, never plain text. Sessions and reset tokens
  // are stored only as SHA-256 hashes. These tables are deliberately NOT in
  // BACKUP_TABLES: a backup must not carry live sessions or reset tokens, and
  // members set a new password through the reset email after a move.
  await db.prepare(`CREATE TABLE IF NOT EXISTS local_credentials (
    sub TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    display_name TEXT,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`).run()
  await db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS local_credentials_email ON local_credentials(lower(email))`).run()
  await db.prepare(`CREATE TABLE IF NOT EXISTS local_sessions (
    token_hash TEXT PRIMARY KEY,
    sub TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`).run()
  await db.prepare(`CREATE INDEX IF NOT EXISTS local_sessions_sub ON local_sessions(sub)`).run()
  await db.prepare(`CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash TEXT PRIMARY KEY,
    sub TEXT NOT NULL,
    email TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  )`).run()
}

