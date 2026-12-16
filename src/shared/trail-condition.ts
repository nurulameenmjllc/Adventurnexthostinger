/**
 * Trail condition statuses reported by the community.
 *
 * These are ephemeral, user-submitted conditions that help other hikers
 * know what to expect on the trail.
 */
export type TrailConditionStatus = 'clear' | 'muddy' | 'icy' | 'closed' | 'hazard'

export interface TrailCondition {
  id: string
  tripId: string
  reporterSub: string
  reporterName: string
  condition: TrailConditionStatus
  note?: string
  createdAt: number
  likes: string[] // subs of users who liked this report
}

/** Map Open-Meteo weather codes to trail condition labels */
export function conditionCodeToLabel(code: number): string {
  if (code === 0 || code === 1) return 'Sunny'
  if (code === 2) return 'Partly cloudy'
  if (code === 3) return 'Cloudy'
  if (code === 45 || code === 48) return 'Foggy'
  if (code === 51 || code === 53 || code === 55 || code === 56 || code === 57) return 'Drizzle'
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'Rainy'
  if (code >= 71 && code <= 77) return 'Icy'
  if (code >= 95) return 'Stormy / Closed'
  return 'Unknown'
}

/** Map a trail condition status to a UI colour class */
export function conditionStatusClass(status: TrailConditionStatus): string {
  switch (status) {
    case 'clear':
      return 'bg-success-soft text-success'
    case 'muddy':
      return 'bg-warning-soft text-warning'
    case 'icy':
      return 'bg-danger-soft text-danger'
    case 'closed':
      return 'bg-danger-soft text-danger'
    case 'hazard':
      return 'bg-warning-soft text-warning'
    default:
      return 'text-muted'
  }
}