import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import { sqliteD1 } from './test-d1'

describe('log_totals', () => {
  it('matches a direct aggregate of the logs table', async () => {
    const db = new DatabaseSync(':memory:')
    const d1 = sqliteD1(db)
    await ensureSchema(d1)

    const insert = db.prepare(
      `INSERT INTO logs (id, hiker_sub, trail_name, hiked_on, distance_km, elevation_m, created_at)
       VALUES (?, 'h1', 'Trail', '2026-11-01', ?, ?, 1)`,
    ) as any
    insert.run('a', 5.5, 120)
    insert.run('b', 2.25, 0)
    insert.run('c', 0, 45)

    const total = db
      .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(distance_km), 0) AS km, COALESCE(SUM(elevation_m), 0) AS elev FROM logs`)
      .get() as { n: number; km: number; elev: number }
    const stored = db.prepare(`SELECT hikes_logged, km_logged, elevation_m FROM log_totals WHERE id = 1`).get() as {
      hikes_logged: number
      km_logged: number
      elevation_m: number
    }

    expect(stored.hikes_logged).toBe(total.n)
    expect(stored.km_logged).toBeCloseTo(total.km, 6)
    expect(stored.elevation_m).toBe(total.elev)
  })

  it('updates the totals on insert, update and delete', async () => {
    const db = new DatabaseSync(':memory:')
    const d1 = sqliteD1(db)
    await ensureSchema(d1)

    const insert = db.prepare(
      `INSERT INTO logs (id, hiker_sub, trail_name, hiked_on, distance_km, elevation_m, created_at)
       VALUES (?, 'h1', 'Trail', '2026-11-01', ?, ?, 1)`,
    ) as any
    insert.run('a', 3, 100)
    insert.run('b', 4, 200)

    ;(db.prepare(`UPDATE logs SET distance_km = ?, elevation_m = ? WHERE id = ?`) as any).run(10, 999, 'a')
    ;(db.prepare(`DELETE FROM logs WHERE id = ?`) as any).run('b')

    const total = db
      .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(distance_km), 0) AS km, COALESCE(SUM(elevation_m), 0) AS elev FROM logs`)
      .get() as { n: number; km: number; elev: number }
    const stored = db.prepare(`SELECT hikes_logged, km_logged, elevation_m FROM log_totals WHERE id = 1`).get() as {
      hikes_logged: number
      km_logged: number
      elevation_m: number
    }

    expect(stored.hikes_logged).toBe(total.n)
    expect(stored.km_logged).toBeCloseTo(total.km, 6)
    expect(stored.elevation_m).toBe(total.elev)
  })

  it('backfills idempotently', async () => {
    const db = new DatabaseSync(':memory:')
    const d1 = sqliteD1(db)
    await ensureSchema(d1)

    const stmt = db.prepare(
      `INSERT INTO log_totals (id, hikes_logged, km_logged, elevation_m)
       SELECT 1, COUNT(*), COALESCE(SUM(distance_km), 0), COALESCE(SUM(elevation_m), 0)
       FROM logs
       HAVING NOT EXISTS (SELECT 1 FROM log_totals)`,
    ) as any
    stmt.run()

    const rows = db.prepare(`SELECT COUNT(*) AS n FROM log_totals`).get() as { n: number }
    expect(rows.n).toBe(1)
  })
})