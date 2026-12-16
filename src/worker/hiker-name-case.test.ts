import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { formatHikerName } from '../shared/hiker-name'
import { ensureSchema } from './db'
import { sqliteD1 } from './test-d1'

const run = (db: DatabaseSync, sql: string, ...binds: unknown[]) =>
  (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

const nameOf = (db: DatabaseSync, sub: string) =>
  (db.prepare(`SELECT name FROM hikers WHERE sub = ?`).get(sub) as { name: string }).name

describe('hiker name capitalisation on stored rows', () => {
  it('formats stored names once and leaves other columns alone', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    run(
      db,
      `INSERT INTO hikers (sub, name, email, membership_number, created_at, updated_at)
       VALUES ('a', '  nurul ameen ', 'a@example.com', 'AN-1', 1, 1), ('b', 'liju jose-varghese', 'b@example.com', 'AN-2', 1, 1)`,
    )

    // The claim was written by the first pass, before these rows existed.
    run(db, `DELETE FROM community_meta WHERE key = 'hiker_name_case_v1'`)
    await ensureSchema(sqliteD1(db))

    expect(nameOf(db, 'a')).toBe('Nurul Ameen')
    expect(nameOf(db, 'b')).toBe('Liju Jose-Varghese')
    const row = db.prepare(`SELECT email, membership_number FROM hikers WHERE sub = 'a'`).get() as { email: string; membership_number: string }
    expect(row.email).toBe('a@example.com')
    expect(row.membership_number).toBe('AN-1')

    // The claim then keeps the pass off later rows.
    run(db, `INSERT INTO hikers (sub, name, created_at, updated_at) VALUES ('c', 'still lower', 1, 1)`)
    await ensureSchema(sqliteD1(db))
    expect(nameOf(db, 'c')).toBe('still lower')

    // The display mapper still formats that later row when it is shown.
    expect(formatHikerName(nameOf(db, 'c'))).toBe('Still Lower')
  })
})
