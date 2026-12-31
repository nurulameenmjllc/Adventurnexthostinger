import { Hono } from 'hono'

import { isAdminUser } from '../admin'
import { BACKUP_PREFIX, referencedImageKeys } from '../backup'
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

interface BackupTripShape {
  id?: unknown
  title?: unknown
  trail_id?: unknown
}
interface BackupTrailShape {
  id?: unknown
  name?: unknown
}

/**
 * GET /api/admin/shawkha-title-repair/backup-compare - compares the newest
 * backup file in the site's file store with the live trails and trips. Reports
 * every title that differs, by stable id, so the broader rename damage can be
 * checked against production. Admin-only; returns only ids and titles.
 */
storageStatsRoutes.get('/shawkha-title-repair/backup-compare', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only an admin can view this diagnostic.' }, 403)
  }
  const files = c.env.FILES
  if (!files) return c.json({ error: 'storage_missing', message: 'The file store is not attached.' }, 503)
  const listed = await files.list({ prefix: BACKUP_PREFIX, limit: 200 })
  const names = (listed.objects ?? [])
    .map((object) => object.key)
    .filter((key) => key.endsWith('.json'))
    .sort()
  const newestKey = names[names.length - 1]
  if (!newestKey) return c.json({ error: 'no_backups', message: 'No backup file exists in the file store.' }, 404)
  const object = await files.get(newestKey)
  if (!object) return c.json({ error: 'not_found', message: 'Could not read the newest backup file.' }, 404)
  let parsed: { createdAt?: unknown; counts?: Record<string, unknown>; tables?: { trails?: unknown; trips?: unknown } }
  try {
    parsed = JSON.parse(await object.text()) as typeof parsed
  } catch {
    return c.json({ error: 'invalid_backup', message: 'The newest backup file is not valid JSON.' }, 500)
  }

  const backupTrails = new Map<string, string>()
  for (const row of (parsed.tables?.trails ?? []) as BackupTrailShape[]) {
    if (typeof row?.id === 'string') backupTrails.set(row.id, String(row.name ?? ''))
  }
  const backupTrips = new Map<string, { title: string; trailId: string | null }>()
  for (const row of (parsed.tables?.trips ?? []) as BackupTripShape[]) {
    if (typeof row?.id === 'string') {
      backupTrips.set(row.id, {
        title: String(row.title ?? ''),
        trailId: typeof row.trail_id === 'string' ? row.trail_id : null,
      })
    }
  }

  const db = c.get('db')
  const liveTrails = (await db.prepare(`SELECT id, name FROM trails`).all<{ id: string; name: string }>()).results ?? []
  const liveTrips = (
    await db.prepare(`SELECT id, title, trail_id FROM trips`).all<{ id: string; title: string; trail_id: string | null }>()
  ).results ?? []

  const liveTrailIds = new Set<string>()
  const trailChanges: { id: string; backupName: string; liveName: string | null }[] = []
  for (const row of liveTrails) {
    liveTrailIds.add(row.id)
    const old = backupTrails.get(row.id)
    if (old !== undefined && old !== (row.name ?? '')) {
      trailChanges.push({ id: row.id, backupName: old, liveName: row.name ?? '' })
    }
  }
  const removedTrailIds = [...backupTrails.keys()].filter((id) => !liveTrailIds.has(id)).sort()

  const liveTripIds = new Set<string>()
  const tripChanges: { id: string; trailId: string | null; backupTitle: string; liveTitle: string | null }[] = []
  const shawkhaTrips: { id: string; trailId: string | null; backupTitle: string | null }[] = []
  for (const row of liveTrips) {
    liveTripIds.add(row.id)
    const old = backupTrips.get(row.id)
    if (old !== undefined && old.title !== (row.title ?? '')) {
      tripChanges.push({ id: row.id, trailId: row.trail_id ?? null, backupTitle: old.title, liveTitle: row.title ?? '' })
    }
    if (row.title === RIGHT_TITLE) {
      shawkhaTrips.push({ id: row.id, trailId: row.trail_id ?? null, backupTitle: old ? old.title : null })
    }
  }
  const removedTripIds = [...backupTrips.keys()].filter((id) => !liveTripIds.has(id)).sort()
  const newTripIds = liveTrips.map((row) => row.id).filter((id) => !backupTrips.has(id)).sort()

  return c.json({
    backupName: newestKey.split('/').pop() ?? newestKey,
    backupCreatedAt: typeof parsed.createdAt === 'number' ? new Date(parsed.createdAt).toISOString() : null,
    backupCounts: { trails: Number(parsed.counts?.trails ?? backupTrails.size), trips: Number(parsed.counts?.trips ?? backupTrips.size) },
    liveCounts: { trails: liveTrails.length, trips: liveTrips.length },
    trailChanges,
    removedTrailIds,
    tripChanges,
    removedTripIds,
    newTripIds,
    shawkhaTrips,
  })
})
