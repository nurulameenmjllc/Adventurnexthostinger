import type { TripReadiness } from '../shared/types'
import { missingEmergencyParts } from './safety'

/** The attendee columns readiness needs, straight from the RSVP join. */
export interface ReadinessRow {
  name: string
  rsvp_status: string
  emergency_name: string | null
  emergency_phone: string | null
  medical_notes: string | null
}

/**
 * The organiser's pre-hike check. Accepted attendees (and anyone already
 * checked in) are ready when both the emergency contact and medical notes are
 * filled in — the two things a leader reaches for on the trail.
 */
export function tripReadiness(rows: ReadinessRow[]): TripReadiness {
  const going = rows.filter((row) => row.rsvp_status === 'accepted' || row.rsvp_status === 'checked_in')
  const missingNames = going
    .filter((row) => missingEmergencyParts(row).length > 0 || !row.medical_notes?.trim())
    .map((row) => row.name.trim() || 'A hiker')
  return {
    going: going.length,
    ready: going.length - missingNames.length,
    missing: missingNames.length,
    missingNames,
  }
}
