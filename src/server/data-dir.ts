import { isAbsolute, relative, resolve } from 'node:path'

export interface DataDirCheck {
  dataDir: string
  dbPath?: string
  filesDir?: string
  clientDir?: string
}

/** True when child is the same as parent or sits inside parent. */
export function isWithin(child: string, parent: string): boolean {
  const norm = (value: string) => (process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value))
  const rel = relative(norm(parent), norm(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** True when any path segment is named public_html (Hostinger's web root). */
export function hasPublicHtmlSegment(path: string): boolean {
  return path
    .split(/[\\/]+/)
    .filter(Boolean)
    .some((segment) => segment.toLowerCase() === 'public_html')
}

/**
 * Returns a clear problem message when the Node data paths could sit under
 * Hostinger's public_html or the static build folder, otherwise null.
 *
 * Hostinger replaces public_html and the build folder on every deploy, so a
 * database or upload folder inside either one can be deleted or served as a
 * public file. The server must refuse to start in that case.
 */
export function dataDirProblem(check: DataDirCheck): string | null {
  const dataDir = resolve(check.dataDir)
  const clientDir = check.clientDir ? resolve(check.clientDir) : null

  if (hasPublicHtmlSegment(dataDir)) {
    return `DATA_DIR must point outside public_html: ${dataDir}`
  }
  if (clientDir && isWithin(dataDir, clientDir)) {
    return `DATA_DIR must point outside the static build folder (${clientDir}): ${dataDir}`
  }

  const paths: [string, string | undefined][] = [
    ['DB_PATH', check.dbPath],
    ['FILES_DIR', check.filesDir],
  ]
  for (const [name, value] of paths) {
    if (!value) continue
    const resolved = resolve(value)
    if (hasPublicHtmlSegment(resolved)) {
      return `${name} must point outside public_html: ${resolved}`
    }
    if (clientDir && isWithin(resolved, clientDir)) {
      return `${name} must point outside the static build folder (${clientDir}): ${resolved}`
    }
  }
  return null
}
