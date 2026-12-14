/**
 * The Hike Leader Dashboard contract. Shared so the app and the worker cannot
 * disagree about a status, an equipment result or a briefing item.
 *
 * The dashboard reads the records that already exist — RSVPs, attendance marks,
 * carpool seats, Junior Hiker supervision, registration emergency details and
 * the hike's required gear — and adds only the things no other screen records:
 * equipment checks, briefing ticks, operational updates and the hike report.
 */

export type LeaderTone = 'ok' | 'attention' | 'critical' | 'na'

export type EquipmentStatus = 'checked' | 'missing' | 'not_suitable' | 'pending' | 'not_checked' | 'not_applicable'

/** The results a leader can record. `not_checked` is the untouched default. */
export const EQUIPMENT_STATUSES: EquipmentStatus[] = ['checked', 'missing', 'not_suitable', 'pending', 'not_checked', 'not_applicable']

export const EQUIPMENT_LABELS: Record<EquipmentStatus, string> = {
  checked: 'Checked — compliant',
  missing: 'Missing',
  not_suitable: 'Not suitable',
  pending: 'Pending inspection',
  not_checked: 'Not checked',
  not_applicable: 'Not applicable',
}

/** Attendance decisions a leader records. The RSVP keeps its own status. */
export type LeaderAttendanceStatus = 'present' | 'late' | 'not_arrived' | 'withdrawn'

export const ATTENDANCE_LABELS: Record<LeaderAttendanceStatus, string> = {
  present: 'Present',
  late: 'Present, late',
  not_arrived: 'Not arrived',
  withdrawn: 'Withdrawn',
}

export type OperationKind =
  | 'departed'
  | 'rest_stop'
  | 'route_change'
  | 'withdrew'
  | 'assistance'
  | 'returned'
  | 'completed'
  | 'separated'
  | 'left_early'
  | 'checkpoint'

export const OPERATION_KINDS: { kind: OperationKind; label: string; needsNote: boolean }[] = [
  { kind: 'departed', label: 'Group departed', needsNote: false },
  { kind: 'rest_stop', label: 'Rest stop', needsNote: false },
  { kind: 'route_change', label: 'Route change', needsNote: true },
  { kind: 'withdrew', label: 'Participant withdrew', needsNote: true },
  { kind: 'assistance', label: 'Participant needs assistance', needsNote: true },
  { kind: 'returned', label: 'Group returned safely', needsNote: false },
  { kind: 'completed', label: 'Hike completed', needsNote: false },
  { kind: 'separated', label: 'Participant separated from the group', needsNote: true },
  { kind: 'left_early', label: 'Participant left the hike early', needsNote: true },
  { kind: 'checkpoint', label: 'Checkpoint headcount confirmed', needsNote: false },
]

/** Incident categories the leader can record. */
export const INCIDENT_CATEGORIES = [
  'Injury or illness',
  'Missing participant',
  'Participant separated from group',
  'Weather-related issue',
  'Route or terrain hazard',
  'Equipment failure',
  'Near miss',
  'Other safety incident',
] as const

export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number]

/** Private operational notes, kept apart from the public hike description. */
export const NOTE_KINDS = [
  { kind: 'pre_hike', label: 'Pre-hike observation' },
  { kind: 'participant', label: 'Participant note' },
  { kind: 'route_weather', label: 'Route or weather concern' },
  { kind: 'arrangement', label: 'Important arrangement' },
  { kind: 'handover', label: 'Handover to another leader' },
  { kind: 'post_hike', label: 'Post-hike observation' },
] as const

export type NoteKind = (typeof NOTE_KINDS)[number]['kind']

/** The eight pre-departure checks the leader confirms, in order. */
export const BRIEFING_ITEMS: { key: string; label: string }[] = [
  { key: 'participants_reviewed', label: 'Participant list reviewed' },
  { key: 'attendance_checked', label: 'Attendance checked' },
  { key: 'emergency_accessible', label: 'Emergency information accessible' },
  { key: 'carpool_reviewed', label: 'Carpooling arrangements reviewed' },
  { key: 'junior_verified', label: 'Junior supervision verified' },
  { key: 'equipment_checked', label: 'Mandatory equipment checked' },
  { key: 'roles_confirmed', label: 'Leader and sweep responsibilities confirmed' },
  { key: 'briefing_done', label: 'Group briefing completed' },
  { key: 'headcount_confirmed', label: 'Final headcount confirmed' },
]

export interface LeaderHikeSummary {
  id: string
  title: string
  meetAt: number
  endsAt: number | null
  timezone: string | null
  status: string
  category: string
  meetingPoint: string | null
  trailName: string | null
  trailRegion: string | null
  distanceKm: number | null
  elevationM: number | null
  difficulty: string | null
  completedAt: number | null
  safeAt: number | null
  role: 'master' | 'organiser' | 'leader' | 'admin'
  /** Cheap counts for the list. The detail carries the full set. */
  counts: {
    registered: number
    confirmed: number
    pending: number
    attended: number
  }
}

/** Counts shown on the hike itself, and the actions still outstanding. */
export interface LeaderCounts {
  registered: number
  confirmed: number
  pending: number
  attended: number
  juniors: number
  juniorProblems: number
  equipmentMissing: number
  equipmentUnchecked: number
  equipmentChecked: number
  carpoolUnassigned: number
  carpoolRequests: number
  notArrived: number
  withdrawn: number
  attendancePending: number
  outstandingActions: number
}

/** The attendance picture for one hike, from the leader's marks and the RSVP. */
export interface LeaderAttendanceSummary {
  present: number
  late: number
  notArrived: number
  withdrawn: number
  /** Confirmed participants with no attendance decision yet. */
  pending: number
  /** Members who marked themselves present on the hike page. */
  selfMarked: number
}

export interface LeaderParticipant {
  sub: string
  name: string
  picture: string | null
  avatarKey: string | null
  hue: number
  membershipNumber: string | null
  mobileNumber: string | null
  whatsappNumber: string | null
  email: string | null
  /** The RSVP status: accepted, checked_in, pending, waiting, cancelled, rejected, no_show. */
  status: string
  /** The member's own "I Was on This Hike" mark, when they made one. */
  attendanceMarkedAt: number | null
  /** The leader's attendance decision, when one was recorded. */
  attendance: {
    status: LeaderAttendanceStatus | null
    at: number | null
    by: string | null
    note: string | null
  }
  note: string | null
  isJunior: boolean
  age: number | null
  gear: string[]
  duplicated: boolean
  carpool: {
    isDriver: boolean
    seats: number
    offer: string | null
    needsRide: number
    pickup: string | null
    driverSub: string | null
    driverName: string | null
  }
}

export interface LeaderJunior {
  sub: string
  name: string
  age: number | null
  guardianName: string | null
  guardianRelationship: string | null
  guardianEmail: string | null
  guardianMobile: string | null
  consentApproved: boolean
  consentSigned: boolean
  parentSub: string | null
  parentName: string | null
  parentOnHike: boolean
  alternativeSupervisor: string | null
  alternativeApproved: boolean
  route: string
  blockReason: string | null
  tone: LeaderTone
  /** The leader has confirmed the arrangement is in place for this hike. */
  supervisionConfirmed: boolean
  supervisionConfirmedAt: number | null
  supervisionNote: string | null
}

export interface LeaderEmergencyPerson {
  sub: string
  name: string
  emergencyName: string | null
  emergencyRelation: string | null
  emergencyPhone: string | null
  bloodType: string | null
  medicalNotes: string | null
  allergies: string | null
  medications: string | null
}

export interface LeaderCarpoolDriver {
  sub: string
  name: string
  offer: string | null
  seats: number
  riders: { sub: string; name: string; pickup: string | null }[]
  overbooked: boolean
}

export interface LeaderCarpool {
  drivers: LeaderCarpoolDriver[]
  unassigned: { sub: string; name: string; needsRide: number; pickup: string | null }[]
  seatsOffered: number
  seatsTaken: number
  seatsRemaining: number
  /** Seat requests waiting for a driver or organiser decision. */
  pendingRequests?: number
  /** Members on a ride waitlist. */
  waitlisted?: number
  /** Ride offers the driver withdrew; the reason is kept in the event history. */
  cancelledOffers?: number
  /** Where riders are being picked up, busiest first. */
  pickups?: { place: string; count: number }[]
}

export interface LeaderEquipmentRow {
  sub: string
  name: string
  items: { item: string; label: string; status: EquipmentStatus; note: string | null; remarks: string | null }[]
  missing: string[]
  notSuitable: string[]
  unchecked: number
}

export interface LeaderBriefing {
  key: string
  label: string
  done: boolean
  doneAt: number | null
}

export interface LeaderOperation {
  id: string
  kind: string
  note: string | null
  createdAt: number
  bySub: string
  byName: string | null
}

export interface LeaderReport {
  headcount: number | null
  withdrawn: number | null
  incidents: boolean
  incidentsNote: string | null
  lostGear: string | null
  observations: string | null
  status: 'draft' | 'submitted' | 'verified'
  submittedAt: number
  submittedBy: string
  verifiedAt: number | null
}

export interface LeaderIncident {
  id: string
  category: string
  description: string
  people: string | null
  immediateAction: string | null
  escalation: string | null
  followUp: string | null
  occurredAt: number
  photoUrl: string | null
  createdAt: number
  createdBy: string
  createdByName: string | null
}

export interface LeaderNote {
  id: string
  kind: string
  body: string
  participantSub: string | null
  participantName: string | null
  createdAt: number
  createdBy: string
  createdByName: string | null
}

/** Why one participant is, or is not, ready for the hike. */
export interface LeaderReadinessRow {
  sub: string
  name: string
  tone: LeaderTone
  issues: { label: string; tone: LeaderTone }[]
}

export interface LeaderDashboard {
  hike: Omit<LeaderHikeSummary, 'counts'>
  requiredGear: { key: string; label: string }[]
  leaders: { sub: string; name: string; role: 'organiser' | 'leader' }[]
  participants: LeaderParticipant[]
  juniors: LeaderJunior[]
  emergency: LeaderEmergencyPerson[] | null
  carpool: LeaderCarpool
  equipment: { rows: LeaderEquipmentRow[]; summary: { checked: number; missing: number; unchecked: number } }
  briefing: LeaderBriefing[]
  operations: LeaderOperation[]
  incidents: LeaderIncident[]
  notes: LeaderNote[]
  readiness: LeaderReadinessRow[]
  attendanceSummary: LeaderAttendanceSummary
  report: LeaderReport | null
  permissions: {
    canVerifyCompletion: boolean
    canApproveException: boolean
    canDecideSupervision: boolean
    canSeeEmergency: boolean
    canExportSummary: boolean
  }
  counts: LeaderCounts
  outstanding: string[]
}
