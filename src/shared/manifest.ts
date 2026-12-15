/**
 * The leader's hike-day manifest, in the plainest possible shape: who is coming,
 * how to reach them, and what a first aider needs to know. Deliberately free of
 * React and fetch so both the copy-to-WhatsApp text and the offline cache use the
 * exact same bytes.
 */

import type { GateStatus, HikerGender } from './types'
import { gateResultLabel } from './types'
import { EQUIPMENT_LABELS, type EquipmentStatus } from './leader'
import { formatDmyDateTime } from './date'

import { gearLabel, type GearKey } from './gear'

export interface ManifestPerson {
  name: string
  /** The mobile number; kept for older records and fallbacks. */
  phone?: string | null
  /** The mobile number, separate from WhatsApp. */
  mobileNumber: string | null
  /** The WhatsApp number, separate from the mobile number. */
  whatsappNumber: string | null
  /** Gear ticked on the registration checklist, in checklist order; empty means none specified. */
  gear: GearKey[]
  /** Sent by the API only to a master admin; leaders never receive it. */
  gender?: HikerGender | null
  emergencyName: string | null
  emergencyPhone: string | null
  emergencyRelation: string | null
  bloodType: string | null
  medicalNotes: string | null
  status: 'accepted' | 'checked_in' | 'no_show' | 'rejected'
  /** The meeting-point result; null until the leader marks it. An absent person has status no_show and no gate result. */
  gateStatus?: GateStatus | null
  /** Equipment problems the leader recorded for this person, by mandatory item. */
  equipmentIssues?: ManifestEquipmentIssue[]
}

export interface ManifestEquipmentIssue {
  label: string
  status: Exclude<EquipmentStatus, 'checked' | 'not_checked' | 'not_applicable'>
  remarks: string | null
}

export interface ManifestTrip {
  title: string
  trailName: string | null
  meetAt: number
  meetingPoint: string | null
  timezone: string | null
  requiredGear: GearKey[]
}

const dash = '—'

function when(trip: ManifestTrip): string {
  return formatDmyDateTime(trip.meetAt, trip.timezone || 'Asia/Dubai')
}

const or = (value: string | null | undefined) => (value && value.trim() ? value.trim() : dash)

function emergency(person: ManifestPerson): string {
  const name = or(person.emergencyName)
  const phone = or(person.emergencyPhone)
  const relation = person.emergencyRelation?.trim()
  return relation ? `${name} (${relation}) ${phone}` : `${name} ${phone}`
}

/** The result a leader can read in one glance. */
function meetingPointResult(person: ManifestPerson): string {
  return gateResultLabel(person.status, person.gateStatus) ?? 'Not checked yet'
}

/** One person, as short lines a leader can read at a glance. */

export function manifestLine(person: ManifestPerson, index: number, requiredGear: GearKey[] = []): string[] {
  const gearItems = (person.gear ?? []).map((key) => gearLabel(key)).join('/') || '—'
  const missing = (requiredGear ?? []).filter((key) => !(person.gear ?? []).includes(key))
  const lines = [
    `${index + 1}. ${person.name}${person.status === 'checked_in' ? ' ✓' : ''}`,
    `   Meeting point: ${meetingPointResult(person)}`,
    `   Mobile: ${or(person.mobileNumber ?? person.phone)}`,
    `   WhatsApp: ${or(person.whatsappNumber ?? person.phone)}`,
    `   Emergency: ${emergency(person)}`,
    `   Gear: ${gearItems}`,
  ]
  if (missing.length > 0) {
    lines.push(`   ⚠ Gear gap: ${missing.map((key) => gearLabel(key)).join(', ')}`)
  }
  for (const issue of person.equipmentIssues ?? []) {
    const remark = issue.remarks?.trim()
    lines.push(`   Equipment issue: ${issue.label} — ${EQUIPMENT_LABELS[issue.status]}${remark ? ` (${remark})` : ''}`)
  }
  lines.push(`   Blood: ${or(person.bloodType)} · Medical: ${or(person.medicalNotes)}`)
  return lines
}


/**
 * The WhatsApp-safe text. No markdown, no links, no emoji beyond the check mark,
 * so it pastes cleanly into a group chat and stays readable offline.
 */
export function manifestText(trip: ManifestTrip, people: ManifestPerson[]): string {
  const notPresent = people.filter((person) => person.status === 'no_show' || person.gateStatus === 'refused').length
  const header = [
    'ADVENTUR NEXT — leader manifest',
    trip.trailName ? `${trip.trailName} · ${trip.title}` : trip.title,
    `${when(trip)}${trip.meetingPoint ? ` · ${trip.meetingPoint}` : ''}`,
    '',
    notPresent > 0 ? `${people.length} people · ${notPresent} not present` : `${people.length} going`,
    '',
  ]
    const body = people.flatMap((person, index) => [...manifestLine(person, index, trip.requiredGear), ''])
  return [...header, ...body, 'Emergency: police 999 · ambulance 998 · fire 997'].join('\n').trimEnd()
}

