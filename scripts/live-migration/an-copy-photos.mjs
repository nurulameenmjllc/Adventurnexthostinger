// Copies gallery, trip and trail photos from the live site into the local
// Hostinger preview database and files folder.
//
// Members-only since 2026-12-12: the /api/public/* reads need a signed-in
// finished member. Sign in first; see scripts/member-session.mjs. This
// script targets the live site, which has no password sign-in a script
// can use, so it requires MEMBER_COOKIE (a saved signed-in browser
// session) and fails early without one. MEMBER_EMAIL + MEMBER_PASSWORD
// only work against a local preview or the Hostinger copy.
import { DatabaseSync } from 'node:sqlite'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { memberFetch, requireMemberCookie } from '../member-session.mjs'

const LIVE = 'https://www.adventurnext.com'
const DATA_DIR = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data'
const DB = `${DATA_DIR}/adventurnext.db`
const FILES = `${DATA_DIR}/files`

console.log(`Data folder: ${DATA_DIR}`)
console.log(`Database: ${DB}`)
console.log(`Files folder: ${FILES}`)

requireMemberCookie(LIVE)

const db = new DatabaseSync(DB)
db.exec('PRAGMA journal_mode=WAL')
const now = Date.now()

async function saveObject(key, bytes, type) {
  const path = `${FILES}/${key}`
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes)
  await writeFile(`${path}.type`, type || 'image/jpeg')
}

const statuses = {}
async function download(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await memberFetch(url)
    statuses[res.status] = (statuses[res.status] ?? 0) + 1
    if (res.ok) return { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || 'image/jpeg' }
    if (res.status !== 429 && res.status !== 503) return null
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)))
  }
  return null
}

// Gallery photos.
const gallery = await (await memberFetch(`${LIVE}/api/public/gallery`)).json()
const tripIds = new Set(db.prepare('SELECT id FROM trips').all().map((r) => r.id))
const galleryIds = new Set(db.prepare('SELECT id FROM gallery_photos').all().map((r) => r.id))
const tripPhotoIds = new Set(db.prepare('SELECT id FROM trip_photos').all().map((r) => r.id))

let galleryAdded = 0
let tripPhotoAdded = 0
let failed = 0
for (const item of gallery.items ?? []) {
  if (galleryIds.has(item.id) || tripPhotoIds.has(item.id)) continue
  const file = await download(`${LIVE}/api/public/gallery/file/${encodeURIComponent(item.id)}`)
  if (!file) {
    failed++
    continue
  }
  const key = item.tripId && tripIds.has(item.tripId) ? `trip-photos/${item.id}` : `gallery/${item.id}`
  await saveObject(key, file.bytes, file.type)
  if (item.tripId && tripIds.has(item.tripId)) {
    db.prepare('INSERT INTO trip_photos (id, trip_id, object_key, caption, uploader_sub, created_at, is_poster) VALUES (?, ?, ?, ?, ?, ?, 0)')
      .run(item.id, item.tripId, key, item.caption ?? null, 'import:live', Number(item.createdAt ?? now))
    tripPhotoIds.add(item.id)
    tripPhotoAdded++
  } else {
    db.prepare('INSERT INTO gallery_photos (id, object_key, caption, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(item.id, key, item.caption ?? null, 'import:live', Number(item.createdAt ?? now))
    galleryIds.add(item.id)
    galleryAdded++
  }
}

// Trail photos.
const trails = await (await memberFetch(`${LIVE}/api/public/trails`)).json()
let trailPhotos = 0
for (const trail of trails.items ?? []) {
  if (!trail.photoUrl) continue
  const local = db.prepare('SELECT id, photo_key FROM trails WHERE id = ?').get(trail.id)
  if (!local || local.photo_key) continue
  const file = await download(new URL(trail.photoUrl, LIVE).toString())
  if (!file) {
    failed++
    continue
  }
  const key = `trails/${trail.id}/photo`
  await saveObject(key, file.bytes, file.type)
  db.prepare('UPDATE trails SET photo_key = ?, photo_content_type = ?, updated_at = ? WHERE id = ?')
    .run(key, file.type, now, trail.id)
  trailPhotos++
}

console.log(JSON.stringify({ galleryAdded, tripPhotoAdded, trailPhotos, failed, statuses, gallerySource: (gallery.items ?? []).length, trailsSource: (trails.items ?? []).length }, null, 1))
db.close()
