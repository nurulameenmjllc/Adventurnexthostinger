import type { TripCategory, TripScope } from './types'

/** The schedule list's query, as the page asks for it. */
export interface TripsQuery {
  scope?: TripScope
  year?: number
  q?: string
  category?: TripCategory
  page?: number
  difficulty?: string
}

/**
 * The query string for a trips request, built from the object itself.
 *
 * The keys are copied rather than restated: adding a field to TripsQuery puts it
 * on the URL without a second edit, which is how `difficulty` went missing when
 * the buttons were wired to a key this function did not know about.
 */
export function tripsQueryString(query: TripsQuery): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    // Page 1 is the default: naming it would give the first page two cache
    // entries and a longer URL for nothing.
    if (key === 'page' && Number(value) <= 1) continue
    params.set(key, String(value))
  }
  return params.toString()
}
