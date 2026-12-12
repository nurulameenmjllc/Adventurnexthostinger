// Fetches the live schedule and trail library into local JSON files.
//
// Members-only since 2026-12-12: the /api/public/* reads need a signed-in
// finished member (a signed-out fetch gets 401). Sign in first; see
// scripts/member-session.mjs for how (MEMBER_EMAIL + MEMBER_PASSWORD on
// the Hostinger copy / local preview, MEMBER_COOKIE from your browser on
// the live site).
import { mkdir, writeFile } from 'node:fs/promises'

import { hasMemberSignIn, memberFetch } from '../member-session.mjs'

const BASE = 'https://www.adventurnext.com'
const OUT = 'C:/Users/NURUL/Documents/AdventurNext-Backups/live-schedule-2026-12-11'
await mkdir(OUT, { recursive: true })

if (!hasMemberSignIn()) {
  throw new Error(
    'No member sign-in is set, so the members-only reads will be refused (401). ' +
    'Set MEMBER_EMAIL + MEMBER_PASSWORD (Hostinger copy / local preview), or MEMBER_COOKIE (live site). See scripts/member-session.mjs.',
  )
}

const getJson = async (path) => {
  const res = await memberFetch(BASE + path, { headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`${path} -> ${res.status}`)
  return res.json()
}

const categories = ['hike', 'urban', 'social']
const report = {}
const trips = new Map()

for (const category of categories) {
  for (const scope of ['upcoming', 'past']) {
    let page = 1
    let collected = 0
    let counts = null
    for (;;) {
      const data = await getJson(`/api/public/schedule?category=${category}&scope=${scope}&page=${page}`)
      counts = data.counts
      for (const trip of data.items) {
        if (!trips.has(trip.id)) {
          trips.set(trip.id, { ...trip, _category: category, _scope: scope })
          collected++
        }
      }
      if (!data.hasMore) break
      page++
      if (page > 200) throw new Error('too many pages')
    }
    report[`${category}:${scope}`] = { pages: page, counts, newTrips: collected }
    console.log(`${category}:${scope}`, JSON.stringify(report[`${category}:${scope}`]))
  }
}

const trails = await getJson('/api/public/trails')
const trailItems = trails.items ?? []
console.log('trails', trailItems.length)

const all = [...trips.values()]
await writeFile(`${OUT}/trips.json`, JSON.stringify(all, null, 1))
await writeFile(`${OUT}/trails.json`, JSON.stringify(trailItems, null, 1))
await writeFile(`${OUT}/report.json`, JSON.stringify({ fetchedAt: new Date().toISOString(), report, trips: all.length, trails: trailItems.length }, null, 1))

const byCategory = {}
for (const trip of all) byCategory[trip.category] = (byCategory[trip.category] ?? 0) + 1
console.log('total trips', all.length, JSON.stringify(byCategory))
const organizers = new Set(all.map((t) => t.organizer?.name ?? '(none)'))
console.log('organizers', [...organizers].slice(0, 20).join(' | '))
const missing = {
  noMeetingPoint: all.filter((t) => !t.meetingPoint).length,
  noTrail: all.filter((t) => !t.trailId).length,
  noDetails: all.filter((t) => !t.details).length,
  noCapacity: all.filter((t) => t.capacity == null).length,
  noTime: all.filter((t) => !t.meetAt).length,
}
console.log('gaps', JSON.stringify(missing))
