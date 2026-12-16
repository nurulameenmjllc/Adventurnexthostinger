import { formatDmyDate } from './date'

/**
 * The social hub's vocabulary, shared by the Worker (which stores and refreshes
 * the content) and the app (which draws it), so a platform or category cannot
 * mean two things on the two sides.
 */

export type SocialPlatform = 'instagram' | 'facebook' | 'youtube' | 'tiktok' | 'whatsapp'

export type SocialKind = 'photo' | 'video' | 'reel' | 'album'

export type SocialCategory = 'hiking' | 'adventures' | 'events' | 'community' | 'fitness' | 'announcements'

export interface SocialPost {
  id: string
  platform: SocialPlatform
  kind: SocialKind
  /** The direct media URL the platform serves; it can expire, so it is optional. */
  imageUrl: string | null
  thumbnailUrl: string | null
  permalink: string
  caption: string
  category: SocialCategory
  postedAt: number
  featured: boolean
  pinned: boolean
}

export interface SocialAccountState {
  key: SocialPlatform
  /** Whether the Worker can read this platform's posts by itself. */
  syncable: boolean
  /** Whether the Worker variables for it are set. */
  connected: boolean
  lastSuccessAt: number | null
  lastError: string | null
  postCount: number
}

export interface SocialProfile {
  username: string
  biography: string
  profilePictureUrl: string | null
  followersCount: number | null
  mediaCount: number | null
}

export interface SocialFeed {
  accounts: SocialAccountState[]
  profile: SocialProfile | null
  posts: SocialPost[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  categories: { key: SocialCategory; label: string; count: number }[]
  /** True once an access token and account id are present on the Worker. */
  configured: boolean
  /** What still has to be done before Instagram content can appear. */
  setup: { ready: boolean; missing: string[] }
  lastSuccessAt: number | null
  lastError: string | null
}

export const SOCIAL_PLATFORMS: { key: SocialPlatform; label: string; adapters: boolean }[] = [
  { key: 'instagram', label: 'Instagram', adapters: true },
  { key: 'facebook', label: 'Facebook', adapters: false },
  { key: 'youtube', label: 'YouTube', adapters: true },
  { key: 'tiktok', label: 'TikTok', adapters: false },
  { key: 'whatsapp', label: 'WhatsApp community', adapters: false },
]

export const SOCIAL_CATEGORIES: { key: SocialCategory; label: string }[] = [
  { key: 'hiking', label: 'Hiking' },
  { key: 'adventures', label: 'Adventures' },
  { key: 'events', label: 'Events' },
  { key: 'community', label: 'Community' },
  { key: 'fitness', label: 'Fitness' },
  { key: 'announcements', label: 'Announcements' },
]

export const SOCIAL_CATEGORY_KEYS = SOCIAL_CATEGORIES.map((category) => category.key)

export const isSocialCategory = (value: unknown): value is SocialCategory =>
  typeof value === 'string' && SOCIAL_CATEGORY_KEYS.includes(value as SocialCategory)

export const isSocialPlatform = (value: unknown): value is SocialPlatform =>
  typeof value === 'string' && SOCIAL_PLATFORMS.some((platform) => platform.key === value)

/**
 * The caption decides the shelf a post lands on. Curated hashtags the club
 * already writes are the strongest signal, then plain words, and anything that
 * names no theme at all is a hike: that is what this club posts most.
 */
const CATEGORY_RULES: [SocialCategory, RegExp][] = [
  ['announcements', /\b(announcement|announcing|notice|reminder|registration|registrations|deadline|update|important|info)\b/i],
  ['fitness', /\b(fitness|training|workout|workouts|strength|cardio|stretch|stretching|yoga|gym|run|running|steps)\b/i],
  ['events', /\b(event|events|meetup|meet-up|gathering|clean-?up|picnic|dinner|celebration|festival|party|workshop)\b/i],
  ['community', /\b(community|members|member|welcome|birthday|volunteer|volunteers|family|families|kids|thank you|thanks|togethe?r)\b/i],
  ['adventures', /\b(adventure|adventures|summit|sunrise|camp|camping|overnight|expedition|wadi|jebel|jabal|mountain|desert|island)\b/i],
]

export function inferSocialCategory(caption: string): SocialCategory {
  const text = caption ?? ''
  const hashtags = text.match(/#[\p{L}\p{N}_]+/gu) ?? []
  // A hashtag is a deliberate label, so it is checked before the prose.
  const ranked = [hashtags.join(' '), text]
  for (const sample of ranked) {
    if (!sample) continue
    for (const [category, rule] of CATEGORY_RULES) if (rule.test(sample)) return category
  }
  return 'hiking'
}

/** The post id in the permalink, which is what an official embed is built from. */
export function instagramShortcode(permalink: string): string | null {
  const match = permalink.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)
  return match ? match[1] : null
}

/**
 * The address of Instagram's own embed page. The site never copies media it has
 * no right to serve: the official embed is the only way a reel plays here, and a
 * post that cannot be embedded opens on Instagram instead.
 */
export function instagramEmbedUrl(permalink: string, kind: SocialKind): string | null {
  const code = instagramShortcode(permalink)
  if (!code) return null
  return kind === 'reel'
    ? `https://www.instagram.com/reel/${code}/embed/`
    : `https://www.instagram.com/p/${code}/embed/captioned/`
}

/** A caption, shortened for a card without cutting a word in half. */
export function excerpt(text: string, limit = 160): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= limit) return clean
  const cut = clean.slice(0, limit)
  const space = cut.lastIndexOf(' ')
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** A display label for a timestamp, in the site's DD/MM/YYYY format. */
export function socialDate(postedAt: number): string {
  return formatDmyDate(postedAt)
}
