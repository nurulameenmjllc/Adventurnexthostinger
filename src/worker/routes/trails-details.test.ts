import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { sqliteD1 } from '../test-d1'
import { trails } from './trails'

/**
 * The practical trail details are optional, but a value that is stored must be
 * one the site understands: a typo in an enum is dropped rather than shown as a
 * chip, and a parking link has to be a real web link.
 */

const ENV = { ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost' } as never

/** An R2 bucket small enough to see: keys in, content type kept. */
function bucket() {
  const objects = new Map<string, string | undefined>()
  return {
    objects,
    async put(key: string, _value: unknown, options?: { httpMetadata?: { contentType?: string } }) {
      objects.set(key, options?.httpMetadata?.contentType)
      return null
    },
    async delete(key: string) {
      objects.delete(key)
    },
    async get(key: string) {
      if (!objects.has(key)) return null
      return { body: new Blob([]), httpMetadata: { contentType: objects.get(key) } }
    },
  }
}

const ADMIN = { sub: 'admin-sub', name: 'Admin', email: 'admin@example.com' }

async function appFor(db: DatabaseSync) {
  await ensureSchema(sqliteD1(db))
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', ADMIN as never)
    await next()
  })
  app.route('/api/trails', trails)
  return app
}

const request = (method: 'POST' | 'PATCH', body: unknown) => ({
  method,
  headers: { 'content-type': 'application/json', Origin: 'http://localhost' },
  body: JSON.stringify(body),
})

const trailBody = (overrides: Record<string, unknown> = {}) => ({
  name: 'Wadi Roundtrip',
  region: 'Sharjah',
  distanceKm: 6,
  ...overrides,
})

type TrailBody = {
  trail: {
    id: string
    elevationLossM: number
    trailType: string | null
    trailMarking: string | null
    emirate: string | null
    parkingUrl: string | null
    fourByFour: string | null
    familyFriendly: boolean
  }
}

describe('trail details', () => {
  it('rejects a parking link that is not an http(s) URL', async () => {
    const db = new DatabaseSync(':memory:')
    const app = await appFor(db)

    const created = await app.request(
      '/api/trails',
      request('POST', trailBody({ parkingUrl: 'ftp://example.com/car-park' })),
      ENV,
    )
    expect(created.status).toBe(400)
    expect(((await created.json()) as { error: string }).error).toMatch(/parking link/i)

    const valid = await app.request('/api/trails', request('POST', trailBody()), ENV)
    const { trail } = (await valid.json()) as TrailBody

    const patched = await app.request(
      `/api/trails/${trail.id}`,
      request('PATCH', { parkingUrl: 'javascript:alert(1)' }),
      ENV,
    )
    expect(patched.status).toBe(400)
    expect(((await patched.json()) as { error: string }).error).toMatch(/parking link/i)
  })

  it('drops enum values the trail form cannot produce', async () => {
    const db = new DatabaseSync(':memory:')
    const app = await appFor(db)

    const response = await app.request(
      '/api/trails',
      request(
        'POST',
        trailBody({
          trailType: 'spiral',
          trailMarking: 'painted',
          emirate: 'Atlantis',
          fourByFour: 'maybe',
          familyFriendly: 'sometimes',
        }),
      ),
      ENV,
    )
    expect(response.status).toBe(201)
    const { trail } = (await response.json()) as TrailBody
    expect(trail).toMatchObject({
      trailType: null,
      trailMarking: null,
      emirate: null,
      fourByFour: null,
      familyFriendly: false,
    })

    const row = db.prepare(`SELECT trail_type, trail_marking, emirate, four_by_four, family_friendly FROM trails WHERE id = ?`).get(trail.id)
    expect(row).toEqual({ trail_type: null, trail_marking: null, emirate: null, four_by_four: null, family_friendly: 0 })

    // An edit that sends a value the form cannot produce clears the field
    // instead of writing it through.
    const patched = await app.request(`/api/trails/${trail.id}`, request('PATCH', { trailType: 'spiral' }), ENV)
    expect(patched.status).toBe(200)
    expect(((await patched.json()) as TrailBody).trail.trailType).toBeNull()
  })

  it('uploads one trail photo and replaces the old object', async () => {
    const db = new DatabaseSync(':memory:')
    const files = bucket()
    const app = await appFor(db)
    const env = { ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost', FILES: files } as never

    const created = await app.request('/api/trails', request('POST', trailBody()), ENV)
    const { trail } = (await created.json()) as TrailBody

    const photo = () => {
      const form = new FormData()
      form.set('file', new File([new Uint8Array([1])], 'trail.png', { type: 'image/png' }))
      return form
    }

    const first = await app.request(`/api/trails/${trail.id}/photo`, { method: 'PUT', body: photo() }, env)
    expect(first.status).toBe(200)
    expect(((await first.json()) as { photoUrl: string }).photoUrl).toContain(`/api/public/trails/${trail.id}/photo?v=`)
    const firstKey = (db.prepare(`SELECT photo_key FROM trails WHERE id = ?`).get(trail.id) as { photo_key: string }).photo_key
    expect(files.objects.has(firstKey)).toBe(true)

    // Replacing the photo deletes the object it replaced, so storage never
    // collects one image per edit.
    const second = await app.request(`/api/trails/${trail.id}/photo`, { method: 'PUT', body: photo() }, env)
    expect(second.status).toBe(200)
    const secondKey = (db.prepare(`SELECT photo_key FROM trails WHERE id = ?`).get(trail.id) as { photo_key: string }).photo_key
    expect(secondKey).not.toBe(firstKey)
    expect(files.objects.has(firstKey)).toBe(false)
    expect(files.objects.has(secondKey)).toBe(true)

    const removed = await app.request(`/api/trails/${trail.id}/photo`, { method: 'DELETE' }, env)
    expect(removed.status).toBe(200)
    expect((db.prepare(`SELECT photo_key FROM trails WHERE id = ?`).get(trail.id) as { photo_key: string | null }).photo_key).toBeNull()
    expect(files.objects.has(secondKey)).toBe(false)
  })

  it('preserves every trail detail through create and PATCH', async () => {
    const db = new DatabaseSync(':memory:')
    const app = await appFor(db)

    const created = await app.request(
      '/api/trails',
      request(
        'POST',
        trailBody({
          elevationM: 420,
          elevationLossM: 215,
          trailType: 'loop',
          trailMarking: 'unmarked',
          emirate: 'Sharjah',
          fourByFour: 'required',
          familyFriendly: true,
          parkingUrl: 'https://maps.google.com/?q=25.1234,56.1234',
        }),
      ),
      ENV,
    )
    expect(created.status).toBe(201)
    const { trail } = (await created.json()) as TrailBody

    const expected = {
      elevationLossM: 215,
      trailType: 'loop',
      trailMarking: 'unmarked',
      emirate: 'Sharjah',
      fourByFour: 'required',
      familyFriendly: true,
      parkingUrl: 'https://maps.google.com/?q=25.1234,56.1234',
    }
    expect(trail).toMatchObject(expected)

    // Editing something else leaves the details alone.
    const edited = await app.request(`/api/trails/${trail.id}`, request('PATCH', { summary: 'A steady ridge loop' }), ENV)
    expect(edited.status).toBe(200)
    expect(((await edited.json()) as TrailBody).trail).toMatchObject(expected)

    // Changing one detail leaves the rest alone.
    const familyOff = await app.request(`/api/trails/${trail.id}`, request('PATCH', { familyFriendly: false }), ENV)
    expect(familyOff.status).toBe(200)
    expect(((await familyOff.json()) as TrailBody).trail).toMatchObject({ ...expected, familyFriendly: false })

    const row = db
      .prepare(`SELECT elevation_loss_m, trail_type, trail_marking, emirate, four_by_four, family_friendly, parking_url FROM trails WHERE id = ?`)
      .get(trail.id)
    expect(row).toEqual({
      elevation_loss_m: 215,
      trail_type: 'loop',
      trail_marking: 'unmarked',
      emirate: 'Sharjah',
      four_by_four: 'required',
      family_friendly: 0,
      parking_url: 'https://maps.google.com/?q=25.1234,56.1234',
    })
  })
})
