// THE ADVENTUR NEXT MOMENTS — shared category and status definitions.
// Kept in shared so the public pages, the Admin Panel and the API validate the
// same six categories and the same four publication states.

export interface MomentCategory {
  key: string
  label: string
  blurb: string
}

export const MOMENT_CATEGORIES: MomentCategory[] = [
  { key: 'family', label: 'Our ADVENTUR NEXT Family', blurb: 'Our people, our hikes and the moments we share together.' },
  { key: 'uae', label: 'UAE & Around Us', blurb: 'Celebrations, seasons and occasions across the Emirates.' },
  { key: 'world', label: 'World Celebrations', blurb: 'Festivals and celebrations from around the world.' },
  { key: 'nature', label: 'Nature & Adventure', blurb: 'Mountains, wadis and the outdoors at their best.' },
  { key: 'happenings', label: 'World Happenings', blurb: 'Notable days and events that mark the calendar.' },
  { key: 'memories', label: 'Memories & Throwbacks', blurb: 'Stories and photographs from earlier years.' },
]

export const MOMENT_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  MOMENT_CATEGORIES.map((category) => [category.key, category.label]),
)

export type MomentStatus = 'draft' | 'scheduled' | 'published' | 'archived'

export const MOMENT_STATUSES: MomentStatus[] = ['draft', 'scheduled', 'published', 'archived']

export const MOMENT_STATUS_LABEL: Record<MomentStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  published: 'Published',
  archived: 'Archived',
}

export const MOMENT_TAGLINE = 'Every moment has a story. Every story becomes a memory.'

export interface Moment {
  id: string
  title: string
  category: string
  summary: string
  body: string
  coverKey: string | null
  coverUrl: string | null
  photoKeys: string[]
  photoUrls: string[]
  externalUrl: string | null
  tripId: string | null
  tripTitle: string | null
  tripUrl: string | null
  /** Date of the event or celebration itself, separate from publication dates. */
  momentDate: number | null
  publishAt: number | null
  publishEndAt: number | null
  featuredFrom: number | null
  featuredUntil: number | null
  homepageFeatured: boolean
  isFeatured: boolean
  momentOfMonth: boolean
  showUpcoming: boolean
  status: MomentStatus
  publishedAt: number | null
  archivedFrom: string | null
  archivedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface MomentInput {
  title: string
  category: string
  summary: string
  body: string
  coverKey: string | null
  photoKeys: string[]
  externalUrl: string | null
  tripId: string | null
  momentDate: number | null
  publishAt: number | null
  publishEndAt: number | null
  featuredFrom: number | null
  featuredUntil: number | null
  homepageFeatured: boolean
  isFeatured: boolean
  momentOfMonth: boolean
  showUpcoming: boolean
}

export interface MomentsFeed {
  items: Moment[]
  featured: Moment | null
  momentOfMonth: Moment | null
  upcoming: Moment[]
  recent: Moment[]
  onThisDay: Moment[]
  years: number[]
}

export interface MomentsAdminList {
  items: Moment[]
  counts: Record<MomentStatus, number>
}

export const momentsFileUrl = (key: string | null | undefined): string | null =>
  key ? `/api/moments/file/${encodeURIComponent(key)}` : null

/** A published post is public only between its publication start and end. */
export function isMomentVisible(moment: Pick<Moment, 'status' | 'publishAt' | 'publishEndAt'>, at = Date.now()): boolean {
  if (moment.status !== 'published') return false
  if (moment.publishAt !== null && moment.publishAt > at) return false
  if (moment.publishEndAt !== null && moment.publishEndAt <= at) return false
  return true
}

/** The required fields for a post to be published or scheduled. */
export function momentMissingFields(input: Partial<MomentInput>): string[] {
  const missing: string[] = []
  if (!input.title || !String(input.title).trim()) missing.push('Title')
  if (!input.category || !MOMENT_CATEGORY_LABEL[String(input.category)]) missing.push('Category')
  if (!input.summary || !String(input.summary).trim()) missing.push('Short introduction')
  if (!input.body || !String(input.body).trim()) missing.push('Full story')
  return missing
}

export function momentYear(moment: Pick<Moment, 'momentDate' | 'publishAt' | 'publishedAt'>, timeZone = 'Asia/Dubai'): number | null {
  const ts = moment.momentDate ?? moment.publishedAt ?? moment.publishAt
  if (!ts) return null
  const year = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric' }).format(new Date(ts))
  return Number(year) || null
}
