import { DatabaseSync } from 'node:sqlite'
import ts from 'typescript'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import { sqliteD1 } from './test-d1'

/**
 * A schema statement once shipped with a SQL `COMMENT` clause (and a stray `//`
 * inside its template), so the first CREATE failed on every request that
 * reached the database and even `GET /api/me` answered 500. The suite never ran
 * db.ts's own DDL until a route happened to ask for it.
 *
 * SQLite validates a statement when it is prepared, so this prepares every SQL
 * statement db.ts spells out against the schema db.ts builds. A CREATE, ALTER,
 * INSERT or query that cannot be parsed — or that names a table or column the
 * schema does not have — fails here instead of in production. This is also how
 * the dead `SOCIAL_EVENTS_SELECT` (an unused join to a `v` alias that never
 * existed) was found.
 *
 * What it cannot see: the value an interpolation computes. Statements built
 * with `${...}` are prepared with a filler in that slot; the fixed SQL around it
 * still has to parse. The guarded DDL whose table or column is chosen at
 * runtime cannot be written any of those ways and is skipped explicitly.
 */

const SQL_START = /^\s*(SELECT|INSERT|REPLACE|UPDATE|DELETE|CREATE|ALTER|DROP|WITH|PRAGMA)\b/i

/** DDL whose table or column is only known at runtime. */
const RUNTIME_DDL = /^\s*(ALTER TABLE|PRAGMA)\b/i

/** A migration a fresh schema already satisfies, run guarded by db.ts. */
const GUARDED_ADD_COLUMN = /^\s*ALTER TABLE \S+ ADD COLUMN\b/i

/** Scratch tables of the RAMBLER and ascent_claims rebuilds, and the legacy
 *  attendance table, exist only inside their guarded migrations. */
const MIGRATION_SCRATCH_TABLE = /\b(rambler_editions_new|ascent_claims_new|attendance_verification_requests)\b/i

/** Fillers an interpolation might stand for: an expression, a clause, a number. */
const FILLERS = ['NULL', '', '1']

type Literal = { line: number; sql: string }
/** A template statement, split at its interpolations. */
type Assembled = { line: number; parts: string[] }

const SOURCE = (import.meta.glob('./db.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)[
  './db.ts'
]
if (!SOURCE) throw new Error('could not read db.ts as text')

function statementsIn(text: string): { literal: Literal[]; assembled: Assembled[] } {
  const source = ts.createSourceFile('db.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const literal: Literal[] = []
  const assembled: Assembled[] = []
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1

  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const sql = node.text.trim()
      if (SQL_START.test(sql)) literal.push({ line: lineOf(node), sql })
    } else if (ts.isTemplateExpression(node)) {
      if (SQL_START.test(node.head.text.trim())) {
        // The cooked text between the interpolations, so a filler can stand in
        // for what the code computes.
        const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)]
        assembled.push({ line: lineOf(node), parts })
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(source)
  return { literal, assembled }
}

const { literal, assembled } = statementsIn(SOURCE)

const db = new DatabaseSync(':memory:')

beforeAll(async () => {
  // The real schema pass, guarded ALTERs and cleanup included: a statement is
  // also exercised here as it actually runs.
  await ensureSchema(sqliteD1(db))
})

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

describe('every SQL statement in db.ts', () => {
  it('is found in the source', () => {
    // A looser extractor would otherwise pass by finding nothing.
    expect(literal.length).toBeGreaterThan(150)
    expect(assembled.length).toBeGreaterThan(4)
  })

  it('prepares the statements written in full', () => {
    const failures: string[] = []
    for (const { line, sql } of literal) {
      if (MIGRATION_SCRATCH_TABLE.test(sql)) continue
      try {
        db.prepare(sql)
      } catch (error) {
        const message = messageOf(error)
        // A migration that adds a column the CREATE now includes fails with
        // "duplicate column name" on a fresh schema; db.ts runs it guarded.
        if (GUARDED_ADD_COLUMN.test(sql) && /duplicate column name/i.test(message)) continue
        failures.push(`db.ts:${line} ${message}\n    ${sql.replace(/\s+/g, ' ').trim().slice(0, 240)}`)
      }
    }
    expect(failures).toEqual([])
  })

  it('prepares the statements with a filler where the runtime value goes', () => {
    const failures: string[] = []
    for (const { line, parts } of assembled) {
      if (RUNTIME_DDL.test(parts[0])) continue
      const prepared = FILLERS.some((filler) => {
        try {
          db.prepare(parts.join(filler))
          return true
        } catch {
          return false
        }
      })
      if (!prepared) {
        failures.push(`db.ts:${line} does not parse with ${FILLERS.join(', ')}\n    ${parts.join('NULL').replace(/\s+/g, ' ').trim().slice(0, 240)}`)
      }
    }
    expect(failures).toEqual([])
  })

  it('leaves out only the DDL whose table or column is chosen at runtime', () => {
    const skipped = assembled.filter(({ parts }) => RUNTIME_DDL.test(parts[0]))
    expect(skipped.length).toBeGreaterThan(0)
    for (const { line, parts } of skipped) expect(parts.join('NULL'), `db.ts:${line}`).toMatch(RUNTIME_DDL)
  })
})
