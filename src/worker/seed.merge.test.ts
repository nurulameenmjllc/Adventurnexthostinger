import { describe, expect, it } from 'vitest'

import { mergeDuplicateTrails } from './seed'

/** Records the statements a merge issues against a duplicate pair. */
function fakeDb() {
  const state = { claimed: false, prepared: [] as string[], batches: [] as number[] }
  const rows = [
    // Two copies of the same imported route: one with a track and one ascent, one bare.
    { id: 'ae-trail-a', name: 'Free Hike - Dubai', region: 'Dubai', km: 7.5, created_at: 1, has_track: 1, ascents: 3 },
    { id: 'ae-trail-b', name: 'free hike - dubai ', region: 'Dubai', km: 7.5, created_at: 2, has_track: 0, ascents: 0 },
  ]
  const make = (sql: string): Record<string, unknown> => ({
    bind: () => make(sql),
    first: async () => (/community_meta WHERE key = \?/.test(sql) && state.claimed ? { ok: 1 } : null),
    run: async () => {
      if (/INSERT OR IGNORE INTO community_meta/.test(sql)) {
        if (state.claimed) return { meta: { changes: 0 } }
        state.claimed = true
        return { meta: { changes: 1 } }
      }
      return { meta: { changes: 1 } }
    },
    all: async () =>
      /FROM trails t WHERE t\.id LIKE 'ae-trail-%'/.test(sql) ? { results: state.claimed ? rows : rows } : { results: [] },
  })
  const db = {
    prepare(sql: string) {
      state.prepared.push(sql)
      return make(sql)
    },
    batch: async (statements: unknown[]) => {
      state.batches.push(statements.length)
      return []
    },
  }
  return { db: db as unknown as D1Database, state }
}

const deletes = (sql: string[]) => sql.filter((s) => /DELETE FROM trails WHERE id = \?/.test(s)).length

describe('mergeDuplicateTrails claim', () => {
  it('merges once, moving trips and logs before deleting the copy', async () => {
    const { db, state } = fakeDb()
    await mergeDuplicateTrails(db)
    expect(state.claimed).toBe(true)
    expect(deletes(state.prepared)).toBe(1)
    const moved = state.prepared.filter((s) => /UPDATE (trips SET trail_id|logs SET trail_id)/.test(s))
    expect(moved).toHaveLength(2)
    // Batched in one go at merge time.
    expect(state.batches).toHaveLength(1)
  })

  it('does nothing on later calls, so the library read stays write-free', async () => {
    const { db, state } = fakeDb()
    await mergeDuplicateTrails(db)
    const preparedAfterFirstRun = state.prepared.length
    const batchesAfterFirstRun = state.batches.length

    await mergeDuplicateTrails(db)
    await mergeDuplicateTrails(db)

    // Only the claim probe is prepared; nothing destructive is even built.
    expect(state.prepared.slice(preparedAfterFirstRun).every((s) => /SELECT 1 AS ok FROM community_meta/.test(s))).toBe(true)
    expect(state.batches).toHaveLength(batchesAfterFirstRun)
  })
})
