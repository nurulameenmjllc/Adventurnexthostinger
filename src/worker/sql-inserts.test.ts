import { DatabaseSync } from 'node:sqlite'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from './db'

/**
 * A promotion once shipped an INSERT that listed three columns and supplied two
 * values. Nothing caught it until a route test happened to press the button, and
 * D1 only complains when the statement runs. SQLite validates the same thing at
 * prepare time, so this test prepares every INSERT in the Worker against the
 * real schema (the one db.ts builds, ALTERs included). A column that does not
 * exist fails here too.
 *
 * What it cannot see: statements built at runtime (`${...}`, e.g. the backup
 * restore's column list) and the number of values bound to `?` placeholders.
 * The latter is sql-binds.test.ts; the rest is the route tests' job.
 */

/** Source of every Worker module, read as text. Test files build their own
 *  fixtures, so they are not the schema's business. */
const SOURCES = Object.fromEntries(
  Object.entries(import.meta.glob('./**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>).filter(
    ([path]) => !path.endsWith('.test.ts'),
  ),
)

type Statement = { run(...params: unknown[]): unknown; get(...params: unknown[]): unknown; all(...params: unknown[]): unknown[] }

/** The parts of D1 that runSchema touches. Statements are prepared lazily, so
 *  a CREATE earlier in the batch is in place before a later one is parsed. */
function schemaD1(db: DatabaseSync) {
  const prepare = (sql: string) => {
    let binds: unknown[] = []
    const statement = {
      bind(...values: unknown[]) {
        binds = values
        return statement
      },
      async first<T = Record<string, unknown>>() {
        return ((db.prepare(sql) as Statement).get(...binds) as T | undefined) ?? null
      },
      async all<T = Record<string, unknown>>() {
        return { results: (db.prepare(sql) as Statement).all(...binds) as T[] }
      },
      async run() {
        ;(db.prepare(sql) as Statement).run(...binds)
        return { meta: { changes: 0 } }
      },
    }
    return statement
  }
  return {
    prepare,
    async batch(statements: { run(): Promise<unknown> }[]) {
      const results = []
      for (const statement of statements) results.push(await statement.run())
      return results
    },
  } as unknown as D1Database
}

/** The INSERT statements a source file spells out in a template literal. */
function insertStatements(source: string): string[] {
  const found: string[] = []
  for (const match of source.matchAll(/`([^`]*)`/g)) {
    const literal = match[1]
    // Built at runtime, so there is no fixed column list to check.
    if (literal.includes('${')) continue
    // Skip DDL that db.prepare cannot introspect at prepare time.
    if (literal.includes('TRIGGER')) continue
    // Scratch tables of the guarded migrations (RAMBLER editions, ascent_claims
    // rebuild) and the legacy attendance table exist only inside their migration.
    if (literal.includes('rambler_editions_new') || literal.includes('ascent_claims_new')) continue
    if (literal.includes('attendance_verification_requests')) continue
    const at = literal.search(/\bINSERT\b/i)
    if (at !== -1) found.push(literal.slice(at).trim())
  }
  return found
}

const db = new DatabaseSync(':memory:')

beforeAll(async () => {
  await ensureSchema(schemaD1(db))
})

describe('INSERT statements in the Worker', () => {
  it('all prepare against the schema db.ts creates', () => {
    const failures: string[] = []
    let checked = 0

    for (const [path, source] of Object.entries(SOURCES)) {
      for (const sql of insertStatements(source)) {
        checked += 1
        try {
          db.prepare(sql)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          failures.push(`${path}: ${message}\n    ${sql.replace(/\s+/g, ' ')}`)
        }
      }
    }

    // A tighter extractor would otherwise pass by finding nothing.
    expect(checked).toBeGreaterThan(15)
    expect(failures).toEqual([])
  })
})
