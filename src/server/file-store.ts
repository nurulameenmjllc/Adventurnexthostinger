// An R2-shaped file store over a local directory, for hosting that has no R2.
//
// The app uses a small slice of the R2 API: put(key, body, {httpMetadata}),
// get(key) -> { body, text(), arrayBuffer(), httpMetadata }, delete(key) and
// list({prefix, limit, cursor}) -> { objects, truncated, cursor }. This adapter
// backs that slice with real files, so photo uploads and backups work on any
// host with a writable directory — which is the minimum a deployment needs.
//
// Keys are the app's own strings ('avatars/<sub>.jpg', 'backups/backup-....json').
// A key that would escape the root directory is refused, so a crafted key can
// never write outside the store.
//
// Content types: R2 keeps the type given at put() time. Some keys carry no
// extension (an avatar key is '<sub>/avatar/<uuid>'), so the extension alone
// cannot say what the bytes are. The store therefore keeps the type from
// put() in a small sidecar file next to the object ('<path>.type' holds one
// line of text). On read the sidecar wins; the extension map is only a
// fallback for files written before sidecars existed. Sidecars never appear
// in list() results and never travel in a backup; backups still carry the
// type in the database rows that point at the file.
//
// Files written before sidecars existed have none. backfillTypes detects the
// type from the file bytes and writes the sidecar, so an old PNG avatar reads
// back as image/png again instead of the route's image/jpeg fallback.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open as openFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'

export interface FileStoreOptions {
  /** Directory that holds every stored object. Created on first write. */
  dir: string
}

interface StoredObject {
  key: string
  /** Size and upload time, as R2 reports them, so a backup can spot a changed file. */
  size: number
  uploaded: Date
  body: ReadableStream<Uint8Array>
  httpMetadata?: { contentType?: string }
  text(): Promise<string>
  arrayBuffer(): Promise<ArrayBuffer>
}

interface ListEntry {
  key: string
  /** R2 reports the object size and upload time; the backup list reads both. */
  size?: number
  uploaded?: Date
}

const TYPE_BY_EXT: Record<string, string> = {
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
}

/** Suffix of the sidecar file that holds an object's content type. */
const TYPE_SUFFIX = '.type'

export class LocalFileStore {
  readonly #root: string

  constructor(dir: string) {
    this.#root = resolve(dir)
  }

  /** The path for a key, or null when the key would escape the store root. */
  #pathFor(key: string): string | null {
    // Normalise both separators so a Windows host and a Linux host treat the
    // same key the same way, then refuse anything that climbs out.
    const clean = key.split('\\').join('/')
    const joined = resolve(this.#root, ...clean.split('/').filter((part) => part && part !== '.'))
    if (joined !== this.#root && !joined.startsWith(this.#root + sep)) return null
    if (clean.split('/').includes('..')) return null
    return joined
  }

  async put(key: string, body: unknown, options?: { httpMetadata?: { contentType?: string } }): Promise<void> {
    const path = this.#pathFor(key)
    if (!path) throw new Error(`Refusing to store outside the file store: ${key}`)
    mkdirSync(dirname(path), { recursive: true })
    const bytes = await toBytes(body)
    writeFileSync(path, bytes)
    const contentType = options?.httpMetadata?.contentType
    if (contentType) writeFileSync(path + TYPE_SUFFIX, contentType)
    else rmSync(path + TYPE_SUFFIX, { force: true })
  }

  async get(key: string): Promise<StoredObject | null> {
    const path = this.#pathFor(key)
    if (!path || !existsSync(path)) return null
    const bytes = readFileSync(path)
    const copy = bytes.slice()
    const typePath = path + TYPE_SUFFIX
    const storedType = existsSync(typePath) ? new TextDecoder().decode(readFileSync(typePath)) : ''
    const contentType = storedType || TYPE_BY_EXT[extname(key.split('/').pop() ?? '').toLowerCase()]
    return {
      key,
      size: bytes.byteLength,
      uploaded: statSync(path).mtime,
      body: new Response(copy).body as ReadableStream<Uint8Array>,
      httpMetadata: contentType ? { contentType } : undefined,
      text: async () => new TextDecoder().decode(copy),
      arrayBuffer: async () => copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer,
    }
  }

  async delete(key: string): Promise<void> {
    const path = this.#pathFor(key)
    if (!path) return
    rmSync(path, { force: true })
    rmSync(path + TYPE_SUFFIX, { force: true })
  }

  /**
   * Writes a type sidecar for each object that has none, detected from the
   * file bytes. Existing sidecars are left alone, and an object whose bytes
   * match no known type is left alone too. Returns how many were written.
   * Safe to run on every start: after the first run there is nothing to do.
   */
  backfillTypes(): number {
    let written = 0
    for (const entry of this.#walk('')) {
      const path = this.#pathFor(entry.key)
      if (!path || existsSync(path + TYPE_SUFFIX)) continue
      const type = detectImageType(readFileSync(path))
      if (!type) continue
      writeFileSync(path + TYPE_SUFFIX, type)
      written += 1
    }
    return written
  }

  /**
   * Same job as backfillTypes(), but after the server starts listening and
   * without blocking it: the folder is walked asynchronously, only the first
   * bytes of each file are read, and the loop yields between files. A large
   * upload folder can hold thousands of files, so a sync scan here would delay
   * every request (and once stopped Hostinger's 3-second listen check).
   */
  async backfillTypesInBackground(): Promise<number> {
    let written = 0
    let seen = 0
    const visit = async (dir: string): Promise<void> => {
      let names: string[]
      try {
        names = await readdir(dir)
      } catch {
        return
      }
      for (const name of names) {
        if (name.endsWith(TYPE_SUFFIX)) continue
        const path = join(dir, name)
        let info
        try {
          info = await stat(path)
        } catch {
          continue
        }
        if (info.isDirectory()) {
          await visit(path)
          continue
        }
        seen += 1
        if (seen % 25 === 0) await new Promise<void>((done) => setImmediate(done))
        if (existsSync(path + TYPE_SUFFIX)) continue
        let head: Uint8Array
        try {
          const handle = await openFile(path, 'r')
          try {
            const buffer = new Uint8Array(512)
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
            head = buffer.subarray(0, bytesRead)
          } finally {
            await handle.close()
          }
        } catch {
          continue
        }
        const type = detectImageType(head)
        if (!type) continue
        try {
          await writeFile(path + TYPE_SUFFIX, type)
          written += 1
        } catch {
          // A read-only file is left as it was; get() falls back to the extension.
        }
      }
    }
    await visit(this.#root)
    return written
  }

  async list(options: { prefix?: string; limit?: number; cursor?: string } = {}): Promise<{
    objects: ListEntry[]
    truncated: boolean
    cursor?: string
  }> {
    const prefix = options.prefix ?? ''
    const limit = options.limit ?? 1000
    const all = this.#walk(prefix)
    const start = options.cursor ? Number(options.cursor) : 0
    const from = Number.isFinite(start) && start > 0 ? start : 0
    const page = all.slice(from, from + limit)
    const truncated = from + limit < all.length
    return {
      objects: page.map((entry) => ({ key: entry.key, size: entry.size, uploaded: entry.uploaded })),
      truncated,
      ...(truncated ? { cursor: String(from + limit) } : {}),
    }
  }

  /** Every key under the prefix, sorted, matching R2's lexicographic order. */
  #walk(prefix: string): { key: string; size: number; uploaded: Date }[] {
    if (!existsSync(this.#root)) return []
    const found: { key: string; size: number; uploaded: Date }[] = []
    const visit = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        const stat = statSync(path)
        if (stat.isDirectory()) visit(path)
        else if (!name.endsWith(TYPE_SUFFIX)) {
          found.push({ key: path.slice(this.#root.length + 1).split(sep).join('/'), size: stat.size, uploaded: stat.mtime })
        }
      }
    }
    visit(this.#root)
    return found.filter((entry) => entry.key.startsWith(prefix)).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  }
}

/**
 * The file type the first bytes of a file say it is, or null when none matches.
 * Exported so the restore tool can stamp the correct type during a move,
 * not only at server boot.
 */
export function detectImageType(bytes: Uint8Array): string | null {
  const startsWith = (sig: number[]) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b)
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith([0x47, 0x49, 0x46, 0x38])) return 'image/gif' // GIF87a / GIF89a
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf' // '%PDF-'
  if (startsWith([0x42, 0x4d])) return 'image/bmp' // 'BM'
  // WebP is a RIFF container: 'RIFF' .... 'WEBP'.
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  // AVIF and HEIC/HEIF are ISO containers: .... 'ftyp' <brand>.
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = new TextDecoder().decode(bytes.slice(8, 12))
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1') return 'image/heic'
  }
  // SVG is text: it starts with '<svg', or with an XML declaration that then
  // names an '<svg' element near the start.
  const head = new TextDecoder().decode(bytes.slice(0, 512)).replace(/^\uFEFF/, '').trimStart()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  return null
}

async function toBytes(body: unknown): Promise<Uint8Array> {
  if (body == null) return new Uint8Array(0)
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  if (body instanceof ReadableStream) return new Uint8Array(await new Response(body).arrayBuffer())
  // A Blob/File: the app passes file.stream() (a ReadableStream) or an
  // ArrayBuffer in every current path, but accept the web shape anyway.
  const maybeArrayBuffer = (body as { arrayBuffer?: unknown }).arrayBuffer
  if (typeof maybeArrayBuffer === 'function') {
    return new Uint8Array(await (maybeArrayBuffer.call(body) as Promise<ArrayBuffer>))
  }
  throw new Error('Unsupported file body type for the local file store.')
}

export function openFileStore(options: FileStoreOptions): R2Bucket & {
  backfillTypes(): number
  backfillTypesInBackground(): Promise<number>
} {
  return new LocalFileStore(options.dir) as unknown as R2Bucket & {
    backfillTypes(): number
    backfillTypesInBackground(): Promise<number>
  }
}
