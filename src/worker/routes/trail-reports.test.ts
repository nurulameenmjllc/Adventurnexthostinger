import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { AppContext } from '../env'
import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { trails } from './trails'

/**
 * Route-level tests for members posting trail conditions and admins resolving
 * them. A real in-memory schema runs the route SQL, so the validation, the
 * per-member daily cap and the resolved_at write are tested as they ship.
 */

const db = new DatabaseSync(':memory:')
const ENV = { ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost' } as never
const TRAIL_ID = 'trail-conditions-test'
const DAY = 24 * 60 * 60 * 1000

function app(sub: string, email: string) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub, email, name: 'Test Member' } as never)
    await next()
  })
  hono.route('/api/trails', trails)
  return hono
}

const send = (sub: string, email: string, method: string, body?: unknown) =>
  app(sub, email).request(
    `/api/trails/${TRAIL_ID}/reports`,
    {
      method,
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    ENV,
  )

const count = (sql: string, ...binds: unknown[]) =>
  Number((db.prepare(sql).get(...(binds as never[])) as { n: number }).n)

// node:sqlite's type definitions omit StatementSync.run in this toolchain.
const run = (sql: string, ...binds: unknown[]) =>
  (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

const resolve = (sub: string, email: string, reportId: string) =>
  app(sub, email).request(
    `/api/trails/${TRAIL_ID}/reports/${reportId}`,
    { method: 'PATCH', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' } },
    ENV,
  )

const confirmReport = (sub: string, email: string, reportId: string) =>
  app(sub, email).request(
    `/api/trails/${TRAIL_ID}/reports/${reportId}/confirm`,
    { method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' } },
    ENV,
  )

const seedReport = (id: string, author: string, condition: string, createdAt = Date.now()) =>
  run(
    `INSERT INTO trail_reports (id, trail_id, author_sub, condition, note, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    TRAIL_ID,
    author,
    condition,
    condition === 'clear' ? null : 'Reported condition',
    createdAt,
  )

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  run(
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    TRAIL_ID,
    'admin-sub',
    'Wadi Report Test',
    'RAK',
    8,
    320,
    180,
    'moderate',
    now,
    now,
  )

  for (const [sub, name, hue] of [
    ['member-sub', 'Member', 140],
    ['other-sub', 'Other Member', 200],
    ['admin-sub', 'Admin', 20],
  ]) {
    run(`INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, sub, name, hue, now, now)
  }
})

beforeEach(() => {
  // Confirmations are keyed by report id, so the in-memory database keeps them
  // across tests unless they are cleared too.
  run(`DELETE FROM trail_report_confirmations`)
  run(`DELETE FROM trail_reports WHERE trail_id = ?`, TRAIL_ID)
})

describe('trail report validation', () => {
  it('rejects a missing or unknown condition without writing a report', async () => {
    for (const body of [{}, { condition: 'muddy' }, { condition: '' }]) {
      const response = await send('member-sub', 'member@example.com', 'POST', body)
      expect(response.status).toBe(400)
    }
    expect(count(`SELECT COUNT(*) AS n FROM trail_reports WHERE trail_id = ?`, TRAIL_ID)).toBe(0)
  })

  it('requires a note for a hazard or closure', async () => {
    for (const condition of ['hazard', 'closed']) {
      const response = await send('member-sub', 'member@example.com', 'POST', { condition })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'bad_request' })
    }

    const withBlankNote = await send('member-sub', 'member@example.com', 'POST', { condition: 'hazard', note: '   ' })
    expect(withBlankNote.status).toBe(400)
    expect(count(`SELECT COUNT(*) AS n FROM trail_reports WHERE trail_id = ?`, TRAIL_ID)).toBe(0)
  })

  it('accepts a clear report without a note', async () => {
    const response = await send('member-sub', 'member@example.com', 'POST', { condition: 'clear' })
    expect(response.status).toBe(201)
    expect(count(`SELECT COUNT(*) AS n FROM trail_reports WHERE trail_id = ? AND author_sub = ?`, TRAIL_ID, 'member-sub')).toBe(1)
  })
})

describe('the three-a-day cap', () => {
  it('rejects the fourth report from one member on the same trail', async () => {
    for (let index = 0; index < 3; index += 1) {
      seedReport(`old-${index}`, 'member-sub', 'clear', Date.now() - index * 1000)
    }

    const response = await send('member-sub', 'member@example.com', 'POST', { condition: 'clear' })
    expect(response.status).toBe(429)
    expect(await response.json()).toMatchObject({ error: 'too_many_requests' })
    expect(count(`SELECT COUNT(*) AS n FROM trail_reports WHERE trail_id = ? AND author_sub = ?`, TRAIL_ID, 'member-sub')).toBe(3)
  })

  it('counts the cap per member, not across the whole trail', async () => {
    for (let index = 0; index < 3; index += 1) {
      seedReport(`old-${index}`, 'member-sub', 'clear', Date.now() - index * 1000)
    }

    const response = await send('other-sub', 'other@example.com', 'POST', { condition: 'clear' })
    expect(response.status).toBe(201)
  })

  it('ignores reports older than 24 hours', async () => {
    for (let index = 0; index < 3; index += 1) {
      seedReport(`stale-${index}`, 'member-sub', 'clear', Date.now() - 25 * 60 * 60 * 1000)
    }

    const response = await send('member-sub', 'member@example.com', 'POST', { condition: 'caution', note: 'Mud after rain' })
    expect(response.status).toBe(201)
  })
})

describe('resolving a report', () => {
  it('is admin-only and keeps the report as history', async () => {
    seedReport('report-1', 'member-sub', 'hazard')

    const denied = await resolve('member-sub', 'member@example.com', 'report-1')
    expect(denied.status).toBe(403)
    expect(db.prepare(`SELECT resolved_at FROM trail_reports WHERE id = 'report-1'`).get()).toEqual({ resolved_at: null })

    const resolved = await resolve('admin-sub', 'admin@example.com', 'report-1')
    expect(resolved.status).toBe(200)

    const row = db.prepare(`SELECT resolved_at, resolved_by FROM trail_reports WHERE id = 'report-1'`).get() as {
      resolved_at: number | null
      resolved_by: string | null
    }
    expect(row.resolved_at).toEqual(expect.any(Number))
    expect(row.resolved_by).toBe('admin-sub')

    // Resolution is not deletion: the row remains in the report history.
    const body = (await resolved.json()) as { items: { id: string; resolvedAt: number | null }[] }
    expect(body.items.find((item) => item.id === 'report-1')?.resolvedAt).toEqual(row.resolved_at)
    expect(count(`SELECT COUNT(*) AS n FROM trail_reports WHERE id = 'report-1'`)).toBe(1)
  })
})

describe('confirming a report is still accurate', () => {
  const lapsed = () => Date.now() - 30 * DAY

  it('restarts the window and counts a new hiker', async () => {
    seedReport('report-old', 'member-sub', 'caution', lapsed())

    const response = await confirmReport('other-sub', 'other@example.com', 'report-old')
    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      report: { lastConfirmedAt: number; confirmedCount: number }
      alreadyConfirmed: boolean
      items: { id: string; confirmedCount: number }[]
    }
    expect(body.alreadyConfirmed).toBe(false)
    expect(body.report.lastConfirmedAt).toBeGreaterThan(lapsed())
    expect(body.report.confirmedCount).toBe(2)
    expect(body.items.find((item) => item.id === 'report-old')?.confirmedCount).toBe(2)

    // The row itself moved, so the next read sees the same confirmation.
    expect(
      count(`SELECT confirmed_count AS n FROM trail_reports WHERE id = 'report-old'`),
    ).toBe(2)
  })

  it('counts one tap per member per day', async () => {
    seedReport('report-old', 'member-sub', 'caution', lapsed())

    await confirmReport('other-sub', 'other@example.com', 'report-old')
    const again = await confirmReport('other-sub', 'other@example.com', 'report-old')
    expect(again.status).toBe(200)

    const body = (await again.json()) as { report: { confirmedCount: number }; alreadyConfirmed: boolean }
    expect(body.alreadyConfirmed).toBe(true)
    expect(body.report.confirmedCount).toBe(2)
  })

  it('moves the clock but does not inflate the count when the author confirms their own report', async () => {
    seedReport('report-own', 'member-sub', 'clear', lapsed())

    const response = await confirmReport('member-sub', 'member@example.com', 'report-own')
    expect(response.status).toBe(200)

    const body = (await response.json()) as { report: { lastConfirmedAt: number; confirmedCount: number } }
    expect(body.report.lastConfirmedAt).toBeGreaterThan(lapsed())
    expect(body.report.confirmedCount).toBe(1)
  })

  it('refuses a resolved report and an unknown one', async () => {
    seedReport('report-resolved', 'member-sub', 'hazard', lapsed())
    run(`UPDATE trail_reports SET resolved_at = ?, resolved_by = ? WHERE id = ?`, Date.now(), 'admin-sub', 'report-resolved')

    const resolved = await confirmReport('other-sub', 'other@example.com', 'report-resolved')
    expect(resolved.status).toBe(409)
    expect(await resolved.json()).toMatchObject({ error: 'resolved' })

    const before = db.prepare(`SELECT last_confirmed_at FROM trail_reports WHERE id = 'report-resolved'`).get()
    expect(before).toEqual({ last_confirmed_at: null })

    expect((await confirmReport('other-sub', 'other@example.com', 'missing-report')).status).toBe(404)
  })
})
