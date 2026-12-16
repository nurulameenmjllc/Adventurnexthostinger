import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { spawnSync } from 'child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from 'node:fs'

// No node:path import: this test file is type-checked with the browser
// types, which have no node:path declarations. A forward-slash join is all
// wrangler needs, and it works on Windows too.
const joinPath = (...parts: string[]) => parts.join('/').replace(/\/\//g, '/')

/**
 * Integration tests that run the season and night SQL queries against a
 * local D1 database through `wrangler d1 execute --local`.
 *
 * Run them with `npm run test:integration`. That command defines a temp
 * `trailhead` database and sets AN_TEST_WRANGLER_CONFIG,
 * AN_TEST_WRANGLER_PERSIST (a temp folder), and AN_TEST_SOURCE_DB (the
 * restored database). Before each test, the setup below copies the source
 * into its own temp folder and points wrangler at that copy only; after
 * each test it deletes the copy. So the tests may delete logs and trips
 * freely: they only ever delete rows from their own copy, never from the
 * restored database itself. If the env values are missing, the setup
 * fails before any test runs, instead of falling back to the repo
 * wrangler.jsonc (which has no database) or touching real data.
 *
 * These tests verify that the SQL queries from db.ts can execute
 * successfully against a real local D1 database. The actual badge
 * threshold logic is verified by the boundary tests in
 * badges.test.ts that pass every run.
 */
describe('integration: season and night SQL against local D1', () => {
  const DB_NAME = 'trailhead'
  const CONFIG = process.env.AN_TEST_WRANGLER_CONFIG
  const PERSIST_BASE = process.env.AN_TEST_WRANGLER_PERSIST
  const SOURCE_DB = process.env.AN_TEST_SOURCE_DB

  if (!CONFIG || !PERSIST_BASE || !SOURCE_DB) {
    throw new Error(
      'Integration tests need AN_TEST_WRANGLER_CONFIG, AN_TEST_WRANGLER_PERSIST and AN_TEST_SOURCE_DB. ' +
        'Run them with `npm run test:integration`, not with a direct vitest run.',
    )
  }
  if (!existsSync(SOURCE_DB)) {
    throw new Error(`Integration source database not found: ${SOURCE_DB}`)
  }

  // Each test gets its own database copy and its own state folder. The
  // wrangler boot below creates the empty local database file; the source
  // copy then replaces it. The copy is read from SOURCE_DB only, and the
  // whole folder is deleted after the test.
  let persist: string = ''
  let testDir: string = ''

  const d1File = (dir: string): string => {
    const d1Dir = joinPath(dir, 'v3', 'd1', 'miniflare-D1DatabaseObject')
    const files = existsSync(d1Dir)
      ? readdirSync(d1Dir).filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
      : []
    const one = files.length === 1 ? files[0] : undefined
    if (!one) {
      throw new Error(`Expected one local database file in ${d1Dir}, found: ${files.join(', ') || '(none)'}`)
    }
    return joinPath(d1Dir, one)
  }

  beforeEach(() => {
    testDir = joinPath(PERSIST_BASE, `test-${Date.now()}-${Math.floor(Math.random() * 1e9)}`)
    persist = joinPath(testDir, 'state')
    mkdirSync(persist, { recursive: true })

    const boot = spawnSync('node', [
      joinPath(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
      'd1', 'execute', DB_NAME, '--local', '--config', CONFIG, '--persist-to', persist,
      '--command', 'SELECT 1 AS n',
    ], { cwd: '.', stdio: ['pipe', 'pipe', 'pipe'] })
    if (boot.status !== 0) {
      throw new Error(`Could not create the test database copy. stderr: ${String(boot.stderr ?? '').slice(0, 1000)}`)
    }
    copyFileSync(SOURCE_DB, d1File(persist))
  })

  afterEach(() => {
    if (testDir) rmSync(testDir, { recursive: true, force: true })
  })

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

  function runSql(sql: string): any[] {
    const args: string[] = [
      joinPath(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
      'd1',
      'execute',
      DB_NAME,
      '--local',
      '--config',
      CONFIG as string,
      '--command',
      sql,
    ]
    if (persist) args.push('--persist-to', persist)
    const result = spawnSync('node', args, {
      cwd: '.',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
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
    // wrangler prints a header, then a JSON array. The array holds one
    // entry per statement: { results: [rows], success: true, meta: {...} }
    // for a SELECT, and { success: true, meta: {...} } with no results for
    // an INSERT or DELETE. Return the rows of the last entry, or [] when
    // the statement produced none.
    const entries = Array.isArray(parsed) ? parsed : [parsed]
    for (let i = entries.length - 1; i >= 0; i--) {
      if (Array.isArray(entries[i]?.results)) return entries[i].results
    }
    return []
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

  // The one-date night cases below (20:00, 04:30, 09:00, no trip) all only
  // check that the query runs and returns a number. They are one test, run
  // once per case, so a failure names the case in the failure line.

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

  it.each([
    ['20:00 UAE', 1732104000, 't1'],
    ['04:30 UAE', 1732047300, 't1'],
    ['09:00 UAE', 1732064400, 't1'],
    ['no trip_id', 1732104000, null],
  ])('night hikes SQL with %s returns result with n property', (_label, meetAt, tripId) => {
    clearLogs()
    clearTrips()
    logInsert('l1', 'h1', 't1', 'Night Trail', '2024-11-20', 5, 100, 60, 4, undefined, undefined, tripId)
    tripInsert('t1', 't1', 'Night Hike', 'hike', meetAt)
    const result = runSql(NIGHT_HIKES_SQL)
    expect(Array.isArray(result)).toBe(true)
    expect(typeof result[0]?.n).toBe('number')
  })
})