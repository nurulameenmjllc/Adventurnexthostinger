import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import type { AppContext } from '../env'
import { me } from './me'
import { hikers } from './hikers'

const MASTER = 'master@example.com'
const ENV = { MASTER_ADMIN_EMAIL: MASTER, ADMIN_EMAILS: '', APP_ORIGIN: 'http://localhost' } as never
const db = new DatabaseSync(':memory:')

function appFor(sub: string, email = `${sub}@example.com`) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub, name: 'Test Hiker', email } as never)
    await next()
  })
  app.route('/api/me', me)
  app.route('/api/hikers', hikers)
  return app
}

const patch = (sub: string, body: Record<string, unknown>) =>
  appFor(sub).request(
    '/api/me',
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
      body: JSON.stringify(body),
    },
    ENV,
  )

const events = (sub: string) =>
  db
    .prepare('SELECT granted, source, created_at FROM whatsapp_consent_events WHERE hiker_sub = ? ORDER BY created_at DESC, rowid DESC')
    .all(sub) as { granted: number; source: string; created_at: number }[]

const registration = {
  name: 'Consent Tester',
  phone: '+971500000111',
  whatsappNumber: '+971500000111',
  gender: 'female',
  homeBase: 'Dubai',
  emergencyName: 'Sara',
  emergencyPhone: '+971500000222',
  medicalNotes: 'None',
  completeRegistration: true,
  acceptUndertaking: true,
}

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
})

describe('WhatsApp reminder consent history', () => {
  it('records consent given during registration', async () => {
    const before = Date.now()
    const response = await patch('consent-register', { ...registration, whatsappOptIn: true })
    expect(response.status).toBe(200)

    const rows = events('consent-register')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ granted: 1, source: 'registration' })
    expect(rows[0].created_at).toBeGreaterThanOrEqual(before)

    const body = (await (await appFor('consent-register').request('/api/me', {}, ENV)).json()) as {
      hiker: { whatsappOptIn: boolean; whatsappConsentHistory: { granted: boolean; source: string }[] }
    }
    expect(body.hiker.whatsappOptIn).toBe(true)
    expect(body.hiker.whatsappConsentHistory).toEqual([
      expect.objectContaining({ granted: true, source: 'registration' }),
    ])
  })

  it('records a withdrawal made from Settings, newest first', async () => {
    const response = await patch('consent-register', { name: 'Consent Tester', whatsappOptIn: false })
    expect(response.status).toBe(200)

    expect(events('consent-register').map(({ granted, source }) => ({ granted, source }))).toEqual([
      { granted: 0, source: 'settings' },
      { granted: 1, source: 'registration' },
    ])
    const body = (await (await appFor('consent-register').request('/api/me', {}, ENV)).json()) as {
      hiker: { whatsappOptIn: boolean; whatsappConsentHistory: { granted: boolean; source: string }[] }
    }
    expect(body.hiker.whatsappOptIn).toBe(false)
    expect(body.hiker.whatsappConsentHistory.map(({ granted, source }) => ({ granted, source }))).toEqual([
      { granted: false, source: 'settings' },
      { granted: true, source: 'registration' },
    ])
  })

  it('does not write an event when the choice has not changed', async () => {
    const before = events('consent-register').length
    const response = await patch('consent-register', { name: 'Consent Tester', whatsappOptIn: false })
    expect(response.status).toBe(200)
    expect(events('consent-register')).toHaveLength(before)
  })

  it('is visible only on the member’s own private record', async () => {
    await patch('consent-other', { ...registration, whatsappOptIn: true })

    const asMember = (await (await appFor('consent-other').request('/api/hikers/consent-register', {}, ENV)).json()) as {
      hiker: { whatsappConsentHistory?: unknown }
    }
    expect(asMember.hiker.whatsappConsentHistory).toBeUndefined()

    const asMaster = (await (await appFor('admin-sub', MASTER).request('/api/hikers/consent-register', {}, ENV)).json()) as {
      hiker: { whatsappConsentHistory?: unknown }
    }
    expect(asMaster.hiker.whatsappConsentHistory).toBeUndefined()

    const otherMe = (await (await appFor('consent-other').request('/api/me', {}, ENV)).json()) as {
      hiker: { whatsappConsentHistory: unknown[] }
    }
    expect(otherMe.hiker.whatsappConsentHistory).toHaveLength(1)
  })

  it('removes the consent history when the account is deleted', async () => {
    await patch('consent-delete', { ...registration, whatsappOptIn: true })
    await patch('consent-delete', { name: 'Consent Tester', whatsappOptIn: false })
    expect(events('consent-delete')).toHaveLength(2)

    const response = await appFor('admin-sub', MASTER).request(
      '/api/hikers/consent-delete',
      { method: 'DELETE', headers: { Origin: 'http://localhost' } },
      ENV,
    )
    expect(response.status).toBe(200)

    expect(events('consent-delete')).toHaveLength(0)
    const orphans = db
      .prepare(
        'SELECT COUNT(*) AS n FROM whatsapp_consent_events WHERE hiker_sub NOT IN (SELECT sub FROM hikers)',
      )
      .get() as { n: number }
    expect(orphans.n).toBe(0)
    const claimOrphans = db
      .prepare(
        'SELECT COUNT(*) AS n FROM ascent_claims WHERE hiker_sub NOT IN (SELECT sub FROM hikers)',
      )
      .get() as { n: number }
    expect(claimOrphans.n).toBe(0)
    const tagOrphans = db
      .prepare(
        'SELECT COUNT(*) AS n FROM trip_photo_tags WHERE hiker_sub NOT IN (SELECT sub FROM hikers)',
      )
      .get() as { n: number }
    expect(tagOrphans.n).toBe(0)
    const alertOrphans = db
      .prepare(
        'SELECT COUNT(*) AS n FROM safety_alerts WHERE hiker_sub NOT IN (SELECT sub FROM hikers)',
      )
      .get() as { n: number }
    expect(alertOrphans.n).toBe(0)
    const nudgeOrphans = db
      .prepare(
        'SELECT COUNT(*) AS n FROM safety_nudges WHERE hiker_sub NOT IN (SELECT sub FROM hikers)',
      )
      .get() as { n: number }
    expect(nudgeOrphans.n).toBe(0)
  })
})
