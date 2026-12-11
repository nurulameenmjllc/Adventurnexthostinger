const WIKILOC_HOST = /(^|\.)wikiloc\.com$/i

/** Wikiloc's own embed map page, as used by the copy-paste code in its share dialog. */
export const WIKILOC_EMBED_BASE = 'https://www.wikiloc.com/wikiloc/embedv2.do'

/** A trail page link from wikiloc.com (or its loc.wiki short link) only. */
export function isWikilocUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? WIKILOC_HOST.test(url.hostname) || url.hostname.toLowerCase() === 'loc.wiki'
      : false
  } catch {
    return false
  }
}

/**
 * Wikiloc trail pages end with the numeric trail id, e.g.
 * .../hatta-sign-hike-80001097734829 — and the short loc.wiki links and the
 * download pages carry it as `id=`.
 */
export function wikilocTrailId(value: string): string | null {
  const raw = value.trim()
  if (!raw) return null
  const param = raw.match(/[?&]id=(\d+)/)
  if (param) return param[1]
  const short = raw.match(/loc\.wiki\/t\/(\d+)/i)
  if (short) return short[1]
  const tail = raw.match(/-(\d{4,})\/?(?:[?#].*)?$/) ?? raw.match(/\/(\d{5,})\/?(?:[?#].*)?$/)
  return tail ? tail[1] : null
}

/**
 * The iframe the trail page shows for a shared Wikiloc recording. Elevation
 * profile on, photos off, standard map — the parameters Wikiloc's own embed
 * dialog writes into its snippet.
 */
export function wikilocEmbedUrl(value: string): string | null {
  const trailId = wikilocTrailId(value)
  return trailId ? `${WIKILOC_EMBED_BASE}?id=${trailId}&elevation=on&images=off&maptype=1` : null
}
