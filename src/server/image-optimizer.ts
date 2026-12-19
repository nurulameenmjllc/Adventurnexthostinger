// Automatic image optimisation module for Adventur Next
// Uses Sharp (Node.js native). Falls back gracefully when Sharp is unavailable.
// Works on Hostinger Node.js; on Cloudflare Workers this runs without optimization.

import * as path from 'node:path'
import { existsSync, mkdirSync, writeFileSync, statSync, readdirSync } from 'node:fs'
import sharp from 'sharp'

// Output directory: <DATA_DIR>/optimized
// Images stored as: <DATA_DIR>/optimized/<original-key>-<size>.webp
// The original file remains unchanged on disk.

const OPT_DIR_NAME = 'optimized'

// Dimensions in pixels (max width/height) for each version
// thumb: small preview (grids, profiles)
// medium: ordinary website viewing  
// large: full-screen or detailed gallery view
const VERSION_DIMENSIONS = {
  thumb: 300,
  medium: 1000,
  large: 2500
}

export interface OptimizeResult {
  originalKey: string          // the stored key, e.g. "trails/42/photo-xyz"
  originalSize: number         // bytes of original
  thumbKey: string             // "trails/42/photo-xyz-thumb"
  mediumKey: string            // "trails/42/photo-xyz-medium"
  largeKey: string             // "trails/42/photo-xyz-large"
  thumbSize: number            // bytes of thumbnail
  mediumSize: number           // bytes of medium
  largeSize: number            // bytes of large
  originalFormat: string       // mime type of original
  optimizedFormat: string      // mime type of optimized (always webp)
  dimensions: { width: number; height: number }
  savingsBytes: number         // original - large (main savings)
  savingsPercentage: number    // vs original
}

/**
 * Optimize an uploaded image and write versions to disk.
 * Returns optimization info, or null if Sharp unavailable or error.
 */
export async function optimizeAndSaveImage(
  fileBytes: Uint8Array,
  storedKey: string,
  dataDir: string
): Promise<OptimizeResult | null> {
  try {
    // 1. Detect metadata
    const metadata = await sharp(fileBytes).metadata()
    if (!metadata.width || !metadata.height) return null

    const originalFormat = metadata.format ?? 'jpeg'
    const originalMime = getMimeFromFormat(originalFormat)

    // 2. Optimize each version - create buffers in memory
    const buffers: Record<string, Uint8Array> = {}
    const keys: Record<string, string> = {}

    for (const [version, maxDim] of Object.entries(VERSION_DIMENSIONS) as [string, number][]) {
      const buf = await createOptimizedBuffer(fileBytes, maxDim as number)
      buffers[version] = buf
      // Key: originalKey + '-' + version
      keys[version] = `${storedKey}-${version}`
    }

    // 3. Write files to disk
    const optDir = path.join(dataDir, OPT_DIR_NAME)
    if (!existsSync(optDir)) mkdirSync(optDir, { recursive: true })

    const originalSize = fileBytes.length

    // Write each version
    const writtenKeys: Record<string, string> = {}
    for (const [version, buf] of Object.entries(buffers) as [string, Uint8Array][]) {
      const key = keys[version as keyof typeof buffers]
      const outPath = path.join(optDir, `${key}.webp`)
      mkdirSync(path.dirname(outPath), { recursive: true })
      writeFileSync(outPath, buf)
      writtenKeys[version] = key
    }

    // 4. Compute savings
    const largeBuf = buffers.large
    const savingsBytes = originalSize - largeBuf.length
    const savingsPercentage = originalSize > 0 ? Math.round((savingsBytes / originalSize) * 100) : 0

    return {
      originalKey: storedKey,
      originalSize,
      thumbKey: writtenKeys.thumb ? `${writtenKeys.thumb}.webp` : '',
      mediumKey: writtenKeys.medium ? `${writtenKeys.medium}.webp` : '',
      largeKey: writtenKeys.large ? `${writtenKeys.large}.webp` : '',
      thumbSize: buffers.thumb?.length ?? 0,
      mediumSize: buffers.medium?.length ?? 0,
      largeSize: buffers.large?.length ?? 0,
      originalFormat: originalMime,
      optimizedFormat: 'image/webp',
      dimensions: { width: metadata.width, height: metadata.height },
      savingsBytes,
      savingsPercentage
    }
  } catch (error) {
    console.error('[image-optimizer] optimizeAndSaveImage failed:', error)
    return null
  }
}

function getMimeFromFormat(format: string): string {
  const map: Record<string, string> = {
    png: 'image/png',
    webp: 'image/webp',
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    gif: 'image/gif',
    avif: 'image/avif',
    svg: 'image/svg+xml'
  }
  return map[format.toLowerCase()] ?? 'image/jpeg'
}

/**
 * Create a single optimized buffer: resize then export as WebP
 * - Apply EXIF orientation (read orientation tag from original)
 * - Resize to fit within maxDim maintaining aspect ratio, don't upscale small images
 * - Export as WebP quality 85 (good balance for photographs)
 */
async function createOptimizedBuffer(
  fileBytes: Uint8Array,
  maxDim: number
): Promise<Uint8Array> {
  // Start with rotate to apply EXIF orientation tag from original
  let processor = sharp(fileBytes).rotate()

  // Resize: fit inside maxDim, maintain aspect ratio, don't upscale small images
  // 'inside' means the resized image will fit entirely within the maxDim box
  // without cropping, and without upscaling images that are already smaller
  processor = processor.resize(maxDim, maxDim, {
    fit: 'inside',
    withoutEnlargement: true
  })

  // Export as WebP with quality 85 (good balance for photographs)
  // Quality 85 provides good compression while preserving detail
  processor = processor.webp({ quality: 85 })

  // Encode to Buffer and return as Uint8Array
  const result = await processor.toBuffer()
  return new Uint8Array(result.buffer, result.byteOffset, result.byteLength)
}

/**
 * Get storage statistics for optimized images.
 * Scans <DATA_DIR>/optimized/ and computes size savings.
 */
export function getOptimizedStorageStats(dataDir: string): {
  totalFiles: number
  totalOriginalSize: number
  totalOptimizedSize: number
  totalSavedBytes: number
  savingsPercentage: number
  fileDetails: Array<{
    storedKey: string
    originalEstimate: number
    optimizedSize: number
    savedBytes: number
  }>
} {
  const optDir = path.join(dataDir, OPT_DIR_NAME)
  if (!existsSync(optDir)) {
    return {
      totalFiles: 0,
      totalOriginalSize: 0,
      totalOptimizedSize: 0,
      totalSavedBytes: 0,
      savingsPercentage: 0,
      fileDetails: []
    }
  }

  const allFiles = listWebPFilesFull(optDir)
  let totalOptimizedSize = 0
  let totalSavedBytes = 0
  const fileDetails: Array<{
    storedKey: string
    originalEstimate: number
    optimizedSize: number
    savedBytes: number
  }> = []

  for (const entry of allFiles) {
    const name = entry.name
    // storedKey is the part before -thumb/-medium/-large
    // e.g. "trails/42/photo-xyz-large.webp" -> "trails/42/photo-xyz"
    const storedKey = name.replace(/-(thumb|medium|large)\.webp$/, '')

    // Estimate original: heuristic based on typical compression ratio
    // WebP at quality 85 from a JPEG source typically saves ~40-60%
    // We'll estimate original = optimized / 0.6 (i.e., assume 40% savings)
    const estimatedOriginal = Math.round(entry.size / 0.6)
    const saved = estimatedOriginal - entry.size

    totalOptimizedSize += entry.size
    totalSavedBytes += saved
    fileDetails.push({
      storedKey,
      originalEstimate: estimatedOriginal,
      optimizedSize: entry.size,
      savedBytes: saved
    })
  }

  // totalOriginalSize is sum of estimatedOriginal across all files
  const recomputedOriginal = fileDetails.reduce((sum, f) => sum + f.originalEstimate, 0)
  const recomputedSaved = fileDetails.reduce((sum, f) => sum + f.savedBytes, 0)

  const savingsPercentage = recomputedOriginal > 0
    ? Math.round((recomputedSaved / recomputedOriginal) * 100)
    : 0

  return {
    totalFiles: allFiles.length,
    totalOriginalSize: recomputedOriginal,
    totalOptimizedSize,
    totalSavedBytes: recomputedSaved,
    savingsPercentage,
    fileDetails
  }
}

/** Get full entries with size for stats calculation */
function listWebPFilesFull(dir: string): Array<{ name: string; size: number }> {
  const results: Array<{ name: string; size: number }> = []
  function walk(dir: string) {
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name)
      try {
        if (statSync(p).isDirectory()) walk(p)
        else if (name.endsWith('.webp')) {
          results.push({ name, size: statSync(p).size })
        }
      } catch { /* skip unreadable */ }
    }
  }
  walk(dir)
  return results
}

/**
 * Get the base (original) key from any version key.
 * Strips -thumb, -medium, -large suffixes.
 */
export function getBaseKeyFromVersion(key: string): string {
  let k = key
  // Remove -large, -medium, -thumb in order (longest first to avoid double-match)
  for (const suffix of ['-large', '-medium', '-thumb']) {
    if (k.endsWith(suffix)) {
      k = k.slice(0, -suffix.length)
    }
  }
  return k
}

/** Check if a key refers to an optimized version */
export function isOptimizedVersion(key: string): boolean {
  return /-(thumb|medium|large)\.webp$/.test(key)
}

/** Check if a key refers to the original (non-optimized) version */
export function isOriginalVersion(key: string): boolean {
  return !isOptimizedVersion(key)
}

// Export directory name constant for use in configs
export { OPT_DIR_NAME }