import { XMLParser } from 'fast-xml-parser'

/**
 * RSS feed service.
 *
 * Workers have no DOMParser, so feed XML is parsed into plain objects by
 * fast-xml-parser and read through the node helpers below. RSS 2.0 `<item>`,
 * Atom `<entry>` and RDF `<item>` all end up in the same article shape.
 */

export type RSSCategory = 'hiking' | 'trekking' | 'weather' | 'safety' | 'alerts' | 'general'

export const RSS_CATEGORIES: RSSCategory[] = ['hiking', 'trekking', 'weather', 'safety', 'alerts', 'general']

export function isRssCategory(value: unknown): value is RSSCategory {
  return typeof value === 'string' && (RSS_CATEGORIES as string[]).includes(value)
}

export interface RssArticle {
  id: string
  title: string
  description: string | null
  url: string
  guid: string | null
  publishedAt: number
  category: RSSCategory
  sourceName: string | null
  thumbnailUrl: string | null
}

export interface RssFeedConfig {
  id: string
  url: string
  category: RSSCategory
  isActive: boolean
  includeKeywords: string[]
  excludeKeywords: string[]
}

/**
 * One feed's keyword rules. Keywords are lower-case phrases; `include` being
 * empty means "anything that survives the exclusions".
 */
export interface KeywordFilter {
  include: string[]
  exclude: string[]
}

export const FILTER_KEYWORD_LIMIT = 20
const FILTER_KEYWORD_MAX_LENGTH = 40
/** Filtered headlines kept per feed for the admin review list. */
export const FILTER_REVIEW_LIMIT = 50

/**
 * One keyword list however it arrives: a comma-separated column, what the admin
 * typed, or an array. Lower-cased, whitespace collapsed and de-duplicated, so
 * the stored rule and the review list name the same word.
 */
export function parseKeywords(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[,\n]/)
  const keywords: string[] = []
  for (const part of parts) {
    if (typeof part !== 'string') continue
    const keyword = part.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, FILTER_KEYWORD_MAX_LENGTH)
    if (!keyword || keywords.includes(keyword)) continue
    keywords.push(keyword)
    if (keywords.length >= FILTER_KEYWORD_LIMIT) break
  }
  return keywords
}

const keywordPatterns = new Map<string, RegExp>()

/**
 * Whole-word match, so "art" does not drop "party" and "trail" does not drop
 * "trailer". A keyword of several words must appear as that phrase.
 */
function keywordPattern(keyword: string): RegExp {
  const key = keyword.toLowerCase()
  const cached = keywordPatterns.get(key)
  if (cached) return cached
  if (keywordPatterns.size > 500) keywordPatterns.clear()
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`,
    'u',
  )
  keywordPatterns.set(key, pattern)
  return pattern
}

export type FilterVerdict = {
  /** `exclude` for a blocked word, `include` when no include word matched. */
  reason: 'exclude' | 'include'
  /** The exclude word that caught it; null when the item simply had no match. */
  keyword: string | null
}

/**
 * Why one article does not belong in this feed's news, or null when it does.
 * Exclusions win, so a blocked topic stays out even when an include word also
 * appears in it. An item's summary is matched as well as its headline, because
 * a "Metro" label often only lives in the description.
 */
export function filterVerdict(
  article: { title: string; description?: string | null },
  filter: KeywordFilter,
): FilterVerdict | null {
  const haystack = `${article.title} ${article.description ?? ''}`.toLowerCase()
  for (const keyword of filter.exclude) {
    if (keywordPattern(keyword).test(haystack)) return { reason: 'exclude', keyword }
  }
  if (filter.include.length === 0) return null
  const matched = filter.include.some((keyword) => keywordPattern(keyword).test(haystack))
  return matched ? null : { reason: 'include', keyword: null }
}

/**
 * Records what the rules dropped so the admin can review them, newest first.
 * Best-effort: a review list must never fail the fetch that produced it.
 */
async function recordFilteredArticles(
  db: any,
  feedId: string,
  items: { title: string; url: string; publishedAt: number; verdict: FilterVerdict }[],
): Promise<void> {
  if (items.length === 0) return
  try {
    const t = nowSeconds()
    const urls = JSON.stringify(items.map((item) => item.url))
    const known = await db
      .prepare(`SELECT url FROM rss_filtered WHERE feed_id = ? AND url IN (SELECT value FROM json_each(?))`)
      .bind(feedId, urls)
      .all()
    const seen = new Set(((known.results ?? []) as { url: string }[]).map((row) => row.url))
    for (const item of items) {
      if (seen.has(item.url)) continue
      await db
        .prepare(
          `INSERT OR IGNORE INTO rss_filtered (id, feed_id, title, url, published_at, reason, keyword, filtered_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          feedId,
          item.title,
          item.url,
          item.publishedAt,
          item.verdict.reason,
          item.verdict.keyword,
          t,
        )
        .run()
    }
    // Keep the list a short sample of recent decisions rather than a second
    // archive of everything the rules have ever dropped.
    await db
      .prepare(
        `DELETE FROM rss_filtered WHERE feed_id = ? AND id NOT IN (
           SELECT id FROM (SELECT id FROM rss_filtered WHERE feed_id = ? ORDER BY filtered_at DESC LIMIT ?)
         )`,
      )
      .bind(feedId, feedId, FILTER_REVIEW_LIMIT)
      .run()
  } catch (error) {
    console.error('[rss] could not record filtered articles', error)
  }
}

/** One article from a feed, before it is stored. */
type ParsedArticle = Omit<RssArticle, 'id' | 'category' | 'sourceName'> & {
  /** Google News and some aggregators name the outlet on each item. */
  sourceName?: string | null
}

/** Usable articles kept per fetch. Applied to what survives filtering, not to
 *  the raw item list, so a run of unusable items cannot use up the allowance. */
const MAX_ARTICLES_PER_FETCH = 40

function decodeEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
}

/**
 * Every attribute of one tag, keyed by lower-case name. Parsing the names
 * exactly matters: a hyphen is a word boundary, so an unanchored /\bsrc=/ also
 * matches inside data-src and reads the lazy URL as if it were the source.
 * Every HTML attribute in this file is read through here, so data-src, data-name
 * and data-url can never stand in for the real name. (Feed attributes come from
 * the XML parser already keyed by name.)
 */
function tagAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>()
  // Drop the tag name, then read name=value pairs with quoted or bare values.
  const body = tag.replace(/^<\s*[^\s/>]+/, '')
  // The backtick is written as \x60: a literal one here would unbalance the
  // backtick pairing in sql-inserts.test.ts's source scan, which then stops
  // checking this file's INSERT statements.
  for (const match of body.matchAll(/([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/g)) {
    const name = match[1].toLowerCase()
    // A duplicate attribute keeps its first value, the way a browser reads it.
    if (!attributes.has(name)) attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attributes
}

/** One parsed feed element: text children, attributes and CDATA all live here. */
type FeedNode = Record<string, unknown>

const isNode = (value: unknown): value is FeedNode => typeof value === 'object' && value !== null

/** A single child and a repeated child read the same way. */
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value])

/**
 * Feed XML becomes plain objects. `htmlEntities` decodes numeric entities the
 * way publishers write temperatures ("23&#186;C"); `cdataPropName` keeps CDATA
 * separate because the parser leaves it literal, and those entities still need
 * one pass below.
 */
const feedParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  cdataPropName: '#cdata',
  htmlEntities: true,
})

/** Text of one node, with CDATA entities decoded but markup left alone. */
function rawText(node: unknown): string | null {
  if (typeof node === 'string') return node.trim() || null
  if (!isNode(node)) return null
  const text = typeof node['#text'] === 'string' ? node['#text'].trim() : ''
  const cdata = typeof node['#cdata'] === 'string' ? decodeEntities(node['#cdata']) : ''
  return `${text} ${cdata}`.trim() || null
}

/** Text of one node with markup removed and whitespace collapsed. */
function nodeText(node: unknown): string | null {
  return rawText(node)?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || null
}

/** First non-empty value among the given child names. */
function firstText(node: FeedNode, ...names: string[]): string | null {
  for (const name of names) {
    for (const child of asArray(node[name])) {
      const text = nodeText(child)
      if (text) return text
    }
  }
  return null
}

/** First non-empty raw value among the given child names, markup included. */
function firstRawText(node: FeedNode, ...names: string[]): string | null {
  for (const name of names) {
    for (const child of asArray(node[name])) {
      const text = rawText(child)
      if (text) return text
    }
  }
  return null
}

/** One attribute of a node, read by its exact name. */
function attribute(node: unknown, name: string): string | null {
  if (!isNode(node)) return null
  const value = node[`@_${name}`]
  return typeof value === 'string' && value ? value : null
}

/**
 * WordPress puts the post image in content:encoded rather than an enclosure, so
 * the first <img> is the only thumbnail many blogs expose. Lazy-loading plugins
 * can leave a placeholder (often a data: URI) in src and the real file in
 * data-src, so every candidate is tried before the image is given up on.
 */
function firstImage(html: string): string | null {
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const attributes = tagAttributes(tag)
    for (const name of ['src', 'data-src', 'data-lazy-src']) {
      const value = attributes.get(name)
      if (!value) continue
      const url = decodeEntities(value)
      if (/^https?:\/\//i.test(url)) return url
    }
  }
  return null
}

/** The `url` of the first media tag, unless an enclosure names a non-image file. */
function mediaImageUrl(item: FeedNode): string | null {
  for (const name of ['media:content', 'media:thumbnail', 'enclosure']) {
    for (const node of asArray(item[name])) {
      if (name === 'enclosure') {
        const type = attribute(node, 'type')
        if (type && !type.startsWith('image/')) continue
      }
      const url = attribute(node, 'url')
      if (url) return url
    }
  }
  return null
}

function imageUrl(item: FeedNode): string | null {
  const media = mediaImageUrl(item)
  if (media) return media
  // Bing News carries the thumbnail in a namespaced element rather than an
  // attribute.
  const bingImage = firstRawText(item, 'News:Image')
  if (bingImage) {
    // Bing serves thumbnails over HTTP; an HTTPS page would block them.
    const url = bingImage.replace(/^http:\/\/(www\.)?bing\.com\//i, 'https://$1bing.com/')
    if (/^https?:\/\//i.test(url)) return url
  }
  for (const field of ['content:encoded', 'description', 'summary', 'content']) {
    for (const node of asArray(item[field])) {
      const html = rawText(node)
      const url = html ? firstImage(html) : null
      if (url) return url
    }
  }
  return null
}

/** Bing wraps article links in a redirect; store the publisher URL instead. */
function resolveArticleUrl(raw: string): string {
  try {
    const url = new URL(raw)
    if (url.hostname.replace(/^www\./, '') === 'bing.com' && url.pathname.toLowerCase().includes('/news/apiclick.aspx')) {
      const target = url.searchParams.get('url')
      if (target && /^https?:\/\//i.test(target)) return target
    }
  } catch {
    // Not a URL: keep the raw value and let the caller fall back.
  }
  return raw
}

/**
 * Bing reports a mirrored story as "<outlet> on MSN". The outlet is the useful
 * half, except when it names the bucket the video was copied from rather than a
 * publisher — then MSN itself is the honest label.
 */
function cleanSourceLabel(raw: string | null): string | null {
  const label = raw?.trim()
  if (!label) return null
  const mirrored = label.match(/^(.*?)\s+on\s+MSN$/i)
  if (!mirrored) return label
  const outlet = mirrored[1].trim()
  return !outlet || /^amazon s3$/i.test(outlet) ? 'MSN' : outlet
}

// One story syndicated under two headlines should appear once. Comparing the
// significant words (filler and order ignored) keeps different coverage apart:
// two weather reports share "uae weather tomorrow" but not the forecast.
const DUPLICATE_TITLE_THRESHOLD = 0.8
const DUPLICATE_MIN_SHARED_WORDS = 4
const DUPLICATE_WINDOW_SECONDS = 14 * 24 * 60 * 60

/** Words too common to tell one headline from another. */
const TITLE_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have', 'how', 'in',
  'into', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'their', 'this', 'to', 'was',
  'were', 'what', 'when', 'where', 'who', 'why', 'will', 'with', 'your',
])

/** The significant words of a headline, in any script. */
function titleWords(title: string): Set<string> {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  return new Set(words.filter((word) => word.length > 1 && !TITLE_STOPWORDS.has(word)))
}

/** True when two headlines are one story under slightly different words. */
function sameStory(a: Set<string>, b: Set<string>): boolean {
  if (a.size < DUPLICATE_MIN_SHARED_WORDS || b.size < DUPLICATE_MIN_SHARED_WORDS) return false
  let shared = 0
  for (const word of a) if (b.has(word)) shared += 1
  return shared >= DUPLICATE_MIN_SHARED_WORDS && shared / (a.size + b.size - shared) >= DUPLICATE_TITLE_THRESHOLD
}

/**
 * True when the payload is a feed document at its root. This is deliberately
 * about the document, not about its content: an empty `<channel/>` parses to an
 * empty string, and a generator that emits one is still a healthy feed with no
 * items. Calling that payload "not a feed" would retry it every five minutes
 * forever, when retrying can never produce an item. A page or an error document
 * is not a feed root, so it still fails.
 */
function isFeedDocument(document: FeedNode): boolean {
  if ('rss' in document) {
    // RSS requires a channel even when it carries nothing; without one the root
    // element is all that is left, which is a broken payload rather than an empty
    // feed.
    return isNode(document.rss) && 'channel' in document.rss
  }
  return 'feed' in document || 'rdf:RDF' in document
}

/** The channel or feed node that carries the feed's title. */
function feedChannel(document: FeedNode): FeedNode | null {
  if (isNode(document.rss)) return isNode(document.rss.channel) ? document.rss.channel : null
  if (isNode(document.feed)) return document.feed
  const rdf = document['rdf:RDF']
  if (!isNode(rdf)) return null
  // RSS 1.0 keeps the title on the channel element inside the RDF root, with the
  // items next to it rather than inside it.
  return isNode(rdf.channel) ? rdf.channel : rdf
}

/** Articles in document order: RSS items, else Atom entries, else RDF items. */
function feedItems(document: FeedNode): unknown[] {
  const channel = feedChannel(document)
  const items = channel ? asArray(channel.item) : []
  if (items.length) return items
  const entries = isNode(document.feed) ? asArray(document.feed.entry) : []
  if (entries.length) return entries
  const rdf = document['rdf:RDF']
  return isNode(rdf) ? asArray(rdf.item) : []
}

/**
 * The article URL: an Atom `<link href>` when there is one, else an RSS `<link>`.
 * A relative link is resolved against the feed it arrived in, which is what the
 * publisher means by it. An item with no link, or one that only points back at
 * the feed itself, is unusable: storing the feed URL would send readers to the
 * raw XML instead of the story.
 */
function articleUrl(item: FeedNode, feedUrl?: string | null): string | null {
  /** Absolute http(s) URL for one link value, or null when it is unusable. */
  const absolute = (raw: string): string | null => {
    try {
      const url = new URL(raw, feedUrl ?? undefined)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
      if (feedUrl) {
        // `#fragment` and `?query` resolve to the feed address itself; that is not
        // a story, so only a link naming something else counts.
        const feed = new URL(feedUrl)
        if (feed.origin === url.origin && feed.pathname === url.pathname && feed.search === url.search) return null
      }
      return resolveArticleUrl(url.toString())
    } catch {
      return null
    }
  }

  for (const link of asArray(item.link)) {
    const href = attribute(link, 'href')
    const rel = attribute(link, 'rel')
    if (href && (!rel || rel === 'alternate')) {
      const url = absolute(href)
      if (url) return url
    }
  }
  const text = firstText(item, 'link')
  return text ? absolute(text) : null
}

/**
 * Reads one feed payload into articles without needing a DOM implementation.
 * `feedUrl`, when the caller knows it, is the base relative article links are
 * resolved against.
 *
 * `skippedForDate` counts the items that were dropped only because their date
 * was missing or unreadable, so a publisher changing its feed shows up as lost
 * coverage in the admin panel instead of a quietly smaller news list.
 * `itemCount` and `feedFound` let the caller tell three cases apart: a broken
 * payload, a healthy feed that is simply empty, and a feed whose items are all
 * unusable. `itemCount` is every item the payload carried, before the article
 * cap: a feed that sent 200 items and had 40 kept is not a broken feed.
 */
export function parseFeed(xml: string, feedUrl?: string | null): {
  sourceName: string | null
  articles: ParsedArticle[]
  skippedForDate: number
  itemCount: number
  feedFound: boolean
} {
  let document: FeedNode
  try {
    document = feedParser.parse(xml) as FeedNode
  } catch {
    // A payload that is not well-formed XML is not a feed. The caller turns the
    // empty result into a failed fetch, so it is retried instead of cached as a
    // healthy sync.
    return { sourceName: null, articles: [], skippedForDate: 0, itemCount: 0, feedFound: false }
  }

  const channel = feedChannel(document)
  const sourceName = cleanSourceLabel(channel ? firstText(channel, 'title') : null)

  const items = feedItems(document)
  const articles: ParsedArticle[] = []
  let skippedForDate = 0
  for (const node of items) {
    if (!isNode(node)) continue
    const itemSource = cleanSourceLabel(firstText(node, 'source', 'News:Source'))
    let title = firstText(node, 'title')
    if (!title) continue
    // Without a real date the item cannot be ordered or aged, and guessing "now"
    // would put stale news at the top; such an item is not usable.
    const publishedAt = parseDate(firstText(node, 'pubDate', 'published', 'updated', 'dc:date'))
    if (publishedAt === null) {
      skippedForDate += 1
      continue
    }
    // Google News appends " - Outlet" to every headline; the outlet is already
    // shown as the source, so keep the headline clean.
    if (itemSource && title.endsWith(` - ${itemSource}`)) title = title.slice(0, -(itemSource.length + 3)).trim()
    const url = articleUrl(node, feedUrl)
    if (!url) continue
    const description = firstText(node, 'description', 'summary', 'content')
    articles.push({
      title,
      description: description ? description.slice(0, 600) : null,
      url,
      guid: firstText(node, 'guid', 'id') ?? url,
      publishedAt,
      thumbnailUrl: imageUrl(node),
      sourceName: itemSource,
    })
  }
  // The cap comes after the filters: an item dropped for its date or its link
  // should not take a slot away from the usable item behind it.
  return {
    sourceName,
    articles: articles.slice(0, MAX_ARTICLES_PER_FETCH),
    skippedForDate,
    itemCount: items.length,
    feedFound: isFeedDocument(document),
  }
}

/**
 * Parse an RSS/Atom date to Unix seconds, or null when the item has none.
 * Date.parse understands RFC 822 and ISO 8601, which covers what feeds publish.
 * A missing or malformed date is never replaced with the fetch time: that would
 * present an old item as fresh and reorder the page around it.
 */
export function parseDate(dateString: string | null): number | null {
  if (!dateString) return null
  const parsed = Date.parse(dateString)
  return Number.isNaN(parsed) ? null : Math.floor(parsed / 1000)
}

/** Current Unix time in seconds, matching the stored news timestamps. */
const nowSeconds = () => Math.floor(Date.now() / 1000)

// A feed can carry dozens of articles while the homepage only shows four. These
// caps keep the fallback from turning a feed refresh into dozens of publisher
// requests, and the timeout keeps one slow site from holding up the sweep.
const MAX_OG_IMAGE_LOOKUPS = 4
const OG_IMAGE_TIMEOUT_MS = 2_500
const OG_IMAGE_MAX_BYTES = 200_000
const OG_IMAGE_RETRY_SECONDS = 7 * 24 * 60 * 60

/**
 * An IPv4 address embedded in IPv6 as `::ffff:127.0.0.1`, written back as a
 * dotted quad. The URL parser normalises it to hex (`::ffff:7f00:1`), so the
 * decimal form is unpacked here; null means the host is not an IPv4-mapped
 * address.
 */
function mappedIpv4(host: string): string | null {
  const prefix = '::ffff:'
  if (!host.startsWith(prefix)) return null
  const tail = host.slice(prefix.length)
  if (tail.includes('.')) return tail
  const [high, low, extra] = tail.split(':')
  if (extra !== undefined) return null
  const hi = Number.parseInt(high, 16)
  const lo = Number.parseInt(low, 16)
  if (!Number.isInteger(hi) || !Number.isInteger(lo) || hi > 0xffff || lo > 0xffff) return null
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.')
}

/**
 * The fallback only talks to public HTTP(S) pages. Article links come from feed
 * data, so blocking loopback/private hosts here avoids using the Worker as a
 * probe for the publisher's network.
 */
export function safePageUrl(raw: string, base?: string): URL | null {
  try {
    const url = new URL(raw, base)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return null
    const ipv6 = host.includes(':')
    if (host === '::1' || (ipv6 && (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')))) return null
    // A mapped address reaches the same interface as its IPv4 form, so it has to
    // go through the IPv4 ranges below rather than read as a public IPv6 host.
    const address = mappedIpv4(host) ?? host
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) {
      const [a, b] = address.split('.').map(Number)
      if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return null
    }
    return url
  } catch {
    return null
  }
}

/** Social image tags in preference order; the first usable one wins. */
const OG_IMAGE_KEYS = ['og:image:secure_url', 'og:image:url', 'og:image', 'twitter:image', 'twitter:image:src']

/** A public image URL the HTTPS app can load, resolved against the article. */
function httpsImageUrl(raw: string, base: string): string | null {
  const url = safePageUrl(decodeEntities(raw), base)
  if (!url) return null
  // An HTTP image would be blocked as mixed content on the HTTPS app.
  url.protocol = 'https:'
  return url.toString()
}

/**
 * Pull the first usable social image from a page's meta tags, in the order
 * above; relative URLs resolve against the article page. Deliberately a small
 * tag scan, not an HTML parser, because only the head's tags matter here.
 */
export function extractOgImage(html: string, articleUrl: string): string | null {
  const wanted = new Map<string, string>()
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes = tagAttributes(tag)
    const key = (attributes.get('property') ?? attributes.get('name') ?? '').trim().toLowerCase()
    if (!OG_IMAGE_KEYS.includes(key) || wanted.has(key)) continue
    const content = attributes.get('content')
    if (content) wanted.set(key, content)
  }

  for (const key of OG_IMAGE_KEYS) {
    const raw = wanted.get(key)
    const url = raw ? httpsImageUrl(raw, articleUrl) : null
    if (url) return url
  }

  // Older sites still use the pre-OpenGraph image_src link instead of meta tags.
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const attributes = tagAttributes(tag)
    if (!(attributes.get('rel') ?? '').toLowerCase().split(/\s+/).includes('image_src')) continue
    const href = attributes.get('href')
    const url = href ? httpsImageUrl(href, articleUrl) : null
    if (url) return url
  }
  return null
}

/** Read at most `limit` bytes of a response, cancelling the rest of the body. */
async function readLimitedText(response: Response, limit: number): Promise<string> {
  if (!response.body) return (await response.text()).slice(0, limit)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  try {
    while (bytes < limit) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      const chunk = value.byteLength > limit - bytes ? value.slice(0, limit - bytes) : value
      bytes += chunk.byteLength
      text += decoder.decode(chunk, { stream: true })
    }
    text += decoder.decode()
    return text
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** Fetch one article page and return its og:image, or null on any failure. */
export async function fetchOgImage(articleUrl: string): Promise<string | null> {
  const page = safePageUrl(articleUrl)
  if (!page) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OG_IMAGE_TIMEOUT_MS)
  try {
    const response = await fetch(page.toString(), {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'AdventurNext/1.0 (RSS image lookup)',
        Accept: 'text/html,application/xhtml+xml',
      },
    })
    if (!response.ok) return null
    const type = response.headers.get('content-type') ?? ''
    if (type && !/html/i.test(type)) return null
    const length = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(length) && length > OG_IMAGE_MAX_BYTES) return null
    return extractOgImage(await readLimitedText(response, OG_IMAGE_MAX_BYTES), page.toString())
  } catch {
    // Timeouts, DNS failures, blocks and malformed HTML are all just a missing
    // image. The article itself has already been stored from the feed.
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Fetch and store one feed. Articles already stored for the feed (same guid or
 * URL) are skipped, so a refresh is cheap and repeatable.
 */
export async function fetchAndParseFeed(
  feedUrl: string,
  feedId: string,
  db: any,
  category: RSSCategory = 'general',
  filter: KeywordFilter = { include: [], exclude: [] },
): Promise<{
  success: boolean
  articleCount: number
  skippedForDate: number
  /** Items the payload carried; null when the attempt never read a feed. */
  itemsOffered: number | null
  /** Usable items this feed's keyword rules dropped instead of storing. */
  filtered: number
  error?: string
}> {
  try {
    const response = await fetch(feedUrl, {
      headers: {
        'User-Agent': 'AdventurNext/1.0 (RSS Feed Fetch)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
    })
    if (!response.ok) {
      return {
        success: false,
        articleCount: 0,
        skippedForDate: 0,
        itemsOffered: null,
        filtered: 0,
        error: `Feed fetch failed: ${response.status}`,
      }
    }

    const { sourceName, articles, skippedForDate, itemCount, feedFound } = parseFeed(await response.text(), feedUrl)
    // A payload with no channel or feed node is an HTML error page or some other
    // document, not an empty feed: that is a failed sync, so it stays in the
    // retry path and shows up in the admin panel.
    if (!feedFound) {
      // An HTML error page says nothing about how many items the feed carries, so
      // the stored coverage numbers stay as the last readable payload left them.
      await recordFeedStatus(db, feedId, false, { skippedForDate: null, offered: null, newArticles: 0 })
      return {
        success: false,
        articleCount: 0,
        skippedForDate,
        itemsOffered: null,
        filtered: 0,
        error: 'Feed returned no readable RSS or Atom document',
      }
    }
    // A feed that genuinely carries no items yet is healthy; there is nothing to
    // show, and retrying it as a failure would only add noise. An empty payload
    // is still a coverage fact: a feed that used to carry items now carries none.
    if (itemCount === 0) {
      await recordFeedStatus(db, feedId, true, { skippedForDate, offered: 0, newArticles: 0 })
      return { success: true, articleCount: 0, skippedForDate, itemsOffered: 0, filtered: 0 }
    }
    // Items arrived but none could be used, which means the publisher broke the
    // payload rather than the feed being quiet. Say which part failed.
    if (articles.length === 0) {
      await recordFeedStatus(db, feedId, false, { skippedForDate, offered: itemCount, newArticles: 0 })
      return {
        success: false,
        articleCount: 0,
        skippedForDate,
        itemsOffered: itemCount,
        filtered: 0,
        error:
          skippedForDate > 0
            ? `Feed carried ${itemCount} items but none had a usable publication date`
            : `Feed carried ${itemCount} items but none had a usable link and title`,
      }
    }
    // Everything usable is past retention. Storing it only to have the prune
    // delete it in the same sweep would spend image lookups on rows that never
    // survive and stamp `last_new_at` every sweep, making a feed that stopped
    // publishing years ago look productive. It is a healthy sync with nothing new.
    const retentionCutoff = nowSeconds() - ARTICLE_RETENTION_DAYS * 86_400
    const fresh = articles.filter((article) => article.publishedAt >= retentionCutoff)
    if (fresh.length === 0) {
      await recordFeedStatus(db, feedId, true, { skippedForDate, offered: itemCount, newArticles: 0 })
      return { success: true, articleCount: 0, skippedForDate, itemsOffered: itemCount, filtered: 0 }
    }
    // This feed's keyword rules. A feed that only carries general UAE headlines
    // can look like an outdoor feed by category alone; the rules are what keeps
    // a boxing result or a Metro item out of the sidebar.
    const usable: ParsedArticle[] = []
    const dropped: { title: string; url: string; publishedAt: number; verdict: FilterVerdict }[] = []
    for (const article of fresh) {
      const verdict = filterVerdict(article, filter)
      if (verdict) dropped.push({ title: article.title, url: article.url, publishedAt: article.publishedAt, verdict })
      else usable.push(article)
    }
    if (dropped.length > 0) await recordFilteredArticles(db, feedId, dropped)
    // Everything was filtered out. That is the rules working, not a broken
    // payload, so it is a healthy sync with nothing new — a failure here would
    // retry the feed every few minutes and report an error for good behaviour.
    if (usable.length === 0) {
      await recordFeedStatus(db, feedId, true, { skippedForDate, offered: itemCount, newArticles: 0 })
      return { success: true, articleCount: 0, skippedForDate, itemsOffered: itemCount, filtered: dropped.length }
    }
    const fetchedAt = nowSeconds()
    const retryBefore = fetchedAt - OG_IMAGE_RETRY_SECONDS
    let lookups = 0
    const backfill: { id: string; url: string }[] = []
    let savedCount = 0

    // What this feed already shows, used both to skip a copy that arrives under
    // another headline and URL, and to merge copies stored before that guard.
    const stored = await db
      .prepare(
        `SELECT id, title, published_at FROM rss_articles
         WHERE feed_id = ? AND published_at >= ?
         ORDER BY published_at DESC LIMIT 200`,
      )
      .bind(feedId, fetchedAt - DUPLICATE_WINDOW_SECONDS)
      .all()
    const recent = (stored.results ?? []) as { id: string; title: string; published_at: number }[]
    const shownTitles = recent.map((row) => titleWords(row.title))

    // Which of this batch's links are already stored, in one query instead of one
    // per article. The link lists travel as JSON so the parameter count does not
    // grow with the batch. Written as a UNION rather than one OR: each half then
    // probes its own unique index (feed_id, url) or (feed_id, guid), so the rows
    // read follow the payload's size instead of the feed's stored history — an OR
    // over the same conditions makes SQLite scan every row the feed ever stored.
    // Rows inserted below are added to these maps as they land, so a repeated link
    // inside one batch still sees the row that was just written.
    type StoredRow = {
      id: string
      url: string
      guid: string | null
      thumbnail_url: string | null
      image_checked_at: number | null
      source_name: string | null
    }
    const urls = JSON.stringify(usable.map((article) => article.url))
    const guids = JSON.stringify(usable.map((article) => article.guid))
    const known = await db
      .prepare(
        `SELECT id, url, guid, thumbnail_url, image_checked_at, source_name FROM rss_articles
         WHERE feed_id = ? AND url IN (SELECT value FROM json_each(?))
         UNION
         SELECT id, url, guid, thumbnail_url, image_checked_at, source_name FROM rss_articles
         WHERE feed_id = ? AND guid IN (SELECT value FROM json_each(?))`,
      )
      .bind(feedId, urls, feedId, guids)
      .all()
    const byUrl = new Map<string, StoredRow>()
    const byGuid = new Map<string, StoredRow>()
    for (const row of (known.results ?? []) as StoredRow[]) {
      byUrl.set(row.url, row)
      if (row.guid) byGuid.set(row.guid, row)
    }

    // New articles get the image budget first; existing rows that missed an image
    // are queued for the remaining budget. That way a large old feed cannot starve
    // the headline that just arrived.
    for (const article of usable) {
      const existing = byUrl.get(article.url) ?? (article.guid ? byGuid.get(article.guid) : undefined)
      if (existing) {
        // A source label cleaned up after the row was stored is rewritten here,
        // so existing headlines lose "on MSN" on their next refresh.
        const rowSource = article.sourceName ?? sourceName
        if (rowSource && existing.source_name !== rowSource) {
          await db.prepare('UPDATE rss_articles SET source_name = ? WHERE id = ?').bind(rowSource, existing.id).run()
        }
        // Blogs stored before image extraction existed can gain their thumbnail
        // on the next refresh without inserting the article again.
        if (!existing.thumbnail_url) {
          if (article.thumbnailUrl) {
            await db
              .prepare('UPDATE rss_articles SET thumbnail_url = ?, image_checked_at = NULL WHERE id = ?')
              .bind(article.thumbnailUrl, existing.id)
              .run()
          } else if (!existing.image_checked_at || existing.image_checked_at < retryBefore) {
            backfill.push({ id: existing.id, url: article.url })
          }
        }
        continue
      }

      // The same story under a different headline and URL is already shown.
      const words = titleWords(article.title)
      if (shownTitles.some((shown) => sameStory(words, shown))) continue

      let thumbnailUrl = article.thumbnailUrl
      let imageCheckedAt: number | null = null
      if (!thumbnailUrl && lookups < MAX_OG_IMAGE_LOOKUPS) {
        lookups += 1
        thumbnailUrl = await fetchOgImage(article.url)
        // A failed lookup is recorded too, so the next sweep does not hammer the
        // same blocked or image-less publisher. It is retried after a week.
        imageCheckedAt = fetchedAt
      }

      const id = crypto.randomUUID()
      const rowSource = article.sourceName ?? sourceName
      const inserted = await db
        .prepare(
          `INSERT OR IGNORE INTO rss_articles
             (id, feed_id, title, description, url, guid, published_at, category, source_name, thumbnail_url, image_checked_at, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          feedId,
          article.title,
          article.description,
          article.url,
          article.guid,
          article.publishedAt,
          category,
          rowSource,
          thumbnailUrl,
          imageCheckedAt,
          fetchedAt,
        )
        .run()
      // The insert is the authority on what is new: an IGNORE that a unique link
      // or guid already satisfied reports zero changes and is not counted.
      const changes = Number(inserted?.meta?.changes ?? 0)
      if (changes === 0) continue
      savedCount += changes
      const row: StoredRow = {
        id,
        url: article.url,
        guid: article.guid,
        thumbnail_url: thumbnailUrl,
        image_checked_at: imageCheckedAt,
        source_name: rowSource,
      }
      byUrl.set(row.url, row)
      if (row.guid) byGuid.set(row.guid, row)
      shownTitles.push(words)
    }

    // Copies stored before the guard: keep the freshest row of each story and
    // drop the rest, so the page stops showing the same clip twice.
    const kept: Set<string>[] = []
    for (const row of [...recent].sort((a, b) => b.published_at - a.published_at)) {
      const words = titleWords(row.title)
      if (kept.some((other) => sameStory(words, other))) {
        await db.prepare('DELETE FROM rss_articles WHERE id = ?').bind(row.id).run()
      } else {
        kept.push(words)
      }
    }

    // Backfill older rows only after new headlines had their chance.
    for (const item of backfill) {
      if (lookups >= MAX_OG_IMAGE_LOOKUPS) break
      lookups += 1
      const thumbnailUrl = await fetchOgImage(item.url)
      await db
        .prepare('UPDATE rss_articles SET thumbnail_url = ?, image_checked_at = ? WHERE id = ?')
        .bind(thumbnailUrl, fetchedAt, item.id)
        .run()
    }

    await recordFeedStatus(db, feedId, true, { skippedForDate, offered: itemCount, newArticles: savedCount })
    return { success: true, articleCount: savedCount, skippedForDate, itemsOffered: itemCount, filtered: dropped.length }
  } catch (error) {
    console.error('RSS feed fetch error:', error)
    // A network or storage failure says nothing about the payload, so the last
    // known coverage is kept rather than reported as zero.
    await recordFeedStatus(db, feedId, false, { skippedForDate: null, offered: null, newArticles: 0 })
    return {
      success: false,
      articleCount: 0,
      skippedForDate: 0,
      itemsOffered: null,
      filtered: 0,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * What one attempt learned about a feed's coverage. `skippedForDate` and
 * `offered` are null when the attempt never read a feed (network failure, an
 * HTML error page): that says nothing about the publisher, so the stored numbers
 * are left alone instead of being reset to zero. `newArticles` is the number of
 * rows the fetch actually stored, and a non-zero count stamps `last_new_at` so a
 * feed that has stopped producing articles is visible even while it keeps
 * returning a healthy, unchanged payload.
 */
type FeedReport = {
  skippedForDate: number | null
  offered: number | null
  newArticles: number
}

async function recordFeedStatus(db: any, feedId: string, ok: boolean, report: FeedReport): Promise<void> {
  const t = nowSeconds()
  const { skippedForDate, offered, newArticles } = report
  try {
    await db
      .prepare(
        `INSERT INTO rss_feed_status
           (feed_id, last_fetched_at, last_success_at, error_count, skipped_count, offered_count, offered_prev_count, last_new_at)
         VALUES (?, ?, ?, ?, COALESCE(?, 0), COALESCE(?, 0), NULL, CASE WHEN ? > 0 THEN ? END)
         ON CONFLICT(feed_id) DO UPDATE SET
           last_fetched_at = excluded.last_fetched_at,
           last_success_at = COALESCE(excluded.last_success_at, rss_feed_status.last_success_at),
           error_count = CASE WHEN ? = 1 THEN 0 ELSE rss_feed_status.error_count + 1 END,
           skipped_count = COALESCE(?, rss_feed_status.skipped_count),
           offered_prev_count = CASE
             WHEN ? IS NULL THEN rss_feed_status.offered_prev_count
             ELSE rss_feed_status.offered_count
           END,
           offered_count = COALESCE(?, rss_feed_status.offered_count),
           last_new_at = CASE WHEN ? > 0 THEN ? ELSE rss_feed_status.last_new_at END`,
      )
      .bind(
        feedId,
        t,
        ok ? t : null,
        ok ? 0 : 1,
        skippedForDate,
        offered,
        newArticles,
        t,
        ok ? 1 : 0,
        skippedForDate,
        offered,
        offered,
        newArticles,
        t,
      )
      .run()
  } catch (error) {
    // A status write must not turn a successful fetch into a failure.
    console.error('[rss] could not record feed status', error)
  }
}

/**
 * How long a stored feed article is kept. The news page paginates every stored
 * article, and a feed's payload is capped but not its archive, so without a
 * window the table only ever grows.
 */
export const ARTICLE_RETENTION_DAYS = 90

/**
 * How many articles one feed may keep, however recent they are. A feed that
 * publishes all day would otherwise push its own rows into the thousands, and
 * every refresh reads that feed's recent history.
 */
export const ARTICLE_RETENTION_PER_FEED = 300

/**
 * Drops stored feed articles that are past the retention window, and any beyond
 * the newest N of their feed. `published_at` is the publisher's own date, which
 * is what the news page orders by, so a feed that dumps years of archive on its
 * first sync is trimmed in the same sweep it arrived in. Manual posts are
 * admin-authored and are never pruned here.
 *
 * The per-feed cap deliberately stops at the duplicate window: a refresh compares
 * its payload against this feed's last two weeks of titles, so nothing inside
 * that window is ever deleted, even when a prolific feed exceeds the cap within
 * it. Housekeeping must not fail a refresh that asked for it, so an error is
 * logged and the sweep carries on.
 */
export async function pruneOldArticles(
  db: any,
  retentionMs = ARTICLE_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  perFeed = ARTICLE_RETENTION_PER_FEED,
): Promise<number> {
  const cutoff = Math.floor((Date.now() - retentionMs) / 1000)
  // The duplicate guard reads this feed's titles back this far, so the per-feed
  // cap must leave every row inside it alone.
  const windowCutoff = nowSeconds() - DUPLICATE_WINDOW_SECONDS
  let pruned = 0
  try {
    const old = await db.prepare('DELETE FROM rss_articles WHERE published_at < ?').bind(cutoff).run()
    pruned += Number(old?.meta?.changes ?? 0)
    // Newest `perFeed` rows of each feed, ranked over the whole feed so the
    // result does not depend on the order rows happen to be read in.
    const excess = await db
      .prepare(
        `DELETE FROM rss_articles WHERE id IN (
           SELECT id FROM (
             SELECT id, published_at,
                    ROW_NUMBER() OVER (PARTITION BY feed_id ORDER BY published_at DESC) AS rank
             FROM rss_articles
           )
           WHERE rank > ? AND published_at < ?
         )`,
      )
      .bind(perFeed, windowCutoff)
      .run()
    pruned += Number(excess?.meta?.changes ?? 0)
    if (pruned > 0) console.log(`[rss] pruned ${pruned} stored articles`)
    return pruned
  } catch (error) {
    console.error('[rss] could not prune old articles', error)
    return pruned
  }
}

/**
 * Traffic-driven replacement for the cron trigger this host cannot attach.
 * Reading the news is what asks for fresher news: at most once per isolate every
 * five minutes, refresh every active feed whose last *successful* sync is older
 * than the window.
 *
 * Two guards keep repeated traffic from turning into a stampede:
 *   - the in-flight promise is shared per database inside one isolate, so a burst
 *     of requests runs one sweep, not one per request;
 *   - each feed is claimed with a conditional write before its fetch starts, so
 *     two isolates that see the same due row cannot fetch the same publisher.
 *
 * A failed attempt still moves `last_fetched_at`, and the retry floor stops the
 * sweep from hitting a broken publisher on every request while its last success
 * stays stale.
 */
const DUE_CHECK_MS = 5 * 60_000
/** A feed that is still stale is retried at most this often. */
const RETRY_FLOOR_MS = 5 * 60_000
const DUE_CHECKS = new WeakMap<D1Database, number>()
const DUE_RUNS = new WeakMap<D1Database, Promise<void>>()

export async function maybeRefreshDueFeeds(db: any, intervalMs = 20 * 60_000): Promise<void> {
  const lastCheck = DUE_CHECKS.get(db) ?? 0
  if (Date.now() - lastCheck < DUE_CHECK_MS) return
  DUE_CHECKS.set(db, Date.now())

  const running = DUE_RUNS.get(db)
  if (running) return running

  const run = refreshStaleFeeds(db, intervalMs).finally(() => {
    DUE_RUNS.delete(db)
  })

  DUE_RUNS.set(db, run)
  return run
}

async function refreshStaleFeeds(db: any, intervalMs: number): Promise<void> {
  try {
    const nowMs = Date.now()
    const successCutoff = Math.floor((nowMs - intervalMs) / 1000)
    const attemptCutoff = Math.floor((nowMs - RETRY_FLOOR_MS) / 1000)
    const rows = await db
      .prepare(
        `SELECT f.id, f.url, f.category, f.include_keywords, f.exclude_keywords
         FROM rss_feeds f
         LEFT JOIN rss_feed_status s ON s.feed_id = f.id
         WHERE f.is_active = 1
           AND COALESCE(s.last_success_at, 0) <= ?
           AND COALESCE(s.last_fetched_at, 0) <= ?`,
      )
      .bind(successCutoff, attemptCutoff)
      .all()

    type StaleRow = { id: string; url: string; category: string; include_keywords: string | null; exclude_keywords: string | null }
    for (const row of (rows.results ?? []) as StaleRow[]) {
      if (!(await claimFeed(db, row.id, attemptCutoff))) continue
      await fetchAndParseFeed(
        row.url,
        row.id,
        db,
        isRssCategory(row.category) ? row.category : 'general',
        { include: parseKeywords(row.include_keywords), exclude: parseKeywords(row.exclude_keywords) },
      )
    }

    // After the fetches, so a feed that dumps its archive is trimmed in the same
    // sweep that stored it. One range delete on an indexed column.
    await pruneOldArticles(db)
  } catch (error) {
    // A background refresh must never affect the public response that woke it.
    console.error('[rss] traffic-driven refresh failed', error)
  }
}

/**
 * Marks one feed as attempted before its fetch starts. The update only lands
 * while the last attempt is outside the retry floor, so of two isolates racing
 * for the same row exactly one gets `changes: 1` and the other skips it instead
 * of fetching the same publisher twice.
 */
async function claimFeed(db: any, feedId: string, attemptCutoff: number): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO rss_feed_status (feed_id, last_fetched_at, last_success_at, error_count)
       VALUES (?, ?, NULL, 0)
       ON CONFLICT(feed_id) DO UPDATE SET last_fetched_at = excluded.last_fetched_at
       WHERE rss_feed_status.last_fetched_at IS NULL OR rss_feed_status.last_fetched_at <= ?`,
    )
    .bind(feedId, Math.floor(Date.now() / 1000), attemptCutoff)
    .run()
  return Number(result?.meta?.changes ?? 0) === 1
}

/** Get all active RSS feeds from the database. */
export async function getActiveFeeds(db: any): Promise<RssFeedConfig[]> {
  const rows = await db
    .prepare('SELECT id, url, category, is_active, include_keywords, exclude_keywords FROM rss_feeds WHERE is_active = 1')
    .all()
  type Row = { id: string; url: string; category: RSSCategory; is_active: number; include_keywords: string | null; exclude_keywords: string | null }
  return ((rows.results ?? []) as Row[]).map((row) => ({
    id: row.id,
    url: row.url,
    category: isRssCategory(row.category) ? row.category : 'general',
    isActive: Number(row.is_active) === 1,
    includeKeywords: parseKeywords(row.include_keywords),
    excludeKeywords: parseKeywords(row.exclude_keywords),
  }))
}
