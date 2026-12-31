import { Hono } from 'hono'

import { isAdminUser } from '../admin'
import { referencedImageKeys } from '../backup'
import type { AppContext } from '../env'

export const storageStatsRoutes = new Hono<AppContext>()

interface OptimisationRow {
  stored_key: string
  original_key: string
  original_size_bytes: number
  optimized_size_bytes: number
  savings_bytes: number
  savings_percent: number
}

interface UnoptimizedImage {
  key: string
  sizeBytes: number
  kind: string
}

/** A readable label for the place an image key comes from. */
function kindOfKey(key: string): string {
  if (key.startsWith('trails/')) return 'Trail photo'
  if (key.startsWith('gallery/')) return 'Gallery photo'
  if (key.includes('/avatar/')) return 'Avatar'
  if (key.startsWith('trips/')) return 'Hike photo'
  if (key.startsWith('achievements/')) return 'Achievement media'
  if (key.startsWith('rambler/')) return 'Rambler photo'
  return 'Other'
}

/**
 * Lists the bucket once per 1000 objects and keeps only the sizes of keys we
 * care about. The bucket can be large, so the page count is bounded.
 */
async function bucketSizes(files: R2Bucket, wanted: Set<string>): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  let cursor: string | undefined
  for (let page = 0; page < 50; page += 1) {
    const listed = await files.list({ limit: 1000, cursor })
    for (const object of listed.objects ?? []) {
      if (wanted.has(object.key)) sizes.set(object.key, Number(object.size ?? 0))
    }
    if (!listed.truncated || !listed.cursor) break
    cursor = listed.cursor
  }
  return sizes
}

/**
 * GET /api/admin/storage-stats - automatic image optimisation totals and the
 * largest images that have not been optimised yet. Admin-only.
 */
storageStatsRoutes.get('/storage-stats', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only an admin can view storage statistics.' }, 403)
  }
  const db = c.get('db')

  let keys: string[] = []
  try {
    keys = await referencedImageKeys(db)
  } catch (error) {
    console.error('[storage-stats] could not list referenced images', error)
  }

  let rows: OptimisationRow[] = []
  try {
    const result = await db
      .prepare(
        `SELECT stored_key, original_key, original_size_bytes, optimized_size_bytes, savings_bytes, savings_percent
         FROM image_optimisations`,
      )
      .all<OptimisationRow>()
    rows = (result.results ?? []) as OptimisationRow[]
  } catch (error) {
    console.error('[storage-stats] could not read image_optimisations', error)
  }

  // The table stores the live key in stored_key (and keeps original_key too),
  // so match on either one.
  const optimisedByKey = new Map<string, OptimisationRow>()
  for (const row of rows) {
    if (row.stored_key) optimisedByKey.set(row.stored_key, row)
    if (row.original_key) optimisedByKey.set(row.original_key, row)
  }

  const keySet = new Set(keys)
  let sizes = new Map<string, number>()
  if (c.env.FILES) {
    try {
      sizes = await bucketSizes(c.env.FILES, keySet)
    } catch (error) {
      console.error('[storage-stats] could not list stored images', error)
    }
  }

  let totalOriginalBytes = 0
  let totalOptimizedBytes = 0
  let totalSavedBytes = 0
  let awaitingOptimization = 0
  let failedJobs = 0
  const unoptimised: UnoptimizedImage[] = []

  for (const key of keys) {
    const row = optimisedByKey.get(key)
    if (row) {
      const original = Math.max(0, Number(row.original_size_bytes) || 0)
      const optimized = Math.max(0, Number(row.optimized_size_bytes) || 0)
      const saved = Math.max(0, Number(row.savings_bytes) || 0)
      totalOriginalBytes += original
      totalOptimizedBytes += optimized
      totalSavedBytes += saved
      // A job that saved nothing (or has no output) is counted as failed.
      if (optimized <= 0 || saved <= 0 || optimized >= original) failedJobs += 1
    } else {
      awaitingOptimization += 1
      const size = sizes.get(key) ?? 0
      totalOriginalBytes += size
      totalOptimizedBytes += size
      unoptimised.push({ key, sizeBytes: size, kind: kindOfKey(key) })
    }
  }

  const savingsPercent = totalOriginalBytes > 0 ? Math.round((totalSavedBytes / totalOriginalBytes) * 100) : 0

  const largeUnoptimizedImages = unoptimised
    .sort((a, b) => b.sizeBytes - a.sizeBytes)
    .slice(0, 20)

  return c.json({
    totalImages: keys.length,
    totalOriginalBytes,
    totalOptimizedBytes,
    totalSavedBytes,
    savingsPercent,
    awaitingOptimization,
    failedJobs,
    largeUnoptimizedImages,
  })
})

const WRONG_TITLE = 'Wadi Shawkha Dam to Pool and Wadi exploring Hike - RAK'
const RIGHT_TITLE = 'Wadi Shawkha Dam Hike - RAK'

/**
 * GET /api/admin/shawkha-title-repair - how many rows still carry the mistaken
 * Shawkha composite title (should be 0 after the repair ran) and how many carry
 * the restored title. Admin-only.
 */
storageStatsRoutes.get('/shawkha-title-repair', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only an admin can view this diagnostic.' }, 403)
  }
  const db = c.get('db')
  const wrongTrails = await db.prepare(`SELECT COUNT(*) AS n FROM trails WHERE name = ?`).bind(WRONG_TITLE).first<{ n: number }>()
  const wrongTrips = await db.prepare(`SELECT COUNT(*) AS n FROM trips WHERE title = ?`).bind(WRONG_TITLE).first<{ n: number }>()
  const rightTrails = await db.prepare(`SELECT COUNT(*) AS n FROM trails WHERE name = ?`).bind(RIGHT_TITLE).first<{ n: number }>()
  const rightTrips = await db.prepare(`SELECT COUNT(*) AS n FROM trips WHERE title = ?`).bind(RIGHT_TITLE).first<{ n: number }>()
  // Distinct trip titles with counts, so an admin can spot other renamed/wrong names.
  const titleRows = await db
    .prepare(`SELECT title, COUNT(*) AS n FROM trips WHERE title IS NOT NULL AND TRIM(title) <> '' GROUP BY title ORDER BY n DESC, title COLLATE NOCASE LIMIT 200`)
    .all<{ title: string; n: number }>()
  const distinctTitles = (titleRows.results ?? []).map((r) => ({ title: String(r.title), count: Number(r.n ?? 0) }))

  return c.json({
    wrongTitle: WRONG_TITLE,
    rightTitle: RIGHT_TITLE,
    wrongTrails: Number(wrongTrails?.n ?? 0),
    wrongTrips: Number(wrongTrips?.n ?? 0),
    rightTrails: Number(rightTrails?.n ?? 0),
    rightTrips: Number(rightTrips?.n ?? 0),
    distinctTitles,
  })
})
