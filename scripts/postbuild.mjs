// Cleans the build output for the Sites uploader:
//  - strips hidden files and source maps it refuses, and any directory they empty,
//  - drops the original full-size JPEGs, because the site serves the WebP
//    variants in gallery/thumbs and the upload budget is 10 MiB,
//  - stamps the Worker bundle with the commit and build time it came from,
//    and the client bundle with that same commit, so an open tab can tell when
//    a new deploy has landed and reload itself (see version-check.ts),
//  - writes freebuff.manifest.json from what the clean build actually left.
//
// The stamp replaces the placeholders in src/shared/build-info.ts after bundling,
// so `GET /api/health` can say which commit is live, the client can compare its
// own stamp against it, and `npm run check:build` can
// refuse to deploy a dist/ that was built from a different one.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Strips what the uploader refuses — hidden entries (the Cloudflare plugin writes a
 * `.assetsignore`) and source maps — then prunes any directory that is left empty,
 * so the upload tree is only files this build actually produced.
 */
function clean(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (name.startsWith('.') || name.endsWith('.map')) {
      rmSync(path, { recursive: true, force: true })
      continue
    }
    if (statSync(path).isDirectory()) clean(path)
  }
  if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true })
}

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')
clean(dist)

const gallery = join(dist, 'client', 'gallery')
// clean() can now remove a directory entirely, so nothing below may assume it exists.
if (existsSync(gallery)) {
  for (const name of readdirSync(gallery)) {
    if (name.endsWith('.jpg') || name.endsWith('.jpeg')) rmSync(join(gallery, name), { force: true })
  }
}

function commit() {
  const fromEnv = process.env.BUILD_SHA?.trim()
  if (fromEnv) return fromEnv
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

function stampFile(path) {
  if (!existsSync(path)) return false
  const source = readFileSync(path, 'utf8')
  if (!source.includes('__BUILD_SHA__') && !source.includes('__BUILD_TIME__')) return false
  writeFileSync(path, source.replaceAll('__BUILD_SHA__', sha).replaceAll('__BUILD_TIME__', builtAt))
  return true
}

/** Every .js under a directory, as paths (posix, entry reachable first is irrelevant here). */
function jsFiles(dir) {
  const found = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) found.push(...jsFiles(path))
    else if (name.endsWith('.js')) found.push(path)
  }
  return found
}

const sha = commit()
const builtAt = new Date().toISOString()
const wrangler = readFileSync(join(root, 'wrangler.jsonc'), 'utf8')
// The Vite plugin writes the Worker to dist/<name from wrangler.jsonc>; an
// older plugin wrote dist/trailhead, so both names are tried.
const configuredName = /"name"\s*:\s*"([^"]+)"/.exec(wrangler)?.[1]
const workerRoot = [configuredName, 'trailhead']
  .filter(Boolean)
  .map((name) => join(dist, name))
  .find((dir) => existsSync(join(dir, 'index.js')))
const worker = workerRoot ? join(workerRoot, 'index.js') : join(dist, configuredName ?? 'trailhead', 'index.js')
const clientStampDir = join(dist, 'client', 'assets')
if (!sha) {
  // Leaving the placeholders in place is deliberate: check:build then refuses the
  // build instead of letting an unattributable bundle reach a deployment.
  console.warn('[postbuild] no commit SHA available; the bundles keep their placeholders.')
} else if (!existsSync(worker)) {
  console.warn('[postbuild] no Worker bundle (dist/<name>/index.js); nothing to stamp.')
} else {
  let stamped = 0
  if (stampFile(worker)) stamped += 1
  // The client bundle carries the same stamp, or the version check would compare
  // `__BUILD_SHA__` against the live commit and never reload. Its chunk names
  // already changed, so replacing a token inside changes no file name.
  if (existsSync(clientStampDir)) {
    for (const file of jsFiles(clientStampDir)) {
      if (stampFile(file)) stamped += 1
    }
  }
  console.log(`[postbuild] stamped ${sha.slice(0, 12)} (${builtAt}) in ${stamped} file(s)`)
}

// --- Sites deploy manifest ---------------------------------------------------
// The Worker bundle is split: index.js imports chunks out of its assets/ dir.
// A manifest that lists only index.js is rejected by
// Cloudflare with error 10021 at the worker_upload stage, so the manifest lists
// whatever the build left, and this step writes it on every build instead of
// leaving a stale copy to be remembered before a deploy.
const manifestFile = join(root, 'freebuff.manifest.json')
const clientDir = join(dist, 'client')

/** Every .js under the Worker directory, as module names (posix, entry first). */
function moduleNames(dir, base = dir) {
  const found = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) found.push(...moduleNames(path, base))
    else if (name.endsWith('.js')) found.push(relative(base, path).split(sep).join(posix.sep))
  }
  return found.sort((a, b) => (a === 'index.js' ? -1 : b === 'index.js' ? 1 : a.localeCompare(b)))
}

if (!existsSync(worker)) {
  // No bundle means no deployable manifest; a leftover one would name modules
  // that are no longer on disk.
  rmSync(manifestFile, { force: true })
  console.warn('[postbuild] no Worker bundle (dist/<name>/index.js); removed freebuff.manifest.json.')
} else {
  // The compatibility date and the SPA fallback come from the one config the
  // build used. It is JSON with comments, so those two values are read directly
  // rather than pretending the file parses as JSON.
  const compatibilityDate = /"compatibility_date"\s*:\s*"([^"]+)"/.exec(wrangler)?.[1]
  if (!compatibilityDate) {
    console.error('[postbuild] no compatibility_date in wrangler.jsonc; cannot write a deployable manifest.')
    process.exit(1)
  }
  const names = moduleNames(workerRoot)
  const workerRel = relative(root, workerRoot).split(sep).join(posix.sep)
  const manifest = {
    entrypoint: 'index.js',
    compatibilityDate,
    modules: names.map((name) => ({ name, type: 'esm', path: `./${workerRel}/${name}` })),
    // Omit the key entirely when there is no client build, so Sites leaves the
    // previously uploaded assets alone instead of deleting them.
    ...(existsSync(clientDir) ? { assetsDirectory: './dist/client' } : {}),
    spa: /"not_found_handling"\s*:\s*"single-page-application"/.test(wrangler),
  }
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`[postbuild] wrote freebuff.manifest.json — ${names.length} module(s), deploy with manifestPath=freebuff.manifest.json`)
  if (!existsSync(clientDir)) console.log('[postbuild] no dist/client found; assets are left as they are.')
}
