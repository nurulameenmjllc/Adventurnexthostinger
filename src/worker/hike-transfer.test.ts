import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import type { AppContext } from './env'
import { hikeTransferRoutes, parseCsv, parseMeetAt } from './routes/hike-transfer'
import { sqliteD1 } from './test-d1'

/**
 * The bulk hike transfer is master-only, and an import writes a batch of rows
 * from a file the caller controls. These tests pin the guard, the duplicate and
 * bad-row handling, and the round trip from an import to an export.
 */

const MASTER = 'master@example.com'
const ENV = { MASTER_ADMIN_EMAIL: MASTER, ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost' } as never
const db = new DatabaseSync(':memory:')

function appFor(email: string) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: 'master-sub', email } as never)
    await next()
  })
  app.route('/admin', hikeTransferRoutes)
  return app
}

const master = () => appFor(MASTER)

const importFile = (csv: string, name = 'hikes.csv', email = MASTER) => {
  const form = new FormData()
  form.append('file', new File([csv], name, { type: 'text/csv' }))
  return appFor(email).request(
    '/admin/hikes/import',
    { method: 'POST', headers: { Origin: 'http://localhost' }, body: form },
    ENV,
  )
}

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
})

describe('CSV helpers', () => {
  it('reads quoted cells and CRLF line ends', () => {
    expect(parseCsv('a,b\r\n"x, y","q""q"\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'q"q'],
    ])
  })

  it('reads a local UAE time and a full ISO time as the same minute', () => {
    expect(parseMeetAt('2026-12-19 06:30')).toBe(Date.parse('2026-12-19T06:30:00+04:00'))
    expect(parseMeetAt('2026-12-19T06:30:00+04:00')).toBe(parseMeetAt('2026-12-19 06:30'))
    expect(parseMeetAt('not a date')).toBeNull()
  })

  it('reads DD/MM/YYYY as day-first: 05/06/2026 is 5 June 2026', () => {
    expect(parseMeetAt('05/06/2026 06:30')).toBe(Date.parse('2026-06-05T06:30:00+04:00'))
    expect(parseMeetAt('05/06/2026 06:30')).toBe(parseMeetAt('2026-06-05 06:30'))
    expect(parseMeetAt('19/12/2026 06:30')).toBe(Date.parse('2026-12-19T06:30:00+04:00'))
    expect(parseMeetAt('31/02/2026 06:30')).toBeNull()
  })
})

describe('hike import and export', () => {
  it('refuses a signed-in member', async () => {
    const response = await importFile('title,trail,meet_at\r\nA,B,2026-12-19 06:30\r\n', 'x.csv', 'member@example.com')
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'forbidden' })
  })

  it('adds the trails a file names, skips a duplicate and exports the result', async () => {
    const csv = [
      'title,trail,meet_at,region,capacity',
      'Wadi Shawkha Dam Hike,Wadi Shawkha Dam,2026-12-19 06:30,Ras Al Khaimah,20',
      'Wadi Shawkha Dam Hike,Wadi Shawkha Dam,2026-12-19 06:30,Ras Al Khaimah,20',
    ].join('\r\n')

    const response = await importFile(csv)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ rows: 2, imported: 1, duplicates: 1, invalid: 0, trailsCreated: 1 })

    const trips = db.prepare(`SELECT title, provenance FROM trips`).all() as { title: string; provenance: string }[]
    expect(trips).toHaveLength(1)
    expect(trips[0].provenance).toBe('import')
    expect(db.prepare(`SELECT COUNT(*) AS n FROM trails`).get()).toMatchObject({ n: 1 })

    const exported = await master().request('/admin/hikes/export', {}, ENV)
    expect(exported.status).toBe(200)
    const text = await exported.text()
    expect(text.split('\r\n')[0]).toContain('title,trail,meet_at')
    expect(text).toContain('Wadi Shawkha Dam Hike')

    const history = await master().request('/admin/hikes/import-history', {}, ENV)
    const items = ((await history.json()) as { items: { action: string }[] }).items
    expect(items).toEqual(
      expect.arrayContaining([expect.objectContaining({ action: 'hike.import' }), expect.objectContaining({ action: 'hike.export' })]),
    )
  })

  it('imports a DD/MM/YYYY row as day-first', async () => {
    const csv = ['title,trail,meet_at', 'DMY Hike,DMY Trail,05/06/2026 06:30'].join(String.fromCharCode(13, 10))
    const response = await importFile(csv, 'dmy.csv')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ rows: 1, imported: 1, invalid: 0 })
    const row = db.prepare(`SELECT meet_at FROM trips WHERE title = 'DMY Hike'`).get() as { meet_at: number }
    expect(Number(row.meet_at)).toBe(Date.parse('2026-06-05T06:30:00+04:00'))
  })

  it('reports a row with no meet time and adds no trip for it', async () => {
    const before = (db.prepare(`SELECT COUNT(*) AS n FROM trips`).get() as { n: number }).n
    const response = await importFile('title,trail,meet_at\r\nNo Time,Some Trail,\r\n', 'bad.csv')
    expect(response.status).toBe(200)
    const body = (await response.json()) as { imported: number; invalid: number; errors: string[] }
    expect(body).toMatchObject({ imported: 0, invalid: 1 })
    expect(body.errors[0]).toContain('Row 2')
    expect((db.prepare(`SELECT COUNT(*) AS n FROM trips`).get() as { n: number }).n).toBe(before)
  })

  it('downloads a template with the expected header', async () => {
    const response = await master().request('/admin/hikes/import-template', {}, ENV)
    expect(response.status).toBe(200)
    expect(await response.text()).toMatch(/^title,trail,meet_at/)
  })
})
