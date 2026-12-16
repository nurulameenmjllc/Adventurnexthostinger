// The project ships no @types/node, but the integration test spawns wrangler via
// child_process. Declare just the surface it uses so typecheck can run.
declare module 'child_process' {
  export function spawnSync(
    command: string,
    args: string[],
    options?: { cwd?: string; stdio?: unknown; input?: string },
  ): { stdout?: { toString(): string } | null; stderr?: { toString(): string } | null; status?: number | null }
}
