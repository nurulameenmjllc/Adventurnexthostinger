/**
 * Minimal EXIF GPS extraction from JPEG files.
 * Reads the GPS IFD from the EXIF APP1 segment without external dependencies.
 */

export interface ExifGps {
  lat: number
  lng: number
  altitude?: number
}

/**
 * Extract GPS coordinates from a JPEG File. Returns null if no GPS data found.
 */
export async function extractGps(file: File): Promise<ExifGps | null> {
  if (!file.type.includes('jpeg') && !file.type.includes('jpg')) {
    return null
  }
  const buffer = await file.arrayBuffer()
  const view = new DataView(buffer)
  return parseGpsFromJpeg(view)
}

function parseGpsFromJpeg(view: DataView): ExifGps | null {
  // Check JPEG SOI marker
  if (view.getUint16(0) !== 0xffd8) return null

  let offset = 2
  while (offset < view.byteLength - 2) {
    const marker = view.getUint16(offset)
    if (marker === 0xffe1) {
      // APP1 (EXIF)
      const length = view.getUint16(offset + 2)
      const exifHeader = String.fromCharCode(
        view.getUint8(offset + 4),
        view.getUint8(offset + 5),
        view.getUint8(offset + 6),
        view.getUint8(offset + 7),
      )
      if (exifHeader === 'Exif') {
        const gps = parseExifSegment(view, offset + 10)
        if (gps) return gps
      }
      offset += 2 + length
    } else if ((marker & 0xff00) === 0xff00 && marker !== 0xff00 && marker !== 0xffd9) {
      const length = view.getUint16(offset + 2)
      offset += 2 + length
    } else {
      offset += 1
    }
  }
  return null
}

function parseExifSegment(view: DataView, tiffOffset: number): ExifGps | null {
  const byteOrder = view.getUint16(tiffOffset)
  const littleEndian = byteOrder === 0x4949
  const magic = view.getUint16(tiffOffset + 2, littleEndian)
  if (magic !== 0x002a) return null

  const ifdOffset = view.getUint32(tiffOffset + 4, littleEndian)
  const ifdAbs = tiffOffset + ifdOffset

  // Find GPS IFD pointer in IFD0
  let gpsIfdOffset = 0
  const entryCount = view.getUint16(ifdAbs, littleEndian)
  for (let i = 0; i < entryCount; i++) {
    const entryOffset = ifdAbs + 2 + i * 12
    const tag = view.getUint16(entryOffset, littleEndian)
    if (tag === 0x8825) {
      // GPS IFD pointer
      gpsIfdOffset = view.getUint32(entryOffset + 8, littleEndian)
      break
    }
  }
  if (!gpsIfdOffset) return null

  const gpsIfd = tiffOffset + gpsIfdOffset
  const gpsEntries = view.getUint16(gpsIfd, littleEndian)
  const gpsData: Record<number, number[]> = {}

  for (let i = 0; i < gpsEntries; i++) {
    const entryOffset = gpsIfd + 2 + i * 12
    const tag = view.getUint16(entryOffset, littleEndian)
    const type = view.getUint16(entryOffset + 2, littleEndian)
    const count = view.getUint32(entryOffset + 4, littleEndian)
    const valueOffset = view.getUint32(entryOffset + 8, littleEndian)

    if (type === 2) {
      // Rational (2 unsigned longs = numerator/denominator)
      const absValOffset = tiffOffset + valueOffset
      const values: number[] = []
      for (let j = 0; j < count; j++) {
        const num = view.getUint32(absValOffset + j * 8, littleEndian)
        const den = view.getUint32(absValOffset + j * 8 + 4, littleEndian)
        values.push(den > 0 ? num / den : 0)
      }
      gpsData[tag] = values
    } else if (type === 1) {
      // Byte (for N/S/E/W)
      gpsData[tag] = [view.getUint8(entryOffset + 8)]
    }
  }

  // GPS tags: 0x0001 = North/South, 0x0002 = Latitude, 0x0003 = East/West, 0x0004 = Longitude
  const latRef = gpsData[0x0001]?.[0]
  const latValues = gpsData[0x0002]
  const lngRef = gpsData[0x0003]?.[0]
  const lngValues = gpsData[0x0004]

  if (!latValues || !lngValues) return null

  const latDeg = latValues[0] + latValues[1] / 60 + latValues[2] / 3600
  const lngDeg = lngValues[0] + lngValues[1] / 60 + lngValues[2] / 3600

  const lat = latRef === 83 ? -latDeg : latDeg // 83 = 'S'
  const lng = lngRef === 87 ? -lngDeg : lngDeg // 87 = 'W'

  // GPS altitude (0x0006)
  let altitude: number | undefined
  const altValues = gpsData[0x0006]
  if (altValues && altValues.length > 0) {
    altitude = altValues[0]
  }

  return { lat, lng, altitude }
}
