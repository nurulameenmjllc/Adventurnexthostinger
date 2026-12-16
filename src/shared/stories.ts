// ADVENTURE STORIES categories and report reasons, shared by the feed page,
// the Community Management panel and the profile. The backend accepts the
// same keys (routes/achievements.ts) and maps the legacy 'hiking' key onto
// Hiking Memories, so older posts stay in the feed.

export const STORY_CATEGORIES = [
  { key: 'hiking_memories', label: 'Hiking Memories' },
  { key: 'adventure_stories', label: 'Adventure Stories' },
  { key: 'achievement', label: 'Achievement' },
  { key: 'mountain_nature', label: 'Mountain & Nature' },
  { key: 'group_activities', label: 'Group Activities' },
  { key: 'social_events', label: 'Social Events' },
  { key: 'photography', label: 'Photography' },
  { key: 'community_appreciation', label: 'Community Appreciation' },
  { key: 'leave_no_trace', label: 'Leave No Trace' },
] as const

export const LEGACY_CATEGORY_LABELS: Record<string, string> = {
  hiking: 'Hiking Memories',
  running: 'Running & Trail Running',
  cycling: 'Cycling',
  mountaineering: 'Mountain & Nature',
  fitness: 'Fitness & Personal Goals',
  special: 'Special Recognition',
}

/** Human label for a post category key, legacy keys included. */
export function storyCategoryLabel(key: string | null | undefined): string {
  if (!key) return 'Hiking Memories'
  const found = STORY_CATEGORIES.find((c) => c.key === key)
  if (found) return found.label
  return LEGACY_CATEGORY_LABELS[key] ?? 'Hiking Memories'
}

/** Feed filter chips: sort orders first, then the discovery categories. */
export const STORY_FILTERS = [
  { key: '', label: 'Latest' },
  { key: 'sort:liked', label: 'Most liked' },
  { key: 'sort:discussed', label: 'Most discussed' },
  { key: 'hiking_memories', label: 'Hiking Memories' },
  { key: 'achievement', label: 'Achievements' },
  { key: 'photography', label: 'Photography' },
  { key: 'social_events', label: 'Social Events' },
  { key: 'community_appreciation', label: 'Community Appreciation' },
] as const

/** The report reasons offered in the report dialog (routes enforce the same list). */
export const STORY_REPORT_REASONS = [
  'Inappropriate content',
  'Harassment or bullying',
  'Spam',
  'False or misleading information',
  'Privacy violation',
  'Unsafe hiking advice',
  'Other',
] as const

/** Photo limits for a story, enforced again on the server. */
export const STORY_MAX_PHOTOS = 12
export const STORY_MAX_PHOTO_BYTES = 12 * 1024 * 1024
export const STORY_ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']

/**
 * The photo-sharing privacy note shown before publishing. It is the plain
 * wording the share dialog and the guidelines panel both read from.
 */
export const STORY_PRIVACY_NOTE =
  'Only registered, approved ADVENTUR NEXT members can see Adventure Stories. Please do not share precise live locations, home addresses, phone numbers or other private details in photos or text. Check that everyone pictured is happy to appear — for Junior Hikers, a parent or guardian must agree first. Admins remove anything unsafe straight away.'

export const STORY_JUNIOR_CONFIRMATION =
  'I confirm that a parent or legal guardian has agreed to this Junior Hiker appearing in this story and its photographs.'

export const STORY_LIVE_LOCATION_WARNING =
  'Please do not share your precise live location. A general area (for example, the trail or region) is plenty.'
