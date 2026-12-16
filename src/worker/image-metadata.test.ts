import { describe, expect, it } from 'vitest'

import { readImageUpload, stripImageMetadata, stripSvgMetadata } from './image-metadata'

function bytes(...parts: (number[] | Uint8Array)[]): Uint8Array {
  const arrays = parts.map((part) => (part instanceof Uint8Array ? part : new Uint8Array(part)))
  const out = new Uint8Array(arrays.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of arrays) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function text(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

function contains(haystack: Uint8Array, needle: string): boolean {
  const needleBytes = text(needle)
  outer: for (let i = 0; i <= haystack.length - needleBytes.length; i += 1) {
    for (let j = 0; j < needleBytes.length; j += 1) {
      if (haystack[i + j] !== needleBytes[j]) continue outer
    }
    return true
  }
  return false
}

function jpegSegment(marker: number, data: Uint8Array): Uint8Array {
  const length = data.length + 2
  return bytes([0xff, marker, length >> 8, length & 0xff], data)
}

function fixtureJpeg(): Uint8Array {
  const jfif = bytes(text('JFIF\0'), [1, 1, 0, 0, 1, 0, 1, 0, 0])
  const exif = bytes(text('Exif\0\0'), text('GPSLatitude=25.2048 secret-camera'))
  const xmp = bytes(text('http://ns.adobe.com/xap/1.0/\0'), text('<x:xmpmeta>author-secret</x:xmpmeta>'))
  const iptc = bytes(text('Photoshop 3.0\0'), text('IPTC city secret'))
  const icc = bytes(text('ICC_PROFILE\0'), text('profile-secret'))
  const adobe = bytes(text('Adobe'), [0, 100, 0, 0, 0, 0, 0])
  const sosData = bytes([1, 1, 0, 0, 0x3f, 0])
  const scan = bytes([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9])
  return bytes(
    [0xff, 0xd8],
    jpegSegment(0xe0, jfif),
    jpegSegment(0xe1, exif),
    jpegSegment(0xe1, xmp),
    jpegSegment(0xed, iptc),
    jpegSegment(0xe2, icc),
    jpegSegment(0xfe, text('private comment')),
    jpegSegment(0xee, adobe),
    jpegSegment(0xdb, new Uint8Array([0])),
    jpegSegment(0xda, sosData),
    scan,
  )
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const length = data.length
  return bytes([(length >>> 24) & 0xff, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff], text(type), data, [0, 0, 0, 0])
}

function fixturePng(): Uint8Array {
  return bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk('IHDR', new Uint8Array(13)),
    pngChunk('tEXt', bytes(text('Author\0secret-author'))),
    pngChunk('zTXt', bytes(text('Comment\0secret-comment'))),
    pngChunk('eXIf', bytes(text('Exif\0\0GPS secret'))),
    pngChunk('tIME', new Uint8Array(7)),
    pngChunk('IDAT', new Uint8Array([1, 2, 3, 4])),
    pngChunk('IEND', new Uint8Array(0)),
  )
}

function webpChunk(type: string, data: Uint8Array): Uint8Array {
  const pad = data.length % 2 ? [0] : []
  return bytes(text(type), [(data.length >>> 0) & 0xff, (data.length >>> 8) & 0xff, (data.length >>> 16) & 0xff, (data.length >>> 24) & 0xff], data, pad)
}

function fixtureWebp(): Uint8Array {
  const vp8x = new Uint8Array(10)
  vp8x[0] = 0x0c | 0x10 // EXIF + XMP + alpha
  const chunks = bytes(
    webpChunk('VP8X', vp8x),
    webpChunk('EXIF', bytes(text('Exif\0\0GPS secret'))),
    webpChunk('XMP ', bytes(text('<x:xmpmeta>secret-xmp</x:xmpmeta>'))),
    webpChunk('VP8 ', bytes([1, 2, 3, 4])),
  )
  const total = 12 + chunks.length
  const header = bytes(text('RIFF'), [(total - 8) & 0xff, (((total - 8) >>> 8) & 0xff), (((total - 8) >>> 16) & 0xff), (((total - 8) >>> 24) & 0xff)], text('WEBP'))
  return bytes(header, chunks)
}

function fixtureGif(): Uint8Array {
  return bytes(
    text('GIF89a'),
    [1, 0, 1, 0, 0, 0, 0], // logical screen descriptor, no global colour table
    [0x21, 0xfe, 0x0f], text('private comment'), [0],
    [0x21, 0xff, 0x0b], text('XMP DataXMP'), [0x04], text('XMP!'), [0],
    [0x21, 0xf9, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00], // graphic control extension
    [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 0x02, 0x44, 0x01, 0x00, 0x3b],
  )
}

describe('image metadata stripping', () => {
  it('strips EXIF, XMP, IPTC, ICC and comments from JPEG while keeping image data', () => {
    const clean = stripImageMetadata(fixtureJpeg(), 'image/jpeg')
    expect(clean[0]).toBe(0xff)
    expect(clean[1]).toBe(0xd8)
    expect(contains(clean, 'Exif')).toBe(false)
    expect(contains(clean, 'GPSLatitude')).toBe(false)
    expect(contains(clean, 'xmpmeta')).toBe(false)
    expect(contains(clean, 'Photoshop')).toBe(false)
    expect(contains(clean, 'ICC_PROFILE')).toBe(false)
    expect(contains(clean, 'private comment')).toBe(false)
    expect(contains(clean, 'JFIF')).toBe(true)
    expect(contains(clean, 'Adobe')).toBe(true)
    expect(clean[clean.length - 1]).toBe(0xd9)
    expect(clean.length).toBeLessThan(fixtureJpeg().length)
  })

  it('keeps JPEG bytes unchanged when there is no metadata', () => {
    const jfif = bytes(text('JFIF\0'), [1, 1, 0, 0, 1, 0, 1, 0, 0])
    const plain = bytes([0xff, 0xd8], jpegSegment(0xe0, jfif), jpegSegment(0xda, new Uint8Array(6)), [0x12, 0xff, 0xd9])
    expect(stripImageMetadata(plain, 'image/jpeg')).toEqual(plain)
  })

  it('strips PNG text, EXIF, timestamp and signature chunks while keeping pixels', () => {
    const clean = stripImageMetadata(fixturePng(), 'image/png')
    expect(Array.from(clean.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(contains(clean, 'tEXt')).toBe(false)
    expect(contains(clean, 'zTXt')).toBe(false)
    expect(contains(clean, 'eXIf')).toBe(false)
    expect(contains(clean, 'tIME')).toBe(false)
    expect(contains(clean, 'secret-author')).toBe(false)
    expect(contains(clean, 'GPS secret')).toBe(false)
    expect(contains(clean, 'IHDR')).toBe(true)
    expect(contains(clean, 'IDAT')).toBe(true)
    expect(contains(clean, 'IEND')).toBe(true)
  })

  it('strips WebP EXIF/XMP chunks, clears VP8X flags and fixes RIFF size', () => {
    const clean = stripImageMetadata(fixtureWebp(), 'image/webp')
    expect(contains(clean, 'EXIF')).toBe(false)
    expect(contains(clean, 'XMP')).toBe(false)
    expect(contains(clean, 'secret-xmp')).toBe(false)
    expect(contains(clean, 'VP8X')).toBe(true)
    expect(contains(clean, 'VP8 ')).toBe(true)
    // After the 12-byte RIFF header: VP8X chunk starts with 8-byte chunk header,
    // so its flags byte is at offset 20.
    expect(clean[20] & 0x0c).toBe(0)
    expect(clean[20] & 0x10).toBe(0x10)
    const riffSize = clean[4] | (clean[5] << 8) | (clean[6] << 16) | (clean[7] << 24)
    expect(riffSize).toBe(clean.length - 8)
  })

  it('strips GIF comments, plain text and XMP extensions while keeping the image', () => {
    const clean = stripImageMetadata(fixtureGif(), 'image/gif')
    expect(contains(clean, 'GIF89a')).toBe(true)
    expect(contains(clean, 'private comment')).toBe(false)
    expect(contains(clean, 'XMP DataXMP')).toBe(false)
    expect(contains(clean, 'XMP!')).toBe(false)
    expect(clean[clean.length - 1]).toBe(0x3b)
  })

  it('removes SVG metadata elements and comments', () => {
    const svg = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><!-- secret --><metadata><rdf>GPS secret</rdf></metadata><circle r="5"/></svg>'
    const clean = stripSvgMetadata(svg)
    expect(clean).toContain('<circle r="5"/>')
    expect(clean).not.toContain('<metadata')
    expect(clean).not.toContain('GPS secret')
    expect(clean).not.toContain('secret')
    const viaBytes = new TextDecoder().decode(stripImageMetadata(text(svg), 'image/svg+xml'))
    expect(viaBytes).toBe(clean)
  })

  it('leaves unknown or malformed image data unchanged', () => {
    const fake = new Uint8Array([1, 2, 3, 4])
    expect(stripImageMetadata(fake, 'image/png')).toBe(fake)
    const tinyPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    expect(stripImageMetadata(tinyPng, 'image/png')).toBe(tinyPng)
  })

  it('reads an uploaded File and strips its metadata', async () => {
    const file = new File([new Uint8Array(fixtureJpeg())], 'photo.jpg', { type: 'image/jpeg' })
    const clean = await readImageUpload(file)
    expect(contains(clean, 'Exif')).toBe(false)
    expect(contains(clean, 'GPSLatitude')).toBe(false)
  })
})
