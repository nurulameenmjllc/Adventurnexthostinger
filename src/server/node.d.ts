// Minimal Node declarations for the portable server entry point.
//
// The project deliberately has no @types/node (see src/worker/node-sqlite.d.ts):
// the app runs on Workers, where Node APIs are not the contract. The Node entry
// in src/server/ is the one place that needs them, and it needs only a handful.
// Declaring just those keeps the Workers types the single source of truth for
// the app itself, while letting tsc check the server files. Each declaration
// is limited to the members the server actually calls.

declare module 'node:fs' {
  export function existsSync(path: string): boolean
  export function copyFileSync(src: string, dest: string): void
  export function mkdtempSync(prefix: string): string
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function readFileSync(path: string): Uint8Array
  export function readdirSync(path: string): string[]
  export function readdirSync(path: string, options: { recursive: true }): string[]
  export function rmSync(path: string, options?: { force?: boolean; recursive?: boolean }): void
  export function statSync(path: string): { isFile(): boolean; isDirectory(): boolean; size: number; mtime: Date }
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: Uint8Array | string): void
}

declare module 'node:os' {
  export function tmpdir(): string
}

declare module 'node:path' {
  export function basename(path: string): string
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  export function resolve(...parts: string[]): string
  export function extname(path: string): string
  export const sep: string
}

declare module 'node:child_process' {
  export interface ChildProcessLike {
    pid: number
    kill(signal?: string): boolean
    on(event: 'exit' | 'error', listener: (...args: never[]) => void): ChildProcessLike
    stdout: { on(event: 'data', listener: (chunk: Buffer) => void): void } | null
    stderr: { on(event: 'data', listener: (chunk: Buffer) => void): void } | null
  }
  export function spawn(
    command: string,
    args?: string[],
    options?: { cwd?: string; env?: Record<string, string | undefined>; stdio?: string[] | string },
  ): ChildProcessLike
  export function spawnSync(
    command: string,
    args?: string[],
    options?: { cwd?: string; env?: Record<string, string | undefined>; encoding?: string },
  ): { status: number | null; stdout: string; stderr: string; error?: Error }
}

declare module 'node:url' {
  export function fileURLToPath(url: URL | string): string
}

declare module 'node:crypto' {
  export function createHash(algorithm: string): {
    update(data: Uint8Array | string): { digest(encoding: 'hex'): string }
  }
  export function randomBytes(size: number): Uint8Array
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean
}

declare module 'node:net' {
  export function createServer(): {
    on(event: string, listener: (...args: never[]) => void): void
    listen(port: number, host: string, callback?: () => void): void
    address(): { port: number } | string | null
    close(callback?: () => void): void
  }
}

declare module 'node:http' {
  export interface ServerLike {
    close(callback?: (error?: Error) => void): void
    listen(port: number, hostname: string, callback?: () => void): unknown
  }
}

declare module '@hono/node-server' {
  import type { ServerLike } from 'node:http'
  export function serve(
    options: {
      fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response
      port?: number
      hostname?: string
    },
    listeningListener?: () => void,
  ): ServerLike
  export {}
}

declare const process: {
  env: Record<string, string | undefined>
  cwd(): string
  execPath: string
  argv: string[]
  on(event: string, listener: () => void): void
  exit(code?: number): never
}
