import { DISCLAIMER_VERSION } from '../shared/disclaimer'
import { gearLabel, parseGear, type GearKey } from '../shared/gear'
import { isUnder18 } from '../shared/junior'
import type { TripChecklist, TripJuniorParticipant, TripReadiness } from '../shared/types'
import { missingEmergencyParts } from './safety'

/**
 * The organiser's pre-hike checklist. Every number answers one question a leader
 * asks before the group sets off. Every gap names the person and the exact thing
 * still missing. It never carries emergency contact details: those stay in the
 * leader manifest, which is limited to the leader and the master admin.
 *
 * One person's gaps are plain phrases. The organiser panel joins them with "·".
 * The member card tells each phrase apart by its start, so a phrase must keep a
 * stable start. A phrase is about a check, not the final text: a person with no
 * mobile number but a WhatsApp number passes the contact check.
 */

/** The attendee columns the checklist reads, straight from the RSVP join. */
export interface ChecklistRow {
  sub: string
  name: string | null
  /** Any stored status text; only the live and confirmed groups below count. */
  rsvp_status: string
  date_of_birth?: string | null
  // A mobile or WhatsApp number is how a leader reaches someone on the day.
  phone?: string | null
  mobile_number?: string | null
  whatsapp_number?: string | null
  emergency_name?: string | null
  emergency_phone?: string | null
  medical_notes?: string | null
  undertaking_version?: string | null
  gear?: string | null
}

export interface ChecklistOptions {
  /** Gear the hike says every joiner must carry. */
  requiredGear: GearKey[]
  /** Junior supervision state per junior sub, from the organiser roster. */
  supervision?: TripJuniorParticipant[]
}

const liveStatuses = new Set<string>(['accepted', 'checked_in', 'pending', 'waiting'])
const confirmedStatuses = new Set<string>(['accepted', 'checked_in'])

/** Everything a confirmed participant still has to complete for this hike. */
function checklistGaps(row: ChecklistRow, supervisionBySub: Map<string, TripJuniorParticipant>, options: ChecklistOptions, emergencyParts: ReturnType<typeof missingEmergencyParts>): string[] {
  const missing: string[] = []
  if ((row.undertaking_version ?? null) !== DISCLAIMER_VERSION) missing.push('Safety acknowledgement (participant undertaking)')
  for (const part of emergencyParts) {
    missing.push(part === 'name' ? 'Emergency contact name' : 'Emergency contact phone number')
  }
  if (!row.medical_notes?.trim()) missing.push('Medical notes')
  const reachable = Boolean(row.mobile_number?.trim() || row.phone?.trim() || row.whatsapp_number?.trim())
  if (!reachable) missing.push('Contact number')
  const carried = parseGear(row.gear)
  const missingGear = options.requiredGear.filter((key) => !carried.includes(key))
  if (missingGear.length) missing.push(`Gear: ${missingGear.map(gearLabel).join(', ')}`)
  const supervision = supervisionBySub.get(row.sub)
  if (supervision?.route === 'blocked') {
    missing.push(`Junior supervision: ${supervision.blockReason ?? 'not confirmed'}`)
  }
  return missing
}

export function tripChecklist(rows: ChecklistRow[], options: ChecklistOptions): TripChecklist {
  const live = rows.filter((row) => liveStatuses.has(row.rsvp_status))
  const confirmed = live.filter((row) => confirmedStatuses.has(row.rsvp_status))
  const supervisionBySub = new Map((options.supervision ?? []).map((entry) => [entry.sub, entry]))
  const gaps: TripChecklist['gaps'] = []
  let safetyAcknowledged = 0
  let emergencyContactsAvailable = 0
  let juniors = 0
  let juniorsSupervisionConfirmed = 0
  let emergencyReady = 0
  const notReadyNames: string[] = []

  for (const row of confirmed) {
    const acknowledged = (row.undertaking_version ?? null) === DISCLAIMER_VERSION
    if (acknowledged) safetyAcknowledged++
    const emergencyParts = missingEmergencyParts(row)
    const emergencyMissing = emergencyParts.length > 0
    if (!emergencyMissing) emergencyContactsAvailable++
    const medicalMissing = !row.medical_notes?.trim()
    if (!emergencyMissing && !medicalMissing) emergencyReady++
    else notReadyNames.push((row.name ?? '').trim() || 'A hiker')
    const missing = checklistGaps(row, supervisionBySub, options, emergencyParts)
    if (missing.length) gaps.push({ sub: row.sub, name: (row.name ?? '').trim() || 'A hiker', missing })
    if (isUnder18(row.date_of_birth ?? null)) {
      juniors++
      const route = supervisionBySub.get(row.sub)?.route
      if (route === 'parent_accompanying' || route === 'alternative') juniorsSupervisionConfirmed++
    }
  }

  const readiness: TripReadiness = {
    going: confirmed.length,
    ready: emergencyReady,
    missing: notReadyNames.length,
    missingNames: notReadyNames,
  }

  return {
    totalRegistered: live.length,
    confirmed: confirmed.length,
    pendingRequests: live.filter((row) => row.rsvp_status === 'pending').length,
    waiting: live.filter((row) => row.rsvp_status === 'waiting').length,
    safetyAcknowledged,
    juniors,
    juniorsSupervisionConfirmed,
    incomplete: gaps.length,
    gaps,
    emergencyContactsAvailable,
    readiness,
  }
}
