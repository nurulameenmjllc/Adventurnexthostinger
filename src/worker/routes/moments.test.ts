import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeAll, describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import type { AppContext } from '../env'
import { momentsAdmin, momentsPublic } from './moments'
import type { MomentInput } from '../../shared/moments'

const db = new DatabaseSync(':memory:')
const ADMIN = 'admin@example.com'
const MEMBER = 'member@example.com'

function bucket() {
  const objects = new Map<string, { type?: string; value: unknown }>()
  return {
    objects,
    async put(key: string, value: unknown, options?: { httpMetadata?: { contentType?: string } }) {
      objects.set(key, { type: options?.httpMetadata?.contentType, value })
      return null
    },
    async delete(key: string) {
      objects.delete(key)
    },
    async get(key: string) {
      const row = objects.get(key)
      if (!row) return null
      return { body: new Blob([]), httpMetadata: { contentType: row.type } }
    },
  }
}

function app(email: string, files: ReturnType<typeof bucket>) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: `sub-${email}`, email, name: 'Test User' } as never)
    await next()
  })
  hono.route('/api/moments', momentsPublic)
  hono.route('/api/moments', momentsAdmin)
  return {
    request: (path: string, init?: RequestInit) =>
      hono.request(path, init, {
        ADMIN_EMAILS: ADMIN,
        MASTER_ADMIN_EMAIL: '',
        APP_ORIGIN: 'http://localhost',
        FILES: files,
        DB: sqliteD1(db),
      } as never),
  }
}

const baseInput = (overrides: Partial<MomentInput> = {}): MomentInput => ({
  title: 'New Year on the ridge',
  category: 'world',
  summary: 'A New Year celebration with the hiking family.',
  body: 'First paragraph.\n\nSecond paragraph.',
  coverKey: null,
  photoKeys: [],
  externalUrl: null,
  tripId: null,
  momentDate: Date.now() + 86_400_000,
  publishAt: null,
  publishEndAt: null,
  featuredFrom: null,
  featuredUntil: null,
  homepageFeatured: true,
  isFeatured: false,
  momentOfMonth: false,
  showUpcoming: true,
  ...overrides,
})

const adminPost = (instance: ReturnType<typeof app>, body: unknown, path = '/api/moments/admin/posts', method = 'POST') =>
  instance.request(path, {
    method,
    headers: { Origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
})

describe('THE ADVENTUR NEXT MOMENTS API', () => {
  it('refuses management routes to ordinary members and visitors', async () => {
    const files = bucket()
    const member = await app(MEMBER, files).request('/api/moments/admin/list')
    expect(member.status).toBe(403)
    const create = await adminPost(app(MEMBER, files), baseInput())
    expect(create.status).toBe(403)
    const upload = new FormData()
    upload.set('file', new File(['x'], 'photo.png', { type: 'image/png' }))
    const uploadRes = await app(MEMBER, files).request('/api/moments/admin/upload', {
      method: 'POST',
      body: upload,
      headers: { Origin: 'http://localhost' },
    })
    expect(uploadRes.status).toBe(403)
  })

  it('keeps drafts out of the public feed and refuses incomplete publication', async () => {
    const files = bucket()
    const admin = app(ADMIN, files)
    const created = await adminPost(admin, baseInput({ title: '', summary: '', body: '' }))
    expect(created.status).toBe(400)
    const draft = await adminPost(admin, baseInput({ title: 'Draft story' }))
    expect(draft.status).toBe(200)
    const draftJson = (await draft.json()) as { moment: { id: string; status: string } }
    expect(draftJson.moment.status).toBe('draft')
    const feed = await (await admin.request('/api/moments')).json()
    expect((feed as { items: unknown[] }).items).toHaveLength(0)
    const detail = await admin.request(`/api/moments/${draftJson.moment.id}`)
    expect(detail.status).toBe(404)
    const action = await adminPost(admin, { action: 'publish' }, `/api/moments/admin/posts/${draftJson.moment.id}/action`)
    expect(action.status).toBe(200)
    const published = ((await action.json()) as { moment: { status: string } }).moment
    expect(published.status).toBe('published')
    const feedAfter = (await (await admin.request('/api/moments')).json()) as { items: { id: string }[] }
    expect(feedAfter.items.some((item) => item.id === draftJson.moment.id)).toBe(true)
  })

  it('hides scheduled posts until their time and promotes them once', async () => {
    const files = bucket()
    const admin = app(ADMIN, files)
    const created = await adminPost(admin, baseInput({ title: 'Scheduled future story' }))
    const moment = ((await created.json()) as { moment: { id: string } }).moment
    const future = Date.now() + 86_400_000
    const scheduled = await adminPost(admin, { action: 'schedule', publishAt: future }, `/api/moments/admin/posts/${moment.id}/action`)
    expect(scheduled.status).toBe(200)
    const feed = (await (await admin.request('/api/moments')).json()) as { items: { id: string }[] }
    expect(feed.items.some((item) => item.id === moment.id)).toBe(false)
    // Time passes: move the start into the past, as if the clock reached it.
    db.prepare(`UPDATE moments SET publish_at = ? WHERE id = ?`).run(Date.now() - 1000, moment.id)
    const feedNow = (await (await admin.request('/api/moments')).json()) as { items: { id: string; status: string }[] }
    expect(feedNow.items.some((item) => item.id === moment.id)).toBe(true)
    const row = db.prepare(`SELECT status FROM moments WHERE id = ?`).get(moment.id) as { status: string }
    expect(row.status).toBe('published')
    // Running the feed read again does not duplicate anything.
    await admin.request('/api/moments')
    const count = (db.prepare(`SELECT COUNT(*) AS n FROM moments WHERE id = ?`).get(moment.id) as { n: number }).n
    expect(count).toBe(1)
  })

  it('keeps expired published posts in the archive but out of active placements, and protects draft photos', async () => {
    const files = bucket()
    const admin = app(ADMIN, files)
    const upload = new FormData()
    upload.set('file', new File(['x'], 'photo.png', { type: 'image/png' }))
    const upRes = await admin.request('/api/moments/admin/upload', { method: 'POST', body: upload, headers: { Origin: 'http://localhost' } })
    expect(upRes.status).toBe(200)
    const key = ((await upRes.json()) as { key: string }).key

    const at = Date.now()
    const created = await adminPost(
      admin,
      baseInput({
        title: 'Expired archive story',
        coverKey: key,
        publishAt: at - 10 * 86_400_000,
        publishEndAt: at - 86_400_000,
        momentDate: at + 86_400_000,
        isFeatured: true,
        momentOfMonth: true,
        showUpcoming: true,
      }),
    )
    const moment = ((await created.json()) as { moment: { id: string } }).moment
    // A draft photo is not public yet.
    expect((await admin.request(`/api/moments/file/${encodeURIComponent(key)}`)).status).toBe(404)

    await adminPost(admin, { action: 'publish' }, `/api/moments/admin/posts/${moment.id}/action`)
    const feed = (await (await admin.request('/api/moments')).json()) as {
      items: { id: string }[]
      featured: { id: string } | null
      momentOfMonth: { id: string } | null
      upcoming: { id: string }[]
      recent: { id: string }[]
    }
    expect(feed.items.some((item) => item.id === moment.id)).toBe(true)
    expect(feed.featured?.id).not.toBe(moment.id)
    expect(feed.momentOfMonth?.id).not.toBe(moment.id)
    expect(feed.upcoming.some((item) => item.id === moment.id)).toBe(false)
    expect(feed.recent.some((item) => item.id === moment.id)).toBe(false)
    expect((await admin.request(`/api/moments/${moment.id}`)).status).toBe(200)
    expect((await admin.request(`/api/moments/file/${encodeURIComponent(key)}`)).status).toBe(200)
  })

  it('archives without deleting the story or photographs and can restore it', async () => {
    const files = bucket()
    const admin = app(ADMIN, files)
    const upload = new FormData()
    upload.set('file', new File(['x'], 'photo.png', { type: 'image/png' }))
    const upRes = await admin.request('/api/moments/admin/upload', {
      method: 'POST',
      body: upload,
      headers: { Origin: 'http://localhost' },
    })
    expect(upRes.status).toBe(200)
    const uploaded = (await upRes.json()) as { key: string }
    expect(uploaded.key.startsWith('moments/')).toBe(true)
    expect(files.objects.has(uploaded.key)).toBe(true)

    const created = await adminPost(admin, baseInput({ title: 'Archive story', coverKey: uploaded.key, photoKeys: [uploaded.key] }))
    const moment = ((await created.json()) as { moment: { id: string } }).moment
    await adminPost(admin, { action: 'publish' }, `/api/moments/admin/posts/${moment.id}/action`)
    const archived = await adminPost(admin, { action: 'archive' }, `/api/moments/admin/posts/${moment.id}/action`)
    expect(archived.status).toBe(200)
    const archivedMoment = ((await archived.json()) as { moment: { status: string; coverKey: string; photoKeys: string[]; title: string } }).moment
    expect(archivedMoment.status).toBe('archived')
    expect(archivedMoment.coverKey).toBe(uploaded.key)
    expect(archivedMoment.photoKeys).toEqual([uploaded.key])
    expect(archivedMoment.title).toBe('Archive story')
    const feed = (await (await admin.request('/api/moments')).json()) as { items: { id: string }[] }
    expect(feed.items.some((item) => item.id === moment.id)).toBe(false)
    const restored = await adminPost(admin, { action: 'restore' }, `/api/moments/admin/posts/${moment.id}/action`)
    const restoredMoment = ((await restored.json()) as { moment: { status: string } }).moment
    expect(restoredMoment.status).toBe('published')
  })

  it('keeps only one Featured Moment and one Moment of the Month', async () => {
    const files = bucket()
    const admin = app(ADMIN, files)
    const a = await adminPost(admin, baseInput({ title: 'First feature', isFeatured: true, momentOfMonth: true }))
    const aId = ((await a.json()) as { moment: { id: string } }).moment.id
    const b = await adminPost(admin, baseInput({ title: 'Second feature', isFeatured: true, momentOfMonth: true }))
    const bId = ((await b.json()) as { moment: { id: string } }).moment.id
    const rows = db.prepare(`SELECT id, is_featured, moment_of_month FROM moments WHERE id IN (?, ?)`).all(aId, bId) as {
      id: string
      is_featured: number
      moment_of_month: number
    }[]
    const featured = rows.filter((row) => row.is_featured === 1)
    const month = rows.filter((row) => row.moment_of_month === 1)
    expect(featured).toHaveLength(1)
    expect(month).toHaveLength(1)
    expect(featured[0]?.id).toBe(bId)
  })

  it('rejects bad uploads and invalid fields', async () => {
    const files = bucket()
    const admin = app(ADMIN, files)
    const bad = new FormData()
    bad.set('file', new File(['x'], 'notes.txt', { type: 'text/plain' }))
    const res = await admin.request('/api/moments/admin/upload', { method: 'POST', body: bad, headers: { Origin: 'http://localhost' } })
    expect(res.status).toBe(400)
    const badUrl = await adminPost(admin, baseInput({ externalUrl: 'javascript:alert(1)' }))
    expect(badUrl.status).toBe(400)
    const badCategory = await adminPost(admin, baseInput({ category: 'not-a-category' }))
    expect(badCategory.status).toBe(400)
  })
})
