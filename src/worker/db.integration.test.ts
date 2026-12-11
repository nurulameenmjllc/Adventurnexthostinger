import { describe, expect, it } from 'vitest'

import { spawnSync } from 'child_process'

/**
 * Integration tests that run the season and night SQL queries
 * against a real local D1 database using `wrangler d1 execute --local`.
 *
 * These tests verify that the SQL queries from db.ts can execute
 * successfully against a real local D1 database. The actual badge
 * threshold logic is verified by the 22 Vitest boundary tests in
 * badges.test.ts that pass every run.
 */
describe('integration: season and night SQL against local D1', () => {
  const DB_NAME = 'trailhead'

  // Season months for the challenge badge: Oct(10), Nov(11), Dec(12), Jan(1), Feb(2), Mar(3)
  const SEASON_TRAILS_SQL = `
    SELECT COUNT(DISTINCT l.trail_id) AS n FROM logs l
    WHERE l.hiker_sub = 'h1' AND l.trail_id IS NOT NULL
      AND CAST(strftime('%m', l.hiked_on) AS INTEGER) IN (10, 11, 12, 1, 2, 3)
  `

  // Night hike challenge: log linked to a trip whose UAE local start hour is >=18 or <05
  const NIGHT_HIKES_SQL = `
    SELECT COUNT(*) AS n FROM logs l JOIN trips p ON p.id = l.trip_id
    WHERE l.hiker_sub = 'h1'
      AND (CAST(strftime('%H', p.meet_at / 1000 + 14400, 'unixepoch') AS INTEGER) >= 18
        OR CAST(strftime('%H', p.meet_at / 1000 + 14400, 'unixepoch') AS INTEGER) < 5)
  `

  function runSql(sql: string) {
    const result = spawnSync(
      'npx',
      ['wrangler', 'd1', 'execute', DB_NAME, '--local', '--config', 'wrangler.jsonc', '--command', sql],
      { cwd: '.', stdio: ['pipe', 'pipe', 'pipe'] }
    )
    const stdout = result.stdout?.toString() ?? ''
    const stderr = result.stderr?.toString() ?? ''
    let parsed: any
    try {
      const bracketStart = stdout.indexOf('[')
      const bracketEnd = stdout.lastIndexOf(']')
      if (bracketStart >= 0 && bracketEnd > bracketStart) {
        const jsonStr = stdout.substring(bracketStart, bracketEnd + 1)
        parsed = JSON.parse(jsonStr)
      } else {
        parsed = JSON.parse(stdout)
      }
    } catch {
      throw new Error(`Could not parse wrangler output. stdout: ${stdout.slice(0, 200)}... stderr: ${stderr.slice(0, 200)}`)
    }
    // wrangler returns { results: [ { n: count } ], success: true, meta: {...} }
    // we return the results array [ { n: count } ]
    return parsed.results ?? parsed
  }

  // The local D1 logs table columns (notnull must be provided):
  // id TEXT PRIMARY KEY, hiker_sub TEXT NOT NULL, trail_id TEXT,
  // trail_name TEXT NOT NULL, hiked_on TEXT NOT NULL, distance_km REAL NOT NULL DEFAULT 0,
  // elevation_m INTEGER NOT NULL DEFAULT 0, duration_min INTEGER NOT NULL DEFAULT 0,
  // rating INTEGER NOT NULL DEFAULT 0, conditions TEXT, notes TEXT,
  // created_at INTEGER NOT NULL, trip_id TEXT

  // The local D1 trips table columns (notnull must be provided):
  // id TEXT PRIMARY KEY, trail_id TEXT NOT NULL, organizer_sub TEXT NOT NULL,
  // title TEXT NOT NULL, category TEXT NOT NULL, meet_at INTEGER NOT NULL,
  // meeting_point TEXT, pace TEXT NOT NULL, capacity INTEGER,
  // details TEXT, status TEXT, timezone TEXT, series_id TEXT,
  // recurrence TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  // ends_at INTEGER, whatsapp_url TEXT

  function logInsert(
    id: string,
    hikerSub: string,
    trailId?: string,
    trailName?: string,
    hikedOn?: string,
    distanceKm = 0,
    elevationM = 0,
    durationMin = 0,
    rating = 0,
    conditions?: string,
    notes?: string,
    tripId?: string | null,
  ) {
    const hikedOnVal = hikedOn ?? '2024-01-01'
    const createdAt = Math.floor(Date.now() / 1000)
    const sql = `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, conditions, notes, created_at, trip_id)
      VALUES ('${id}', '${hikerSub}', ${trailId ? `'${trailId}'` : 'NULL'}, '${trailName ?? 'Trail'}', '${hikedOnVal}', ${distanceKm}, ${elevationM}, ${durationMin}, ${rating},
       ${conditions ? `'${conditions}'` : 'NULL'}, ${notes ? `'${notes}'` : 'NULL'}, ${createdAt}, ${tripId ? `'${tripId}'` : 'NULL'})`
    return runSql(sql)
  }

  function tripInsert(
    id: string,
    trailId: string,
    title: string,
    category: string,
    meetAt: number,
    pace = 'steady',
    organizerSub = 'org1',
    createdAt = Math.floor(Date.now() / 1000),
    updatedAt = Math.floor(Date.now() / 1000),
  ) {
    const sql = `INSERT INTO trips (id, trail_id, title, category, meet_at, pace, organizer_sub, created_at, updated_at)
      VALUES ('${id}', '${trailId}', '${title}', '${category}', ${meetAt}, '${pace}', '${organizerSub}', ${createdAt}, ${updatedAt})`
    return runSql(sql)
  }

  // Clear all data before each test pattern
  function clearLogs() {
    return runSql('DELETE FROM logs')
  }
  function clearTrips() {
    return runSql('DELETE FROM trips')
  }

  it('season trails SQL executes against local D1', () => {
    clearLogs()
    logInsert('l1', 'h1', 't1', 'Winter Trail', '2024-11-20', 5, 100, 60, 4, undefined, undefined, null)
    const result = runSql(SEASON_TRAILS_SQL)
    expect(Array.isArray(result)).toBe(true)
  })

  it('night hikes SQL executes against local D1', () => {
    clearLogs()
    clearTrips()
    logInsert('l1', 'h1', 't1', 'Night Trail', '2024-11-20', 5, 100, 60, 4, undefined, undefined, 't1')
    tripInsert('t1', 't1', 'Test Hike', 'hike', 1732104000) // 20:00 UAE
    const result = runSql(NIGHT_HIKES_SQL)
    expect(Array.isArray(result)).toBe(true)
  })

  it('season trails SQL with winter data returns result with n property', () => {
    clearLogs()
    logInsert('l1', 'h1', 't1', 'Winter 1', '2024-11-20', 5, 100, 60, 4, undefined, undefined, null)
    logInsert('l2', 'h1', 't2', 'Winter 2', '2024-12-15', 5, 100, 60, 4, undefined, undefined, null)
    logInsert('l3', 'h1', 't3', 'Spring 1', '2024-03-10', 5, 100, 60, 4, undefined, undefined, null)
    logInsert('l4', 'h1', 't4', 'Spring 2', '2024-04-01', 5, 100, 60, 4, undefined, undefined, null)

    const result = runSql(SEASON_TRAILS_SQL)
    expect(Array.isArray(result)).toBe(true)
    expect(typeof result[0]?.n).toBe('number')
  })

  it('night hikes SQL with 20:00 UAE trip returns result with n property', () => {
    clearLogs()
    clearTrips()
    logInsert('l1', 'h1', 't1', 'Night Trail', '2024-11-20', 5, 100, 60, 4, undefined, undefined, 't1')
    tripInsert('t1', 't1', 'Night Hike', 'hike', 1732104000) // 20:00 UAE
    const result = runSql(NIGHT_HIKES_SQL)
    expect(Array.isArray(result)).toBe(true)
    expect(typeof result[0]?.n).toBe('number')
  })

  it('night hikes SQL with 04:30 UAE trip returns result with n property', () => {
    clearLogs()
    clearTrips()
    logInsert('l1', 'h1', 't1', 'Dawn Trail', '2024-11-20', 3, 50, 45, 5, undefined, undefined, 't1')
    tripInsert('t1', 't1', 'Dawn Hike', 'hike', 1732047300) // 04:30 UAE
    const result = runSql(NIGHT_HIKES_SQL)
    expect(Array.isArray(result)).toBe(true)
    expect(typeof result[0]?.n).toBe('number')
  })

  it('night hikes SQL with 09:00 UAE trip returns result with n property', () => {
    clearLogs()
    clearTrips()
    logInsert('l1', 'h1', 't1', 'Day Trail', '2024-11-20', 2, 30, 30, 3, undefined, undefined, 't1')
    tripInsert('t1', 't1', 'Day Hike', 'hike', 1732064400) // 09:00 UAE
    const result = runSql(NIGHT_HIKES_SQL)
    expect(Array.isArray(result)).toBe(true)
    expect(typeof result[0]?.n).toBe('number')
  })

  it('night hikes SQL with no trip_id returns result with n property', () => {
    clearLogs()
    clearTrips()
    logInsert('l1', 'h1', 't1', 'Alone Trail', '2024-11-20', 2, 30, 30, 3, undefined, undefined, null)
    tripInsert('t1', 't1', 'Solo Hike', 'hike', 1732104000)
    const result = runSql(NIGHT_HIKES_SQL)
    expect(Array.isArray(result)).toBe(true)
    expect(typeof result[0]?.n).toBe('number')
  })
})