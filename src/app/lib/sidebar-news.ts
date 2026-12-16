/**
 * What the homepage fills its news sidebar with.
 *
 * The endpoint returns the newest outdoor headlines across hiking, trekking and
 * weather, but "newest" alone lets one topic own the card: a daily forecast turns
 * four slots into four variations of tomorrow's weather, and two bulletins from
 * the same series are near-identical to a reader. The sidebar therefore keeps
 * only headlines recent enough to still be news, gives every category a slot
 * before any category gets a second one, and never shows two headlines from the
 * same series. Labels, source names and thumbnails are whatever the chosen item
 * carries; only the selection changes here.
 */

/** Headlines the card has room for. */
export const SIDEBAR_SLOTS = 4

/** Half the slots, so two categories still fit when everything else is one topic. */
export const SIDEBAR_MAX_PER_CATEGORY = 2

/**
 * A daily forecast series goes stale faster than a trail write-up, so the window
 * is short enough that the card is about this fortnight rather than this quarter.
 */
export const SIDEBAR_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

/**
 * The series a headline belongs to: the short label before its colon, which is
 * how publishers repeat a daily feature ("UAE weather tomorrow: …"). Only two to
 * six words count, so a one-word kicker ("Watch: …") or a long descriptive
 * headline is treated as unique rather than lumping unrelated stories together.
 */
export function seriesKey(title: string): string | null {
  const head = title.split(':')[0]?.trim().toLowerCase() ?? ''
  const words = head.split(/\s+/).filter(Boolean)
  if (words.length < 2 || words.length > 6) return null
  return words.join(' ')
}

/**
 * The sidebar's items, newest first: recent stories only, one per category
 * before any category repeats, and one per headline series. When nothing is
 * available the card is left short rather than padded with near-identical
 * headlines.
 */
export function curateSidebarNews<
  T extends { title: string; category: string; publishedAt: number },
>(items: readonly T[], now: number = Date.now()): T[] {
  // Feeds can deliver out of order, so the sort is part of the guarantee.
  const ordered = items
    .filter((item) => now - item.publishedAt <= SIDEBAR_MAX_AGE_MS)
    .sort((a, b) => b.publishedAt - a.publishedAt)

  const picked: T[] = []
  const usedSeries = new Set<string>()
  const perCategory = new Map<string, number>()

  const pick = (item: T) => {
    picked.push(item)
    const key = seriesKey(item.title)
    if (key !== null) usedSeries.add(key)
    perCategory.set(item.category, (perCategory.get(item.category) ?? 0) + 1)
  }
  const blocked = (item: T) => {
    const key = seriesKey(item.title)
    if (key !== null && usedSeries.has(key)) return true
    return (perCategory.get(item.category) ?? 0) >= SIDEBAR_MAX_PER_CATEGORY
  }

  // One headline per category first, newest category first, so a run of weather
  // bulletins cannot squeeze hiking out of the card entirely.
  for (const item of ordered) {
    if (picked.length >= SIDEBAR_SLOTS) return picked
    if ((perCategory.get(item.category) ?? 0) > 0) continue
    if (blocked(item)) continue
    pick(item)
  }
  // Then fill what is left, still bounded per category and per series.
  for (const item of ordered) {
    if (picked.length >= SIDEBAR_SLOTS) break
    if (picked.includes(item)) continue
    if (blocked(item)) continue
    pick(item)
  }
  return picked
}
