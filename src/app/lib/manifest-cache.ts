/**
 * Offline copy of a hike manifest. A leader clicks "Save for offline" before
 * leaving signal; the plain text is what they read on the mountain, so the cache
 * stores the rendered string rather than the API payload — it can be shown even
 * if the shape of the response ever changes.
 *
 * Every storage access is guarded: Safari private mode throws, and losing a cache
 * is never worth an error.
 */

export interface CachedManifest {
  text: string
  savedAt: number
}

const key = (tripId: string) => `adventur-next:manifest:${tripId}`

export function readCachedManifest(tripId: string): CachedManifest | null {
  try {
    const raw = window.localStorage.getItem(key(tripId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as CachedManifest
    return typeof parsed.text === 'string' && parsed.text ? { text: parsed.text, savedAt: Number(parsed.savedAt) || 0 } : null
  } catch {
    return null
  }
}

export function writeCachedManifest(tripId: string, text: string): CachedManifest | null {
  const entry = { text, savedAt: Date.now() }
  try {
    window.localStorage.setItem(key(tripId), JSON.stringify(entry))
    return entry
  } catch {
    return null
  }
}
