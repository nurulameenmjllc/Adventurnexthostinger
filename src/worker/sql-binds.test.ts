import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import { placeholderCount } from './test-d1'

/**
 * A statement's column list can be checked by preparing it (sql-inserts.test.ts),
 * but the number of values handed to `.bind()` cannot: SQLite validates that only
 * when the statement runs, and node:sqlite does not even complain when too few
 * parameters are supplied — the missing ones bind as NULL, so a route test can
 * happily write NULL into a NOT NULL column and still pass. Extra parameters do
 * throw ("column index out of range"), but only on the code path that ran.
 *
 * So this test reads the Worker source and compares, for every statement written
 * as a string literal and bound in the same expression, the `?` placeholders in
 * the SQL with the arguments passed to `.bind()`. It uses the TypeScript parser
 * rather than a regex so multi-line chains, calls like `now()` and strings
 * containing `?` are counted the way JavaScript counts them.
 *
 * It also flags the other half of the same failure: a literal statement with
 * placeholders that is prepared and run without any `.bind()` in its chain, which
 * also binds NULLs rather than failing. Statements are bound in the same
 * expression throughout this codebase, so one look at the chain is enough; a
 * statement prepared into a variable and bound later would need a wider check.
 *
 * What it cannot see: statements assembled at runtime (`${...}`) and binds built
 * with a spread (`...binds`) — those really are the route tests' job, which the
 * stub in test-d1.ts now enforces anyway.
 */

/** Source of every Worker module, read as text. Test files are the fixtures here,
 *  not the subjects. */
const SOURCES = Object.fromEntries(
  Object.entries(import.meta.glob('./**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>).filter(
    ([path]) => !path.endsWith('.test.ts'),
  ),
)

export interface BindMismatch {
  file: string
  line: number
  bound: number
  placeholders: number
  sql: string
}

export interface BindStats {
  checked: number
  skipped: number
}

/** A string literal's text, or null when the expression is built at runtime. */
function sqlLiteral(node: ts.Expression | undefined): string | null {
  if (!node) return null
  if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) return node.text
  return null
}

/** The SQL text passed to `prepare(...)`, when it is a plain string literal. */
function preparedLiteral(node: ts.Expression): string | null {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null
  if (node.expression.name.text !== 'prepare') return null
  return sqlLiteral(node.arguments[0])
}

/** True when `.bind()` appears anywhere on the chain this call belongs to. */
function isBound(node: ts.Node): boolean {
  let current: ts.Node = node
  for (;;) {
    const parent = current.parent
    if (!parent) return false
    if (ts.isPropertyAccessExpression(parent) && parent.expression === current) {
      if (parent.name.text === 'bind') return true
      current = parent
      continue
    }
    if (ts.isCallExpression(parent) && parent.expression === current) {
      current = parent
      continue
    }
    if (
      ts.isAwaitExpression(parent) ||
      ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isNonNullExpression(parent)
    ) {
      current = parent
      continue
    }
    return false
  }
}

/** Every literal statement, with the arity of the `.bind()` that feeds it. */
export function checkSource(file: string, text: string, stats: BindStats): BindMismatch[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const mismatches: BindMismatch[] = []

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'bind') {
      const sql = preparedLiteral(node.expression.expression)
      // A spread hides the count, and an assembled statement has no fixed one.
      if (sql === null || node.arguments.some((argument) => ts.isSpreadElement(argument))) {
        stats.skipped += 1
      } else {
        stats.checked += 1
        const placeholders = placeholderCount(sql)
        if (node.arguments.length !== placeholders) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
          mismatches.push({ file, line: line + 1, bound: node.arguments.length, placeholders, sql: sql.replace(/\s+/g, ' ').trim() })
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(source)
  return mismatches
}

export interface UnboundStatement {
  file: string
  line: number
  placeholders: number
  sql: string
}

/** Literal statements that carry placeholders but are never bound. */
export function checkUnbound(file: string, text: string, stats: { prepared: number }): UnboundStatement[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const unbound: UnboundStatement[] = []

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'prepare') {
      const sql = sqlLiteral(node.arguments[0])
      if (sql !== null) {
        const placeholders = placeholderCount(sql)
        if (placeholders > 0) {
          stats.prepared += 1
          if (!isBound(node)) {
            // The line of `prepare(` itself, not of the receiver that opens the chain.
            const { line } = source.getLineAndCharacterOfPosition(node.expression.name.getStart(source))
            unbound.push({ file, line: line + 1, placeholders, sql: sql.replace(/\s+/g, ' ').trim() })
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(source)
  return unbound
}

describe('bind arity of literal statements', () => {
  it('binds every literal statement to its own placeholders', () => {
    const stats: BindStats = { checked: 0, skipped: 0 }
    const prepared = { prepared: 0 }
    const problems: string[] = []

    for (const [path, text] of Object.entries(SOURCES)) {
      problems.push(
        ...checkSource(path, text, stats).map(
          (m) => `${m.file}:${m.line} bound ${m.bound} values to ${m.placeholders} placeholders\n    ${m.sql}`,
        ),
        ...checkUnbound(path, text, prepared).map(
          (u) => `${u.file}:${u.line} ${u.placeholders} placeholder(s) never bound\n    ${u.sql}`,
        ),
      )
    }

    // Narrower extractors would otherwise pass by finding nothing.
    expect(stats.checked).toBeGreaterThan(200)
    expect(prepared.prepared).toBeGreaterThan(200)
    expect(problems).toEqual([])
  })

  it('flags a statement with too few values bound', () => {
    const found = checkSource(
      'sample.ts',
      'db.prepare(`INSERT INTO trips (id, title) VALUES (?, ?)`).bind(id)\n',
      { checked: 0, skipped: 0 },
    )
    expect(found).toEqual([
      {
        file: 'sample.ts',
        line: 1,
        bound: 1,
        placeholders: 2,
        sql: 'INSERT INTO trips (id, title) VALUES (?, ?)',
      },
    ])
  })

  it('flags a statement prepared with placeholders but never bound', () => {
    const stats = { prepared: 0 }
    const found = checkUnbound(
      'sample.ts',
      [
        'const row = await db',
        '  .prepare(`SELECT id FROM trips WHERE id = ?`)',
        '  .first()',
        'db.prepare(`SELECT 1`).all()',
        "db.prepare(`DELETE FROM trips WHERE id = ?`).bind(id).run()",
        '',
      ].join('\n'),
      stats,
    )

    expect(stats.prepared).toBe(2)
    expect(found).toEqual([
      {
        file: 'sample.ts',
        line: 2,
        placeholders: 1,
        sql: 'SELECT id FROM trips WHERE id = ?',
      },
    ])
  })

  it('counts a `?` inside a string or comment as text, not a placeholder', () => {
    const stats = { checked: 0, skipped: 0 }
    const found = checkSource(
      'sample.ts',
      ['db', '  .prepare(', '    `UPDATE logs SET notes = ? WHERE notes LIKE "%?%" -- ?`', '  )', '  .bind(note)', '  .run()', ''].join(
        '\n',
      ),
      stats,
    )
    expect({ stats, found }).toEqual({ stats: { checked: 1, skipped: 0 }, found: [] })
  })
})
