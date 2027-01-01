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
import { localDay } from '../shared/date'
import { approvedAttendanceTripSql } from './attendance-sql'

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
    host_sub TEXT,
    lead_sub TEXT,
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
    request_type TEXT NOT NULL DEFAULT 'attendance_verification',
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT,
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    reviewed_by TEXT
  )`,
  // One active request per member, hike and type. Rejected and revoked rows
  // stay as history, so a resubmission never deletes its past decisions.
  `CREATE UNIQUE INDEX IF NOT EXISTS ascent_claims_active_unique
     ON ascent_claims(trip_id, hiker_sub, request_type)
     WHERE status IN ('pending', 'accepted', 'approved')`,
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
    created_at INTEGER NOT NULL,
    source TEXT DEFAULT 'self'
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
    reserved_seats INTEGER NOT NULL DEFAULT 0,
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
    offer_id TEXT,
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
  // Internal safety/conduct flag raised by a passenger or driver after a ride.
  // Not a public rating; only the organiser and master admin are notified.
  `CREATE TABLE IF NOT EXISTS trip_ride_flags (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL,
    reporter_sub TEXT NOT NULL,
    subject_sub TEXT,
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS trip_ride_flags_trip ON trip_ride_flags(trip_id, created_at DESC)`,
  // Saved vehicle details and preferred pickup stops for a driver, so re-offering
  // a ride takes one tap instead of re-entering everything.
  `CREATE TABLE IF NOT EXISTS driver_carpool_prefs (
    driver_sub TEXT PRIMARY KEY,
    vehicle_make TEXT,
    vehicle_model TEXT,
    vehicle_colour TEXT,
    seats INTEGER,
    start_location TEXT,
    meeting_point TEXT,
    direction TEXT,
    stops TEXT,
    note TEXT,
    updated_at INTEGER NOT NULL
  )`,
  // One row per member per hike once the carpool departure reminder has been
  // sent, so nobody is nudged twice about the same ride (see carpool-reminders.ts).
  `CREATE TABLE IF NOT EXISTS trip_ride_departure_reminders (
    trip_id TEXT NOT NULL,
    recipient_sub TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (trip_id, recipient_sub)
  )`,
  // The leader's attendance decision for one participant, kept apart from the
  // RSVP and from hike_attendance so a "not arrived" mark never inflates the
  // attendance count. A present mark also writes the existing hike_attendance
  // row; a correction removes it again.
  `CREATE TABLE IF NOT EXISTS trip_attendance_status (
    trip_id TEXT NOT NULL,
    hiker_sub TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT,
    source TEXT,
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
    read_at INTEGER,
    request_type TEXT,
    request_id TEXT,
    request_status TEXT,
    resolved_at INTEGER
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
    details TEXT,
    ip TEXT,
    user_agent TEXT,
    method TEXT,
    path TEXT,
    status INTEGER,
    request_id TEXT,
    outcome TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS audit_log_created ON audit_log(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS audit_log_actor ON audit_log(actor_sub, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS audit_log_action ON audit_log(action, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS audit_log_target ON audit_log(target_type, target_id, created_at DESC)`,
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
  `ALTER TABLE hikers ADD COLUMN previous_avatar_key TEXT`,
  `ALTER TABLE hikers ADD COLUMN previous_avatar_expires_at INTEGER`,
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
  `ALTER TABLE rsvps ADD COLUMN source TEXT DEFAULT 'self'`,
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
  // Host of the hike (may differ from the person who posted it).
  `ALTER TABLE trips ADD COLUMN host_sub TEXT`,
  // Hike Lead (may differ from host and creator).
  `ALTER TABLE trips ADD COLUMN lead_sub TEXT`,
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
  `ALTER TABLE trails ADD COLUMN terrain_types TEXT`,
  `ALTER TABLE trails ADD COLUMN best_season_from_month INTEGER`,
  `ALTER TABLE trails ADD COLUMN best_season_to_month INTEGER`,
  `ALTER TABLE trails ADD COLUMN parking_name TEXT`,
  `ALTER TABLE trails ADD COLUMN parking_address TEXT`,
  `ALTER TABLE trails ADD COLUMN parking_lat REAL`,
  `ALTER TABLE trails ADD COLUMN parking_lng REAL`,
  `ALTER TABLE trails ADD COLUMN parking_place_id TEXT`,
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
const CARPOOL_ALTERS = [
  `ALTER TABLE trip_ride_offers ADD COLUMN direction TEXT NOT NULL DEFAULT 'both'`,
  `ALTER TABLE trip_ride_requests ADD COLUMN direction TEXT NOT NULL DEFAULT 'both'`,
  `ALTER TABLE trip_ride_offers ADD COLUMN pickup_location TEXT`,
  `ALTER TABLE trip_ride_offers ADD COLUMN fuel_contribution INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE trip_ride_offers ADD COLUMN suggested_fuel_amount REAL`,
  `ALTER TABLE trip_ride_offers ADD COLUMN reserved_seats INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE trip_ride_requests ADD COLUMN start_location TEXT`,
  `ALTER TABLE trip_ride_requests ADD COLUMN meeting_point TEXT`,
  `ALTER TABLE trip_ride_requests ADD COLUMN fuel_contribution INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE trip_ride_requests ADD COLUMN proposed_fuel_amount REAL`,
]

const LEADER_ALTERS = [
  // Which participant an operational update is about, when it names one.
  `ALTER TABLE trip_operations ADD COLUMN subject_sub TEXT`,
  // The leader's own remark on an equipment item. The exception note stays the
  // organiser's, in its own column.
  `ALTER TABLE trip_equipment_checks ADD COLUMN remarks TEXT`,
  // Where the current attendance mark came from: 'leader' or 'attendance_verification'.
  // NULL marks an older row; the admin marker note is the fallback for those.
  `ALTER TABLE trip_attendance_status ADD COLUMN source TEXT`,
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

// Request workflow columns. Both lists are guarded by the duplicate-column
// check in runSchema, so existing databases keep every row and add only the
// new columns on their next start.
const CLAIM_ALTERS = [
  `ALTER TABLE ascent_claims ADD COLUMN reviewed_by TEXT`,
  `ALTER TABLE ascent_claims ADD COLUMN request_type TEXT NOT NULL DEFAULT 'attendance_verification'`,
]

const NOTIFICATION_ALTERS = [
  `ALTER TABLE notifications ADD COLUMN request_type TEXT`,
  `ALTER TABLE notifications ADD COLUMN request_id TEXT`,
  `ALTER TABLE notifications ADD COLUMN request_status TEXT`,
  `ALTER TABLE notifications ADD COLUMN resolved_at INTEGER`,
]

const AUDIT_ALTERS = [
  `ALTER TABLE audit_log ADD COLUMN ip TEXT`,
  `ALTER TABLE audit_log ADD COLUMN user_agent TEXT`,
  `ALTER TABLE audit_log ADD COLUMN method TEXT`,
  `ALTER TABLE audit_log ADD COLUMN path TEXT`,
  `ALTER TABLE audit_log ADD COLUMN status INTEGER`,
  `ALTER TABLE audit_log ADD COLUMN request_id TEXT`,
  `ALTER TABLE audit_log ADD COLUMN outcome TEXT`,
]

const REVIEW_ALTERS = [
  `ALTER TABLE hike_reviews ADD COLUMN rating INTEGER`,
  `ALTER TABLE hike_reviews ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE hike_reviews ADD COLUMN hidden_by TEXT`,
  `ALTER TABLE hike_reviews ADD COLUMN hidden_at INTEGER`,
  `ALTER TABLE hike_reviews ADD COLUMN hidden_reason TEXT`,
  `ALTER TABLE hike_reviews ADD COLUMN moderation_note TEXT`,
]

// RAMBLER editions used to allow only one edition per year (`year ... UNIQUE`).
// SQLite cannot drop a table constraint with ALTER TABLE, so an existing
// database is rebuilt once in a single batch: copy every column into a new
// table without the constraint, drop the old table, rename the new one, and
// recreate the year index. The batch is atomic on Cloudflare D1 and on the
// Node SQLite adapter, so a failure leaves the old table and its data intact.
// Detection reads the indexes, so a fresh or already-migrated table is never
// rebuilt.
const RAMBLER_EDITION_COLUMNS = [
  'id',
  'year',
  'name',
  'edition_at',
  'timezone',
  'location',
  'meeting_point',
  'description',
  'route_name',
  'route_url',
  'trail_id',
  'trip_id',
  'distance_km',
  'elevation_m',
  'duration_min',
  'expected_duration_text',
  'difficulty',
  'required_equipment',
  'eligibility',
  'safety_instructions',
  'registration_status',
  'registration_url',
  'report_text',
  'published',
  'archived',
  'created_at',
  'updated_at',
] as const

const RAMBLER_EDITIONS_MIGRATION_DDL = `CREATE TABLE rambler_editions_new (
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
)`

async function ramblerEditionYearIsUnique(db: D1Database): Promise<boolean> {
  const indexes = await db
    .prepare(`PRAGMA index_list('rambler_editions')`)
    .all<{ name: string; unique: number }>()
  for (const index of indexes.results ?? []) {
    if (Number(index.unique) !== 1) continue
    const name = String(index.name).replace(/'/g, "''")
    const columns = await db.prepare(`PRAGMA index_info('${name}')`).all<{ name: string }>()
    const names = (columns.results ?? []).map((column) => column.name)
    if (names.length === 1 && names[0] === 'year') return true
  }
  return false
}

/** Rebuilds rambler_editions without UNIQUE(year) when an older database still has it. */
export async function migrateRamblerEditionYear(db: D1Database): Promise<void> {
  if (!(await ramblerEditionYearIsUnique(db))) return
  const columns = await db.prepare(`PRAGMA table_info('rambler_editions')`).all<{ name: string }>()
  const names = (columns.results ?? []).map((column) => column.name)
  if (
    names.length !== RAMBLER_EDITION_COLUMNS.length ||
    names.some((name, index) => name !== RAMBLER_EDITION_COLUMNS[index])
  ) {
    throw new Error('rambler_editions has unexpected columns; refusing to rebuild it')
  }
  await db.batch([
    db.prepare(RAMBLER_EDITIONS_MIGRATION_DDL),
    db.prepare(
      `INSERT INTO rambler_editions_new (id, year, name, edition_at, timezone, location, meeting_point, description, route_name, route_url, trail_id, trip_id, distance_km, elevation_m, duration_min, expected_duration_text, difficulty, required_equipment, eligibility, safety_instructions, registration_status, registration_url, report_text, published, archived, created_at, updated_at)
       SELECT id, year, name, edition_at, timezone, location, meeting_point, description, route_name, route_url, trail_id, trip_id, distance_km, elevation_m, duration_min, expected_duration_text, difficulty, required_equipment, eligibility, safety_instructions, registration_status, registration_url, report_text, published, archived, created_at, updated_at
       FROM rambler_editions`,
    ),
    db.prepare(`DROP TABLE rambler_editions`),
    db.prepare(`ALTER TABLE rambler_editions_new RENAME TO rambler_editions`),
    db.prepare(`CREATE INDEX IF NOT EXISTS rambler_editions_year ON rambler_editions(year DESC)`),
  ])
}

const ASCENT_CLAIMS_ACTIVE_INDEX = `CREATE UNIQUE INDEX IF NOT EXISTS ascent_claims_active_unique
  ON ascent_claims(trip_id, hiker_sub, request_type)
  WHERE status IN ('pending', 'accepted', 'approved')`

/** Whether an older ascent_claims still has a table-level UNIQUE constraint. */
async function ascentClaimsHasTableUnique(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ascent_claims'`)
    .first<{ sql: string | null }>()
  return Boolean(row?.sql && /UNIQUE\s*\(/i.test(row.sql))
}

/**
 * Rebuilds an older ascent_claims that still has a table-level UNIQUE
 * constraint. The new table has no table-level unique constraint; one partial
 * unique index keeps a single active request per member, hike and type while
 * rejected and revoked rows remain as history. Every existing row is copied.
 */
export async function migrateAscentClaimsCompositeUnique(db: D1Database): Promise<void> {
  if (!(await ascentClaimsHasTableUnique(db))) {
    await db.prepare(ASCENT_CLAIMS_ACTIVE_INDEX).run()
    return
  }
  const columns = await db.prepare(`PRAGMA table_info('ascent_claims')`).all<{ name: string }>()
  const names = (columns.results ?? []).map((column) => column.name)
  const required = ['id', 'trip_id', 'hiker_sub', 'status', 'note', 'created_at', 'reviewed_at', 'reviewed_by']
  if (required.some((name) => !names.includes(name))) {
    throw new Error('ascent_claims is missing required columns; refusing to rebuild it')
  }
  // request_type may have been added at the end by an ALTER; default to 'hike_credit'.
  await db.batch([
    db.prepare(
      `CREATE TABLE ascent_claims_new (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL,
        hiker_sub TEXT NOT NULL,
        request_type TEXT NOT NULL DEFAULT 'attendance_verification',
        status TEXT NOT NULL DEFAULT 'pending',
        note TEXT,
        created_at INTEGER NOT NULL,
        reviewed_at INTEGER,
        reviewed_by TEXT
      )`,
    ),
    db.prepare(
      `INSERT INTO ascent_claims_new (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
       SELECT id, trip_id, hiker_sub, COALESCE(request_type, 'hike_credit'), status, note, created_at, reviewed_at, reviewed_by
       FROM ascent_claims`,
    ),
    db.prepare(`DROP TABLE ascent_claims`),
    db.prepare(`ALTER TABLE ascent_claims_new RENAME TO ascent_claims`),
    db.prepare(ASCENT_CLAIMS_ACTIVE_INDEX),
  ])
}

/** Copies rows from the legacy attendance_verification_requests table into ascent_claims (request_type='attendance_verification') and drops the legacy table. */
export async function migrateAttendanceVerificationIntoAscentClaims(db: D1Database): Promise<void> {
  const tables = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'attendance_verification_requests'`)
    .all<{ name: string }>()
  if (!tables.results || tables.results.length === 0) return
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
         SELECT id, trip_id, hiker_sub, 'attendance_verification', status, NULL, created_at, reviewed_at, reviewed_by
         FROM attendance_verification_requests`,
      )
      .run()
  } catch (error) {
    // If the composite unique constraint is not in place yet, fall back to
    // dropping conflicting rows is not acceptable; rethrow.
    throw error
  }
  await db.prepare(`DROP TABLE attendance_verification_requests`).run()
}

/** Maps legacy pending past-hike credit requests onto the attendance verification
 *  workflow without changing their status or creating duplicate rows. Only
 *  pending claims are moved; reviewed history keeps its original type so old
 *  records are not relabelled as attendance. */
export async function migratePendingHikeCreditRequestsToAttendanceVerification(db: D1Database): Promise<void> {
  // Only migrate pending hike_credit rows where no active attendance_verification row
  // exists for the same (trip_id, hiker_sub). This avoids UNIQUE constraint violations.
  await db
    .prepare(`
      UPDATE ascent_claims SET request_type = 'attendance_verification'
      WHERE request_type = 'hike_credit'
        AND status = 'pending'
        AND NOT EXISTS (
          SELECT 1 FROM ascent_claims AS o
          WHERE o.trip_id = ascent_claims.trip_id
            AND o.hiker_sub = ascent_claims.hiker_sub
            AND o.request_type = 'attendance_verification'
            AND o.status IN ('pending', 'accepted', 'approved')
        )
    `)
    .run()
  // Notifications have no unique constraint, so migrate them unconditionally.
  await db
    .prepare(`UPDATE notifications SET request_type = 'attendance_verification' WHERE request_type = 'hike_credit' AND request_status = 'pending'`)
    .run()
}

/**
 * Recovers historical "I Was on This Hike" confirmations that were written to
 * hike_attendance before admin verification existed. Each reliable row becomes
 * one pending attendance_verification request. Leader-recorded attendance and
 * rows with an existing request are left alone. Unverified old marks are removed
 * so the member must wait for approval like a new request. Orphan request
 * notifications left by cancelled requests are removed as well.
 */
export async function recoverHistoricalAttendanceConfirmations(db: D1Database): Promise<number> {
  const rows = await db
    .prepare(
      `SELECT a.id, a.trip_id, a.hiker_sub, a.created_at,
              COALESCE(h.name, 'A member') AS hiker_name,
              COALESCE(p.title, 'a hike') AS trip_title
       FROM hike_attendance a
       JOIN hikers h ON h.sub = a.hiker_sub
       JOIN trips p ON p.id = a.trip_id
       WHERE p.meet_at < ?
         AND p.organizer_sub <> a.hiker_sub
         AND NOT EXISTS (
           SELECT 1 FROM ascent_claims c
           WHERE c.trip_id = a.trip_id AND c.hiker_sub = a.hiker_sub
             AND (c.request_type IS NULL
                  OR c.request_type = 'hike_credit'
                  OR c.request_type = 'attendance_verification')
         )
         AND NOT EXISTS (
           SELECT 1 FROM trip_attendance_status s
           WHERE s.trip_id = a.trip_id AND s.hiker_sub = a.hiker_sub
         )`,
    )
    .bind(Date.now())
    .all<{ id: string; trip_id: string; hiker_sub: string; created_at: number; hiker_name: string; trip_title: string }>()
  let recovered = 0
  for (const row of rows.results ?? []) {
    const claimId = `recovered-attendance:${row.id}`
    const inserted = await db
      .prepare(
        `INSERT OR IGNORE INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
         VALUES (?, ?, ?, 'attendance_verification', 'pending', 'Recovered from an earlier confirmation', ?, NULL, NULL)`,
      )
      .bind(claimId, row.trip_id, row.hiker_sub, Number(row.created_at))
      .run()
    if (Number(inserted.meta.changes ?? 0) !== 1) continue
    await db
      .prepare(
        `INSERT OR IGNORE INTO notifications
           (id, recipient_sub, recipient_role, type, title, body, link, created_at, read_at, request_type, request_id, request_status, resolved_at)
         VALUES (?, 'admins', 'admin', 'attendance_verification_request', 'New attendance verification request', ?, ?, ?, NULL, 'attendance_verification', ?, 'pending', NULL)`,
      )
      .bind(
        `req:attendance_verification:${claimId}`,
        `${row.hiker_name} asked to verify attendance for "${row.trip_title}".`,
        `/admin/requests?request=${encodeURIComponent(`attendance_verification:${claimId}`)}`,
        Number(row.created_at),
        claimId,
      )
      .run()
    await db.prepare(`DELETE FROM hike_attendance WHERE id = ?`).bind(row.id).run()
    recovered += 1
  }
  await db
    .prepare(
      `DELETE FROM notifications
       WHERE request_type = 'attendance_verification' AND request_id IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM ascent_claims c
           WHERE c.id = notifications.request_id AND c.request_type = 'attendance_verification'
         )`,
    )
    .run()
  return recovered
}

/**
 * Backfills an accepted attendance_verification claim for every direct
 * self-confirmation (admin or organiser) recorded on a past hike that was
 * never marked completed. Without this claim those hikes never reach the
 * profile hike count or the passport, because approvedAttendanceTripSql only
 * counts completed trips or approved claims. Idempotent.
 */
export async function backfillSelfConfirmedAttendanceClaims(db: D1Database): Promise<number> {
  const at = Date.now()
  // Collect the affected members before inserting, so Hall of Fame and
  // passport awards can be refreshed for exactly those members afterwards.
  const candidates = await db
    .prepare(
      `SELECT DISTINCT s.hiker_sub AS sub
       FROM trip_attendance_status s
       JOIN trips p ON p.id = s.trip_id
       WHERE s.source = 'self_confirmed'
         AND p.completed_at IS NULL
         AND p.meet_at < ?
         AND NOT EXISTS (
           SELECT 1 FROM ascent_claims c
           WHERE c.trip_id = s.trip_id AND c.hiker_sub = s.hiker_sub
             AND c.request_type = 'attendance_verification'
             AND c.status IN ('pending', 'accepted', 'approved')
         )`,
    )
    .bind(at)
    .all<{ sub: string }>()
  const affectedSubs = (candidates.results ?? []).map((row) => String(row.sub))

  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
       SELECT 'self-confirm-backfill:' || s.trip_id || ':' || s.hiker_sub,
              s.trip_id, s.hiker_sub, 'attendance_verification', 'accepted',
              'Self-confirmed attendance',
              COALESCE(s.recorded_at, ?), COALESCE(s.recorded_at, ?),
              COALESCE(s.recorded_by, s.hiker_sub)
       FROM trip_attendance_status s
       JOIN trips p ON p.id = s.trip_id
       WHERE s.source = 'self_confirmed'
         AND p.completed_at IS NULL
         AND p.meet_at < ?
         AND NOT EXISTS (
           SELECT 1 FROM ascent_claims c
           WHERE c.trip_id = s.trip_id AND c.hiker_sub = s.hiker_sub
             AND c.request_type = 'attendance_verification'
             AND c.status IN ('pending', 'accepted', 'approved')
         )`,
    )
    .bind(at, at, at)
    .run()
  const changed = Number(result.meta.changes ?? 0)

  // Refresh Hall of Fame and passport awards so they do not lag behind the
  // newly inserted accepted claims. Best effort: a failure here must not
  // block schema setup.
  if (changed > 0) {
    const { syncMemberHall } = await import('./hall')
    const { recalculatePassportAwards } = await import('./passport')
    for (const sub of affectedSubs) {
      try {
        await syncMemberHall(db, sub, 'system:backfill')
      } catch (error) {
        console.error('[db] Hall refresh after backfill failed', sub, error)
      }
      try {
        await recalculatePassportAwards(db, sub, 'Attendance self-confirmed backfill', at)
      } catch (error) {
        console.error('[db] Passport refresh after backfill failed', sub, error)
      }
    }
  }
  return changed
}

/**
 * Repairs admin request notifications that still say pending after their
 * attendance_verification request was already approved or rejected. An older
 * approval could save the request and then fail before it updated the shared
 * notification, leaving a stale pending row in the admin centre.
 */
export async function reconcileAttendanceRequestNotifications(db: D1Database): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE notifications
       SET request_status = CASE
             WHEN (SELECT c.status FROM ascent_claims c WHERE c.id = notifications.request_id) IN ('accepted', 'approved') THEN 'approved'
             ELSE 'rejected'
           END,
           title = CASE
             WHEN (SELECT c.status FROM ascent_claims c WHERE c.id = notifications.request_id) IN ('accepted', 'approved') THEN 'Attendance verification approved'
             WHEN (SELECT c.status FROM ascent_claims c WHERE c.id = notifications.request_id) = 'revoked' THEN 'Attendance verification revoked'
             ELSE 'Attendance verification rejected'
           END,
           body = CASE
             WHEN (SELECT c.status FROM ascent_claims c WHERE c.id = notifications.request_id) IN ('accepted', 'approved') THEN 'This attendance verification request was approved.'
             WHEN (SELECT c.status FROM ascent_claims c WHERE c.id = notifications.request_id) = 'revoked' THEN 'This attendance verification was revoked.'
             ELSE 'This attendance verification request was rejected.'
           END,
           resolved_at = COALESCE(resolved_at, (SELECT c.reviewed_at FROM ascent_claims c WHERE c.id = notifications.request_id), created_at),
           read_at = COALESCE(read_at, (SELECT c.reviewed_at FROM ascent_claims c WHERE c.id = notifications.request_id), created_at)
       WHERE request_type = 'attendance_verification'
         AND request_status = 'pending'
         AND EXISTS (
           SELECT 1 FROM ascent_claims c
           WHERE c.id = notifications.request_id
             AND c.request_type = 'attendance_verification'
             AND c.status <> 'pending'
         )`,
    )
    .run()
  return Number(result.meta.changes ?? 0)
}

async function runSchema(db: D1Database): Promise<void> {
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)))
  await migrateRamblerEditionYear(db)
  for (const sql of [
    ...AUDIT_ALTERS,
    ...CLAIM_ALTERS,
    ...NOTIFICATION_ALTERS,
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
    ...CARPOOL_ALTERS,
    ...ENV_ALTERS,
    ...REVIEW_ALTERS,
  ]) {
    try {
      await db.prepare(sql).run()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!/duplicate column name/i.test(message)) throw error
    }
  }
  // Migrate legacy ascent_claims to include request_type and composite unique constraint.
  try {
    await migrateAscentClaimsCompositeUnique(db)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/duplicate column name/i.test(message)) throw error
  }
  try {
    await migrateAttendanceVerificationIntoAscentClaims(db)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/duplicate column name/i.test(message)) throw error
  }
  try {
    await migratePendingHikeCreditRequestsToAttendanceVerification(db)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/no such table/i.test(message)) throw error
  }
  // Backfill the new overall `rating` column for legacy hike_reviews rows that
  // only recorded difficulty_rating / condition_rating. Preserve the originals.
  try {
    await db.prepare(
      `UPDATE hike_reviews SET rating = CASE WHEN condition_rating > 0 THEN condition_rating WHEN difficulty_rating > 0 THEN difficulty_rating ELSE NULL END WHERE rating IS NULL`,
    ).run()
  } catch {
    // Ignore: column may not exist on older databases; ALTER pass above handles it.
  }
  await recoverHistoricalAttendanceConfirmations(db)
  await reconcileAttendanceRequestNotifications(db)
  // Backfill the new multi-select terrain column from the old single value,
  // once, so older trails keep their original terrain text.
  try {
    await db.prepare(`UPDATE trails SET terrain_types = json_array(terrain) WHERE terrain_types IS NULL AND terrain IS NOT NULL AND trim(terrain) <> ''`).run()
  } catch {
    // Ignore: json1 may be unavailable on some hosts; mapTrail falls back to terrain.
  }
  try {
    await backfillSelfConfirmedAttendanceClaims(db)
  } catch (error) {
    console.error('[db] self-confirmed attendance claim backfill failed', error)
  }
  // Capacity guard trigger: prevents reserved_seats from exceeding seats on an
  // offer. Aborts the transaction if a reservation would overbook, so the
  // caller's batch rolls back atomically.
  try {
    await db
      .prepare(
        `CREATE TRIGGER IF NOT EXISTS trip_ride_offers_capacity_guard
         BEFORE UPDATE OF reserved_seats ON trip_ride_offers
         FOR EACH ROW
         WHEN NEW.reserved_seats > NEW.seats
         BEGIN
           SELECT RAISE(ABORT, 'insufficient seats');
         END`,
      )
      .run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/already exists|duplicate/i.test(message)) throw error
  }
  // The request columns exist after the ALTER pass above, including on older
  // databases. The index is created here, not in SCHEMA, so an existing
  // notifications table without those columns cannot fail the schema batch.
  await db
    .prepare(`CREATE INDEX IF NOT EXISTS notifications_request ON notifications(request_type, request_id)`)
    .run()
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
  // A trail was renamed (or merged) to a mistaken composite name, and the
  // realign step above propagated it to every generated historical hike that
  // stood in for that trail. Restore the trail and those hikes to the name the
  // archive was planned under. Runs once per database; the claim keeps it off
  // later passes so a corrected name is never overwritten again.
  const shawkhaTitleRepairClaim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('shawkha_wrong_title_repair_v2', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(shawkhaTitleRepairClaim.meta.changes ?? 0) > 0) {
    try {
      const trailsResult = await db.prepare(`UPDATE trails SET name = 'Wadi Shawkha Dam Hike - RAK', updated_at = ? WHERE name = 'Wadi Shawkha Dam to Pool and Wadi exploring Hike - RAK'`).bind(Date.now()).run()
      const tripsResult = await db.prepare(`UPDATE trips SET title = 'Wadi Shawkha Dam Hike - RAK', updated_at = ? WHERE title = 'Wadi Shawkha Dam to Pool and Wadi exploring Hike - RAK'`).bind(Date.now()).run()
      await db.prepare(`UPDATE trips SET details = 'Historical past hike generated from Wadi Shawkha Dam Hike - RAK.' WHERE provenance = 'generated' AND details LIKE 'Historical past hike generated from Wadi Shawkha Dam to Pool and Wadi exploring Hike - RAK%'`).run()
      console.log(`[shawkha-title-repair] trails changed: ${Number(trailsResult.meta?.changes ?? 0)}, trips changed: ${Number(tripsResult.meta?.changes ?? 0)}`)
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'shawkha_wrong_title_repair_v2'`).run()
      throw error
    }
  }
  // The trail rename cascaded through realignGeneratedTitles and replaced the
  // titles of historical hikes that stood in for OTHER trails. The pre-incident
  // production backup (2026-12-12) holds their original titles keyed by stable
  // trip id. Restore those titles only where the row still carries the Shawkha
  // name. The test-renamed variants of the Shawkha name itself are left as the
  // clean name, so only genuinely different hikes are listed here.
  const shawkhaOriginalTitlesClaim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('shawkha_restore_original_titles_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(shawkhaOriginalTitlesClaim.meta.changes ?? 0) > 0) {
    const originalTitles: ReadonlyArray<readonly [string, string]> = [
      ['historical-past-2020-02-14', 'Hidden Oasis - Wadi Lehsa - Hike - Ras Al Kheimah'],
      ['historical-past-2020-03-13', 'Al Rabi Tower - khorfakkan - Sharjah'],
      ['historical-past-2020-09-11', 'Fossil Rock - Hike - Meliha Sharjah'],
      ['historical-past-2020-10-09', 'Fossil Rock - Hike - Meliha Sharjah'],
      ['historical-past-2024-08-25', 'Samar Trail - Lower Segment Jabel Jais - RAK'],
      ['historical-past-2026-08-09', 'Wadi As Siwefah Hike'],
      ['historical-past-2026-11-22', 'Jabel Al Abyad Hike - Masfout - Ajman'],
    ]
    try {
      let restored = 0
      for (const [tripId, title] of originalTitles) {
        const result = await db
          .prepare(
            `UPDATE trips
             SET title = ?,
                 details = CASE
                   WHEN details = 'Historical past hike generated from Wadi Shawkha Dam Hike - RAK.'
                   THEN 'Historical past hike generated from ' || ? || '.'
                   ELSE details
                 END,
                 updated_at = ?
             WHERE id = ? AND title = 'Wadi Shawkha Dam Hike - RAK'`,
          )
          .bind(title, title, Date.now(), tripId)
          .run()
        restored += Number(result.meta?.changes ?? 0)
      }
      console.log(`[shawkha-original-title-restore] trips restored: ${restored}`)
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'shawkha_restore_original_titles_v1'`).run()
      throw error
    }
  }
  // Cross-check against the newest production backup (2026-12-31T08:25:06Z):
  // 74 historical hikes still carried the Shawkha title while the backup held
  // their real trail names. Restore them by stable trip id. Rows whose backup
  // title was only the placeholder 'Pending' (or the test typo '...RAKwerw')
  // are left as the clean name. Claim-gated so it runs once.
  const shawkhaOriginalTitlesV2Claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('shawkha_restore_original_titles_v2', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(shawkhaOriginalTitlesV2Claim.meta.changes ?? 0) > 0) {
    const originalTitlesV2: ReadonlyArray<readonly [string, string]> = [
      ['historical-past-2021-02-12', 'Wadi Al Hina - Dahir - Fujairah'],
      ['historical-past-2021-02-26', 'Wadi Abadilah - Fujairah'],
      ['historical-past-2021-03-05', 'Hatta Wadi Hub - Hatta Sign Summit Hike'],
      ['historical-past-2021-03-26', 'Wadi Ghub - The Spectrum - Fujairah'],
      ['historical-past-2021-04-09', 'Wadi Al Fara - Al Ghail - Fujairah'],
      ['historical-past-2021-04-23', 'Fossil Rock - Iftar at Summit Hike'],
      ['historical-past-2021-04-30', 'Al Aqah Ascent - Dibba Al Fujairah'],
      ['historical-past-2021-05-07', 'Wadi Shawkha - Ras Al Khaimah'],
      ['historical-past-2021-05-14', 'Jabal Al Bayd Hike - Masfout - Hatta'],
      ['historical-past-2021-05-21', 'Al Rabi Hike'],
      ['historical-past-2021-05-28', 'Al Tawyeen - Fujairah'],
      ['historical-past-2021-06-04', 'Wadi Kub - RAS/FUJ'],
      ['historical-past-2021-06-11', 'Wadi Maydaq - Fujairah'],
      ['historical-past-2021-06-18', 'Hebs Stairs Hike - RAK'],
      ['historical-past-2021-06-25', 'Yibir Caves Hike - Fujairah'],
      ['historical-past-2021-07-02', 'Al Rams - Qurm - RAK'],
      ['historical-past-2021-07-09', 'Wadi Tariqat Jad Hike - Dahir- Fujairah'],
      ['historical-past-2021-07-16', 'Wadi Tayyibah Hike - Fujairah'],
      ['historical-past-2021-07-23', 'Riyamah Hike - Fujairah'],
      ['historical-past-2021-07-30', 'Spectrum - Wadi Ghub - Rainbow Trail'],
      ['historical-past-2021-08-20', 'Masfout - Hatta Road'],
      ['historical-past-2021-09-03', 'Wadi Minha (Lahzoom) - Kadra - RAK'],
      ['historical-past-2021-10-01', 'Wadi Al Rabka Hike (Explor) - Munay - RAK'],
      ['historical-past-2021-10-08', 'Wadi Al Rumani - Bulaydah - Fujairah'],
      ['historical-past-2021-10-29', 'Sheri Village Hike - Wadi Naqab'],
      ['historical-past-2022-05-22', 'Al Baha - Khulaybīyah - Masafi'],
      ['historical-past-2022-09-04', 'Jabal Salhal - 605 - Summit - Wadi Dhaftah - RAK'],
      ['historical-past-2022-09-11', 'Dahir - Tawi Al Haytha - Fuajirah'],
      ['historical-past-2022-12-25', 'Mutaridah - Wadi Kub extended exploration'],
      ['historical-past-2023-01-01', 'Lūlayyah - SECRET BEACH - KHORFAKKAN'],
      ['historical-past-2023-01-08', 'Tawi al haytha - Dahir'],
      ['historical-past-2023-01-15', 'Wadi Shah Parking - Lehsa - Musaibat Village - Shah summit - Hidden Oasis'],
      ['historical-past-2023-01-22', 'Jais sledder to Lithyay Village to Highlander summit'],
      ['historical-past-2023-05-14', 'Wadi Naqat Hike - Haqeel - Highlander trail'],
      ['historical-past-2023-06-25', 'Wadi Daynah - Modayna Dam Hike'],
      ['historical-past-2023-07-02', 'Jabal Qamr - ‘Ayīm'],
      ['historical-past-2023-10-15', 'Jabal Sharab Summit - Filli side - Saabah - RAK - UAE'],
      ['historical-past-2023-12-17', 'Jebel Qaada Summit Hike - Via Ghail Village - RAK'],
      ['historical-past-2024-01-07', 'Muraytah - Al Ghayl - RAK - SOLO HIKE'],
      ['historical-past-2024-01-14', 'Jebel Jais 7 Villages Hike'],
      ['historical-past-2024-02-04', 'Jabal Al Qumr - North Summit - Adhan - ‘Ayīm'],
      ['historical-past-2024-03-24', 'Al Rabi Peak from Rafā‘ - Khorfakkan - Sharjah'],
      ['historical-past-2024-06-16', 'Wadi Kub Dam Hike - RAK - Khabākhib'],
      ['historical-past-2024-07-28', 'Jabal Ghumayla Summit Hike - RAK - Exploration - Ayīm - Adhan'],
      ['historical-past-2024-08-04', 'Suhaila Dam Hike - Hatta'],
      ['historical-past-2024-08-11', 'Wadi Masfout Hike - Ajman (Hatta Side)'],
      ['historical-past-2024-08-18', 'Al Suhub Peak Summit Hike - Khorfakkan - Sharjah'],
      ['historical-past-2024-09-08', 'The Copper Hike - RAK'],
      ['historical-past-2024-09-15', 'Wadi Al Lyat - Daynah - RAK'],
      ['historical-past-2024-09-29', 'Jabal Daftah - Sharjah'],
      ['historical-past-2024-11-03', 'Hatta Black Trail'],
      ['historical-past-2024-11-17', 'Highlander Fujairah Lyra -2024'],
      ['historical-past-2024-12-08', 'Ghaf summit from - Jais Sledder to Lithyay Village - Dafalas'],
      ['historical-past-2025-01-05', 'Ain Al Sheria Extended hike'],
      ['historical-past-2025-01-12', 'Adventur Next - Hatta Yaazar Suhayla Loop Trail'],
      ['historical-past-2025-02-02', 'Hidden Oasis - RAK - Hike'],
      ['historical-past-2025-02-09', 'Wal Al Lyat - RAK'],
      ['historical-past-2025-04-13', 'Jabel Raham Summit Hike - Wadi Saham'],
      ['historical-past-2025-05-04', 'Waeeb Al Henna Dahir'],
      ['historical-past-2025-05-11', 'Wadi Al Milh - Khulaybīyah - Fujairah'],
      ['historical-past-2025-05-18', 'Wadi Shawkha Hike - Sharīyah'],
      ['historical-past-2025-05-25', 'Kholaiban Dam Hike - Masfout - Ajman'],
      ['historical-past-2025-06-01', 'Jabel Qimah Summit Hike - Hatta'],
      ['historical-past-2025-06-08', 'Mushrif Park Hiking Trail - Dubai'],
      ['historical-past-2025-06-15', 'Jabel Sharab Peak Summit - Modayana - RAK'],
      ['historical-past-2025-06-22', 'Wadi Tuwa Dam Hike - RAK'],
      ['historical-past-2025-06-29', 'Jabel Abyad Summit Hike - Masfout - Ajman'],
      ['historical-past-2025-07-06', 'Samar Trail - Lower Jabel Jais'],
      ['historical-past-2025-08-24', 'Wadi Borak Hike - Shawkha RAK'],
      ['historical-past-2025-08-31', 'Wadi Al Qor Hike'],
      ['historical-past-2025-09-28', 'Wadi Umm Al Ghaff - Huwaylat - RAK'],
      ['historical-past-2025-10-05', 'Wadi Shawakha Classic Trail - RAK'],
      ['historical-past-2025-10-12', 'Hatta Sign extended Hike till Orax Farm'],
      ['historical-past-2025-10-19', 'Wadi Shah Peak Summit Hike - Musaibat Village to Wadi Lehsa - RAK'],
    ]
    try {
      let restored = 0
      for (const [tripId, title] of originalTitlesV2) {
        const result = await db
          .prepare(
            `UPDATE trips
             SET title = ?,
                 details = CASE
                   WHEN details = 'Historical past hike generated from Wadi Shawkha Dam Hike - RAK.'
                   THEN 'Historical past hike generated from ' || ? || '.'
                   ELSE details
                 END,
                 updated_at = ?
             WHERE id = ? AND title = 'Wadi Shawkha Dam Hike - RAK'`,
          )
          .bind(title, title, Date.now(), tripId)
          .run()
        restored += Number(result.meta?.changes ?? 0)
      }
      console.log(`[shawkha-original-title-restore-v2] trips restored: ${restored}`)
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'shawkha_restore_original_titles_v2'`).run()
      throw error
    }
  }
  // The owner asked to put the 18 generated hikes that were titled 'Pending' in
  // the backup back to 'Pending'. Only their title changes, only when the row
  // still carries the Shawkha title. Claim-gated so it runs once.
  const shawkhaPendingTitlesClaim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('shawkha_pending_titles_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(shawkhaPendingTitlesClaim.meta.changes ?? 0) > 0) {
    const pendingIds: readonly string[] = [
      'historical-past-2020-06-26',
      'historical-past-2020-07-03',
      'historical-past-2020-07-17',
      'historical-past-2020-07-24',
      'historical-past-2020-07-31',
      'historical-past-2021-04-02',
      'historical-past-2024-09-01',
      'historical-past-2024-12-29',
      'historical-past-2025-01-19',
      'historical-past-2025-01-26',
      'historical-past-2025-07-13',
      'historical-past-2025-07-20',
      'historical-past-2025-07-27',
      'historical-past-2025-08-03',
      'historical-past-2025-08-10',
      'historical-past-2025-08-17',
      'historical-past-2025-12-21',
      'historical-past-2025-12-28',
    ]
    try {
      let renamed = 0
      for (const tripId of pendingIds) {
        const result = await db
          .prepare(`UPDATE trips SET title = 'Pending', updated_at = ? WHERE id = ? AND title = 'Wadi Shawkha Dam Hike - RAK'`)
          .bind(Date.now(), tripId)
          .run()
        renamed += Number(result.meta?.changes ?? 0)
      }
      console.log(`[shawkha-pending-titles] trips renamed to Pending: ${renamed}`)
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'shawkha_pending_titles_v1'`).run()
      throw error
    }
  }
  // The owner asked to rename the remaining 50 historical hikes that still
  // carry the Shawkha title to 'Pending'. Only trips with that title change.
  // Claim-gated so it runs once.
  const shawkhaPendingTitlesV2Claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('shawkha_pending_titles_v2', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(shawkhaPendingTitlesV2Claim.meta.changes ?? 0) > 0) {
    try {
      const result = await db
        .prepare(`UPDATE trips SET title = 'Pending', updated_at = ? WHERE title = 'Wadi Shawkha Dam Hike - RAK'`)
        .bind(Date.now())
        .run()
      console.log(`[shawkha-pending-titles-v2] trips renamed to Pending: ${Number(result.meta?.changes ?? 0)}`)
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'shawkha_pending_titles_v2'`).run()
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

  await db.prepare(`CREATE TABLE IF NOT EXISTS image_optimisations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stored_key TEXT NOT NULL UNIQUE,
    original_key TEXT NOT NULL,
    original_format TEXT NOT NULL,
    original_size_bytes INTEGER NOT NULL,
    optimized_size_bytes INTEGER NOT NULL,
    savings_bytes INTEGER NOT NULL,
    savings_percent INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
  )`).run()
  // THE ADVENTUR NEXT MOMENTS: editorial stories, celebrations and memories.
  // An archive never deletes a row: archived and expired posts stay here for
  // the historical archive. Photos live in FILES under keys starting moments/.
  await db.prepare(`CREATE TABLE IF NOT EXISTS moments (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    cover_key TEXT,
    photo_keys TEXT NOT NULL DEFAULT '[]',
    external_url TEXT,
    trip_id TEXT,
    moment_date INTEGER,
    publish_at INTEGER,
    publish_end_at INTEGER,
    featured_from INTEGER,
    featured_until INTEGER,
    homepage_featured INTEGER NOT NULL DEFAULT 0,
    is_featured INTEGER NOT NULL DEFAULT 0,
    moment_of_month INTEGER NOT NULL DEFAULT 0,
    show_upcoming INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'draft',
    published_at INTEGER,
    archived_from TEXT,
    archived_at INTEGER,
    created_by TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`).run()
  await db.prepare(`CREATE INDEX IF NOT EXISTS moments_status ON moments(status, publish_at)`).run()
  await db.prepare(`CREATE INDEX IF NOT EXISTS moments_date ON moments(moment_date)`).run()
}
/** The Hall of Fame starts with the suggested categories and ladder. Each row
 *  is created once; a renamed title or a switched-off step stays as the admin
 *  left it. */
export async function seedHallDefaults(db: D1Database, at = Date.now()): Promise<void> {
  const categories: [string, string, number][] = [
    ['hikes', 'The 100 Hikes Club', 1],
    ['volunteers', 'Outstanding Volunteers', 2],
    ['leaders', 'Outstanding Hike Leaders', 3],
    ['explorers', 'Trail Explorers', 4],
    ['community', 'Special Community Achievements', 5],
    ['annual', 'Annual Community Recognition', 6],
    ['environment', 'Nature Guardians', 7],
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
    previousAvatarKey: (r.previous_avatar_key as string | null) ?? null,
    previousAvatarExpiresAt: r.previous_avatar_expires_at == null ? null : Number(r.previous_avatar_expires_at),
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

function parseTrailTerrainTypes(raw: unknown, legacy: unknown): string[] {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed.map((v) => String(v)).filter((v) => v.trim() !== '')
    } catch {
      return [raw.trim()]
    }
    return [raw.trim()]
  }
  if (typeof legacy === 'string' && legacy.trim()) return [legacy.trim()]
  return []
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
    parkingName: (r.parking_name as string | null) ?? null,
    parkingAddress: (r.parking_address as string | null) ?? null,
    parkingLat: r.parking_lat === null || r.parking_lat === undefined ? null : Number(r.parking_lat),
    parkingLng: r.parking_lng === null || r.parking_lng === undefined ? null : Number(r.parking_lng),
    parkingPlaceId: (r.parking_place_id as string | null) ?? null,
    photoUrl: r.photo_key ? `/api/public/trails/${r.id}/photo?v=${Number(r.updated_at ?? 0)}` : null,
    fourByFour: (r.four_by_four as string | null) === 'required' || r.four_by_four === 'not-required' ? (r.four_by_four as FourByFour) : null,
    familyFriendly: Boolean(r.family_friendly),
    terrain: (r.terrain as string | null) ?? null,
    terrainTypes: parseTrailTerrainTypes(r.terrain_types, r.terrain),
    summary: (r.summary as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    bestSeason: (r.best_season as string | null) ?? null,
    bestSeasonFromMonth: r.best_season_from_month === null || r.best_season_from_month === undefined ? null : Number(r.best_season_from_month),
    bestSeasonToMonth: r.best_season_to_month === null || r.best_season_to_month === undefined ? null : Number(r.best_season_to_month),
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
    creator: r.creator_name
      ? { sub: r.created_by as string, name: r.creator_name as string, hue: Number(r.creator_hue ?? 140), avatarKey: (r.creator_avatar_key as string | null) ?? null, previousAvatarKey: null, previousAvatarExpiresAt: null, picture: (r.creator_picture as string | null) ?? null }
      : null,
  }
}

/** Unknown values fall back to a hike; older rows used "community". */
function categoryValue(value: unknown): TripCategory {
  const key = typeof value === 'string' ? value : ''
  if (key === 'urban' || key === 'social' || key === 'hike') return key
  return key === 'community' ? 'social' : 'hike'
}

export function mapTrip(r: Row) {
  const organizerRsvpStatus = r.organizer_rsvp_status
  const organizerHasRsvpRow = organizerRsvpStatus !== null && organizerRsvpStatus !== undefined
  const going = Number(r.going_count ?? 0) + (organizerHasRsvpRow ? 0 : 1)
  const capacity = r.capacity === null || r.capacity === undefined ? null : Number(r.capacity)
  const storedTrailId = typeof r.trail_id === 'string' && r.trail_id.trim() ? r.trail_id.trim() : null
  const hasTrail = Boolean(storedTrailId && r.trail_name)
  return {
    id: r.id as string,
    trailId: hasTrail ? storedTrailId : null,
    title: r.title as string,
    category: categoryValue(r.category),
    meetAt: Number(r.meet_at),
    endsAt: r.ends_at === null || r.ends_at === undefined ? null : Number(r.ends_at),
    safeAt: r.safe_at === null || r.safe_at === undefined ? null : Number(r.safe_at),
    completedAt: r.completed_at === null || r.completed_at === undefined ? null : Number(r.completed_at),
    // The private group invite belongs to confirmed participants only: an
    // accepted or checked-in RSVP, the same rule as is_going in TRIP_SELECT.
    // No admin role bypasses it; a viewer without a place gets null.
    whatsappUrl: Boolean(r.is_going) ? ((r.whatsapp_url as string | null) ?? null) : null,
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
    trail: hasTrail
      ? {
          id: storedTrailId as string,
          name: (r.trail_name as string | null) ?? 'Trail',
          region: (r.trail_region as string | null) ?? null,
          difficulty: ((r.trail_difficulty as string | null) ?? 'moderate') as Difficulty,
          distanceKm: Number(r.trail_distance ?? 0),
          elevationM: Number(r.trail_elevation ?? 0),
          durationMin: Number(r.trail_duration ?? 0),
          parkingUrl: (r.trail_parking_url as string | null) ?? null,
          photoUrl: r.trail_photo_key ? `/api/public/trails/${storedTrailId}/photo?v=${Number(r.trail_updated_at ?? 0)}` : null,
          fourByFour: (r.trail_four_by_four as string | null) === 'required' || r.trail_four_by_four === 'not-required' ? (r.trail_four_by_four as FourByFour) : null,
          familyFriendly: Boolean(r.trail_family_friendly),
          wikilocUrl: (r.trail_wikiloc as string | null) ?? null,
          isSummit: Boolean(r.trail_is_summit),
          summitName: (r.trail_summit_name as string | null) ?? null,
          hue: Number(r.trail_hue ?? 140),
        }
      : null,
    organizer: {
      sub: r.organizer_sub as string,
      name: r.organizer_name == null ? 'Organiser' : displayNameWithJr(formatHikerName(r.organizer_name as string), (r.organizer_date_of_birth as string | null) ?? null, (r.organizer_junior_status as string | null) ?? null),
      hue: Number(r.organizer_hue ?? 140),
      avatarKey: (r.organizer_avatar as string | null) ?? null,
      previousAvatarKey: null,
      previousAvatarExpiresAt: null,
      picture: (r.organizer_picture as string | null) ?? null,
    },
    host: {
      sub: (r.host_sub ?? r.organizer_sub) as string,
      name: r.host_name != null ? displayNameWithJr(formatHikerName(r.host_name as string), null, null) : 'Organiser',
      hue: Number(r.host_hue ?? 140),
      avatarKey: (r.host_avatar as string | null) ?? null,
      previousAvatarKey: null,
      previousAvatarExpiresAt: null,
      picture: (r.host_picture as string | null) ?? null,
    },
    lead: {
      sub: (r.lead_sub ?? r.organizer_sub) as string,
      name: r.lead_name != null ? displayNameWithJr(formatHikerName(r.lead_name as string), null, null) : 'Hiker',
      hue: Number(r.lead_hue ?? 140),
      avatarKey: (r.lead_avatar as string | null) ?? null,
      previousAvatarKey: null,
      previousAvatarExpiresAt: null,
      picture: (r.lead_picture as string | null) ?? null,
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
    trailId: typeof r.trail_id === 'string' && r.trail_id.trim() ? r.trail_id.trim() : null,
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
    trailId: typeof r.trail_id === 'string' && r.trail_id.trim() ? r.trail_id.trim() : null,
    hikerSub: r.hiker_sub as string,
    hikerName: r.hiker_name == null ? 'A hiker' : displayNameWithJr(formatHikerName(r.hiker_name as string), (r.hiker_date_of_birth as string | null) ?? null, (r.hiker_junior_status as string | null) ?? null),
    hikerHue: Number(r.hiker_hue ?? 140),
    hikerPicture: (r.hiker_picture as string | null) ?? null,
    hikerAvatarKey: (r.hiker_avatar as string | null) ?? null,
    difficultyRating: Number(r.difficulty_rating ?? 0),
    conditionRating: Number(r.condition_rating ?? 0),
    rating: r.rating == null ? (Number(r.condition_rating ?? 0) || Number(r.difficulty_rating ?? 0) || null) : Number(r.rating),
    reviewText: (r.review_text as string | null) ?? null,
    hidden: Number(r.hidden ?? 0) !== 0,
    hiddenBy: (r.hidden_by as string | null) ?? null,
    hiddenAt: r.hidden_at == null ? null : Number(r.hidden_at),
    hiddenReason: (r.hidden_reason as string | null) ?? null,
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

/** Hide unpublished RAMBLER trips from public listings. */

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


/** The logbook keys used to stop an approved attendance counting a hike twice. */
export const HIKER_LOG_MATCH_SQL = `
  SELECT NULLIF(l.trail_id, '') AS trail_id,
    COALESCE(t.name, l.trail_name) AS trail_name,
    l.hiked_on,
    CAST(strftime('%m', l.hiked_on) AS INTEGER) AS month
  FROM logs l
  LEFT JOIN trails t ON t.id = l.trail_id
  WHERE l.hiker_sub = ? AND ${NOT_SOCIAL_EVENT_LOG}
`

/**
 * Verified group hikes for one member: a trip the organiser completed, or one
 * with an approved attendance verification request. Only real hikes count, so
 * a social evening never reaches the hiking statistics or the badge rules.
 */
export const HIKER_ATTENDANCE_SQL = `
  SELECT p.id AS trip_id, p.meet_at, p.timezone, NULLIF(p.trail_id, '') AS trail_id,
    p.title, t.name AS trail_name, t.difficulty, t.distance_km, t.elevation_m
  FROM hike_attendance h
  JOIN trips p ON p.id = h.trip_id
  LEFT JOIN trails t ON t.id = p.trail_id
  WHERE h.hiker_sub = ? AND p.status = 'open' AND p.meet_at < ?
    AND ${approvedAttendanceTripSql('p', 'h')}
    AND ${notSocialEventSql('p')}
  GROUP BY p.id
  ORDER BY p.meet_at ASC
`

const normaliseStatName = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * The totals and the badge counters: the logbook plus verified attendance.
 *
 * An approved group hike counts with the trail library's distance and climb.
 * A hike already in the member's logbook (same trail, same local day) counts
 * once, through the logbook row, and a hike is never added twice through two
 * attendance marks. The badge rules read these same totals, so a social event
 * still earns nothing and every threshold stays unchanged.
 */
export async function hikerStats(db: D1Database, sub: string): Promise<HikerStats> {
  const [row, photo, logMatches, attendance] = await db.batch([
    db.prepare(HIKER_STATS_SQL).bind(sub),
    // Photography counters come from confirmed results and approved entries, so
    // a badge can never come from a story, a claim or an unconfirmed tally.
    db.prepare(PHOTO_STATS_SQL).bind(sub, sub, sub),
    db.prepare(HIKER_LOG_MATCH_SQL).bind(sub),
    db.prepare(HIKER_ATTENDANCE_SQL).bind(sub, Date.now()),
  ])
  const base = mapStats(row.results[0] as Row | undefined)
  const counts = (photo.results[0] ?? {}) as Row

  const logKeys = new Set<string>()
  const logTrailIds = new Set<string>()
  const logSeasonTrails = new Set<string>()
  for (const log of (logMatches.results ?? []) as Row[]) {
    const trailId = log.trail_id ? String(log.trail_id) : null
    const name = String(log.trail_name ?? '').trim()
    const trailKey = trailId ?? `name:${normaliseStatName(name)}`
    const date = String(log.hiked_on ?? '')
    if (date) logKeys.add(`${trailKey}|${date}`)
    if (!trailId) continue
    logTrailIds.add(trailId)
    const month = Number(log.month ?? 0)
    if ((CHALLENGE_RULES.seasonMonths as readonly number[]).includes(month)) logSeasonTrails.add(trailId)
  }

  let extraHikes = 0
  let extraKm = 0
  let extraElevation = 0
  let extraTrails = 0
  let extraHard = 0
  let extraSeason = 0
  let extraNight = 0
  let lastHikeOn = base.lastHikeOn
  const seenTrips = new Set<string>()
  const seenMarks = new Set<string>()
  for (const mark of (attendance.results ?? []) as Row[]) {
    const tripId = String(mark.trip_id ?? '')
    if (!tripId || seenTrips.has(tripId)) continue
    seenTrips.add(tripId)
    const trailId = mark.trail_id ? String(mark.trail_id) : null
    const name = String(mark.trail_name ?? mark.title ?? '').trim() || 'Hike'
    const trailKey = trailId ?? `name:${normaliseStatName(name)}`
    const meetAt = Number(mark.meet_at)
    const date = localDay(meetAt, (mark.timezone as string | null) ?? null)
    const key = `${trailKey}|${date}`
    // The member's own log of the same trail on the same day already counts it.
    if (logKeys.has(key) || seenMarks.has(key)) continue
    seenMarks.add(key)

    extraHikes += 1
    const km = Number(mark.distance_km ?? 0)
    if (Number.isFinite(km) && km > 0) extraKm += km
    const elevation = Number(mark.elevation_m ?? 0)
    if (Number.isFinite(elevation) && elevation > 0) extraElevation += elevation
    if (mark.difficulty === 'hard' || mark.difficulty === 'expert') extraHard += 1
    if (trailId && !logTrailIds.has(trailId)) {
      logTrailIds.add(trailId)
      extraTrails += 1
    }
    const month = Number(date.slice(5, 7))
    if (
      trailId &&
      (CHALLENGE_RULES.seasonMonths as readonly number[]).includes(month) &&
      !logSeasonTrails.has(trailId)
    ) {
      logSeasonTrails.add(trailId)
      extraSeason += 1
    }
    if (Number.isFinite(meetAt)) {
      const hour = new Date(meetAt + CHALLENGE_RULES.uaeOffsetSeconds * 1000).getUTCHours()
      if (hour >= CHALLENGE_RULES.nightStartHour || hour < CHALLENGE_RULES.nightEndHour) extraNight += 1
    }
    if (!lastHikeOn || date > lastHikeOn) lastHikeOn = date
  }

  return {
    ...base,
    hikes: base.hikes + extraHikes,
    distanceKm: Math.round((base.distanceKm + extraKm) * 10) / 10,
    elevationM: base.elevationM + extraElevation,
    trails: base.trails + extraTrails,
    hardHikes: base.hardHikes + extraHard,
    seasonTrails: base.seasonTrails + extraSeason,
    nightHikes: base.nightHikes + extraNight,
    lastHikeOn,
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
    lc.avg_rating,
    h.name AS creator_name, h.hue AS creator_hue, h.avatar_key AS creator_avatar_key, h.picture AS creator_picture
  FROM trails t
  LEFT JOIN hikers h ON h.sub = t.created_by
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
    COALESCE(ho.name, 'Organiser') AS host_name, COALESCE(ho.hue, 140) AS host_hue, COALESCE(ho.avatar_key, '') AS host_avatar, COALESCE(ho.picture, '') AS host_picture,
    COALESCE(lo.name, 'Hiker') AS lead_name, COALESCE(lo.hue, 140) AS lead_hue, COALESCE(lo.avatar_key, '') AS lead_avatar, COALESCE(lo.picture, '') AS lead_picture,
    COALESCE(gc.going_count, 0) AS going_count,
    (SELECT r.status FROM rsvps r WHERE r.trip_id = p.id AND r.hiker_sub = p.organizer_sub LIMIT 1) AS organizer_rsvp_status,
    EXISTS(SELECT 1 FROM rsvps r WHERE r.trip_id = p.id AND r.hiker_sub = ? AND r.status IN ('accepted', 'checked_in')) AS is_going,
    (p.organizer_sub = ?) AS is_organizer
  FROM trips p
  LEFT JOIN trails t ON t.id = p.trail_id
  JOIN hikers h ON h.sub = p.organizer_sub
  LEFT JOIN hikers ho ON ho.sub = COALESCE(p.host_sub, p.organizer_sub)
  LEFT JOIN hikers lo ON lo.sub = COALESCE(p.lead_sub, p.organizer_sub)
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
  LEFT JOIN trails t ON t.id = h.trail_id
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
  LEFT JOIN trails t ON t.id = uh.trail_id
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
