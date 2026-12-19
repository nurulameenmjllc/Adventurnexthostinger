import { describe, expect, it } from 'vitest'
import { RealtimeHub } from './realtime'

describe('RealtimeHub (Node host live updates)', () => {
  it('wakes a waiting poller at once when a carpool change is published', async () => {
    const hub = new RealtimeHub()
    const waiting = hub.subscribe('trip:t1', 0, 5_000)
    await new Promise((r) => setTimeout(r, 20))
    hub.publish('trip:t1', 'rsvp_update', { tripId: 't1', kind: 'carpool' })
    const result = await waiting
    expect(result.seq).toBe(1)
    expect(result.messages).toHaveLength(1)
    expect(result.messages[0]?.event).toBe('rsvp_update')
    expect((result.messages[0]?.data as { kind?: string })?.kind).toBe('carpool')
  })

  it('ignores other rooms and other signals', async () => {
    const hub = new RealtimeHub()
    const seq = hub.publish('trip:other', 'rsvp_update', { tripId: 'other' })
    expect(seq).toBe(1)
    expect(hub.seq('trip:t1')).toBe(0)
    expect(hub.messagesSince('trip:t1', 0)).toHaveLength(0)
  })

  it('returns an empty result when the wait ends with no change', async () => {
    const hub = new RealtimeHub()
    const result = await hub.subscribe('trip:t1', 3, 30)
    expect(result.seq).toBe(0)
    expect(result.messages).toHaveLength(0)
  })

  it('returns at once when the client goes away', async () => {
    const hub = new RealtimeHub()
    const controller = new AbortController()
    const waiting = hub.subscribe('trip:t1', 0, 60_000, controller.signal)
    setTimeout(() => controller.abort(), 20)
    const started = Date.now()
    const result = await waiting
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(result.messages).toHaveLength(0)
  })

  it('keeps only a short buffer per room', async () => {
    const hub = new RealtimeHub()
    for (let i = 0; i < 80; i++) hub.publish('trip:t1', 'rsvp_update', { i })
    const messages = hub.messagesSince('trip:t1', 0)
    expect(messages).toHaveLength(50)
    expect(Number(messages[0]?.seq)).toBe(31)
    expect(hub.seq('trip:t1')).toBe(80)
  })
})
