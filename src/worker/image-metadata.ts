/**
 * Strip metadata from images before they are stored and later served publicly.
 *
 * It works on the raw bytes so it runs on both Cloudflare Workers and Node:
 * - JPEG: removes EXIF/XMP/IPTC/ICC/comment/other APP segments, keeps JFIF and Adobe.
 * - PNG: removes text, EXIF, timestamp and signature chunks.
 * - WebP: removes EXIF and XMP chunks and clears their VP8X flags.
 * - GIF: removes comment, plain-text and XMP application extensions.
 * - SVG: removes <metadata> elements and XML comments.
 * - AVIF/HEIC: removes top-level user-data, XML and UUID metadata boxes.
 *
 * Unknown or malformed image data is returned unchanged so an unusual upload
 * does not fail, but valid files in the supported formats lose their metadata.
 */

const PNG_METADATA_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'dSIG'])

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = ''
  for (let i = start; i < end; i += 1) out += String.fromCharCode(bytes[i] ?? 0)
  return out
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000 +
      ((bytes[offset + 1] ?? 0) << 16) +
      ((bytes[offset + 2] ?? 0) << 8) +
      (bytes[offset + 3] ?? 0)) >>>
    0
  )
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) +
      ((bytes[offset + 1] ?? 0) << 8) +
      ((bytes[offset + 2] ?? 0) << 16) +
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  )
}

function writeU32LE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
  bytes[offset + 2] = (value >>> 16) & 0xff
  bytes[offset + 3] = (value >>> 24) & 0xff
}

function concat(chunks: Uint8Array[]): Uint8Array {
  let length = 0
  for (const chunk of chunks) length += chunk.length
  const out = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (
    bytes.length >= 12 &&
    ascii(bytes, 0, 4) === 'RIFF' &&
    ascii(bytes, 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a')) return 'image/gif'
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp') return 'image/avif'
  return null
}

/** Remove metadata from JPEG APP1/APP2/APP3-13/APP15 and COM segments. */
function stripJpeg(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const out: Uint8Array[] = [bytes.subarray(0, 2)]
  let changed = false
  let i = 2
  while (i < bytes.length) {
    const segmentStart = i
    if (bytes[i] !== 0xff) return null
    while (i < bytes.length && bytes[i] === 0xff) i += 1
    if (i >= bytes.length) return null
    const marker = bytes[i] ?? 0
    i += 1
    // Start of scan: the remaining bytes are image data. Keep them unchanged.
    if (marker === 0xda) {
      out.push(bytes.subarray(segmentStart))
      break
    }
    // End of image: copy the marker and drop trailing metadata bytes.
    if (marker === 0xd9) {
      out.push(bytes.subarray(segmentStart, i))
      break
    }
    // Stand-alone markers (TEM, RST0-RST7) have no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(bytes.subarray(segmentStart, i))
      continue
    }
    if (i + 2 > bytes.length) return null
    const length = ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0)
    if (length < 2 || i + length > bytes.length) return null
    const segmentEnd = i + length
    const isComment = marker === 0xfe
    // APP0 (JFIF) and APP14 (Adobe colour transform) are structural. Other
    // APP segments can carry EXIF, XMP, IPTC, ICC or device details.
    const isMetadataApp = marker >= 0xe1 && marker <= 0xef && marker !== 0xee
    if (isComment || isMetadataApp) {
      changed = true
    } else {
      out.push(bytes.subarray(segmentStart, segmentEnd))
    }
    i = segmentEnd
  }
  return changed ? concat(out) : null
}

/** Remove text, EXIF, timestamp and signature chunks from a PNG. */
function stripPng(bytes: Uint8Array): Uint8Array | null {
  if (
    bytes.length < 8 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a
  ) {
    return null
  }
  const out: Uint8Array[] = [bytes.subarray(0, 8)]
  let changed = false
  let sawEnd = false
  let i = 8
  while (i + 12 <= bytes.length) {
    const length = readU32BE(bytes, i)
    if (length > bytes.length - i - 12) return null
    const type = ascii(bytes, i + 4, i + 8)
    const end = i + 12 + length
    if (PNG_METADATA_CHUNKS.has(type)) changed = true
    else out.push(bytes.subarray(i, end))
    i = end
    if (type === 'IEND') {
      sawEnd = true
      break
    }
  }
  if (!sawEnd || !changed) return null
  return concat(out)
}

/** Remove EXIF/XMP chunks from a WebP and clear their VP8X flags. */
function stripWebp(bytes: Uint8Array): Uint8Array | null {
  if (
    bytes.length < 12 ||
    ascii(bytes, 0, 4) !== 'RIFF' ||
    ascii(bytes, 8, 12) !== 'WEBP'
  ) {
    return null
  }
  const out: Uint8Array[] = []
  let changed = false
  let i = 12
  while (i + 8 <= bytes.length) {
    const type = ascii(bytes, i, i + 4)
    const size = readU32LE(bytes, i + 4)
    const dataEnd = i + 8 + size
    const paddedEnd = dataEnd + (size % 2)
    if (dataEnd > bytes.length || paddedEnd > bytes.length) return null
    const tag = type.trim().toUpperCase()
    if (tag === 'EXIF' || tag === 'XMP') {
      changed = true
    } else if (type === 'VP8X' && size >= 10) {
      const copy = bytes.slice(i, paddedEnd)
      // VP8X flag bits: 0x08 = EXIF present, 0x04 = XMP present.
      if ((copy[8] ?? 0) & 0x0c) {
        copy[8] = (copy[8] ?? 0) & ~0x0c
        changed = true
      }
      out.push(copy)
    } else {
      out.push(bytes.subarray(i, paddedEnd))
    }
    i = paddedEnd
  }
  if (i !== bytes.length || !changed) return null
  const body = concat(out)
  const total = 12 + body.length
  const result = new Uint8Array(total)
  result.set(bytes.subarray(0, 12), 0)
  result.set(body, 12)
  writeU32LE(result, 4, total - 8)
  return result
}

function skipGifSubBlocks(bytes: Uint8Array, start: number): number | null {
  let i = start
  while (i < bytes.length) {
    const size = bytes[i] ?? 0
    i += 1
    if (size === 0) return i
    if (i + size > bytes.length) return null
    i += size
  }
  return null
}

/** Remove GIF comment, plain-text and XMP application extensions. */
function stripGif(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 13) return null
  const header = ascii(bytes, 0, 6)
  if (header !== 'GIF87a' && header !== 'GIF89a') return null
  const packed = bytes[10] ?? 0
  let i = 13
  if (packed & 0x80) i += 3 * (1 << ((packed & 0x07) + 1))
  if (i > bytes.length) return null
  const out: Uint8Array[] = [bytes.subarray(0, i)]
  let changed = false
  while (i < bytes.length) {
    const block = bytes[i] ?? 0
    if (block === 0x3b) {
      out.push(bytes.subarray(i))
      break
    }
    if (block === 0x21) {
      const start = i
      i += 1
      if (i >= bytes.length) return null
      const label = bytes[i] ?? 0
      i += 1
      let strip = label === 0xfe || label === 0x01
      if (label === 0xff) {
        const idSize = bytes[i] ?? 0
        if (idSize === 11 && i + 12 <= bytes.length) {
          const id = ascii(bytes, i + 1, i + 12)
          if (id === 'XMP DataXMP') strip = true
        }
      }
      const end = skipGifSubBlocks(bytes, i)
      if (end === null) return null
      if (strip) changed = true
      else out.push(bytes.subarray(start, end))
      i = end
      continue
    }
    if (block === 0x2c) {
      const start = i
      if (i + 10 > bytes.length) return null
      const imagePacked = bytes[i + 9] ?? 0
      i += 10
      if (imagePacked & 0x80) i += 3 * (1 << ((imagePacked & 0x07) + 1))
      if (i >= bytes.length) return null
      i += 1 // LZW minimum code size
      const end = skipGifSubBlocks(bytes, i)
      if (end === null) return null
      out.push(bytes.subarray(start, end))
      i = end
      continue
    }
    return null
  }
  return changed ? concat(out) : null
}

/** Remove <metadata> blocks and XML comments from SVG text. */
export function stripSvgMetadata(text: string): string {
  return text
    .replace(/<metadata\b[^>]*>[\s\S]*?<\/metadata\s*>/gi, '')
    .replace(/<metadata\b[^>]*\/\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
}

function stripSvgBytes(bytes: Uint8Array): Uint8Array | null {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  const clean = stripSvgMetadata(text)
  if (clean === text) return null
  return new TextEncoder().encode(clean)
}

/** Best-effort removal of top-level user-data, XML and UUID metadata boxes. */
function stripIsoBmff(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 8) return null
  const out: Uint8Array[] = []
  let changed = false
  let i = 0
  while (i + 8 <= bytes.length) {
    const size32 = readU32BE(bytes, i)
    const type = ascii(bytes, i + 4, i + 8)
    let header = 8
    let size = size32
    if (size32 === 1) {
      if (i + 16 > bytes.length) return null
      const high = readU32BE(bytes, i + 8)
      const low = readU32BE(bytes, i + 12)
      size = high * 4294967296 + low
      header = 16
    } else if (size32 === 0) {
      size = bytes.length - i
    }
    if (size < header || i + size > bytes.length) return null
    const box = bytes.subarray(i, i + size)
    if (type === 'udta' || type === 'xml ' || type === 'uuid') changed = true
    else out.push(box)
    i += size
  }
  if (i !== bytes.length || !changed) return null
  return concat(out)
}

/** Return the image bytes with known metadata removed. Invalid data is left unchanged. */
export function stripImageMetadata(bytes: Uint8Array, contentType = ''): Uint8Array {
  const declared = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  const type = sniffImageType(bytes) ?? declared
  let clean: Uint8Array | null = null
  if (type === 'image/jpeg' || type === 'image/jpg') clean = stripJpeg(bytes)
  else if (type === 'image/png') clean = stripPng(bytes)
  else if (type === 'image/webp') clean = stripWebp(bytes)
  else if (type === 'image/gif') clean = stripGif(bytes)
  else if (type === 'image/svg+xml') clean = stripSvgBytes(bytes)
  else if (type === 'image/avif' || type === 'image/heic' || type === 'image/heif') clean = stripIsoBmff(bytes)
  return clean ?? bytes
}

/** Read an uploaded image and return sanitized bytes. */
export async function readImageUpload(file: File, contentType = file.type): Promise<Uint8Array> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return stripImageMetadata(bytes, contentType)
}
