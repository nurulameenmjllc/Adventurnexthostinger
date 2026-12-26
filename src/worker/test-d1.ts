import type { DatabaseSync } from 'node:sqlite'

/**
 * A D1-shaped wrapper around node:sqlite for route tests. The route's SQL really
 * runs, so a typo in a statement (the `p.category` that shipped) throws here
 * instead of only in production, and db.batch returns results in statement order.
 *
 * The statements are prepared lazily: a CREATE earlier in a batch has to be in
 * place before a later statement is parsed.
 *
 * Pass `cost` to count what a request spends — statements prepared and rows
 * returned — which is how the home-load budget is measured. Each result also
 * carries D1's `meta.rows_read`, so the home route's own read report is
 * exercised rather than trusted.
 *
 * Every statement is checked against its `?` placeholders, because D1 would
 * otherwise accept a short bind list and quietly write NULLs.
 */

export interface QueryCost {
  statements: number
  rows: number
}

export function newQueryCost(): QueryCost {
  return { statements: 0, rows: 0 }
}

/** Milliseconds in one day, for test times like `now + 7 * DAY_MS`. */
export const DAY_MS = 86_400_000

/** The calendar date `years` years before today, as YYYY-MM-DD. */
export function dateYearsAgo(years: number): string {
  const d = new Date()
  d.setFullYear(d.getFullYear() - years)
  return d.toISOString().slice(0, 10)
}

/**
 * The `?` placeholders in a statement, ignoring quoted text and `--` comments.
 *
 * node:sqlite does not complain when too few parameters are supplied — the
 * missing ones bind as NULL, so a route test could pass while writing NULL into
 * a column that never allows it. Extra parameters fail, but only on the path
 * that ran. Counting here lets the stub reject a wrong `.bind()` when the
 * statement runs, which also covers statements the source scan in
 * sql-binds.test.ts cannot read (assembled with `${...}` or bound with a spread).
 */
export function placeholderCount(sql: string): number {
  let count = 0
  let quote: string | null = null
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i]
    if (quote) {
      if (char === quote) {
        // A doubled quote is an escaped one, still inside the string.
        if (sql[i + 1] === quote) i += 1
        else quote = null
      }
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char
      continue
    }
    if (char === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1
      continue
    }
    if (char === '?') count += 1
  }
  return count
}

function arityError(sql: string, bound: number, expected: number): Error {
  return new Error(`bind() got ${bound} value(s) for ${expected} placeholder(s): ${sql.replace(/\s+/g, ' ').trim()}`)
}

/** node:sqlite's StatementSync, as far as this stub uses it. */
interface Statement {
  run(...params: unknown[]): { changes: number }
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}

export function sqliteD1(db: DatabaseSync, cost?: QueryCost): D1Database {
  const prepare = (sql: string) => {
    if (cost) cost.statements += 1
    const expected = placeholderCount(sql)
    let binds: unknown[] = []
    /** Checked when the statement runs: that is the moment D1 would quietly bind
     *  NULLs, and it also covers a statement run without a `.bind()` at all. */
    const checkArity = () => {
      if (binds.length !== expected) throw arityError(sql, binds.length, expected)
    }
    const statement = {
      bind(...values: unknown[]) {
        binds = values
        return statement
      },
      async first<T = Record<string, unknown>>() {
        checkArity()
        const row = (db.prepare(sql) as unknown as Statement).get(...binds) as T | undefined
        if (cost && row !== undefined && row !== null) cost.rows += 1
        return row ?? null
      },
      async all<T = Record<string, unknown>>() {
        checkArity()
        const trimmed = sql.trim().toUpperCase()
        const isRead = trimmed.startsWith('SELECT') || trimmed.startsWith('WITH') || trimmed.startsWith('PRAGMA') || trimmed.startsWith('EXPLAIN')
        if (isRead) {
          const results = (db.prepare(sql) as unknown as Statement).all(...binds) as T[]
          if (cost) cost.rows += results.length
          return { results, meta: { rows_read: results.length, rows_written: 0, changes: 0 } }
        }
        const info = (db.prepare(sql) as unknown as Statement).run(...binds)
        const changes = Number(info.changes ?? 0)
        return { results: [] as T[], meta: { rows_read: 0, rows_written: changes, changes } }
      },
      async run() {
        checkArity()
        const info = (db.prepare(sql) as unknown as Statement).run(...binds)
        const changes = Number(info.changes ?? 0)
        return { meta: { changes, rows_read: 0, rows_written: changes } }
      },
    }
    return statement
  }

  return {
    prepare,
    async batch(statements: { all(): Promise<unknown> }[]) {
      db.exec('BEGIN')
      try {
        const results = []
        for (const statement of statements) results.push(await statement.all())
        db.exec('COMMIT')
        return results
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
  } as unknown as D1Database
}
