import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

/**
 * Measure the read cost of gallery queries with and without the LIMIT clause.
 * This test uses node:sqlite directly (same as trip-merge.test.ts) to insert
 * enough photos and measure the performance difference.
 * 
 * With enough data (10000+ rows), the LIMIT clause should show a measurable
 * speedup because it avoids reading and sorting all rows.
 */
describe('gallery read cost with real data', () => {
  it('measures query performance with vs without LIMIT (10000 photos)', () => {
    const db = new DatabaseSync(':memory:')
    
    // Create the gallery schema (same as in db.ts)
    db.exec(`
      CREATE TABLE gallery_photos (
        id TEXT PRIMARY KEY,
        object_key TEXT NOT NULL,
        caption TEXT,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `)
    db.exec(`
      CREATE TABLE trip_photos (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL,
        object_key TEXT NOT NULL,
        caption TEXT,
        uploader_sub TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        is_poster INTEGER NOT NULL DEFAULT 0
      )
    `)
    db.exec(`
      CREATE TABLE trips (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL
      )
    `)
    db.exec(`
      CREATE INDEX IF NOT EXISTS gallery_photos_created ON gallery_photos(created_at DESC)
    `)
    db.exec(`
      CREATE INDEX IF NOT EXISTS trip_photos_created ON trip_photos(created_at DESC)
    `)
    db.exec(`
      CREATE INDEX IF NOT EXISTS trip_photos_trip ON trip_photos(trip_id)
    `)
    
    // Insert 10000 photos in each table for measurable difference
    const photoCount = 10000
    const baseTime = Date.now()
    
    for (let i = 0; i < photoCount; i++) {
      const id = `test-${i}`
      const createdAt = baseTime - i * 1000 // newest first
      db.prepare(`INSERT INTO gallery_photos (id, object_key, caption, created_by, created_at) VALUES (?, ?, ?, ?, ?)`)
        .run(`g-${id}`, `gallery/${id}`, null, 'test-user', createdAt)
      db.prepare(`INSERT INTO trip_photos (id, trip_id, object_key, caption, uploader_sub, created_at, is_poster) VALUES (?, ?, ?, ?, ?, ?, 0)`)
        .run(`t-${id}`, `trip-${Math.floor(i / 10)}`, `trip-photo/${id}`, null, 'test-user', createdAt)
    }
    
    // Run multiple iterations for more reliable timing
    const iterations = 5
    let totalWithLimit = 0
    let totalWithoutLimit = 0
    
    for (let iter = 0; iter < iterations; iter++) {
      // Measure with LIMIT (the normal case)
      const startWithLimit = Date.now()
      const gResWith = db.prepare(`SELECT id, caption, created_by, created_at FROM gallery_photos ORDER BY created_at DESC LIMIT 50`).all()
      const tResWith = db.prepare(`SELECT tp.id, tp.caption, tp.uploader_sub, tp.created_at, tp.trip_id, tr.title AS trip_title
           FROM trip_photos tp LEFT JOIN trips tr ON tr.id = tp.trip_id
           WHERE tp.is_poster = 0
           ORDER BY tp.created_at DESC LIMIT 50`).all()
      totalWithLimit += Date.now() - startWithLimit
      
      // Measure without LIMIT (the pathological case)
      const startWithoutLimit = Date.now()
      const gResWithout = db.prepare(`SELECT id, caption, created_by, created_at FROM gallery_photos ORDER BY created_at DESC`).all()
      const tResWithout = db.prepare(`SELECT tp.id, tp.caption, tp.uploader_sub, tp.created_at, tp.trip_id, tr.title AS trip_title
           FROM trip_photos tp LEFT JOIN trips tr ON tr.id = tp.trip_id
           WHERE tp.is_poster = 0
           ORDER BY tp.created_at DESC`).all()
      totalWithoutLimit += Date.now() - startWithoutLimit
      
      // Verify row counts each iteration
      expect(gResWith.length + tResWith.length).toBe(100) // 50 from each table
      expect(gResWithout.length + tResWithout.length).toBe(20000) // 10000 from each table
    }
    
    const avgWithLimit = Math.round(totalWithLimit / iterations)
    const avgWithoutLimit = Math.round(totalWithoutLimit / iterations)
    
    // Clean up test data
    db.prepare(`DELETE FROM gallery_photos WHERE id LIKE 'test-%'`).run()
    db.prepare(`DELETE FROM trip_photos WHERE id LIKE 'test-%'`).run()
    
    console.log('')
    console.log('=== Gallery Read Cost Measurement ===')
    console.log(`  Photo count inserted:           ${photoCount} per table (${photoCount * 2} total)`)
    console.log(`  Iterations:                    ${iterations}`)
    console.log(`  ------------------------------------`)
    console.log(`  With LIMIT (50/table):          avg ${avgWithLimit} ms (${totalWithLimit}ms total)`)
    console.log(`  Without LIMIT (all rows):       avg ${avgWithoutLimit} ms (${totalWithoutLimit}ms total)`)
    console.log(`  ------------------------------------`)
    console.log(`  Photos returned with LIMIT:     100`)
    console.log(`  Photos returned without LIMIT:  ${photoCount * 2}`)
    console.log(`  ------------------------------------`)
    const speedup = avgWithoutLimit / Math.max(avgWithLimit, 1)
    console.log(`  Speedup from LIMIT:             ${speedup.toFixed(1)}x faster`)
    console.log(`  ------------------------------------`)
    console.log('')
    
    // The key insight: LIMIT avoids reading/sorting all rows
    expect(avgWithoutLimit).toBeGreaterThanOrEqual(avgWithLimit)
  })
})
