import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { DISCLAIMER_VERSION } from '../../shared/disclaimer'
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

const row = (sub: string) =>
  db
    .prepare('SELECT registration_complete, undertaking_version, undertaking_accepted_at FROM hikers WHERE sub = ?')
    .get(sub) as { registration_complete: number; undertaking_version: string | null; undertaking_accepted_at: number | null }

const acceptances = (sub: string) =>
  db
    .prepare('SELECT version, accepted_at, source FROM waiver_acceptances WHERE hiker_sub = ? ORDER BY accepted_at DESC')
    .all(sub) as { version: string; accepted_at: number; source: string }[]

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
})

describe('registration records the undertaking', () => {
  it('writes the version and timestamp when the member registers', async () => {
    const before = Date.now()
    const response = await appFor('new').request(
      '/api/me',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({
          name: 'Test Hiker',
          phone: '+971500000111',
          whatsappNumber: '+971500000111',
          gender: 'female',
          homeBase: 'Dubai',
          emergencyName: 'Sara',
          emergencyPhone: '+971500000222',
          medicalNotes: 'None',
          completeRegistration: true,
          acceptUndertaking: true,
        }),
      },
      ENV,
    )
    expect(response.status).toBe(200)
    const stored = row('new')
    expect(stored.registration_complete).toBe(1)
    expect(stored.undertaking_version).toBe(DISCLAIMER_VERSION)
    expect(stored.undertaking_accepted_at).toBeGreaterThanOrEqual(before)
  })

  it('refuses to complete registration without the tick', async () => {
    const response = await appFor('no-accept').request(
      '/api/me',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({
          name: 'Test Hiker',
          phone: '+971500000111',
          whatsappNumber: '+971500000111',
          homeBase: 'Dubai',
          gender: 'female',
          emergencyName: 'Sara',
          emergencyPhone: '+971500000222',
          medicalNotes: 'None',
          completeRegistration: true,
        }),
      },
      ENV,
    )
    expect(response.status).toBe(400)
    expect(await response.text()).toContain('undertaking')
    expect(row('no-accept')).toMatchObject({
      registration_complete: 0,
      undertaking_version: null,
      undertaking_accepted_at: null,
    })
  })

  it('refuses to complete registration without a gender', async () => {
    const response = await appFor('no-gender').request(
      '/api/me',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({
          name: 'Test Hiker',
          phone: '+971500000111',
          whatsappNumber: '+971500000111',
          homeBase: 'Dubai',
          emergencyName: 'Sara',
          emergencyPhone: '+971500000222',
          medicalNotes: 'None',
          completeRegistration: true,
          acceptUndertaking: true,
        }),
      },
      ENV,
    )
    expect(response.status).toBe(400)
    expect(await response.text()).toContain('Gender')
    expect(row('no-gender')).toMatchObject({
      registration_complete: 0,
      undertaking_version: null,
      undertaking_accepted_at: null,
    })
  })

  it('saves male or female at registration and rejects other values', async () => {
    const patchInit = (gender: string) => ({
      method: 'PATCH',
      headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
      body: JSON.stringify({
        name: 'Test Hiker',
        phone: '+971500000111',
        whatsappNumber: '+971500000111',
        homeBase: 'Dubai',
        gender,
        emergencyName: 'Sara',
        emergencyPhone: '+971500000222',
        medicalNotes: 'None',
        completeRegistration: true,
        acceptUndertaking: true,
      }),
    })
    expect((await appFor('gender-female').request('/api/me', patchInit('female'), ENV)).status).toBe(200)
    expect(
      (db.prepare('SELECT gender FROM hikers WHERE sub = ?').get('gender-female') as { gender: string }).gender,
    ).toBe('female')
    expect((await appFor('gender-male').request('/api/me', patchInit('male'), ENV)).status).toBe(200)
    expect(
      (db.prepare('SELECT gender FROM hikers WHERE sub = ?').get('gender-male') as { gender: string }).gender,
    ).toBe('male')
    const other = await appFor('gender-other').request('/api/me', patchInit('other'), ENV)
    expect(other.status).toBe(400)
    expect(row('gender-other').registration_complete).toBe(0)
  })

  it('still lets an incomplete member save the safety details from Settings', async () => {
    // Settings' safety form PATCHes these fields alone, with no completeRegistration
    // and no undertaking tick. Sending that for someone who has not registered yet
    // must stay a normal save: the undertaking guard belongs to completing, not to
    // keeping an emergency contact on file.
    const response = await appFor('safety-only').request(
      '/api/me',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({
          phone: '+971500000333',
          whatsappNumber: '+971500000333',
          homeBase: 'Sharjah',
          emergencyName: 'Sara',
          emergencyRelation: 'Sister',
          emergencyPhone: '+971500000444',
          medicalNotes: 'None',
          allergies: '',
          medications: '',
          bloodType: '',
          insuranceProvider: '',
          insurancePolicy: '',
          fitnessNotes: '',
        }),
      },
      ENV,
    )
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('+971500000444')
    expect(
      db
        .prepare('SELECT registration_complete, home_base, emergency_name, undertaking_version FROM hikers WHERE sub = ?')
        .get('safety-only'),
    ).toMatchObject({
      registration_complete: 0,
      home_base: 'Sharjah',
      emergency_name: 'Sara',
      undertaking_version: null,
    })
  })

  it('shows that evidence on the admin record and hides it from other members', async () => {
    const asMaster = (await (await appFor('admin-sub', MASTER).request(`/api/hikers/new`, {}, ENV)).json()) as {
      hiker: Record<string, unknown>
    }
    expect(asMaster.hiker).toMatchObject({
      undertakingVersion: DISCLAIMER_VERSION,
      undertakingAcceptedAt: expect.any(Number),
    })

    const asMember = (await (await appFor('other').request(`/api/hikers/new`, {}, ENV)).json()) as {
      hiker: Record<string, unknown>
    }
    expect(asMember.hiker).toMatchObject({ undertakingVersion: null, undertakingAcceptedAt: null })
  })

  it('keeps one history row per version, and no duplicate for the same version', async () => {
    const register = (sub: string) =>
      appFor(sub).request(
        '/api/me',
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
          body: JSON.stringify({
            name: 'Test Hiker',
            phone: '+971500000111',
            whatsappNumber: '+971500000111',
            gender: 'male',
            homeBase: 'Dubai',
            emergencyName: 'Sara',
            emergencyPhone: '+971500000222',
            medicalNotes: 'None',
            completeRegistration: true,
            acceptUndertaking: true,
          }),
        },
        ENV,
      )

    expect((await register('history')).status).toBe(200)
    expect(acceptances('history')).toHaveLength(1)
    expect(acceptances('history')[0]).toMatchObject({ version: DISCLAIMER_VERSION, source: 'registration' })

    // Accepting the same version again is a no-op, not a second row.
    await appFor('history').request(
      '/api/me',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({ acceptUndertaking: true }),
      },
      ENV,
    )
    expect(acceptances('history')).toHaveLength(1)

    // An earlier wording leaves its own row: history, not a single overwritten
    // field. Newest first, so the admin sees what is in force at the top.
    db.exec(
      `INSERT INTO waiver_acceptances (id, hiker_sub, version, accepted_at, source) VALUES ('old', 'history', '0.9', 1, 'registration')`,
    )
    expect(acceptances('history').map((entry) => entry.version)).toEqual([DISCLAIMER_VERSION, '0.9'])
  })

  it('shows the acceptance history to the master admin only', async () => {
    db.exec(
      `INSERT INTO waiver_acceptances (id, hiker_sub, version, accepted_at, source) VALUES ('older', 'new', '0.9', 1, 'registration')`,
    )
    const asMaster = (await (
      await appFor('admin-sub', MASTER).request('/api/hikers/new', {}, ENV)
    ).json()) as { hiker: { undertakingAcceptances?: { version: string; acceptedAt: number }[] } }
    expect(asMaster.hiker.undertakingAcceptances?.map((entry) => entry.version)).toEqual([DISCLAIMER_VERSION, '0.9'])

    const asMember = (await (await appFor('other').request('/api/hikers/new', {}, ENV)).json()) as {
      hiker: { undertakingAcceptances?: unknown }
    }
    expect(asMember.hiker.undertakingAcceptances).toBeUndefined()
  })

  it('does not overwrite the evidence when the profile is edited later', async () => {
    const first = row('new').undertaking_accepted_at
    const response = await appFor('new').request(
      '/api/me',
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
        body: JSON.stringify({ bio: 'Edited later' }),
      },
      ENV,
    )
    expect(response.status).toBe(200)
    expect(row('new').undertaking_accepted_at).toBe(first)
    expect(row('new').undertaking_version).toBe(DISCLAIMER_VERSION)
  })
})
