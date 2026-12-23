// A D1-shaped database over a local SQLite file, for hosting that has no D1.
//
// The app was written against the D1 API (`prepare().bind().all()/first()/run()`
// plus `batch()`), and D1 *is* SQLite, so the same SQL runs unchanged here.
// This adapter gives any Node host — a VPS, a container, a PaaS — the same
// contract the Workers deployment gets from Cloudflare, with the data in one
// file the operator owns and can back up with the rest of the server.
//
// Statements run lazily (at first()/all()/run()), never inside prepare(): the
// schema is created on the first request, so a statement prepared against a
// brand-new database must not be parsed until the tables exist. That matches
// how the test double in src/worker/test-d1.ts behaves.
//
// Meta numbers: D1 reports rows read/written and changes. node:sqlite reports
// changes but not rows read, so rows_read is the row count for reads and 0 for
// writes. The home route reports it in a header when asked; on Node it is an
// approximation, which is honest enough for a local diagnostic.
//
// Transactions: D1's batch runs every statement or none. This adapter opens an
// explicit BEGIN/COMMIT pair around a batch so a failure rolls the whole batch
// back, matching D1. A batch inside another batch joins the open transaction.
import { DatabaseSync } from 'node:sqlite'

interface RunInfo {
  changes: number
}

/** node:sqlite's StatementSync, as far as this adapter uses it. The project
 *  declares the module in src/worker/node-sqlite.d.ts; the shape there is
 *  narrower, so the casts below keep each call site explicit. */
interface StatementSyncLike {
  run(...params: unknown[]): RunInfo
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}

interface D1ResultLike {
  results: Record<string, unknown>[]
  success: boolean
  meta: { changes: number; rows_read: number; rows_written: number; duration: number }
}

class SqliteStatement {
  readonly #db: DatabaseSync
  readonly #sql: string
  #binds: unknown[] = []

  constructor(db: DatabaseSync, sql: string) {
    // Held, not prepared: node:sqlite parses at prepare, and a CREATE earlier
    // in a batch must be in place before a later statement is parsed.
    this.#db = db
    this.#sql = sql
  }

  bind(...values: unknown[]): this {
    this.#binds = values
    return this
  }

  #params(): unknown[] {
    // node:sqlite throws on undefined. D1 binds a missing value as NULL, and a
    // route that binds undefined means NULL in practice, so normalise here
    // rather than failing a request the Workers deployment would allow.
    return this.#binds.map((value) => (value === undefined ? null : value))
  }

  #open(): StatementSyncLike {
    return this.#db.prepare(this.#sql) as unknown as StatementSyncLike
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const row = this.#open().get(...this.#params()) as T | undefined
    return row ?? null
  }

  async all<T = Record<string, unknown>>(): Promise<D1ResultLike & { results: T[] }> {
    const results = this.#open().all(...this.#params()) as unknown as T[]
    return {
      results,
      success: true,
      meta: { changes: 0, rows_read: results.length, rows_written: 0, duration: 0 },
    } as D1ResultLike & { results: T[] }
  }

  async run(): Promise<D1ResultLike> {
    const info = this.#open().run(...this.#params())
    const changes = Number(info.changes ?? 0)
    return {
      results: [],
      success: true,
      meta: { changes, rows_read: 0, rows_written: changes, duration: 0 },
    }
  }

  /** The SQL text, so batch() can tell reads from writes without re-parsing. */
  sqlText(): string {
    return this.#sql
  }
}

function isSelectLike(sql: string): boolean {
  const first = sql.trimStart().split(/[\s(]/, 1)[0]?.toUpperCase() ?? ''
  return first === 'SELECT' || first === 'WITH' || first === 'PRAGMA'
}

export class SqliteDatabase {
  readonly #db: DatabaseSync
  #txDepth = 0

  private constructor(db: DatabaseSync) {
    this.#db = db
  }

  static open(path: string): SqliteDatabase {
    const db = new DatabaseSync(path)
    // WAL lets a reader and the scheduled sweeps overlap without one blocking
    // the other; synchronous NORMAL keeps a crash from corrupting the file. A
    // single-file deployment trades managed durability for owning the file, so
    // this is the honest default. busy_timeout makes SQLite wait briefly
    // instead of immediately failing with SQLITE_BUSY when a write lock is held.
    try {
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA synchronous = NORMAL')
      db.exec('PRAGMA foreign_keys = ON')
      db.exec('PRAGMA busy_timeout = 5000')
    } catch {
      // ':memory:' databases report some pragmas as no-ops; never fail to open.
    }
    return new SqliteDatabase(db)
  }

  prepare(sql: string): SqliteStatement {
    return new SqliteStatement(this.#db, sql)
  }

  async batch(statements: SqliteStatement[]): Promise<D1ResultLike[]> {
    const own = this.#txDepth === 0
    if (own) {
      this.#db.exec('BEGIN')
      this.#txDepth += 1
    }
    try {
      const out: D1ResultLike[] = []
      for (const statement of statements) {
        // Run through each statement's own method so binds and meta are the
        // same as a lone call. isSelectLike decides read vs write: D1 batch
        // results carry the rows for reads, and none for writes.
        if (isSelectLike(statement.sqlText())) out.push(await statement.all())
        else out.push(await statement.run())
      }
      if (own) this.#db.exec('COMMIT')
      return out
    } catch (error) {
      if (own) {
        try {
          this.#db.exec('ROLLBACK')
        } catch {
          // Already rolled back by SQLite; surface the original error.
        }
      }
      throw error
    } finally {
      if (own) this.#txDepth -= 1
    }
  }

  /** Close the underlying file. Graceful shutdown calls this. */
  close(): void {
    ;(this.#db as unknown as { close?: () => void }).close?.()
  }
}

export function openSqliteDatabase(path: string): D1Database {
  return SqliteDatabase.open(path) as unknown as D1Database
}
