// The Sites realtime helper is generated as plain JavaScript
// (freebuff-realtime/browser.js, copied here). This declaration gives typecheck
// the surface connectRealtime actually uses.

export type RealtimeMessage = {
  type: 'ready' | 'broadcast' | 'presence' | 'presence_update' | 'rsvp_update' | (string & {})
  [key: string]: unknown
}

export type RealtimeConnection = {
  broadcast(event: string, data: unknown): boolean
  presence(data: unknown): boolean
  close(): void
}

export function connectRealtime(options: {
  ticketUrl?: string
  room: string
  onMessage?: (message: RealtimeMessage) => void
  onStatus?: (status: string) => void
  websocketUrl?: (url: string) => string
}): RealtimeConnection
