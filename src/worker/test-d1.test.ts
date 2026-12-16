import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { placeholderCount, sqliteD1 } from './test-d1'

/**
 * The stub stands in for D1 in the route tests, and D1 is more forgiving than it
 * should be: a statement given too few values binds NULL for the rest and runs.
 * These tests pin the guard that turns that into a failure when the statement
 * runs, so a wrong `.bind()` in a route — including the statements assembled at
 * runtime, which the source scan cannot read — fails the test that runs it.
 */

const db = new DatabaseSync(':memory:')
db.exec(`CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)`)
const d1 = sqliteD1(db)

describe('bind arity guard', () => {
  it('accepts a statement bound to its own placeholder count', async () => {
    await d1.prepare(`INSERT INTO notes (id, body) VALUES (?, ?)`).bind('n1', 'first').run()
    const row = await d1.prepare(`SELECT body FROM notes WHERE id = ?`).bind('n1').first<{ body: string }>()
    expect(row).toEqual({ body: 'first' })
  })

  it('rejects the wrong number of values when the statement runs', async () => {
    await expect(d1.prepare(`INSERT INTO notes (id, body) VALUES (?, ?)`).bind('n2').run()).rejects.toThrow(
      'bind() got 1 value(s) for 2 placeholder(s): INSERT INTO notes (id, body) VALUES (?, ?)',
    )
    await expect(d1.prepare(`SELECT body FROM notes WHERE id = ?`).bind('n1', 'extra').all()).rejects.toThrow(
      'bind() got 2 value(s) for 1 placeholder(s)',
    )
  })

  it('rejects a statement executed without binding its placeholders', async () => {
    await expect(d1.prepare(`DELETE FROM notes WHERE id = ?`).run()).rejects.toThrow(
      'bind() got 0 value(s) for 1 placeholder(s)',
    )
  })

  it('does not count a ? inside quoted text or a comment', async () => {
    expect(placeholderCount(`SELECT 1 WHERE body LIKE '%?%' AND id = ? -- ?`)).toBe(1)

    await d1.prepare(`INSERT INTO notes (id, body) VALUES (?, ?)`).bind('n3', 'is it here? yes').run()
    await expect(
      d1.prepare(`SELECT body FROM notes WHERE body LIKE '%?%' AND id = ?`).bind('n3').all(),
    ).resolves.toMatchObject({ results: [{ body: 'is it here? yes' }] })
  })
})
