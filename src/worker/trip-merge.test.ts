import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'

import { tripMergePlan } from './admin'

/**
 * The two listings from production, plus a member who answered both and one who
 * logged the hike against each listing.
 */
function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE trips (id TEXT PRIMARY KEY, title TEXT);
    CREATE TABLE rsvps (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, hiker_sub TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'accepted', note TEXT, created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX rsvps_unique ON rsvps(trip_id, hiker_sub);
    CREATE TABLE ascent_claims (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, hiker_sub TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', UNIQUE(trip_id, hiker_sub));
    CREATE TABLE hike_attendance (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, hiker_sub TEXT NOT NULL,
      created_at INTEGER NOT NULL, UNIQUE(trip_id, hiker_sub));
    CREATE TABLE logs (id TEXT PRIMARY KEY, trip_id TEXT, hiker_sub TEXT, created_at INTEGER);
    CREATE TABLE trip_photos (id TEXT PRIMARY KEY, trip_id TEXT, object_key TEXT, caption TEXT,
      uploader_sub TEXT, created_at INTEGER, is_poster INTEGER NOT NULL DEFAULT 0);

    INSERT INTO trips (id, title) VALUES
      ('imported', 'Suhayla Lakes Hike - Hatta - Dubai (Easy)'),
      ('member', 'Easy Hike Suhayla Lakes - Hatta');

    INSERT INTO rsvps (id, trip_id, hiker_sub, status, note, created_at) VALUES
      ('r1', 'imported', 'amina', 'checked_in', 'see you at 5', 100),
      ('r2', 'imported', 'bilal', 'accepted', NULL, 101),
      ('r3', 'member', 'bilal', 'accepted', NULL, 102),
      ('r4', 'member', 'chloe', 'accepted', 'coming from Sharjah', 103);

    INSERT INTO ascent_claims (id, trip_id, hiker_sub, status) VALUES
      ('c1', 'imported', 'amina', 'approved'),
      ('c2', 'member', 'amina', 'pending');

    INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES
      ('a1', 'imported', 'amina', 150),
      ('a2', 'imported', 'bilal', 151),
      ('a3', 'member', 'bilal', 152),
      ('a4', 'member', 'chloe', 153);

    INSERT INTO logs (id, trip_id, hiker_sub, created_at) VALUES
      ('l1', 'imported', 'amina', 200),
      ('l2', 'member', 'amina', 201),
      ('l3', 'member', 'chloe', 202);

    INSERT INTO trip_photos (id, trip_id, object_key, uploader_sub, created_at, is_poster) VALUES
      ('p1', 'imported', 'k1', 'amina', 300, 1),
      ('p2', 'member', 'k2', 'bilal', 400, 1);
  `)
  return db
}

let db: DatabaseSync
beforeEach(() => {
  db = fixture()
})

function merge(keep: string, drop: string) {
  // all() executes the statement as well as stepping it, and these types expose
  // no run(); the merge steps return no rows, so nothing is lost.
  for (const step of tripMergePlan(keep, drop)) db.prepare(step.sql).all(...step.binds)
}

describe('merging duplicate hikes', () => {
  it('keeps every RSVP, including the people only the dropped listing had', () => {
    merge('imported', 'member')
    const rows = db.prepare(`SELECT hiker_sub, status, note FROM rsvps WHERE trip_id = 'imported' ORDER BY hiker_sub`).all()
    expect(rows).toEqual([
      { hiker_sub: 'amina', status: 'checked_in', note: 'see you at 5' },
      { hiker_sub: 'bilal', status: 'accepted', note: null },
      { hiker_sub: 'chloe', status: 'accepted', note: 'coming from Sharjah' },
    ])
    expect(db.prepare(`SELECT COUNT(*) AS n FROM rsvps WHERE trip_id = 'member'`).get()).toEqual({ n: 0 })
  })

  it('leaves no attendance row behind for the deleted hike', () => {
    merge('imported', 'member')
    expect(db.prepare(`SELECT COUNT(*) AS n FROM rsvps`).get()).toEqual({ n: 3 })
  })

  it('does not double-credit a hiker who logged both listings', () => {
    merge('imported', 'member')
    const logs = db.prepare(`SELECT hiker_sub, created_at FROM logs ORDER BY created_at`).all()
    // Amina keeps the log she already had on the surviving hike; Chloe's moves over.
    expect(logs).toEqual([
      { hiker_sub: 'amina', created_at: 200 },
      { hiker_sub: 'chloe', created_at: 202 },
    ])
    expect(db.prepare(`SELECT trip_id FROM logs WHERE hiker_sub = 'chloe'`).get()).toEqual({ trip_id: 'imported' })
  })

  it('moves ascent claims without leaving a second pending claim', () => {
    merge('imported', 'member')
    expect(db.prepare(`SELECT hiker_sub, status FROM ascent_claims`).all()).toEqual([{ hiker_sub: 'amina', status: 'approved' }])
  })

  it('keeps both hikes’ photos but only the newest poster', () => {
    merge('imported', 'member')
    expect(db.prepare(`SELECT id, is_poster FROM trip_photos ORDER BY id`).all()).toEqual([
      { id: 'p1', is_poster: 0 },
      { id: 'p2', is_poster: 1 },
    ])
  })

  it('moves I Was on This Hike marks without keeping a duplicate', () => {
    merge('imported', 'member')
    expect(db.prepare(`SELECT hiker_sub, created_at FROM hike_attendance ORDER BY hiker_sub`).all()).toEqual([
      { hiker_sub: 'amina', created_at: 150 },
      { hiker_sub: 'bilal', created_at: 151 },
      { hiker_sub: 'chloe', created_at: 153 },
    ])
  })

  it('deletes the duplicate hike, leaving one on the schedule', () => {
    merge('imported', 'member')
    expect(db.prepare(`SELECT id FROM trips`).all()).toEqual([{ id: 'imported' }])
  })
})
