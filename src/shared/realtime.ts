// In-process live updates for a plain Node host (Hostinger, VPS, Docker).
// One server process holds the rooms. A change in one request wakes the
// waiters in the same process at once. Restart loses the buffer; pages
// reload on next navigation. That is enough for carpool and RSVP notices.
//
// Shapes: publish(room, event, data) and subscribe(room, timeoutMs, signal)
// -> { seq, messages }. seq is per room and rises on each publish. subscribe
// returns at once when seq has moved past `since`, else waits up to timeoutMs
// (or until the client goes away). Callers keep the last seq they saw.

export type RealtimeMessage = {
  type: string
  room?: string
  event?: string
  data?: unknown
  [key: string]: unknown
}

type Waiter = {
  room: string
  wake: () => void
  cleanup: () => void
}

const MAX_ROOMS = 256
const MAX_MESSAGES_PER_ROOM = 50
const MAX_WAITERS = 512

export class RealtimeHub {
  private seqByRoom = new Map<string, number>()
  private bufferByRoom = new Map<string, RealtimeMessage[]>()
  private waiters = new Set<Waiter>()

  seq(room: string): number {
    return this.seqByRoom.get(room) ?? 0
  }

  publish(room: string, event: string, data: unknown): number {
    if (!room) return this.seq(room)
    let buffer = this.bufferByRoom.get(room)
    if (!buffer) {
      if (this.bufferByRoom.size >= MAX_ROOMS) {
        // Drop the oldest room. Listeners re-read on their next poll.
        const first = this.bufferByRoom.keys().next().value as string | undefined
        if (first) {
          this.bufferByRoom.delete(first)
          this.seqByRoom.delete(first)
        }
      }
      buffer = []
      this.bufferByRoom.set(room, buffer)
    }
    const seq = this.seq(room) + 1
    this.seqByRoom.set(room, seq)
    buffer.push({ type: event, room, event, data, seq })
    if (buffer.length > MAX_MESSAGES_PER_ROOM) buffer.splice(0, buffer.length - MAX_MESSAGES_PER_ROOM)
    for (const waiter of [...this.waiters]) {
      if (waiter.room === room) {
        this.waiters.delete(waiter)
        waiter.cleanup()
        waiter.wake()
      }
    }
    return seq
  }

  messagesSince(room: string, since: number): RealtimeMessage[] {
    const buffer = this.bufferByRoom.get(room) ?? []
    return buffer.filter((m) => Number(m.seq ?? 0) > since)
  }

  async subscribe(room: string, since: number, timeoutMs: number, signal?: AbortSignal): Promise<{ seq: number; messages: RealtimeMessage[] }> {
    const ready = this.messagesSince(room, since)
    if (ready.length) return { seq: this.seq(room), messages: ready }
    if (signal?.aborted) return { seq: this.seq(room), messages: [] }
    if (this.waiters.size >= MAX_WAITERS) return { seq: this.seq(room), messages: [] }
    const waitMs = Math.max(0, Math.min(timeoutMs || 25_000, 55_000))
    await new Promise<void>((resolve) => {
      const waiter: Waiter = {
        room,
        wake: resolve,
        cleanup: () => {},
      }
      const timer = setTimeout(() => {
        this.waiters.delete(waiter)
        cleanup()
        resolve()
      }, waitMs)
      const onAbort = () => {
        this.waiters.delete(waiter)
        cleanup()
        resolve()
      }
      const cleanup = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
      waiter.cleanup = cleanup
      signal?.addEventListener('abort', onAbort, { once: true })
      this.waiters.add(waiter)
    })
    return { seq: this.seq(room), messages: this.messagesSince(room, since) }
  }
}

/** One hub for the process. The Node server creates it and puts it on Env. */
export const realtimeHub = new RealtimeHub()

