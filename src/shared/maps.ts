const URL_PREFIX = /^https?:\/\//i

/**
 * Meeting points are free text: organisers type an address, and the imported
 * AllEvents trips paste a short maps.app.goo.gl link. Pasting the link used to
 * render as plain text nobody could tap, so turn any meeting point into a link:
 * a URL is used as-is, and an address becomes a Google Maps search for it.
 */
export function mapsHref(meetingPoint: string): string {
  const value = meetingPoint.trim()
  if (URL_PREFIX.test(value)) return value
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value)}`
}

/**
 * A pasted URL reads better as a short label than as a long link. It sits next
 * to the "Directions" button, so the label names the place rather than repeating
 * the button's call to action.
 */
export function mapsLabel(meetingPoint: string): string {
  const value = meetingPoint.trim()
  return URL_PREFIX.test(value) ? 'Google Maps link' : value
}
