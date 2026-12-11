// The Sites deployer generates freebuff-realtime-server.js beside the Worker at
// build time; this declaration gives typecheck the two functions index.ts
// imports instead of treating them as untyped CommonJS.
import type { Env } from './env'

/** The ticket the browser dials, shaped by the realtime helper. */
export type RealtimeTicket = Record<string, unknown>

export function createRealtimeTicket(
  env: Env,
  options: {
    room: string
    userId: string
    origin: string
    publish?: boolean
    presence?: boolean
  },
): Promise<RealtimeTicket>

export function publishRealtime(
  env: Env,
  options: { room: string; event: string; data: unknown },
): Promise<void>
