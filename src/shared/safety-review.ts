import type { HikeClosing } from './types'

/** One incident report on a hike, as the master-admin safety review shows it. */
export interface SafetyIncidentSummary {
  id: string
  category: string
  description: string
  people: string | null
  immediateAction: string | null
  escalation: string | null
  /** The follow-up action the leader recorded, still open when it has text. */
  followUp: string | null
  occurredAt: number
  createdAt: number
  createdByName: string | null
}

/**
 * One hike with a safety record that is still open: a closing checklist that
 * is missing, a person not accounted for, an incident, or a follow-up action
 * that still needs work.
 */
export interface SafetyReviewItem {
  tripId: string
  title: string
  meetAt: number
  endsAt: number | null
  status: string
  category: string
  organizerName: string | null
  trailName: string | null
  /** The saved closing checklist, or null when the leader has not saved one yet. */
  closing: HikeClosing | null
  incidents: SafetyIncidentSummary[]
  /** True when the hike has started and no closing checklist is saved yet. */
  closingMissing: boolean
  /** True when the closing checklist says someone is not accounted for. */
  notAccounted: boolean
  /** True when the closing checklist or an incident report records an incident. */
  hasIncidents: boolean
  /** True when a follow-up action is still open, on the closing checklist or on an incident. */
  hasFollowUp: boolean
}

export interface SafetyReviewData {
  items: SafetyReviewItem[]
  counts: {
    /** Hikes on this page. */
    hikes: number
    /** Hikes with no closing checklist saved yet. */
    missingClosing: number
    /** Hikes where someone is not accounted for. */
    notAccounted: number
    /** Hikes with an incident recorded. */
    withIncidents: number
    /** Incident reports on these hikes. */
    incidents: number
    /** Hikes with a follow-up action still open. */
    withFollowUp: number
  }
}
