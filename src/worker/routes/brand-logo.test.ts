import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import type { AppContext } from '../env'
import { brandAdmin, brandPublic, detectLogoType, sanitiseSvg } from './brand'

/**
 * Logo & Branding: master-admin-only staging, preview, publish and restore.
 * The live logo must not move until Publish, and the file Publish replaces
 * must survive as the previous copy.
 */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const PNG2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9])
const DIRTY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)"><rect width="10" height="10"/></a><foreignObject><body>hi</body></foreignObject><image href="https://example.com/x.png"/><circle r="5"/></svg>'
const CLEAN_SVG =
  '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="5"/></svg>'

function bucket() {
  const objects = new Map<string, { body: unknown; contentType?: string }>()
  return {
    objects,
    async put(key: string, value: unknown, options?: { httpMetadata?: { contentType?: string } }) {
      objects.set(key, { body: value, contentType: options?.httpMetadata?.contentType })
      return null
    },
    async delete(key: string) {
      objects.delete(key)
    },
    async get(key: string) {
      const found = objects.get(key)
      if (!found) return null
      const bytes = async () => {
        if (found.body instanceof ArrayBuffer) return found.body
        if (found.body instanceof Uint8Array) return found.body.buffer.slice(found.body.byteOffset, found.body.byteOffset + found.body.byteLength)
        if (typeof found.body === 'string') return new TextEncoder().encode(found.body).buffer
        return new ArrayBuffer(0)
      }
      return {
        body: new Blob([]),
        httpMetadata: { contentType: found.contentType },
        arrayBuffer: bytes,
        text: async () => new TextDecoder().decode(await bytes()),
      }
    },
  }
}

const db = new DatabaseSync(':memory:')
const MASTER = 'master@example.com'
const ADMIN = 'admin@example.com'

function app(email: string, files: ReturnType<typeof bucket>) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: `sub-${email}`, email, name: 'Test Member' } as never)
    await next()
  })
  hono.route('/api/brand', brandAdmin)
  hono.route('/brand', brandPublic)
  return {
    request: (path: string, init?: RequestInit) =>
      hono.request(path, init, {
        ADMIN_EMAILS: ADMIN,
        MASTER_ADMIN_EMAIL: MASTER,
        APP_ORIGIN: 'http://localhost',
        FILES: files,
      } as never),
  }
}

function formOf(bytes: Uint8Array | string, type: string) {
  const form = new FormData()
  form.set('file', new File([bytes as BlobPart], 'logo.bin', { type }))
  return form
}

const setting = (key: string) =>
  db.prepare(`SELECT value FROM site_settings WHERE key = ?`).get(key) as { value: string } | undefined

type SlotBody = {
  slots: {
    slot: string
    url: string | null
    hasCustom: boolean
    hasStaged: boolean
    stagedUrl: string | null
    hasPrevious: boolean
  }[]
}

const slotOf = (body: SlotBody, slot: string) => body.slots.find((s) => s.slot === slot)

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
})

describe('svg sanitising and type detection', () => {
  it('strips scripts, handlers, javascript links and outside references', () => {
    const clean = sanitiseSvg(DIRTY_SVG) ?? ''
    expect(clean).toContain('<svg')
    expect(clean).toContain('<circle')
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('onload')
    expect(clean).not.toContain('javascript:')
    expect(clean).not.toContain('foreignObject')
    expect(clean).not.toContain('example.com')
  })

  it('keeps a plain svg and rejects text that is not an svg', () => {
    expect(sanitiseSvg(CLEAN_SVG)).toContain('<circle')
    expect(sanitiseSvg('<p>hello</p>')).toBeNull()
  })

  it('detects the real type from the bytes', () => {
    expect(detectLogoType(PNG)).toBe('image/png')
    expect(detectLogoType(new Uint8Array([0xff, 0xd8, 0xff, 0x00]))).toBe('image/jpeg')
    expect(detectLogoType(new TextEncoder().encode(CLEAN_SVG))).toBe('image/svg+xml')
    expect(detectLogoType(new TextEncoder().encode('not an image'))).toBeNull()
  })
})

describe('logo staging and publishing', () => {
  it('stages without changing the live logo, publishes, keeps the old file, and restores it', async () => {
    const files = bucket()

    // First logo: stage, then publish.
    const staged1 = await app(MASTER, files).request('/api/brand/logos/main/stage', {
      method: 'PUT',
      body: formOf(PNG, 'image/png'),
      headers: { Origin: 'http://localhost' },
    })
    expect(staged1.status).toBe(200)
    const staged1Body = (await staged1.json()) as SlotBody
    expect(slotOf(staged1Body, 'main')).toMatchObject({ hasStaged: true, hasCustom: false, url: null })
    expect(setting('brand_logo')).toBeDefined()
    const stagedRow = JSON.parse(setting('brand_logo')!.value) as { key: string; stagedKey?: string }
    expect(stagedRow.key.endsWith('-pending')).toBe(true)

    const published1 = await app(MASTER, files).request('/api/brand/logos/main/publish', {
      method: 'POST',
      headers: { Origin: 'http://localhost' },
    })
    expect(published1.status).toBe(200)
    const published1Body = (await published1.json()) as SlotBody
    expect(slotOf(published1Body, 'main')).toMatchObject({ hasCustom: true, hasStaged: false })

    // Second logo: staging leaves the live pointer alone.
    const staged2 = await app(MASTER, files).request('/api/brand/logos/main/stage', {
      method: 'PUT',
      body: formOf(PNG2, 'image/png'),
      headers: { Origin: 'http://localhost' },
    })
    expect(staged2.status).toBe(200)
    const beforePublish = (await staged2.json()) as SlotBody
    expect(slotOf(beforePublish, 'main')).toMatchObject({ hasCustom: true, hasStaged: true })
    const liveBefore = JSON.parse(setting('brand_logo')!.value) as { key: string }
    expect(files.objects.has(liveBefore.key)).toBe(true)

    const published2 = await app(MASTER, files).request('/api/brand/logos/main/publish', {
      method: 'POST',
      headers: { Origin: 'http://localhost' },
    })
    expect(published2.status).toBe(200)
    const published2Body = (await published2.json()) as SlotBody
    expect(slotOf(published2Body, 'main')).toMatchObject({ hasCustom: true, hasPrevious: true })
    const liveAfter = JSON.parse(setting('brand_logo')!.value) as { key: string }
    expect(liveAfter.key).not.toBe(liveBefore.key)
    // The replaced file was kept, not deleted.
    expect(files.objects.has(liveBefore.key)).toBe(true)
    const previous = JSON.parse(setting('brand_logo_previous')!.value) as { key: string }
    expect(files.objects.has(previous.key)).toBe(true)

    // Restore swaps back, and the swapped-out file becomes the new previous copy.
    const restored = await app(MASTER, files).request('/api/brand/logos/main/restore', {
      method: 'POST',
      headers: { Origin: 'http://localhost' },
    })
    expect(restored.status).toBe(200)
    const restoredBody = (await restored.json()) as SlotBody
    expect(slotOf(restoredBody, 'main')).toMatchObject({ hasCustom: true, hasPrevious: true })
    const afterRestore = JSON.parse(setting('brand_logo')!.value) as { key: string }
    expect(afterRestore.key).not.toBe(liveAfter.key)
    expect(files.objects.has(liveAfter.key)).toBe(true)

    // Remove goes back to the default but keeps the file for a later restore.
    const removed = await app(MASTER, files).request('/api/brand/logos/main', {
      method: 'DELETE',
      headers: { Origin: 'http://localhost' },
    })
    expect(removed.status).toBe(200)
    const removedBody = (await removed.json()) as SlotBody
    expect(slotOf(removedBody, 'main')).toMatchObject({ hasCustom: false, url: null, hasPrevious: true })
    expect(setting('brand_logo')).toBeUndefined()
  })

  it('publishes a sanitised svg for the login slot', async () => {
    const files = bucket()
    const staged = await app(MASTER, files).request('/api/brand/logos/login/stage', {
      method: 'PUT',
      body: formOf(DIRTY_SVG, 'image/svg+xml'),
      headers: { Origin: 'http://localhost' },
    })
    expect(staged.status).toBe(200)
    const published = await app(MASTER, files).request('/api/brand/logos/login/publish', {
      method: 'POST',
      headers: { Origin: 'http://localhost' },
    })
    expect(published.status).toBe(200)
    const row = JSON.parse(setting('brand_logo_login')!.value) as { key: string; contentType: string }
    expect(row.contentType).toBe('image/svg+xml')
    const stored = files.objects.get(row.key)
    const text = typeof stored?.body === 'string' ? stored.body : new TextDecoder().decode(await (await files.get(row.key))!.arrayBuffer())
    expect(text).not.toContain('<script')
    expect(text).not.toContain('javascript:')
  })

  it('refuses a regular admin, a member, and a cross-origin master request', async () => {
    const files = bucket()
    const asAdmin = await app(ADMIN, files).request('/api/brand/logos/main/stage', {
      method: 'PUT',
      body: formOf(PNG, 'image/png'),
      headers: { Origin: 'http://localhost' },
    })
    expect(asAdmin.status).toBe(403)
    expect(files.objects.size).toBe(0)

    const asMember = await app('member@example.com', files).request('/api/brand/logos/main/publish', {
      method: 'POST',
      headers: { Origin: 'http://localhost' },
    })
    expect(asMember.status).toBe(403)

    const crossOrigin = await app(MASTER, files).request('/api/brand/logos/main/stage', {
      method: 'PUT',
      body: formOf(PNG, 'image/png'),
      headers: { Origin: 'https://evil.example.com' },
    })
    expect(crossOrigin.status).toBe(403)
    expect(files.objects.size).toBe(0)
  })

  it('rejects a file that is not really an image', async () => {
    const files = bucket()
    const response = await app(MASTER, files).request('/api/brand/logos/mobile/stage', {
      method: 'PUT',
      body: formOf('definitely not an image', 'image/png'),
      headers: { Origin: 'http://localhost' },
    })
    expect(response.status).toBe(400)
    expect(files.objects.size).toBe(0)
  })

  it('refuses to publish with nothing staged', async () => {
    const files = bucket()
    const response = await app(MASTER, files).request('/api/brand/logos/favicon/publish', {
      method: 'POST',
      headers: { Origin: 'http://localhost' },
    })
    expect(response.status).toBe(400)
  })
})
