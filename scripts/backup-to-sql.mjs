#!/usr/bin/env node
/**
 * Turns an Adventur Next backup JSON into a SQL file, for the case the admin
 * dashboard cannot be used: the site is down, or the records need to go into a
 * fresh database by hand.
 *
 *   node scripts/backup-to-sql.mjs adventure-backup.json > restore.sql
 *   npx wrangler d1 execute <DATABASE_NAME> --remote --file=restore.sql
 *
 * The table list must match BACKUP_TABLES in src/worker/backup.ts.
 */
import { readFileSync } from 'node:fs'

const TABLES = [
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
  'notifications',
  'push_subscriptions',
  'heat_alerts',
  'waiver_acceptances',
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
]

const path = process.argv[2]
if (!path) {
  console.error('Usage: node scripts/backup-to-sql.mjs <backup.json> > restore.sql')
  process.exit(1)
}

let backup
try {
  backup = JSON.parse(readFileSync(path, 'utf8'))
} catch (error) {
  console.error(`Could not read ${path}: ${error.message}`)
  process.exit(1)
}
if (backup?.format !== 'adventur-next-backup') {
  console.error(`${path} is not an Adventur Next backup (missing format marker).`)
  process.exit(1)
}

const quote = (value) => {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL'
  return `'${String(value).replace(/'/g, "''")}'`
}

// Only the tables this file carries are emptied: an older file that predates a
// table cannot refill it, so that table keeps its live rows.
const present = TABLES.filter((table) => Array.isArray(backup.tables?.[table]))

const lines = ['PRAGMA foreign_keys = OFF;', 'BEGIN;']
for (const table of present) {
  lines.push(`DELETE FROM ${table};`)
}
for (const table of present) {
  const rows = backup.tables?.[table] ?? []
  for (const row of rows) {
    const columns = Object.keys(row)
    if (!columns.length) continue
    lines.push(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((c) => quote(row[c])).join(', ')});`)
  }
}
lines.push('COMMIT;')

// A one-line summary goes to stderr so stdout stays a clean SQL file.
const counts = present.map((table) => `${table}=${backup.tables?.[table]?.length ?? 0}`).join(' ')
console.error(`Wrote ${path} → ${counts}`)
process.stdout.write(`${lines.join('\n')}\n`)
