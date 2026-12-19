import { describe, expect, it } from 'vitest'

import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'

import { resetStaleUnder18Defaults, cleanTrip } from './routes/trips'
import type { TripInput } from './routes/trips'

type FakeStatement = {
  run(): { meta: { changes: number } }
  bind(...values: unknown[]): FakeStatement
}

class ReadOnlyD1Db {
  rows: Record<string, { id: string; meet_at: number; under_18: string | null; supervision: string | null }> = {}

  constructor(rows: { id: string; under_18: string | null }[]) {
    for (const row of rows) {
      this.rows[row.id] = { id: row.id, meet_at: Date.now(), under_18: row.under_18, supervision: null }
    }
  }

  prepare(sql: string) {
    if (!sql.includes(`UPDATE trips SET under_18 = 'parent_accompanying', supervision = 'parent_mandatory'`)) {
      throw new Error(`Unexpected SQL: ${sql}`)
    }
    if (!sql.includes(`WHERE under_18 = 'allowed'`)) {
      throw new Error(`Expected the normalization to target only stale 'allowed' rows`)
    }
    const self = this
    const stmt: FakeStatement = {
      run(): { meta: { changes: number } } {
        let changed = 0
        for (const id of Object.keys(self.rows)) {
          if (self.rows[id].under_18 === 'allowed') {
            self.rows[id].under_18 = 'parent_accompanying'
            self.rows[id].supervision = 'parent_mandatory'
            changed++
          }
        }
        return { meta: { changes: changed } }
      },
      // D1PreparedStatement.bind returns the same statement so the chain
      // prepare(...).bind(...).run() works in resetStaleUnder18Defaults.
      bind: () => stmt,
    }
    return stmt as unknown as D1PreparedStatement
  }

  /** resetStaleUnder18Defaults only writes rows, which this fake models. */
  asD1() {
    return this as unknown as D1Database
  }
}

describe('resetStaleUnder18Defaults', () => {
  it('only rewrites the stale default, and leaves a deliberate choice alone', async () => {
    const db = new ReadOnlyD1Db([
      { id: 'seed-allowed', under_18: 'allowed' },
      { id: 'seed-not_allowed', under_18: 'not_allowed' },
      { id: 'seed-null', under_18: null },
      { id: 'legacy-allowed', under_18: 'allowed' },
    ])

    const changed = await resetStaleUnder18Defaults(db.asD1())

    expect(changed).toBe(2)
    expect(db.rows['seed-allowed'].under_18).toBe('parent_accompanying')
    expect(db.rows['seed-allowed'].supervision).toBe('parent_mandatory')
    expect(db.rows['seed-not_allowed'].under_18).toBe('not_allowed')
    expect(db.rows['seed-null'].under_18).toBeNull()
    expect(db.rows['legacy-allowed'].under_18).toBe('parent_accompanying')
    expect(db.rows['legacy-allowed'].supervision).toBe('parent_mandatory')
  })

  it('is a no-op on a database that has none of the stale rows', async () => {
    const db = new ReadOnlyD1Db([
      { id: 'explicit-not_allowed', under_18: 'not_allowed' },
      { id: 'explicit-null', under_18: null },
    ])

    const changed = await resetStaleUnder18Defaults(db.asD1())

    expect(changed).toBe(0)
    expect(db.rows['explicit-not_allowed'].under_18).toBe('not_allowed')
    expect(db.rows['explicit-null'].under_18).toBeNull()
  })

  it('normalizes imported and member rows alike, since the value is what matters', async () => {
    const db = new ReadOnlyD1Db([
      { id: 'ae-trip-1', under_18: 'allowed' },
      { id: 'member-1', under_18: 'allowed' },
    ])

    expect(await resetStaleUnder18Defaults(db.asD1())).toBe(2)
    expect(db.rows['ae-trip-1'].under_18).toBe('parent_accompanying')
    expect(db.rows['ae-trip-1'].supervision).toBe('parent_mandatory')
    expect(db.rows['member-1'].under_18).toBe('parent_accompanying')
    expect(db.rows['member-1'].supervision).toBe('parent_mandatory')
  })

  // Regression: a freshly created hike must default to adults-only. This guards
  // against the safe default silently flipping back to 'allowed' — either in the
  // planner form's cleanTrip() or in the POST /trips handler.
  describe('new hike defaults under-18 to not_allowed', () => {
    it('cleanTrip() with no under-18 input defaults to not_allowed', () => {
      const plan = cleanTrip({} as TripInput)
      expect(plan.under18).toBe('not_allowed')
    })

    it('cleanTrip() with an explicit allowed defaults to not_allowed with parent_mandatory supervision', () => {
      const plan = cleanTrip({ under18: 'allowed' } as TripInput)
      expect(plan.under18).toBe('not_allowed')
      expect(plan.supervision).toBe('parent_mandatory')
    })

    it('cleanTrip() defaults a junior-permitting hike to parent_mandatory supervision', () => {
      const plan = cleanTrip({ under18: 'parent_accompanying' } as TripInput)
      expect(plan.under18).toBe('parent_accompanying')
      expect(plan.supervision).toBe('parent_mandatory')
    })

    it('cleanTrip() keeps an explicitly chosen alternative supervision', () => {
      const plan = cleanTrip({ under18: 'supervised', supervision: 'alternative_supervision' } as TripInput)
      expect(plan.under18).toBe('supervised')
      expect(plan.supervision).toBe('alternative_supervision')
    })

    it('cleanTrip() with an explicit not_allowed keeps not_allowed', () => {
      const plan = cleanTrip({ under18: 'not_allowed' } as TripInput)
      expect(plan.under18).toBe('not_allowed')
    })
  })
})
