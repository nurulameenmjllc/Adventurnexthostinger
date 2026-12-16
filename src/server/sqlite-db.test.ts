import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from './sqlite-db'

let dir: string
let db: ReturnType<typeof openSqliteDatabase>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'an-db-'))
  db = openSqliteDatabase(join(dir, 'test.db'))
})

afterEach(() => {
  ;(db as unknown as { close?: () => void }).close?.()
  rmSync(dir, { recursive: true, force: true })
})

describe('openSqliteDatabase', () => {
  it('runs a statement prepared before its table exists', async () => {
    // Lazy prepare is the point: the schema runs on the first request, after
    // routes have already prepared statements against the same database.
    const insert = db.prepare(`INSERT INTO notes (id, body) VALUES (?, ?)`).bind('n1', 'hello')
    await db.prepare(`CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)`).run()
    await insert.run()
    expect(await db.prepare(`SELECT body FROM notes WHERE id = ?`).bind('n1').first()).toEqual({ body: 'hello' })
  })

  it('binds a missing value as NULL', async () => {
    await db.prepare(`CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)`).run()
    await db.prepare(`INSERT INTO notes (id, body) VALUES (?, ?)`).bind('n2', undefined).run()
    expect(await db.prepare(`SELECT body FROM notes WHERE id = ?`).bind('n2').first()).toEqual({ body: null })
  })

  it('returns rows for reads and counts in a batch', async () => {
    const [created, inserted, read] = await db.batch([
      db.prepare(`CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)`),
      db.prepare(`INSERT INTO notes (id, body) VALUES (?, ?)`).bind('n3', 'batched'),
      db.prepare(`SELECT body FROM notes WHERE id = ?`).bind('n3'),
    ])
    expect(created?.success).toBe(true)
    expect(inserted?.meta.changes).toBe(1)
    expect(read?.results).toEqual([{ body: 'batched' }])
  })

  it('rolls a failed batch back', async () => {
    await db.prepare(`CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)`).run()
    await expect(
      db.batch([
        db.prepare(`INSERT INTO notes (id, body) VALUES (?, ?)`).bind('n4', 'kept?'),
        db.prepare(`INSERT INTO missing_table (id) VALUES (?)`).bind('x'),
      ]),
    ).rejects.toThrow()
    expect(await db.prepare(`SELECT COUNT(*) AS n FROM notes`).first()).toEqual({ n: 0 })
  })
})
