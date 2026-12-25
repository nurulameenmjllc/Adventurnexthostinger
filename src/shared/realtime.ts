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
const MAX_WAITERS_PER_ROOM = 8
const MAX_WAIT_MS = 25_000
const DEFAULT_WAIT_MS = 25_000

export class RealtimeHub {
  private seqByRoom = new Map<string, number>()
  private bufferByRoom = new Map<string, RealtimeMessage[]>()
  private waiters = new Set<Waiter>()
  private waitersByRoom = new Map<string, number>()

  seq(room: string): number {
    return this.seqByRoom.get(room) ?? 0
  }

  publish(room: string, event: string, data: unknown): number {
    if (!room) return this.seq(room)
    let buffer = this.bufferByRoom.get(room)
    if (!buffer) {
      if (this.bufferByRoom.size >= MAX_ROOMS) {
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
        const count = this.waitersByRoom.get(room) ?? 0
        if (count > 0) this.waitersByRoom.set(room, count - 1)
        else this.waitersByRoom.delete(room)
        try { waiter.cleanup() } catch { /* ignore */ }
        try { waiter.wake() } catch { /* ignore */ }
      }
    }
    return seq
  }

  messagesSince(room: string, since: number): RealtimeMessage[] {
    const buffer = this.bufferByRoom.get(room) ?? []
    return buffer.filter((m) => Number(m.seq ?? 0) > since)
  }

  async subscribe(
    room: string,
    since: number,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ seq: number; messages: RealtimeMessage[] }> {
    // Validate room
    if (!room || typeof room !== 'string' || room.length > 200) {
      return { seq: 0, messages: [] }
    }

    // Validate since
    if (!Number.isFinite(since) || since < 0) {
      since = 0
    }
    since = Math.floor(since)

    // Check if messages are already available
    const ready = this.messagesSince(room, since)
    if (ready.length) return { seq: this.seq(room), messages: ready }

    // Check if signal is already aborted
    if (signal?.aborted) return { seq: this.seq(room), messages: [] }

    // Check global waiter limit
    if (this.waiters.size >= MAX_WAITERS) {
      return { seq: this.seq(room), messages: [] }
    }

    // Check per-room waiter limit
    const roomWaiterCount = this.waitersByRoom.get(room) ?? 0
    if (roomWaiterCount >= MAX_WAITERS_PER_ROOM) {
      return { seq: this.seq(room), messages: [] }
    }

    // Enforce hard server-side timeout of no more than 25 seconds. A wait of 0
    // (an immediate check) stays 0 instead of falling back to the default.
    const waitMs = Math.max(0, Math.min(Number.isFinite(timeoutMs) ? timeoutMs : DEFAULT_WAIT_MS, MAX_WAIT_MS))

    let resolved = false
    let waiter: Waiter | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let abortListener: (() => void) | null = null

    try {
      await new Promise<void>((resolve) => {
        waiter = {
          room,
          wake: () => {
            if (resolved) return
            resolved = true
            resolve()
          },
          cleanup: () => {},
        }

        const cleanup = () => {
          if (timer) {
            clearTimeout(timer)
            timer = null
          }
          if (signal && abortListener) {
            try {
              signal.removeEventListener('abort', abortListener)
            } catch {
              // Ignore errors removing listener
            }
          }
        }

        const onAbort = () => {
          cleanup()
          if (waiter) {
            this.waiters.delete(waiter)
            const count = this.waitersByRoom.get(room) ?? 0
            if (count > 0) this.waitersByRoom.set(room, count - 1)
            else this.waitersByRoom.delete(room)
          }
          if (!resolved) {
            resolved = true
            resolve()
          }
        }
        abortListener = onAbort

        waiter.cleanup = cleanup

        timer = setTimeout(() => {
          cleanup()
          if (waiter) {
            this.waiters.delete(waiter)
            const count = this.waitersByRoom.get(room) ?? 0
            if (count > 0) this.waitersByRoom.set(room, count - 1)
            else this.waitersByRoom.delete(room)
          }
          if (!resolved) {
            resolved = true
            resolve()
          }
        }, waitMs)

        // Register abort listener safely
        if (signal) {
          try {
            signal.addEventListener('abort', onAbort, { once: true })
          } catch {
            // If addEventListener fails, the timer will still fire
          }
        }

        // Add waiter to tracking sets
        this.waiters.add(waiter)
        this.waitersByRoom.set(room, roomWaiterCount + 1)
      })
    } catch (error) {
      // Clean up on any error
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (waiter) {
        this.waiters.delete(waiter)
        const count = this.waitersByRoom.get(room) ?? 0
        if (count > 0) this.waitersByRoom.set(room, count - 1)
        else this.waitersByRoom.delete(room)
      }
      if (signal && abortListener) {
        try {
          signal.removeEventListener('abort', abortListener)
        } catch {
          // Ignore
        }
      }
      // Return empty result instead of throwing
      return { seq: this.seq(room), messages: [] }
    }

    // Re-check messages after waiting
    return { seq: this.seq(room), messages: this.messagesSince(room, since) }
  }
}

/** One hub for the process. The Node server creates it and puts it on Env. */
export const realtimeHub = new RealtimeHub()
