// `node:sqlite` ships with Node itself and is the only way to run real queries
// against a real engine in a unit test. This local shape keeps the tests typed
// with or without an @types/node package in the tree.
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(path: string)
    close(): void
    exec(sql: string): void
    prepare(sql: string): {
      all(...params: unknown[]): Record<string, unknown>[]
      get(...params: unknown[]): Record<string, unknown> | undefined
      run(...params: unknown[]): { changes: number }
    }
  }
}
