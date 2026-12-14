import { DISCLAIMER_VERSION } from '../shared/disclaimer'
import { GEAR_ITEMS, parseGear, type GearKey } from '../shared/gear'
import { isUnder18 } from '../shared/junior'
import type { TripChecklist, TripChecklistGap } from '../shared/types'
import type { TripJuniorParticipant } from '../shared/types'
import { missingEmergencyParts } from './safety'

/**
 * The organiser's pre-hike checklist. Every number here answers one question a
 * leader asks before the group sets off, and every gap names the person and the
 * exact thing still missing. It never carries emergency contact details: those
 * stay in the leader manifest, which is limited to the leader and the master
 * admin.
 */

/** The attendee columns the checklist reads, straight from the RSVP join. */
export interface ChecklistRow {
  sub: string
  name: string | null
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

const liveStatuses = new Set(['accepted', 'checked_in', 'pending', 'waiting'])
const confirmedStatuses = new Set(['accepted', 'checked_in'])

function gearLabel(key: GearKey): string {
  return GEAR_ITEMS.find((item) => item.key === key)?.label ?? key
}

/** Everything a confirmed participant still has to complete for this hike. */
export function checklistGaps(row: ChecklistRow, options: ChecklistOptions): string[] {
  const missing: string[] = []
  if ((row.undertaking_version ?? null) !== DISCLAIMER_VERSION) missing.push('Safety acknowledgement (participant undertaking)')
  for (const part of missingEmergencyParts({ emergency_name: row.emergency_name, emergency_phone: row.emergency_phone })) {
    missing.push(part === 'name' ? 'Emergency contact name' : 'Emergency contact phone')
  }
  if (!row.medical_notes?.trim()) missing.push('Medical notes')
  const reachable = Boolean(row.mobile_number?.trim() || row.phone?.trim() || row.whatsapp_number?.trim())
  if (!reachable) missing.push('Mobile number')
  const carried = parseGear(row.gear)
  const missingGear = options.requiredGear.filter((key) => !carried.includes(key))
  if (missingGear.length) missing.push(`Gear: ${missingGear.map(gearLabel).join(', ')}`)
  const supervision = options.supervision?.find((entry) => entry.sub === row.sub)
  if (supervision && supervision.route === 'blocked') {
    missing.push(`Junior supervision: ${supervision.blockReason ?? 'not confirmed'}`)
  }
  return missing
}

export function myChecklistGaps(checklist: TripChecklist, sub: string): string[] {
  return checklist.gaps.find((gap) => gap.sub === sub)?.missing ?? []
}

export function tripChecklist(rows: ChecklistRow[], options: ChecklistOptions): TripChecklist {
  const live = rows.filter((row) => liveStatuses.has(row.rsvp_status))
  const confirmed = live.filter((row) => confirmedStatuses.has(row.rsvp_status))
  const gaps: TripChecklistGap[] = []
  let safetyAcknowledged = 0
  let emergencyContactsAvailable = 0
  let juniors = 0
  let juniorsSupervisionConfirmed = 0
  let juniorsSupervisionMissing = 0

  for (const row of confirmed) {
    if ((row.undertaking_version ?? null) === DISCLAIMER_VERSION) safetyAcknowledged++
    if (missingEmergencyParts({ emergency_name: row.emergency_name, emergency_phone: row.emergency_phone }).length === 0) {
      emergencyContactsAvailable++
    }
    const missing = checklistGaps(row, options)
    if (missing.length) gaps.push({ sub: row.sub, name: (row.name ?? '').trim() || 'A hiker', missing })
    if (isUnder18(row.date_of_birth ?? null)) {
      juniors++
      const route = options.supervision?.find((entry) => entry.sub === row.sub)?.route
      if (route === 'parent_accompanying' || route === 'alternative') juniorsSupervisionConfirmed++
      else juniorsSupervisionMissing++
    }
  }

  return {
    totalRegistered: live.length,
    confirmed: confirmed.length,
    pendingRequests: live.filter((row) => row.rsvp_status === 'pending').length,
    waiting: live.filter((row) => row.rsvp_status === 'waiting').length,
    safetyAcknowledged,
    juniors,
    juniorsSupervisionConfirmed,
    juniorsSupervisionMissing,
    incomplete: gaps.length,
    gaps,
    emergencyContactsAvailable,
    emergencyContactsMissing: confirmed.length - emergencyContactsAvailable,
  }
}
