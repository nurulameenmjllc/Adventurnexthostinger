/** The trails list's query, as the page asks for it. */
export interface TrailsQuery {
  q?: string
  difficulty?: string
  region?: string
  sort?: 'popular' | 'name' | 'distance'
  /** Only trails with a Wikiloc recording, i.e. the ones showing the GPS badge. */
  gps?: boolean
}

/***
 * The query string for a trails request, built from the object itself.
 *
 * The keys are copied rather than restated: adding a field to TrailsQuery puts it
 * on the URL without a second edit, which is how `difficulty` went missing when
 * the buttons were wired to a key this function did not know about.
 ***/
export function trailsQueryString(query: TrailsQuery): string {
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