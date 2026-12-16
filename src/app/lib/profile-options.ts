/**
 * Choices shared by the registration form, Settings and the admin editor, so a
 * member's record reads the same wherever it is shown or changed.
 */
export const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown'] as const

/** How an emergency contact knows the member. */
export const RELATIONSHIPS = [
  'Self',
  'Father',
  'Mother',
  'Husband',
  'Wife',
  'Son',
  'Daughter',
  'Brother',
  'Sister',
  'Grandfather',
  'Grandmother',
  'Uncle',
  'Aunt',
  'Nephew',
  'Niece',
  'Cousin',
  'Father-in-law',
  'Mother-in-law',
  'Son-in-law',
  'Daughter-in-law',
  'Brother-in-law',
  'Sister-in-law',
  'Friend',
  'Colleague',
  'Guardian',
  'Other',
] as const

/**
 * A saved answer that is not in the list is offered as its own option, so an
 * older free-text entry is never silently changed or lost.
 */
export function optionsWith(saved: string, options: readonly string[]): string[] {
  const value = saved.trim()
  return value && !options.includes(value) ? [value, ...options] : [...options]
}
