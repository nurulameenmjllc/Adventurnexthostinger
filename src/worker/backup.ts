import { Hono, type Context } from 'hono'

import { masterGuard } from './admin'
import { recordAudit } from './audit'
import type { AppContext, Env } from './env'
import { describeError, reportError } from './monitoring'

/**
 * Records backup. Production is the community's only copy of its trails, hikes,
 * logbook and settings, so the whole database can be exported in one action and
 * written to the site's file storage as a dated JSON file, then restored from
 * that same file. See docs/backup-restore.md for the procedure.
 *
 * Every table the schema creates is here, not only the core ones: a restore that
 * skips a table loses whatever it held, and a table nobody thought to list is
 * the one that turns out to matter. `src/worker/backup.test.ts` compares this
 * list with the live schema, so a new table cannot be added without joining it.
 *
 * Order matters on restore: a table comes before the rows that hang off it,
 * because each table is emptied and rewritten in this order. `log_totals` stays
 * after `logs`, so the logbook triggers settle before its totals are replaced.
 */

export const BACKUP_TABLES = [
  'site_settings',
  'community_meta',
  'hikers',
  'trails',
  'trail_reports',
  'trail_report_confirmations',
  'trips',
  'hikes',
  'urban_hikes',
  'social_events',
  'ascent_claims',
  'rsvps',
  'hike_attendance',
  'hike_closings',
  'hike_leader_access',
  'trip_equipment_checks',
  'trip_briefing',
  'trip_operations',
  'trip_reports',
  'trip_attendance_status',
  'trip_attendance_changes',
  'trip_checkin_codes',
  'trip_incidents',
  'trip_notes',
  'trip_carpool_settings',
  'driver_carpool_prefs',
  'trip_ride_offers',
  'trip_ride_stops',
  'trip_ride_requests',
  'trip_ride_events',
  'trip_ride_departure_reminders',
  'trip_ride_flags',
  'hall_categories',
  'hall_milestones',
  'hall_recognitions',
  'hall_nominations',
  'hall_events',
  'trip_environment',
  'env_contributions',
  'env_campaigns',
  'env_campaign_joins',
  'env_articles',
  'notifications',
  'push_subscriptions',
  'heat_alerts',
  'waiver_acceptances',
  'junior_consents',
  'junior_approval_tokens',
  'junior_alternative_supervision',
  'junior_alternative_consents',
  'junior_alternative_tokens',
  'whatsapp_consent_events',
  'logs',
  'hike_reviews',
  'gallery_photos',
  'trip_photos',
  'trip_photo_tags',
  'hidden_gallery_photos',
  'achievements',
  'achievement_media',
  'achievement_reactions',
  'achievement_comments',
  'achievement_bookmarks',
  'export_tokens',
  'image_optimisations',
  'digest_state',
  'safety_alerts',
  'roster_summaries',
  'safety_nudges',
  'audit_log',
  'log_totals',
  'rss_feeds',
  'rss_filtered',
  'rss_articles',
  'rss_feed_status',
  'manual_news',
  'social_posts',
  'social_sync',
  'social_profile',
  'signin_funnel_daily',
  'homepage_funnel_daily',
  'passport_shares',
  'passport_achievements',
  'passport_rules',
  'passport_badge_prefs',
  'passport_badge_celebrations',
  'achievement_comment_likes',
  'story_mentions',
  'story_reports',
  'story_moderation_log',
  'story_member_prefs',
  'story_post_restrictions',
  'photo_contests',
  'photo_contest_entries',
  'photo_contest_votes',
  'rambler_editions',
  'rambler_finishers',
  'rambler_organisers',
  'rambler_announcements',
  'rambler_photos',
  'moments',
] as const

export type BackupTable = (typeof BACKUP_TABLES)[number]

export interface BackupFile {
  format: 'adventur-next-backup'
  version: 1
  createdAt: number
  counts: Partial<Record<BackupTable, number>>
  tables: Partial<Record<BackupTable, Record<string, unknown>[]>>
}

const PREFIX = 'backups/'
/** D1 caps how much one query returns, so tables are read in pages. */
const PAGE = 400
/**
 * D1 allows 50 queries per Worker invocation on the free plan, and counts one
 * `db.batch()` as a single query. A restore writes rows in batches of this size
 * so a whole database still fits inside that budget.
 */
const RESTORE_CHUNK = 200
/** Enough history to survive noticing a bad restore weeks later. */
const KEEP = 30

/**
 * Where the last successful run is recorded. Without it, a cron trigger that
 * never fires looks exactly like a healthy site: no backup, no error, nothing to
 * notice. It lives in site_settings, which is itself dumped, so a restore brings
 * back the record from that file — an older file without one restores to `stale`,
 * which is true: nothing has run since.
 */
export const LAST_BACKUP_KEY = 'backup.last_success'
/** Two daily runs missed. One late run is not an outage; two days without one
 *  means the trigger is not firing. */
const STALE_AFTER_HOURS = 48

export type BackupSource = 'cron' | 'manual' | 'catch-up'

export interface BackupStatus {
  /** When the newest successful run finished, in epoch ms; null if none ever did. */
  at: number | null
  ageHours: number | null
  /** Nothing ran inside BACKUP_STALE_HOURS: treat the trigger as broken. */
  stale: boolean
  source: BackupSource | null
}

async function markBackupSuccess(db: D1Database, at: number, source: BackupSource): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(LAST_BACKUP_KEY, source, at)
    .run()
}

/** What the health check reports: how stale the newest successful run is. */
export async function backupStatus(db: D1Database, nowMs = Date.now()): Promise<BackupStatus> {
  const row = await db
    .prepare(`SELECT value, updated_at FROM site_settings WHERE key = ?`)
    .bind(LAST_BACKUP_KEY)
    .first<{ value: string; updated_at: number }>()
  const at = Number(row?.updated_at)
  if (!Number.isFinite(at)) return { at: null, ageHours: null, stale: true, source: null }
  const ageHours = Math.round(((nowMs - at) / 3_600_000) * 10) / 10
  const source: BackupSource = row?.value === 'cron' || row?.value === 'catch-up' ? row.value : 'manual'
  return {
    at,
    ageHours,
    stale: ageHours >= STALE_AFTER_HOURS,
    source,
  }
}

/**
 * Image bytes live here, one copy per object, inside the same `backups/` prefix
 * that travels with a downloaded backup. A restore reads them back into the
 * bucket's own keys, which is what stops a restore into an empty bucket from
 * leaving every photo and avatar broken.
 */
export const MEDIA_PREFIX = `${PREFIX}media/`
/** Every backup object starts with this, so a listing never mistakes a copy for a backup. */
export const BACKUP_PREFIX = `${PREFIX}backup-`
/** R2 lists at most 1000 objects per call; stop rather than walk an enormous bucket. */
const LIST_PAGE = 1000
const LIST_PAGES = 50
/** New images copied per export. A gallery larger than this converges over several runs. */
export const IMAGE_COPY_BUDGET = 200

export function backupFileName(at = new Date()): string {
  return `backup-${at.toISOString().replace(/[:.]/g, '-')}.json`
}

/** Only the names this endpoint writes are accepted back. */
export const isBackupName = (name: string) => /^backup-[0-9TZ-]+\.json$/.test(name)

export async function dumpAll(db: D1Database): Promise<BackupFile> {
  const tables = Object.fromEntries(BACKUP_TABLES.map((table) => [table, [] as Record<string, unknown>[]])) as unknown as Record<
    BackupTable,
    Record<string, unknown>[]
  >
  // One batch per page of every table, because a batch counts as one query: 42
  // tables read one at a time would use most of the 50 queries an invocation
  // gets, and a second page would go over. Each page is read again only when it
  // came back full, so a small database costs one batch.
  let pending: BackupTable[] = [...BACKUP_TABLES]
  for (let offset = 0; pending.length > 0; offset += PAGE) {
    const results = (await db.batch(
      pending.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid LIMIT ? OFFSET ?`).bind(PAGE, offset)),
    )) as unknown as { results?: Record<string, unknown>[] }[]
    const next: BackupTable[] = []
    pending.forEach((table, index) => {
      const rows = results[index]?.results ?? []
      tables[table].push(...rows)
      if (rows.length === PAGE) next.push(table)
    })
    pending = next
  }
  const counts = Object.fromEntries(BACKUP_TABLES.map((table) => [table, tables[table].length])) as Partial<
    Record<BackupTable, number>
  >
  return { format: 'adventur-next-backup', version: 1, createdAt: Date.now(), counts, tables }
}

/** The settings that hold an uploaded image, saved as JSON with its object key. */
export const BRAND_IMAGE_SETTINGS = new Set([
  'brand_logo',
  'brand_hero',
  'brand_logo_mobile',
  'brand_favicon',
  'brand_logo_login',
  'brand_logo_previous',
  'brand_logo_mobile_previous',
  'brand_favicon_previous',
  'brand_logo_login_previous',
])

/** The object key inside a brand image setting; null when nothing is saved. */
export function storedImageKey(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const parsed = JSON.parse(value) as { key?: unknown }
    return typeof parsed?.key === 'string' && parsed.key.trim() ? parsed.key : null
  } catch {
    return null
  }
}

/**
 * A registration upload key, as stored in a hiker's custom_fields bag
 * ('<sub>/custom_<field>/<file>'). These are file references, not image
 * columns, so a backup that only looks at image columns would leave these
 * uploads behind on a move.
 */
export function customFileKey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const key = value.trim()
  return /^[^/\s]+\/custom_[a-z0-9_]+\/[a-z0-9._-]+$/i.test(key) ? key : null
}

/** Every registration upload key inside one stored custom_fields JSON value. */
export function customFileKeysInValue(value: unknown): string[] {
  if (typeof value !== 'string' || !value.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return []
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const keys: string[] = []
  for (const entry of Object.values(parsed as Record<string, unknown>)) {
    const single = customFileKey(entry)
    if (single) keys.push(single)
    else if (Array.isArray(entry)) {
      for (const item of entry) {
        const key = customFileKey(item)
        if (key) keys.push(key)
      }
    }
  }
  return keys
}

/**
 * Every record that points at a stored file: avatars, trail photos, gallery and
 * trip photos, achievement media, and the uploaded logo and homepage hero. A
 * backup's rows carry these keys, and taking a backup copies the bytes into
 * `backups/media/` so the files travel with the records.
 */
export async function referencedImageKeys(db: D1Database): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT avatar_key AS key FROM hikers WHERE avatar_key IS NOT NULL AND avatar_key <> ''
       UNION SELECT photo_key FROM trails WHERE photo_key IS NOT NULL AND photo_key <> ''
       UNION SELECT object_key FROM gallery_photos WHERE object_key <> ''
       UNION SELECT object_key FROM trip_photos WHERE object_key <> ''
       UNION SELECT object_key FROM achievement_media WHERE object_key IS NOT NULL AND object_key <> ''
       UNION SELECT object_key FROM rambler_photos WHERE object_key <> ''
       UNION SELECT cover_key FROM moments WHERE cover_key IS NOT NULL AND cover_key <> ''
       UNION SELECT json_each.value AS key FROM moments, json_each(moments.photo_keys) WHERE json_each.value IS NOT NULL AND json_each.value <> ''`,
    )
    .all<{ key: string }>()
  const keys = new Set((rows.results ?? []).map((row) => row.key).filter((key) => Boolean(key)))
  // The logo and hero are rows in site_settings, not columns of their own.
  const brand = await db
    .prepare(`SELECT value FROM site_settings WHERE key IN ('brand_logo', 'brand_hero', 'brand_logo_mobile', 'brand_favicon', 'brand_logo_login', 'brand_logo_previous', 'brand_logo_mobile_previous', 'brand_favicon_previous', 'brand_logo_login_previous')`)
    .all<{ value: string | null }>()
  for (const row of brand.results ?? []) {
    const key = storedImageKey(row.value)
    if (key) keys.add(key)
    // A staged (unpublished) logo is not live yet, but it is still the master
    // admin's work in progress, so its bytes travel with the backup too.
    try {
      const parsed = JSON.parse(row.value ?? '') as { stagedKey?: unknown }
      if (typeof parsed?.stagedKey === 'string' && parsed.stagedKey) keys.add(parsed.stagedKey)
    } catch {
      // No staged file recorded in this row.
    }
  }
  // Registration uploads live inside the custom_fields JSON, not a column of
  // their own, so they are read out of the bag here. A database (or test stub)
  // without that read still gets every image key above.
  try {
    const custom = await db
      .prepare(`SELECT custom_fields FROM hikers WHERE custom_fields IS NOT NULL AND custom_fields <> ''`)
      .all<{ custom_fields: string | null }>()
    for (const row of custom.results ?? []) {
      for (const key of customFileKeysInValue(row.custom_fields)) keys.add(key)
    }
  } catch {
    // No readable custom_fields: the image keys above are still complete.
  }
  return [...keys]
}

/**
 * One listing of the bucket answers both questions that matter: which keys still
 * have their object, and which have a copy in the backup prefix. That is a
 * subrequest per 1000 objects instead of a HEAD per image, so it can be exact
 * rather than a sample, and a large gallery cannot exhaust the budget of a
 * single request.
 */
export interface ImagePlan {
  /** Keys the records point at. */
  referenced: number
  /** How many of those objects the bucket holds right now. */
  present: number
  /** Missing now but held in the backup's own copy, so a restore puts them back. */
  recoverable: number
  /** Missing with no copy anywhere: nothing can bring these bytes back. */
  missing: number
  missingKeys: string[]
  /** False when the bucket was too large to index in one request. */
  complete: boolean
}

/**
 * What a listing says about one object: enough to spot a changed file without
 * reading its bytes. A file that was uploaded again has a new time, and usually
 * a new size too.
 */
interface IndexedObject {
  size: number
  /** Epoch ms, or 0 when the store does not report one. */
  uploaded: number
}

interface BucketIndex {
  /** Image objects under the bucket's own keys. */
  live: Map<string, IndexedObject>
  /** Image copies inside the backup prefix. */
  saved: Map<string, IndexedObject>
  complete: boolean
}

function indexEntry(object: { size?: number; uploaded?: Date }): IndexedObject {
  return { size: Number(object.size ?? -1), uploaded: object.uploaded ? object.uploaded.getTime() : 0 }
}

/** True when the live object is not the same file the copy holds. */
function changedSince(live: IndexedObject, copy: IndexedObject): boolean {
  return live.size !== copy.size || live.uploaded > copy.uploaded
}

async function bucketIndex(files: R2Bucket): Promise<BucketIndex> {
  const live = new Map<string, IndexedObject>()
  const saved = new Map<string, IndexedObject>()
  let cursor: string | undefined
  for (let page = 0; page < LIST_PAGES; page += 1) {
    const listed = await files.list({ limit: LIST_PAGE, cursor })
    for (const object of listed.objects) {
      if (object.key.startsWith(MEDIA_PREFIX)) saved.set(object.key.slice(MEDIA_PREFIX.length), indexEntry(object))
      else if (!object.key.startsWith(PREFIX)) live.set(object.key, indexEntry(object))
    }
    if (!listed.truncated) return { live, saved, complete: true }
    cursor = listed.cursor
  }
  return { live, saved, complete: false }
}

function planFrom(index: BucketIndex, keys: string[]): ImagePlan {
  const absent = keys.filter((key) => !index.live.has(key))
  const missing = absent.filter((key) => !index.saved.has(key))
  return {
    referenced: keys.length,
    present: keys.length - absent.length,
    recoverable: absent.length - missing.length,
    missing: missing.length,
    missingKeys: missing.slice(0, 20),
    complete: index.complete,
  }
}

export async function planImages(files: R2Bucket, keys: string[]): Promise<ImagePlan> {
  return planFrom(await bucketIndex(files), keys)
}

export interface ImageSave extends ImagePlan {
  /** Copies that were already in the backup prefix before this run. */
  saved: number
  /** Copies written by this run. */
  copied: number
  /**
   * Of `copied`, the ones that replaced an older version of the same file.
   * A logo or hero keeps its key, so its bytes can change under a fixed name.
   */
  refreshed: number
  /** Referenced keys with no copy yet because the run's budget ran out. */
  pending: number
}

/**
 * Copies the bytes of every referenced image into the backup prefix. A copy is
 * kept while the live file is the same one, and refreshed when the live file
 * has changed (a replaced logo or hero, or a photo uploaded again under the same
 * key); otherwise a move would carry the old image. Images are read one at a
 * time: a gallery is larger than a Worker's memory, so nothing holds more than
 * a single photo.
 */
export async function saveImages(files: R2Bucket, keys: string[]): Promise<ImageSave> {
  const index = await bucketIndex(files)
  const plan = planFrom(index, keys)
  let copied = 0
  let refreshed = 0
  let pending = 0
  for (const key of keys) {
    const copy = index.saved.get(key)
    const listed = index.live.get(key)
    // Both are in the listing: skip without reading either file.
    if (copy && listed && !changedSince(listed, copy)) continue
    const object = await files.get(key)
    if (!object) continue
    // The listing was incomplete or absent: check the object itself.
    if (copy && !changedSince(indexEntry(object), copy)) continue
    if (copied >= IMAGE_COPY_BUDGET) {
      pending += 1
      continue
    }
    await files.put(`${MEDIA_PREFIX}${key}`, await object.arrayBuffer(), {
      httpMetadata: object.httpMetadata,
    })
    copied += 1
    if (copy) refreshed += 1
  }
  return { ...plan, saved: keys.filter((key) => index.saved.has(key)).length, copied, refreshed, pending }
}

export interface ImageRecovery extends ImagePlan {
  /** Objects this restore rewrote from the backup's own copy. */
  restored: number
}

/**
 * Puts back any referenced image the bucket no longer has, from the copy taken
 * with a backup. Runs before the records are replaced, so a bucket that cannot
 * be healed fails the restore without touching a single row.
 */
export async function restoreImages(files: R2Bucket, keys: string[]): Promise<ImageRecovery> {
  const index = await bucketIndex(files)
  const plan = planFrom(index, keys)
  const recoverable = keys.filter((key) => !index.live.has(key) && index.saved.has(key))
  let restored = 0
  const failed: string[] = []
  for (const key of recoverable) {
    const copy = await files.get(`${MEDIA_PREFIX}${key}`)
    if (!copy) {
      failed.push(key)
      continue
    }
    await files.put(key, await copy.arrayBuffer(), { httpMetadata: copy.httpMetadata })
    restored += 1
  }
  return {
    ...plan,
    present: plan.present + restored,
    recoverable: plan.recoverable - restored - failed.length,
    missing: plan.missing + failed.length,
    missingKeys: [...plan.missingKeys, ...failed].slice(0, 20),
    restored,
  }
}

/** Keys the backup file's own rows point at, so a restore knows what the records expect. */
export function keysInBackup(backup: BackupFile): string[] {
  const keys = new Set<string>()
  const add = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) keys.add(value)
  }
  for (const row of backup.tables.hikers ?? []) {
    add(row.avatar_key)
    for (const key of customFileKeysInValue(row.custom_fields)) keys.add(key)
  }
  for (const row of backup.tables.trails ?? []) add(row.photo_key)
  for (const row of backup.tables.gallery_photos ?? []) add(row.object_key)
  for (const row of backup.tables.trip_photos ?? []) add(row.object_key)
  for (const row of backup.tables.achievement_media ?? []) add(row.object_key)
  for (const row of backup.tables.rambler_photos ?? []) add(row.object_key)
  for (const row of backup.tables.moments ?? []) {
    add(row.cover_key)
    if (typeof row.photo_keys === 'string') {
      try {
        const parsed = JSON.parse(row.photo_keys) as unknown
        if (Array.isArray(parsed)) for (const key of parsed) add(key)
      } catch {
        // Ignore a malformed row: the record itself still restores.
      }
    }
  }
  for (const row of backup.tables.site_settings ?? []) {
    if (typeof row.key === 'string' && BRAND_IMAGE_SETTINGS.has(row.key)) add(storedImageKey(row.value))
  }
  return [...keys]
}

export async function tableCounts(
  db: D1Database,
  tables: readonly BackupTable[] = BACKUP_TABLES,
): Promise<Partial<Record<BackupTable, number>>> {
  const counts: Partial<Record<BackupTable, number>> = {}
  if (!tables.length) return counts
  // One batch is one query, so verifying a restore does not spend 42 of them.
  const results = (await db.batch(
    tables.map((table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`)),
  )) as unknown as { results?: { n?: number }[] }[]
  tables.forEach((table, index) => {
    counts[table] = Number(results[index]?.results?.[0]?.n ?? 0)
  })
  return counts
}

/**
 * Two numbers, not four: trail ascents are by definition the logs that do join a
 * trail, so `logs - unlinked` is the ascent total. A log is unlinked when it has
 * no trail id or points at one the library does not have.
 */
export interface Reconciliation {
  logs: number
  unlinked: number
}

export async function reconciliation(db: D1Database): Promise<Reconciliation> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS logs,
              SUM(CASE WHEN l.trail_id IS NULL OR t.id IS NULL THEN 1 ELSE 0 END) AS unlinked
         FROM logs l LEFT JOIN trails t ON t.id = l.trail_id`,
    )
    .first<{ logs: number; unlinked: number | null }>()
  return { logs: Number(row?.logs ?? 0), unlinked: Number(row?.unlinked ?? 0) }
}

export interface RestorePreview {
  name: string
  images: ImagePlan
  reconciliation: Reconciliation
}

export async function buildRestorePreview(name: string, db: D1Database, files: R2Bucket, keys: string[]): Promise<RestorePreview> {
  return {
    name,
    images: await planImages(files, keys),
    reconciliation: await reconciliation(db),
  }
}

/** One row as an INSERT, built from the columns the backup itself carries.
 *  When the caller knows the table's columns, unknown columns are left out:
 *  a backup from a newer site may carry a column this copy has not added
 *  yet, and that must not stop the whole restore. An empty set means the
 *  column list could not be read, so every column in the row is used. */
export function insertStatementFor(
  table: BackupTable,
  row: Record<string, unknown>,
  knownColumns?: ReadonlySet<string>,
): { sql: string; binds: (string | number | null)[] } | null {
  const columns = Object.keys(row).filter(
    (column) => !knownColumns || knownColumns.size === 0 || knownColumns.has(column),
  )
  if (!columns.length) return null
  const sql = `INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  const binds = columns.map((column) => {
    const value = row[column]
    if (value === null || value === undefined) return null
    // D1 returns flags as 0/1; a JSON file may hold true/false instead.
    if (typeof value === 'boolean') return value ? 1 : 0
    return typeof value === 'object' ? JSON.stringify(value) : (value as string | number)
  })
  return { sql, binds }
}

/**
 * The tables a file actually carries. A backup taken before a table existed has
 * no entry for it, and a restore must leave that table alone: emptying a table
 * the file cannot refill would delete the live rows a restore is meant to keep.
 */
export function tablesInBackup(backup: BackupFile): BackupTable[] {
  return BACKUP_TABLES.filter((table) => Array.isArray(backup.tables[table]))
}

export function parseBackup(text: string): BackupFile {
  const parsed = JSON.parse(text) as BackupFile
  if (parsed?.format !== 'adventur-next-backup' || !parsed.tables) {
    throw new Error('That file is not an Adventur Next backup.')
  }
  // Verification compares what was written against what the file holds, so the
  // counts are derived from the rows rather than trusted from the header, and
  // only the tables the file carries are counted.
  parsed.counts = Object.fromEntries(
    tablesInBackup(parsed).map((table) => [table, parsed.tables[table]?.length ?? 0]),
  ) as Partial<Record<BackupTable, number>>
  return parsed
}

export const backupRoutes = new Hono<AppContext>()

/** Master admin, and file storage attached. Only a restore is a mutation. */
function guard(c: Context<AppContext>): Response | null {
  const denied = masterGuard(c, c.req.method !== 'GET')
  if (denied) return denied
  if (!c.env.FILES) return c.json({ error: 'unavailable', message: 'File storage is not attached to this deployment.' }, 503)
  return null
}

backupRoutes.use('*', async (c, next) => {
  const denied = guard(c)
  if (denied) return denied
  await next()
})

export interface BackupRun {
  name: string
  key: string
  bytes: number
  counts: Partial<Record<BackupTable, number>>
  images: ImageSave
  /** Old backup files removed to keep the newest KEEP. */
  pruned: number
}

/**
 * One backup: dump every table, write the dated file, copy the images it points
 * at, then prune the oldest files. The admin button and the daily cron both call
 * this, so the two can never keep the data differently.
 */
export async function runBackup(db: D1Database, files: R2Bucket, source: BackupSource): Promise<BackupRun> {
  const backup = await dumpAll(db)
  const name = backupFileName()
  const key = `${PREFIX}${name}`
  const body = JSON.stringify(backup)
  await files.put(key, body, {
    httpMetadata: { contentType: 'application/json', contentDisposition: `attachment; filename="${name}"` },
  })

  // The photos and avatars the records point at are copied alongside, so this
  // backup is enough on its own to rebuild a working site.
  const images = await saveImages(files, await referencedImageKeys(db))

  // Keep the newest files, prune the rest: a backup nobody can list is a
  // backup nobody checks. Names sort chronologically, so the oldest go first.
  // Only backup files are pruned; the media copies are what makes them restorable.
  const listed = await files.list({ prefix: BACKUP_PREFIX, limit: 200 })
  const older = listed.objects
    .map((object) => object.key)
    .filter((object) => object !== key)
    .sort()
  const doomed = older.slice(0, Math.max(0, older.length - (KEEP - 1)))
  for (const old of doomed) await files.delete(old)

  // Recorded last, so the timestamp only moves on a run that finished. A failed
  // run leaves the previous one in place, and it ages into `stale`.
  await markBackupSuccess(db, Date.now(), source)

  return { name, key, bytes: body.length, counts: backup.counts, images, pruned: doomed.length }
}

/**
 * The daily run behind the cron trigger. Without the trigger (configured where
 * the Worker is deployed, see wrangler.jsonc) this is never called and the admin
 * button stays the manual path; if a run fails, it is reported and rethrown so
 * the failure is visible rather than a silently missing backup.
 */
export async function scheduledBackup(env: Env, waitUntil: (promise: Promise<unknown>) => void): Promise<void> {
  if (!env.DB || !env.FILES) {
    console.warn('[backup] daily backup skipped: DB or FILES is not attached')
    return
  }
  try {
    const run = await runBackup(env.DB, env.FILES, 'cron')
    console.log(
      '[backup] daily backup',
      run.name,
      `${run.bytes} bytes`,
      `${run.images.copied} images copied`,
      `${run.pruned} pruned`,
    )
  } catch (error) {
    const { message, stack } = describeError(error)
    console.error('[backup] daily backup failed', message)
    waitUntil(reportError(env, { message, stack, tags: { runtime: 'worker', task: 'backup' } }))
    throw error
  }
}

/** The interval the daily cron entry aims for; a catch-up stands in for one missed day. */
const BACKUP_DAY_MS = 24 * 60 * 60 * 1000
/** How often one isolate may offer the due check, like the RSS sweep's floor. */
const CATCHUP_CHECK_MS = 60 * 60 * 1000
/** One claim row per UTC day, so a burst of requests cannot start two dumps. */
const CATCHUP_CLAIM_PREFIX = 'backup.catch-up'
const CATCHUP_CHECKS = new WeakMap<D1Database, number>()
const CATCHUP_RUNS = new WeakMap<D1Database, Promise<void>>()

/**
 * The daily backup a missed cron entry would otherwise skip in silence.
 *
 * The trigger cannot be relied on here, so every request offers this check: it is
 * throttled per isolate, and it only runs when the newest successful backup is
 * more than a day old. A day's claim row keeps two isolates from dumping at once,
 * and it is removed after the attempt so a failed run is retried by a later
 * request rather than waiting for a trigger that never fires.
 */
export async function maybeRunDueBackup(env: Env, waitUntil: (promise: Promise<unknown>) => void): Promise<void> {
  const db = env.DB
  if (!db || !env.FILES) return
  const t = Date.now()
  if (t - (CATCHUP_CHECKS.get(db) ?? 0) < CATCHUP_CHECK_MS) return
  CATCHUP_CHECKS.set(db, t)
  const running = CATCHUP_RUNS.get(db)
  if (running) return running
  const run = catchUpOverdueBackup(env, waitUntil).finally(() => CATCHUP_RUNS.delete(db))
  CATCHUP_RUNS.set(db, run)
  return run
}

async function catchUpOverdueBackup(env: Env, waitUntil: (promise: Promise<unknown>) => void): Promise<void> {
  const db = env.DB
  const files = env.FILES
  if (!db || !files) return
  try {
    const status = await backupStatus(db)
    if (status.at !== null && Date.now() - status.at < BACKUP_DAY_MS) return
    const claimKey = `${CATCHUP_CLAIM_PREFIX}.${new Date().toISOString().slice(0, 10)}`
    const claim = await db
      .prepare(`INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (?, 'running', ?)`)
      .bind(claimKey, Date.now())
      .run()
    if (Number(claim.meta.changes ?? 0) === 0) return
    try {
      const run = await runBackup(db, files, 'catch-up')
      console.log(
        '[backup] catch-up backup',
        run.name,
        `${run.bytes} bytes`,
        `${run.images.copied} images copied`,
        `${run.pruned} pruned`,
      )
    } finally {
      // The claim is housekeeping, not a setting: it never travels in a dump.
      await db.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(claimKey).run()
    }
  } catch (error) {
    // Housekeeping must never fail the request that carried it.
    const { message, stack } = describeError(error)
    console.error('[backup] catch-up backup failed', message)
    try {
      waitUntil(reportError(env, { message, stack, tags: { runtime: 'worker', task: 'backup' } }))
    } catch (reportFailure) {
      console.error('[backup] could not report the catch-up failure', reportFailure)
    }
  }
}

/** One click: dump every table and keep the file in the site's bucket. */
backupRoutes.post('/backups', async (c) => {
  const result = await runBackup(c.get('db'), c.env.FILES!, 'manual')
  c.header('Cache-Control', 'private, no-store')
  return c.json({ ok: true, ...result })
})

backupRoutes.get('/backups', async (c) => {
  const listed = await c.env.FILES!.list({ prefix: BACKUP_PREFIX, limit: 200 })
  // Read the last successful backup source from site_settings, if DB is available.
  let source: string | null = 'manual'
  try {
    const db = c.env.DB
    if (!db) throw new Error('no_db')
    const sourceRow = await db
      .prepare(`SELECT value FROM site_settings WHERE key = ?`)
      .bind(LAST_BACKUP_KEY)
      .first<{ value: string }>()
    source = sourceRow?.value ?? 'manual'
  } catch (_) {
    /* DB not available or key missing — fall back to manual */
  }
  c.header('Cache-Control', 'private, no-store')
  return c.json({
    items: listed.objects
      .map((object) => ({
        name: object.key.slice(PREFIX.length),
        size: object.size,
        uploaded: object.uploaded.getTime(),
        source,
      }))
      .sort((a, b) => (b.uploaded ?? 0) - (a.uploaded ?? 0)),
  })
})

/**
 * Dry run: read the backup so a bad file is rejected here rather than halfway
 * through a restore, and report whether its image keys still exist and how many
 * live logs are unlinked, without touching the records.
 */
backupRoutes.get('/backups/:name/dry-run', async (c) => {
  const name = c.req.param('name')
  if (!isBackupName(name)) return c.json({ error: 'Not found.' }, 404)
  const object = await c.env.FILES!.get(`${PREFIX}${name}`)
  if (!object) return c.json({ error: 'Not found' }, 404)
  let backup: BackupFile
  try {
    backup = parseBackup(await object.text())
  } catch (error) {
    return c.json({ error: 'invalid_backup', message: error instanceof Error ? error.message : 'Could not read that backup.' }, 400)
  }
  const preview = await buildRestorePreview(name, c.get('db'), c.env.FILES!, keysInBackup(backup))
  c.header('Cache-Control', 'private, no-store')
  return c.json({ ok: true, dryRun: true, preview })
})

/** Download a backup so a copy also lives outside the platform. */
backupRoutes.get('/backups/:name', async (c) => {
  const name = c.req.param('name')
  if (!isBackupName(name)) return c.json({ error: 'Not found.' }, 404)
  const object = await c.env.FILES!.get(`${PREFIX}${name}`)
  if (!object) return c.json({ error: 'Not found.' }, 404)
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store',
    },
  })
})

export interface RestoreResult {
  restored: Partial<Record<BackupTable, number>>
  safetyCopy: string | null
  verification: {
    countsMatch: boolean
    currentCounts: Partial<Record<BackupTable, number>>
    backupCounts: Partial<Record<BackupTable, number>>
    images: ImageRecovery
    reconciliation: Reconciliation
  }
}

/** Thrown when referenced images have no bytes anywhere and the caller did not allow broken images. Nothing has been replaced yet. */
export class RestoreImagesMissingError extends Error {
  readonly images: ImageRecovery
  constructor(images: ImageRecovery) {
    super(`${images.missing} of ${images.referenced} images have no bytes in the bucket or in the backup.`)
    this.name = 'RestoreImagesMissingError'
    this.images = images
  }
}

export interface RestoreOptions {
  allowBrokenImages?: boolean
  /** Write a pre-restore snapshot first (the web route does; a fresh move does not need one). */
  safetyCopy?: boolean
  actor?: { sub?: string | null; email?: string | null } | null
  /** Audit target. The web route names the file; the move tool names itself. */
  targetId?: string
  /** Extra audit details, merged with the standard fields. */
  details?: Record<string, unknown>
}

/**
 * The one restore path, used by the web route and by the headless Node move
 * tool (src/server/restore.ts), so a move restores data exactly as the site
 * itself would. Images are healed first; when referenced bytes are missing
 * and broken images are not allowed, this throws RestoreImagesMissingError
 * before any table is touched. Only tables the file carries are replaced.
 */
export async function restoreBackup(db: D1Database, files: R2Bucket, backup: BackupFile, options: RestoreOptions = {}): Promise<RestoreResult> {
  const images = await restoreImages(files, keysInBackup(backup))
  if (images.complete && images.missing > 0 && !options.allowBrokenImages) {
    throw new RestoreImagesMissingError(images)
  }

  let safetyName: string | null = null
  if (options.safetyCopy) {
    safetyName = backupFileName()
    await files.put(`${PREFIX}${safetyName}`, JSON.stringify(await dumpAll(db)), {
      httpMetadata: { contentType: 'application/json', contentDisposition: `attachment; filename="${safetyName}"` },
    })
  }

  const tables = tablesInBackup(backup)
  const restored: Partial<Record<BackupTable, number>> = {}
  if (tables.length) await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table}`)))
  for (const table of tables) {
    const rows = backup.tables[table] ?? []
    // Read the table's real columns once, so columns this copy does not have
    // yet are skipped instead of failing the restore (see insertStatementFor).
    // A database that cannot answer keeps the old behaviour: use all columns.
    let knownColumns: ReadonlySet<string> | undefined
    try {
      const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()
      const names = (info.results ?? []).map((column) => column.name).filter(Boolean)
      if (names.length) knownColumns = new Set(names)
    } catch {
      knownColumns = undefined
    }
    const statements = rows
      .map((row) => insertStatementFor(table, row, knownColumns))
      .filter((statement): statement is { sql: string; binds: (string | number | null)[] } => statement !== null)
    for (let index = 0; index < statements.length; index += RESTORE_CHUNK) {
      const chunk = statements.slice(index, index + RESTORE_CHUNK)
      await db.batch(chunk.map((statement) => db.prepare(statement.sql).bind(...statement.binds)))
    }
    restored[table] = statements.length
  }

  const currentCounts = await tableCounts(db, tables)
  const countsMatch = tables.every((table) => currentCounts[table] === backup.counts[table])
  const reconciliationState = await reconciliation(db)
  await recordAudit(db, {
    actor: options.actor ?? null,
    action: 'backup.restore',
    targetType: 'backup',
    targetId: options.targetId ?? 'restore',
    targetLabel: options.targetId ?? 'restore',
    details: { safetyCopy: safetyName, allowBrokenImages: Boolean(options.allowBrokenImages), countsMatch, ...(options.details ?? {}) },
  })
  return {
    restored,
    safetyCopy: safetyName,
    verification: { countsMatch, currentCounts, backupCounts: backup.counts, images, reconciliation: reconciliationState },
  }
}

/**
 * Restore replaces the live records with the contents of one backup. It is
 * deliberately awkward: the body must name the file and say REPLACE, and a fresh
 * snapshot is written first, so a restore chosen by mistake can itself be undone.
 */
backupRoutes.post('/backups/:name/restore', async (c) => {
  const name = c.req.param('name')
  if (!isBackupName(name)) return c.json({ error: 'Not found.' }, 404)

  const db = c.get('db')
  const files = c.env.FILES!
  const body = (await c.req.json().catch(() => ({}))) as { confirm?: string; allowBrokenImages?: boolean }
  if (body.confirm !== 'REPLACE') {
    return c.json({ error: 'confirmation_required', message: 'Send confirm: "REPLACE" to overwrite the live records.' }, 400)
  }

  const object = await files.get(`${PREFIX}${name}`)
  if (!object) return c.json({ error: 'Not found' }, 404)
  let backup: BackupFile
  try {
    backup = parseBackup(await object.text())
  } catch (error) {
    return c.json({ error: 'invalid_backup', message: error instanceof Error ? error.message : 'Could not read that backup.' }, 400)
  }

  let result: RestoreResult
  try {
    result = await restoreBackup(db, files, backup, {
      allowBrokenImages: Boolean(body.allowBrokenImages),
      safetyCopy: true,
      actor: c.get('user') as unknown as { sub?: string | null; email?: string | null } | null,
      targetId: name,
    })
  } catch (error) {
    if (error instanceof RestoreImagesMissingError) {
      return c.json(
        {
          error: 'images_missing',
          message: `${error.images.missing} of ${error.images.referenced} images have no bytes in the bucket or in the backup, so this restore would leave them broken. Put backups/media/ in the bucket, export again from a healthy bucket, or send "allowBrokenImages": true to restore the records anyway.`,
          images: error.images,
        },
        409,
      )
    }
    throw error
  }
  c.header('Cache-Control', 'private, no-store')
  return c.json({ ok: true, restored: result.restored, safetyCopy: result.safetyCopy, verification: result.verification })
})

