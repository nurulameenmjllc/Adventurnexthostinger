import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import { sqliteD1 } from './test-d1'

const insert = (db: DatabaseSync, sub: string, membership: string | null) => {
  const sql = `INSERT INTO hikers (sub, name, email, membership_number, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)`
  ;(db.prepare(sql) as unknown as { run(...v: unknown[]): unknown }).run(sub, sub, `${sub}@example.com`, membership)
}

const membershipOf = (db: DatabaseSync, sub: string) =>
  (db.prepare(`SELECT membership_number FROM hikers WHERE sub = ?`).get(sub) as { membership_number: string | null })
    .membership_number

describe('AN Membership Number database guard', () => {
  it('refuses a second member with the same number, in any letter case', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    insert(db, 'a', 'AN00125')
    expect(() => insert(db, 'b', 'an00125')).toThrow(/UNIQUE/i)
    expect(() => insert(db, 'c', 'AN00125')).toThrow(/UNIQUE/i)
    expect(membershipOf(db, 'a')).toBe('AN00125')
  })

  it('allows empty numbers and different numbers', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    insert(db, 'a', null)
    insert(db, 'b', null)
    insert(db, 'c', 'AN1')
    insert(db, 'd', 'AN2')
    expect(membershipOf(db, 'c')).toBe('AN1')
    expect(membershipOf(db, 'd')).toBe('AN2')
  })
})
