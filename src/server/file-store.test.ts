import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { LocalFileStore } from './file-store'

let dir: string
let store: LocalFileStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'an-files-'))
  store = new LocalFileStore(dir)
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('LocalFileStore', () => {
  it('stores and reads back object bytes', async () => {
    await store.put('avatars/dev-user/avatar/1', new Uint8Array([1, 2, 3]))
    const object = await store.get('avatars/dev-user/avatar/1')
    expect(object).not.toBeNull()
    expect([...new Uint8Array(await object!.arrayBuffer())]).toEqual([1, 2, 3])
    expect(await object!.text()).toBe('\u0001\u0002\u0003')
  })

  it('reports a content type from the file extension', async () => {
    await store.put('trails/t1/photo.jpg', 'jpeg-bytes')
    const object = await store.get('trails/t1/photo.jpg')
    expect(object?.httpMetadata?.contentType).toBe('image/jpeg')
  })

  it('keeps the stored type for a key with no extension', async () => {
    const key = 'dev-user/avatar/ce5de3b5-bbe9-45fe-bbbc-44f0002a07af'
    await store.put(key, new Uint8Array([1, 2, 3]), { httpMetadata: { contentType: 'image/png' } })
    const reopened = new LocalFileStore(dir)
    const object = await reopened.get(key)
    expect(object?.httpMetadata?.contentType).toBe('image/png')
  })

  it('prefers the stored type over the extension', async () => {
    await store.put('gallery/p1', 'bytes', { httpMetadata: { contentType: 'image/webp' } })
    expect((await store.get('gallery/p1'))?.httpMetadata?.contentType).toBe('image/webp')
  })

  it('does not list the type sidecar as an object', async () => {
    await store.put('gallery/p2', 'bytes', { httpMetadata: { contentType: 'image/png' } })
    const listed = await store.list()
    expect(listed.objects.map((entry) => entry.key)).toEqual(['gallery/p2'])
  })

  it('removes the type sidecar with the object', async () => {
    const key = 'gallery/p3'
    await store.put(key, 'bytes', { httpMetadata: { contentType: 'image/png' } })
    await store.delete(key)
    expect(await store.get(key)).toBeNull()
    await store.put(key, 'bytes')
    expect((await store.get(key))?.httpMetadata?.contentType).toBeUndefined()
  })

  it('detects the type of an old file from its bytes and writes the sidecar', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    const key = 'dev-user/avatar/old-png'
    await store.put(key, png)
    await store.put('dev-user/avatar/old-jpeg', jpeg)
    expect((await store.get(key))?.httpMetadata?.contentType).toBeUndefined()

    expect(store.backfillTypes()).toBe(2)
    expect((await store.get(key))?.httpMetadata?.contentType).toBe('image/png')
    expect((await store.get('dev-user/avatar/old-jpeg'))?.httpMetadata?.contentType).toBe('image/jpeg')
    // A second run has nothing left to write.
    expect(store.backfillTypes()).toBe(0)
  })

  it('leaves an existing sidecar and an unknown file alone when backfilling', async () => {
    await store.put('known', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { httpMetadata: { contentType: 'image/gif' } })
    await store.put('unknown', 'plain bytes')

    expect(store.backfillTypes()).toBe(0)
    expect((await store.get('known'))?.httpMetadata?.contentType).toBe('image/gif')
    expect((await store.get('unknown'))?.httpMetadata?.contentType).toBeUndefined()
    const listed = await store.list()
    expect(listed.objects.map((entry) => entry.key)).toEqual(['known', 'unknown'])
  })

  it('refuses a key that would escape the store', async () => {
    await expect(store.put('../escape.txt', 'x')).rejects.toThrow('outside the file store')
    expect(await store.get('../escape.txt')).toBeNull()
  })

  it('lists keys in order with size and date, under a prefix', async () => {
    await store.put('backups/backup-b.json', '{}')
    await store.put('backups/backup-a.json', '{}')
    await store.put('gallery/p1', 'x')

    const listed = await store.list({ prefix: 'backups/backup-' })
    expect(listed.objects.map((entry) => entry.key)).toEqual(['backups/backup-a.json', 'backups/backup-b.json'])
    expect(listed.objects[0]?.size).toBeGreaterThan(0)
    expect(listed.objects[0]?.uploaded).toBeInstanceOf(Date)
    expect(listed.truncated).toBe(false)
  })

  it('pages the listing with a cursor', async () => {
    for (const name of ['a/1', 'a/2', 'a/3']) await store.put(name, 'x')
    const first = await store.list({ limit: 2 })
    expect(first.objects.map((entry) => entry.key)).toEqual(['a/1', 'a/2'])
    expect(first.truncated).toBe(true)
    const second = await store.list({ limit: 2, cursor: first.cursor })
    expect(second.objects.map((entry) => entry.key)).toEqual(['a/3'])
    expect(second.truncated).toBe(false)
  })

  it('deletes an object', async () => {
    await store.put('gallery/p2', 'x')
    await store.delete('gallery/p2')
    expect(await store.get('gallery/p2')).toBeNull()
  })
})
