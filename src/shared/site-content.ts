// Everything the master admin can change from Settings → Customize site.
// The Worker validates writes against this list and the app renders the same
// defaults, so a missing row always falls back to the shipped copy.

import { GROUP } from './community'

export type SiteGroupKey =
  | 'identity'
  | 'analytics'
  | 'theme'
  | 'home'
  | 'trails'
  | 'schedule'
  | 'reviews'
  | 'gallery'
  | 'about'
  | 'contact'
  | 'social'
  | 'navigation'
  | 'features'
export type SiteFieldType = 'text' | 'textarea' | 'email' | 'url' | 'toggle' | 'color'

export interface SiteField {
  key: string
  group: SiteGroupKey
  label: string
  hint?: string
  type: SiteFieldType
  /** Optional subheading inside a group, used to break the long menu list up. */
  section?: string
  /** Shipped default, used until the admin saves something else. */
  value: string
  placeholder?: string
  maxLength?: number
}

export const SITE_GROUPS: { key: SiteGroupKey; label: string; hint: string }[] = [
  { key: 'identity', label: 'Brand & hero', hint: 'The site name, tagline and the first thing a visitor reads.' },
  { key: 'analytics', label: 'Analytics', hint: 'Google Analytics 4 tracking for public pages.' },
  { key: 'theme', label: 'Colours', hint: 'The accent, header and semantic colours (primary CTA, success, warning, danger) used across the whole site.' },
  { key: 'home', label: 'Homepage', hint: 'Headings and copy for each section of the homepage.' },
  { key: 'trails', label: 'Trails', hint: 'Headings and copy on the Trails page.' },
  { key: 'schedule', label: 'Schedule', hint: 'Headings and copy on the Schedule page.' },
  { key: 'reviews', label: 'Reviews', hint: 'Headings and copy on the Reviews page.' },
  { key: 'gallery', label: 'Gallery', hint: 'Headings and copy on the Photo Gallery page.' },
  { key: 'about', label: 'About', hint: 'Headings and copy on the About page.' },
  { key: 'contact', label: 'Contact & links', hint: 'How people reach the club.' },
  { key: 'social', label: 'Social media', hint: 'The club’s accounts, the handles shown on the social page, and its opening copy.' },
  { key: 'navigation', label: 'Menu Management', hint: 'Turn a menu item on or off. A turned-off item is hidden from desktop and mobile menus. Its page and data stay safe.' },
  { key: 'features', label: 'Features & availability', hint: 'Hide menus, options or whole features from visitors while they are under development or being fixed. Hidden entries stay hidden until the chosen date and time, then reactivate on their own.' },
]

/**
 * Splits one settings group into its sections, keeping the order the fields are
 * declared in — for the menu group that is the order of the sidebar. Fields
 * without a section stay together in a single untitled block.
 */
export function groupSiteFields(fields: SiteField[]): { title: string | null; items: SiteField[] }[] {
  return fields.reduce<{ title: string | null; items: SiteField[] }[]>((blocks, field) => {
    const title = field.section ?? null
    const last = blocks[blocks.length - 1]
    if (last && last.title === title) last.items.push(field)
    else blocks.push({ title, items: [field] })
    return blocks
  }, [])
}

export const SITE_FIELDS: SiteField[] = [
  // Brand & hero
  { key: 'siteName', group: 'identity', label: 'Site name', type: 'text', value: 'Adventur Next', maxLength: 60 },
  { key: 'tagline', group: 'identity', label: 'Tagline', type: 'text', value: 'LIVE . LOVE . HIKE', maxLength: 80 },
  { key: 'heroBadge', group: 'identity', label: 'Hero badge', type: 'text', value: 'UAE mountains', maxLength: 60 },
  { key: 'heroTitle', group: 'identity', label: 'Hero headline', type: 'text', value: 'Join Free Weekend Group Hikes in UAE Mountains', maxLength: 90 },
  { key: 'heroSubtitle', group: 'identity', label: 'Hero sub-headline', type: 'text', value: 'A hiking family in the UAE mountains. We walk together every weekend — beginners, regulars and anyone who wants to test their strength on a new peak.', maxLength: 120 },
  { key: 'heroIntro', group: 'identity', label: 'Hero introduction', type: 'textarea', value: GROUP.intro, maxLength: 600 },
  {
    key: 'welcomeGreeting',
    group: 'identity',
    label: 'Welcome greeting',
    hint: 'Shown before the signed-in visitor’s first name, e.g. “Welcome back”. Leave empty for no greeting.',
    type: 'text',
    value: 'Welcome back',
    maxLength: 60,
  },
  { key: 'heroPrimaryLabel', group: 'identity', label: 'Primary button', type: 'text', value: 'Find a hike', maxLength: 40 },
  { key: 'heroSecondaryLabel', group: 'identity', label: 'Secondary button', type: 'text', value: 'Browse trails', maxLength: 40 },

  // Analytics (Google Analytics 4). The page shell reads these rows and adds
  // the gtag script to public pages when a valid measurement ID is set.
  {
    key: 'analyticsEnabled',
    group: 'analytics',
    label: 'Google Analytics tracking',
    hint: 'Send page views to Google Analytics 4 on public pages. Turn off to stop all tracking.',
    type: 'toggle',
    value: '1',
  },
  {
    key: 'gaMeasurementId',
    group: 'analytics',
    label: 'GA4 measurement ID',
    hint: 'From Google Analytics 4: Admin → Data streams → your web stream. It looks like G-XXXXXXXXXX. Leave empty to turn tracking off.',
    type: 'text',
    value: '',
    placeholder: 'G-XXXXXXXXXX',
    maxLength: 30,
  },

  // Colours
  {
    key: 'themeAccent',
    group: 'theme',
    label: 'Accent colour',
    hint: 'Links, highlights, tags and small labels. The Alpine value is the design default and leaves the built-in palette — including its dark-mode colours — in place.',
    type: 'color',
    value: '#15803d',
  },
  {
    key: 'themeHeader',
    group: 'theme',
    label: 'Header colour',
    hint: 'Page headers, hero panels and brand accents. Any saved value overrides both light and dark themes.',
    type: 'color',
    value: '#166534',
  },
  {
    key: 'themeCta',
    group: 'theme',
    label: 'Primary / Main CTA colour',
    hint: 'Primary action buttons and call-to-action links. The Alpine value keeps the built-in terracotta palette.',
    type: 'color',
    value: '#da6f4d',
  },
  {
    key: 'themeSuccess',
    group: 'theme',
    label: 'Success colour',
    hint: 'Success messages, confirmations and positive status indicators.',
    type: 'color',
    value: '#256b58',
  },
  {
    key: 'themeWarning',
    group: 'theme',
    label: 'Warning colour',
    hint: 'Warning messages and caution indicators.',
    type: 'color',
    value: '#b4551f',
  },
  {
    key: 'themeDanger',
    group: 'theme',
    label: 'Danger / Error colour',
    hint: 'Error messages, destructive actions and danger indicators.',
    type: 'color',
    value: '#a83a2a',
  },
  {
    key: 'themeSecondary',
    group: 'theme',
    label: 'Secondary action colour',
    hint: 'Background of secondary buttons such as Cancel and Back. The Alpine value keeps the built-in light and dark surfaces.',
    type: 'color',
    value: '#ffffff',
  },
  {
    key: 'themeText',
    group: 'theme',
    label: 'General text colour',
    hint: 'Main headings and body text across the site. The Alpine value keeps the built-in light and dark text colours.',
    type: 'color',
    value: '#313432',
  },
  {
    key: 'themeSurface',
    group: 'theme',
    label: 'Supporting surface colour',
    hint: 'Quiet panels, hover rows and raised blocks behind content. The Alpine value keeps the built-in light and dark surfaces.',
    type: 'color',
    value: '#e3eaea',
  },

  // Homepage sections
  { key: 'adventuresTitle', group: 'home', label: 'Adventure types heading', type: 'text', value: 'Choose your adventure', maxLength: 90 },
  {
    key: 'adventuresSub',
    group: 'home',
    label: 'Adventure types intro',
    type: 'text',
    value: 'One way to get outside with the group — pick the hike that fits your weekend.',
    maxLength: 200,
  },
  { key: 'upcomingTitle', group: 'home', label: 'Next hike heading', type: 'text', value: 'Your next adventure', maxLength: 90 },
  {
    key: 'upcomingSub',
    group: 'home',
    label: 'Next hike intro',
    type: 'text',
    value: 'The group walks almost every weekend. Here is what is coming up first.',
    maxLength: 200,
  },
  { key: 'trailsTitle', group: 'home', label: 'Trails heading', type: 'text', value: 'Most walked trails', maxLength: 90 },
  {
    key: 'trailsSub',
    group: 'home',
    label: 'Trails intro',
    type: 'text',
    value: 'Routes the community keeps coming back to, from easy wadis to long summit days.',
    maxLength: 200,
  },
  { key: 'reviewsTitle', group: 'home', label: 'Reviews heading', type: 'text', value: 'Loved by the hiking family', maxLength: 90 },
  { key: 'photoBandCaption', group: 'home', label: 'Photo band caption', type: 'text', value: 'Life looks better from the top.', maxLength: 90 },
  { key: 'closingTitle', group: 'home', label: 'Closing headline', type: 'text', value: 'The mountain is calling.', maxLength: 90 },
  {
    key: 'closingBody',
    group: 'home',
    label: 'Closing paragraph',
    type: 'textarea',
    value:
      'No membership, no fees — just show up at the meeting point with water and shoes you can walk in. Guides stay with the group, and nobody gets left at the back.',
    maxLength: 600,
  },

  // Contact & links
  { key: 'contactEmail', group: 'contact', label: 'Contact email', type: 'email', value: '', placeholder: 'hello@example.com', maxLength: 160 },
  { key: 'contactPhone', group: 'contact', label: 'Contact phone', type: 'text', value: '', placeholder: '+971 50 000 0000', maxLength: 40 },
  { key: 'location', group: 'contact', label: 'Location line', type: 'text', value: 'Dubai & Ras Al Khaimah', maxLength: 80 },
  { key: 'instagramUrl', group: 'contact', label: 'Instagram link', type: 'url', value: '', placeholder: 'https://instagram.com/...', maxLength: 300 },

  // Social hub
  { key: 'socialTitle', group: 'social', label: 'Page heading', type: 'text', value: 'Social media & updates', maxLength: 90 },
  {
    key: 'socialIntro',
    group: 'social',
    label: 'Page intro',
    type: 'textarea',
    value: 'Every hike, camp and community moment — the posts the club shares, in one place.',
    maxLength: 300,
  },
  { key: 'socialInstagramHandle', group: 'social', label: 'Instagram handle', type: 'text', value: '', placeholder: '@adventurnext', maxLength: 60 },
  { key: 'socialFacebookUrl', group: 'social', label: 'Facebook link', type: 'url', value: '', placeholder: 'https://facebook.com/...', maxLength: 300 },
  { key: 'socialFacebookHandle', group: 'social', label: 'Facebook name', type: 'text', value: '', placeholder: 'Adventur Next', maxLength: 60 },
  { key: 'socialYouTubeUrl', group: 'social', label: 'YouTube link', type: 'url', value: '', placeholder: 'https://youtube.com/@...', maxLength: 300 },
  { key: 'socialYouTubeHandle', group: 'social', label: 'YouTube handle', type: 'text', value: '', placeholder: '@adventurnext', maxLength: 60 },
  { key: 'socialTikTokUrl', group: 'social', label: 'TikTok link', type: 'url', value: '', placeholder: 'https://tiktok.com/@...', maxLength: 300 },
  { key: 'socialTikTokHandle', group: 'social', label: 'TikTok handle', type: 'text', value: '', placeholder: '@adventurnext', maxLength: 60 },
  { key: 'socialWhatsappUrl', group: 'social', label: 'WhatsApp community link', type: 'url', value: '', placeholder: 'https://chat.whatsapp.com/...', maxLength: 300 },

  // Trails page
  { key: 'trailsPageTitle', group: 'trails', label: 'Page heading', type: 'text', value: 'Trail library', maxLength: 90 },
  {
    key: 'trailsPageSubtitle',
    group: 'trails',
    label: 'Page intro',
    type: 'text',
    value: 'Every route the community has walked, mapped and rated.',
    maxLength: 200,
  },
  { key: 'trailsEmptyTitle', group: 'trails', label: 'No results heading', type: 'text', value: 'No trails match that', maxLength: 90 },
  {
    key: 'trailsEmptyBody',
    group: 'trails',
    label: 'No results message',
    type: 'textarea',
    value: 'Try a different search, or add the route you have been meaning to share.',
    maxLength: 300,
  },

  // Schedule page
  {
    key: 'schedulePageTitle',
    group: 'schedule',
    label: 'Page heading',
    type: 'text',
    value: 'Scheduled hikes & events',
    maxLength: 90,
  },
  {
    key: 'schedulePageSubtitle',
    group: 'schedule',
    label: 'Page intro',
    type: 'textarea',
    value: 'Hikes, meetups and other Adventur Next events — pick a time, a meeting point, and show up.',
    maxLength: 300,
  },
  {
    key: 'scheduleEmptyUpcomingTitle',
    group: 'schedule',
    label: 'No upcoming heading',
    type: 'text',
    value: 'No hikes scheduled',
    maxLength: 90,
  },
  {
    key: 'scheduleEmptyUpcomingBody',
    group: 'schedule',
    label: 'No upcoming message',
    type: 'textarea',
    value: 'Pick a trail you have been meaning to walk and invite the community along.',
    maxLength: 300,
  },
  {
    key: 'scheduleEmptyPastTitle',
    group: 'schedule',
    label: 'No past heading',
    type: 'text',
    value: 'No past hikes yet',
    maxLength: 90,
  },
  {
    key: 'scheduleEmptyPastBody',
    group: 'schedule',
    label: 'No past message',
    type: 'textarea',
    value: 'Once a hike has happened it moves here for the record.',
    maxLength: 300,
  },

  // Reviews page
  { key: 'reviewsPageTitle', group: 'reviews', label: 'Page heading', type: 'text', value: 'Reviews 💬', maxLength: 90 },
  {
    key: 'reviewsPageIntro',
    group: 'reviews',
    label: 'Page intro',
    type: 'textarea',
    value: 'What hikers say about walking with Adventur Next — the guides, the pacing, and the company at the back of the group.',
    maxLength: 400,
  },
  {
    key: 'reviewsSectionTitleLive',
    group: 'reviews',
    label: 'Reviews section heading (live)',
    type: 'text',
    value: 'Recent reviews',
    maxLength: 90,
  },
  {
    key: 'reviewsSectionTitleFeatured',
    group: 'reviews',
    label: 'Reviews section heading (featured)',
    type: 'text',
    value: 'Featured reviews',
    maxLength: 90,
  },
  {
    key: 'reviewsCtaTitle',
    group: 'reviews',
    label: 'Closing heading',
    type: 'text',
    value: 'Hiked with us? Tell the next hiker 🙌',
    maxLength: 120,
  },
  {
    key: 'reviewsCtaBody',
    group: 'reviews',
    label: 'Closing message',
    type: 'textarea',
    value:
      'Reviews are how new members find the group. A line about the route, the guides or your first hike is enough — it only takes a minute, and it genuinely helps someone decide to come along.',
    maxLength: 500,
  },

  // Photo gallery page
  { key: 'galleryPageTitle', group: 'gallery', label: 'Page heading', type: 'text', value: 'Photo Gallery', maxLength: 90 },
  {
    key: 'galleryPageSubtitle',
    group: 'gallery',
    label: 'Page intro',
    type: 'textarea',
    value:
      'Moments from Adventur Next hikes, trails and community weekends. Photos added by hike participants appear here automatically.',
    maxLength: 400,
  },
  { key: 'galleryEmptyTitle', group: 'gallery', label: 'Empty heading', type: 'text', value: 'No photos yet', maxLength: 90 },
  {
    key: 'galleryEmptyBody',
    group: 'gallery',
    label: 'Empty message',
    type: 'textarea',
    value: 'Photos from hikes will appear here.',
    maxLength: 300,
  },

  // About page
  { key: 'aboutPageTitle', group: 'about', label: 'Page heading', type: 'text', value: 'A hiking family in the UAE mountains', maxLength: 90 },
  { key: 'aboutPageSubtitle', group: 'about', label: 'Page intro', type: 'textarea', value: 'A hiking family in the UAE mountains. We walk together every weekend — beginners, regulars and anyone who wants to test their strength on a new peak.', maxLength: 600 },
  { key: 'aboutFounded', group: 'about', label: 'Founded date', type: 'text', value: '2 October 2019', maxLength: 60 },
  { key: 'aboutFounder', group: 'about', label: 'Founder', type: 'text', value: 'Nurul Ameen', maxLength: 60 },
  { key: 'aboutBase', group: 'about', label: 'Based in', type: 'text', value: 'UAE mountains', maxLength: 80 },
  { key: 'aboutStory', group: 'about', label: 'Story', hint: 'One paragraph per line.', type: 'textarea', value: 'The AN Hikers are a diverse group of people who hike the many paths across the UAE. Around Sharjah, Ras Al Khaimah, Hatta and the northern emirates we have found some of the most beautiful and varied mountain country in the region.\n\nAdventur Next was founded on 2 October 2019 by Nurul Ameen, and the idea has not changed since: free, friendly hikes with a leader who checks the route, the water and the people at the back. If you are a beginner you will be walked through everything you need to know. If you are experienced, some of our routes will give you the workout you are after.\n\nHiking is more than reaching the summit. It is building friendships, supporting one another, improving our health and coming home with memories together. Every hike makes us stronger, healthier and more connected — with nature and with our hiking family.', maxLength: 2000 },
  { key: 'aboutFact1Label', group: 'about', label: 'Fact 1 label', type: 'text', value: 'Founded', maxLength: 40 },
  { key: 'aboutFact1Value', group: 'about', label: 'Fact 1 value', type: 'text', value: '2 October 2019', maxLength: 60 },
  { key: 'aboutFact2Label', group: 'about', label: 'Fact 2 label', type: 'text', value: 'Based in', maxLength: 40 },
  { key: 'aboutFact2Value', group: 'about', label: 'Fact 2 value', type: 'text', value: 'UAE mountains', maxLength: 60 },
  { key: 'aboutFact3Label', group: 'about', label: 'Fact 3 label', type: 'text', value: 'Founder', maxLength: 40 },
  { key: 'aboutFact3Value', group: 'about', label: 'Fact 3 value', type: 'text', value: 'Nurul Ameen', maxLength: 60 },
  { key: 'aboutFact4Label', group: 'about', label: 'Fact 4 label', type: 'text', value: 'Cost to join', maxLength: 40 },
  { key: 'aboutFact4Value', group: 'about', label: 'Fact 4 value', type: 'text', value: 'Free', maxLength: 60 },

  // Menu, in the order the sidebar draws it.
  { key: 'showHome', group: 'navigation', section: 'Home', label: 'Home', hint: 'Show Home in the menu. The logo still links home.', type: 'toggle', value: '1' },
  { key: 'showTrails', group: 'navigation', section: 'Hikes & people', label: 'Trails', hint: 'Show the trail guide in the menu.', type: 'toggle', value: '1' },
  { key: 'showSchedule', group: 'navigation', section: 'Hikes & people', label: 'Schedule', hint: 'Show the hike calendar in the menu.', type: 'toggle', value: '1' },
  { key: 'showCarpool', group: 'navigation', section: 'Hikes & people', label: 'Carpooling', hint: 'Show the Carpooling page in the menu.', type: 'toggle', value: '0' },
  { key: 'showHikers', group: 'navigation', section: 'Hikes & people', label: 'Hikers', hint: 'Show the member directory in the menu.', type: 'toggle', value: '1' },
  { key: 'showSocial', group: 'navigation', section: 'Resources', label: 'Social media', hint: 'Show Social media in the menu.', type: 'toggle', value: '1' },
  { key: 'showGallery', group: 'navigation', section: 'Resources', label: 'Photo Gallery', hint: 'Show the Photo Gallery in the menu.', type: 'toggle', value: '1' },
  { key: 'showHallOfFame', group: 'navigation', section: 'Resources', label: 'Hall of Fame', hint: 'Show the Hall of Fame recognition gallery in the menu.', type: 'toggle', value: '1' },
  { key: 'showHallHome', group: 'home', section: 'Highlights', label: 'Hall of Fame highlight', hint: 'Show the latest Hall of Fame recognition on the home page.', type: 'toggle', value: '1' },
  { key: 'showNews', group: 'navigation', section: 'Resources', label: 'News & Updates', hint: 'Show News & Updates in the menu.', type: 'toggle', value: '1' },
  { key: 'showLevels', group: 'navigation', section: 'Resources', label: 'Hiking Levels', hint: 'Show Hiking Levels in the menu.', type: 'toggle', value: '1' },
  { key: 'showLeadership', group: 'navigation', section: 'Resources', label: 'Leadership', hint: 'Show the Leadership page in the menu.', type: 'toggle', value: '1' },
  { key: 'showSafety', group: 'navigation', section: 'Resources', label: 'Safety Center', hint: 'Show the Safety Center in the menu.', type: 'toggle', value: '1' },
  { key: 'showGear', group: 'navigation', section: 'Resources', label: 'Gear & Equipment', hint: 'Show Gear & Equipment in the menu.', type: 'toggle', value: '1' },
  { key: 'showReviews', group: 'navigation', section: 'Club', label: 'Reviews', hint: 'Show the reviews page in the menu.', type: 'toggle', value: '1' },
  { key: 'showAbout', group: 'navigation', section: 'Club', label: 'About', hint: 'Show the about page in the menu.', type: 'toggle', value: '1' },
  { key: 'aboutMenuLabel', group: 'navigation', section: 'Club', label: 'About menu label', hint: 'Text shown for the About item in the sidebar.', type: 'text', value: 'About', maxLength: 40 },

  // Under-development switches, kept as JSON on one row so a feature can hide
  // itself or a menu entry can go quiet until a scheduled date.
  {
    key: 'hiddenFeatures',
    group: 'features',
    label: 'Hidden features',
    hint: 'Add the key of a menu entry (e.g. showAchievements) or an option the site checks. Leave the date empty to hide indefinitely.',
    type: 'textarea',
    value: '{}',
    maxLength: 4000,
  },
]

export interface ThemePreset {
  key: string
  label: string
  accent: string
  header: string
}

/** One-click palettes for the Colours tab; the admin can still fine-tune after. */
export const THEME_PRESETS: ThemePreset[] = [
  { key: 'alpine', label: 'Alpine', accent: '#15803d', header: '#166534' },
  { key: 'sky', label: 'Sky', accent: '#0284c7', header: '#075985' },
  { key: 'forest', label: 'Forest', accent: '#15803d', header: '#14532d' },
  { key: 'sunset', label: 'Sunset', accent: '#ea580c', header: '#7c2d12' },
  { key: 'berry', label: 'Berry', accent: '#db2777', header: '#831843' },
  { key: 'slate', label: 'Slate', accent: '#475569', header: '#0f172a' },
  { key: 'warm-amber', label: 'Warm Amber', accent: '#b45309', header: '#78350f' },
  { key: 'deep-teal', label: 'Deep Teal', accent: '#0f766e', header: '#115e59' },
  { key: 'slate-blue', label: 'Slate Blue', accent: '#3b82f6', header: '#1e293b' },
  { key: 'rose', label: 'Rose', accent: '#9f1239', header: '#78353f' },
  { key: 'forest-green', label: 'Forest Green', accent: '#14532d', header: '#166534' },
  { key: 'indigo', label: 'Indigo', accent: '#312e81', header: '#3730a3' },
]

export type SiteContent = Record<string, string>

export const DEFAULT_SITE_CONTENT: SiteContent = Object.fromEntries(SITE_FIELDS.map((field) => [field.key, field.value]))

const KNOWN_KEYS = new Set(SITE_FIELDS.map((field) => field.key))

/** Stored rows merged over the defaults; unknown keys (logo, admin list) are ignored. */
export function mergeSiteContent(rows: { key: string; value: string }[] | null | undefined): SiteContent {
  const out: SiteContent = { ...DEFAULT_SITE_CONTENT }
  for (const row of rows ?? []) {
    if (KNOWN_KEYS.has(row.key) && typeof row.value === 'string') out[row.key] = row.value
  }
  return out
}

/** Normalise a hidden-features value into a compact JSON object. */
export function normalizeHiddenFeatures(value: unknown): string {
  const raw = typeof value === 'string' ? value : JSON.stringify(value ?? {})
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return '{}'
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '{}'
  const out: Record<string, { reason: string; until: string | null }> = {}
  for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
    if (!key) continue
    const reason = typeof val === 'object' && val !== null && typeof (val as Record<string, unknown>).reason === 'string'
      ? ((val as Record<string, unknown>).reason as string).slice(0, 200)
      : ''
    let until: string | null = null
    if (typeof val === 'object' && val !== null) {
      const u = (val as Record<string, unknown>).until
      if (typeof u === 'string' && u.trim()) {
        const t = Date.parse(u)
        if (Number.isFinite(t)) until = new Date(t).toISOString()
      }
    }
    out[key.slice(0, 100)] = { reason, until }
  }
  return JSON.stringify(out)
}

/** Keeps only known fields, coerces toggles and clips long text. */
export function sanitizeSiteContent(input: unknown): SiteContent {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const out: SiteContent = {}
  for (const field of SITE_FIELDS) {
    if (!(field.key in raw)) continue
    const value = raw[field.key]
    if (field.key === 'hiddenFeatures') {
      out[field.key] = normalizeHiddenFeatures(value)
      continue
    }
    if (field.type === 'toggle') {
      out[field.key] = value === true || value === 1 || value === '1' || value === 'true' ? '1' : '0'
      continue
    }
    if (field.type === 'color') {
      // Only real hex colours are stored; anything else keeps the saved value.
      const hex = String(value ?? '')
        .trim()
        .toLowerCase()
      if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(hex)) {
        out[field.key] = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex
      }
      continue
    }
    out[field.key] = String(value ?? '')
      .slice(0, field.maxLength ?? 200)
      .trim()
  }
  return out
}

export interface HiddenFeature {
  reason: string
  /** ISO timestamp the feature comes back, or null to stay hidden. */
  until: string | null
}

/** The hidden-features map, tolerating a missing or corrupt value. */
export function parseHiddenFeatures(content: Record<string, string> | null | undefined): Record<string, HiddenFeature> {
  const raw = content?.hiddenFeatures
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out: Record<string, HiddenFeature> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!key) continue
    const source = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
    out[key] = {
      reason: typeof source.reason === 'string' ? source.reason : '',
      until: typeof source.until === 'string' && source.until.trim() ? source.until : null,
    }
  }
  return out
}

/**
 * True while a feature is hidden. A feature with a past `until` is active
 * again, so a scheduled deactivation restores itself with no server job.
 */
export function isFeatureHidden(
  key: string,
  content: Record<string, string> | null | undefined,
  nowMs = Date.now(),
): boolean {
  const feature = parseHiddenFeatures(content)[key]
  if (!feature) return false
  if (!feature.until) return true
  const until = Date.parse(feature.until)
  if (!Number.isFinite(until)) return true
  return until > nowMs
}

