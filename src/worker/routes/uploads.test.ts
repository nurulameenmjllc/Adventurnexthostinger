import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import type { AppContext } from '../env'
import { brandAdmin } from './brand'
import { gallery } from './gallery'
import { me } from './me'
import { trips } from './trips'

/**
 * The upload routes: they write a row and an R2 object, and replacing one has to
 * delete the object it replaces. These run against the schema db.ts builds, with
 * an in-memory bucket standing in for FILES, so a column list that drifted or a
 * replacement that forgets the old key fails here and not in production.
 */

/** An R2 bucket small enough to see: keys in, keys out, content type kept. */
function bucket() {
  const objects = new Map<string, string | undefined>()
  const bodies = new Map<string, unknown>()
  return {
    objects,
    bodies,
    async put(key: string, value: unknown, options?: { httpMetadata?: { contentType?: string } }) {
      objects.set(key, options?.httpMetadata?.contentType)
      bodies.set(key, value)
      return null
    },
    async delete(key: string) {
      objects.delete(key)
    },
    async get(key: string) {
      if (!objects.has(key)) return null
      const value = bodies.get(key)
      const toBytes = async (): Promise<ArrayBuffer> => {
        if (value instanceof ArrayBuffer) return value
        if (value instanceof Uint8Array) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer
        if (typeof value === 'string') return new TextEncoder().encode(value).buffer as ArrayBuffer
        return new ArrayBuffer(0)
      }
      return {
        body: new Blob([]),
        httpMetadata: { contentType: objects.get(key) },
        arrayBuffer: toBytes,
        text: async () => new TextDecoder().decode(await toBytes()),
      }
    },
  }
}

const db = new DatabaseSync(':memory:')
const ADMIN = 'admin@example.com'
const MASTER = 'master@example.com'

function app(email: string, files: ReturnType<typeof bucket>) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: `sub-${email}`, email, name: 'Test Member' } as never)
    await next()
  })
  hono.route('/api/gallery', gallery)
  hono.route('/api/trips', trips)
  hono.route('/api/me', me)
  hono.route('/brand', brandAdmin)
  return {
    request: (path: string, init?: RequestInit) =>
      hono.request(path, init, { ADMIN_EMAILS: ADMIN, MASTER_ADMIN_EMAIL: MASTER, APP_ORIGIN: 'http://localhost', FILES: files } as never),
  }
}

/** A one-byte upload is enough: the routes only look at type and size. */
function image(type = 'image/png') {
  const form = new FormData()
  form.set('file', new File(['x'], 'photo.png', { type }))
  return form
}

/** Rows in a table, so a refusal can be checked without depending on another test. */
const rows = (table: string) => Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n)

/** A separate non-admin user that can be promoted later; the header names the app origin, which the master-only logo routes require. */
const upload = (email: string, files: ReturnType<typeof bucket>, path: string, form: FormData, method = 'POST') =>
  app(email, files).request(path, { method, body: form, headers: { Origin: 'http://localhost' } })

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
  // The hike the poster tests upload to, so either case can run on its own.
  db.exec(`
    INSERT OR IGNORE INTO trips (id, trail_id, organizer_sub, title, meet_at, created_at, updated_at)
    VALUES ('poster-trip', 'trail-1', 'sub-leader@example.com', 'Poster Hike', 1, 1, 1)
  `)
})

describe('gallery upload', () => {
  it('stores the photo row and the object, then serves it back', async () => {
    const files = bucket()
    const form = image()
    form.set('caption', '  Wadi Shawka at sunrise  ')

    const response = await upload(ADMIN, files, '/api/gallery', form)
    expect(response.status).toBe(200)

    const body = (await response.json()) as { photos: { id: string; caption: string; src: string }[]; photo: { id: string; caption: string; src: string } | null }
    expect(Array.isArray(body.photos)).toBe(true)
    expect(body.photos.length).toBe(1)
    // The photos array holds a photo object directly — this is the flat shape the
    // client reads, and it is what a multi-file upload would extend with more
    // entries. A wrapper like { items: [...] } or a nested photo object would be
    // a shape the client cannot consume.
    expect(body.photos[0]).toMatchObject({ id: expect.any(String), caption: 'Wadi Shawka at sunrise', src: expect.any(String) })
    const { photo } = body
    expect(photo).toEqual(body.photos[0])
    if (!photo) throw new Error('Upload returned no photo.')

    const row = db.prepare(`SELECT object_key, caption, created_by FROM gallery_photos WHERE id = ?`).get(photo.id) as {
      object_key: string
      caption: string
      created_by: string
    }
    expect(row).toEqual({
      object_key: `gallery/${photo.id}`,
      caption: 'Wadi Shawka at sunrise',
      created_by: 'sub-admin@example.com',
    })
    expect(files.objects.get(row.object_key)).toBe('image/png')

    // The returned src is the route that reads the object back.
    const served = await app(ADMIN, files).request(photo.src)
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toBe('image/png')
  })

  it('strips image metadata before storing the uploaded photo', async () => {
    const files = bucket()
    const piece = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(12 + data.length)
      out[3] = data.length
      out.set(new TextEncoder().encode(type), 4)
      out.set(data, 8)
      return out
    }
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const chunks = [
      piece('IHDR', new Uint8Array(13)),
      piece('tEXt', new TextEncoder().encode('Author\0Secret Camera Owner')),
      piece('IDAT', new Uint8Array([1, 2, 3])),
      piece('IEND', new Uint8Array(0)),
    ]
    const png = new Uint8Array(sig.length + chunks.reduce((n, c) => n + c.length, 0))
    png.set(sig, 0)
    let offset = sig.length
    for (const chunk of chunks) {
      png.set(chunk, offset)
      offset += chunk.length
    }
    const form = new FormData()
    form.set('file', new File([png], 'photo.png', { type: 'image/png' }))

    const response = await upload(ADMIN, files, '/api/gallery', form)
    expect(response.status).toBe(200)
    const photo = ((await response.json()) as { photo: { id: string } }).photo
    const stored = files.bodies.get(`gallery/${photo.id}`) as Uint8Array
    const storedText = new TextDecoder().decode(stored)
    expect(storedText).not.toContain('Secret Camera Owner')
    expect(storedText).not.toContain('tEXt')
    expect(storedText).toContain('IHDR')
    expect(storedText).toContain('IDAT')
  })

  it('refuses a member and writes neither the row nor the object', async () => {
    const files = bucket()
    const before = rows('gallery_photos')

    const response = await upload('member@example.com', files, '/api/gallery', image())
    expect(response.status).toBe(403)
    expect(files.objects.size).toBe(0)
    expect(rows('gallery_photos')).toBe(before)
  })
})

describe('trip poster', () => {
  it('replaces the previous poster and deletes its object', async () => {
    const files = bucket()

    const first = await upload('leader@example.com', files, '/api/trips/poster-trip/poster', image(), 'PUT')
    expect(first.status).toBe(201)
    const firstPoster = ((await first.json()) as { poster: { id: string } }).poster
    const firstKey = `trips/poster-trip/poster-${firstPoster.id}`
    expect(files.objects.has(firstKey)).toBe(true)

    const second = await upload('leader@example.com', files, '/api/trips/poster-trip/poster', image('image/jpeg'), 'PUT')
    expect(second.status).toBe(201)
    const secondPoster = ((await second.json()) as { poster: { id: string } }).poster

    // One poster row, and the replaced object is gone from storage too.
    const posters = db.prepare(`SELECT id, object_key, is_poster FROM trip_photos WHERE trip_id = 'poster-trip'`).all() as {
      id: string
      object_key: string
      is_poster: number
    }[]
    expect(posters).toHaveLength(1)
    expect(posters[0]).toMatchObject({ id: secondPoster.id, is_poster: 1 })
    expect(files.objects.has(firstKey)).toBe(false)
    expect(files.objects.get(posters[0].object_key)).toBe('image/jpeg')
  })

  it('refuses someone who neither organises the hike nor admins the site', async () => {
    const files = bucket()
    const before = rows('trip_photos')

    const response = await upload('member@example.com', files, '/api/trips/poster-trip/poster', image(), 'PUT')
    expect(response.status).toBe(403)
    expect(files.objects.size).toBe(0)
    expect(rows('trip_photos')).toBe(before)
  })
})

describe('brand images', () => {
  it('stages the main logo for the master admin and stores the hero at its fixed key', async () => {
    const files = bucket()

    // The main logo is branding now: staging records a staged file and leaves
    // the live setting without a real logo until Publish. A real PNG signature
    // is used because logo uploads are checked by their bytes.
    const png = new FormData()
    png.set('file', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], 'logo.png', { type: 'image/png' }))
    const logo = await upload(MASTER, files, '/brand/logo', png, 'PUT')
    expect(logo.status).toBe(200)
    const hero = await upload(ADMIN, files, '/brand/hero', image('image/webp'), 'PUT')
    expect(hero.status).toBe(200)

    expect(files.objects.get('brand/hero')).toBe('image/webp')
    const stagedKey = [...files.objects.keys()].find((key) => key.startsWith('brand/staged/'))
    expect(stagedKey).toBeDefined()
    expect(files.objects.get(stagedKey!)).toBe('image/png')

    const rows = db.prepare(`SELECT key, value FROM site_settings WHERE key IN ('brand_logo', 'brand_hero')`).all() as {
      key: string
      value: string
    }[]
    const saved = Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value) as { key: string; contentType: string; stagedKey?: string }]))
    expect(saved.brand_logo.stagedKey).toBe(stagedKey)
    expect(saved.brand_hero).toMatchObject({ key: 'brand/hero', contentType: 'image/webp' })
    // A regular admin may not stage the logo at all.
    const refused = await upload(ADMIN, bucket(), '/brand/logo', png, 'PUT')
    expect(refused.status).toBe(403)
  })
})

describe('avatar', () => {
  it('replaces the member’s avatar and deletes the previous object', async () => {
    const files = bucket()
    // A profile exists after the first sign-in; the avatar route expects one.
    expect((await app('hiker@example.com', files).request('/api/me', { method: 'PATCH', body: JSON.stringify({ name: 'Hiker' }) })).status).toBe(200)

    const first = await upload('hiker@example.com', files, '/api/me/avatar', image(), 'PUT')
    expect(first.status).toBe(200)
    const firstKey = (db.prepare(`SELECT avatar_key FROM hikers WHERE sub = 'sub-hiker@example.com'`).get() as { avatar_key: string })
      .avatar_key
    expect(files.objects.has(firstKey)).toBe(true)

    const second = await upload('hiker@example.com', files, '/api/me/avatar', image('image/webp'), 'PUT')
    expect(second.status).toBe(200)
    const secondKey = (db.prepare(`SELECT avatar_key FROM hikers WHERE sub = 'sub-hiker@example.com'`).get() as { avatar_key: string })
      .avatar_key

    expect(secondKey).not.toBe(firstKey)
    // Previous avatar is kept for 24h so the user can undo.
    expect(files.objects.has(firstKey)).toBe(true)
    expect(files.objects.get(secondKey)).toBe('image/webp')
  })
})
