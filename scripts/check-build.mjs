// Refuses to let a deploy ship a `dist/` that was not built from this commit.
//
// This exists because production once served a bundle built ten days earlier:
// the upload happily accepted a stale `dist/`. Three things are checked — the
// Worker bundle carries the current commit (and no leftover placeholders), every
// asset the built HTML references actually exists, and freebuff.manifest.json
// lists exactly the modules on disk. `--strict` additionally fails on uncommitted
// source, which is what CI uses; locally a dirty tree is expected while editing.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const strict = process.argv.includes('--strict')
const problems = []

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

let head = process.env.BUILD_SHA?.trim() || ''
if (!head) {
  try {
    head = git(['rev-parse', 'HEAD'])
  } catch {
    head = ''
  }
}
if (!head) problems.push('Cannot determine HEAD; the dist cannot be tied to a commit.')

// The Vite plugin writes the Worker to dist/<name from wrangler.jsonc>; an older
// plugin wrote dist/trailhead, so both names are tried.
const wrangler = readFileSync(join(root, 'wrangler.jsonc'), 'utf8')
const configuredName = /"name"\s*:\s*"([^"]+)"/.exec(wrangler)?.[1]
const workerDir =
  [configuredName, 'trailhead']
    .filter(Boolean)
    .map((name) => join(root, 'dist', name))
    .find((dir) => existsSync(join(dir, 'index.js'))) ?? join(root, 'dist', configuredName ?? 'trailhead')
const workerRel = relative(root, workerDir).split(sep).join('/')

const worker = join(workerDir, 'index.js')
if (!existsSync(worker)) {
  problems.push(`${workerRel}/index.js is missing — run \`npm run build\`.`)
} else {
  const bundle = readFileSync(worker, 'utf8')
  if (bundle.includes('__BUILD_SHA__') || bundle.includes('__BUILD_TIME__')) {
    problems.push(`${workerRel}/index.js still contains the build placeholders — postbuild did not stamp it.`)
  } else if (head && !bundle.includes(head)) {
    problems.push(
      `${workerRel}/index.js was not built from ${head.slice(0, 12)} — deploying it would ship a stale build. Run \`npm run build\`.`,
    )
  }
}

// The client bundle carries its own stamp (postbuild replaces the same token in
// dist/client). If that stamping is skipped, an open tab compares `__BUILD_SHA__`
// to the live commit, never reloads, and keeps serving the old page text until a
// hard reload. So the check refuses a client bundle with no stamp at all, and one
// stamped with a different commit than the Worker.
const clientAssets = join(root, 'dist', 'client', 'assets')
if (existsSync(clientAssets)) {
  const clientJs = []
  const collect = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) collect(path)
      else if (name.endsWith('.js')) clientJs.push(path)
    }
  }
  collect(clientAssets)
  let stamped = 0
  for (const file of clientJs) {
    const source = readFileSync(file, 'utf8')
    if (source.includes('__BUILD_SHA__') || source.includes('__BUILD_TIME__')) {
      problems.push(`${relative(root, file)} still contains the build placeholders — postbuild did not stamp the client bundle.`)
    } else if (head && source.includes(head)) {
      stamped += 1
    }
  }
  if (head && stamped === 0) {
    problems.push('No client bundle carries the build stamp — an open tab would never learn a new deploy landed. Run `npm run build`.')
  }
}

const html = join(root, 'dist', 'client', 'index.html')
if (!existsSync(html)) {
  problems.push('dist/client/index.html is missing — run `npm run build`.')
} else {
  const markup = readFileSync(html, 'utf8')
  const refs = new Set([...markup.matchAll(/["']\/?(assets\/[^"']+)["']/g)].map((match) => match[1]))
  for (const ref of refs) {
    if (!existsSync(join(root, 'dist', 'client', ref))) {
      problems.push(`dist/client/index.html references ${ref}, which the build did not produce.`)
    }
  }
}

// The manifest decides what the upload actually sends, and postbuild writes it from
// the files on disk. Deriving that list again here means a manifest that is missing,
// left over from an earlier build, or hand-edited fails this gate rather than being
// noticed only when the uploader rejects it after a deploy has started.
const manifestFile = join(root, 'freebuff.manifest.json')

/** Every .js under the Worker directory, as the same posix names postbuild lists. */
function workerModules(dir) {
  const found = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) found.push(...workerModules(path))
    else if (name.endsWith('.js')) found.push(relative(workerDir, path).split(sep).join('/'))
  }
  return found.sort()
}

if (existsSync(workerDir)) {
  const modules = workerModules(workerDir)
  let manifest = null
  if (!existsSync(manifestFile)) {
    problems.push('freebuff.manifest.json is missing — run `npm run build` to regenerate it.')
  } else {
    try {
      manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
    } catch {
      problems.push('freebuff.manifest.json is not valid JSON — run `npm run build`.')
    }
    if (manifest && !Array.isArray(manifest.modules)) {
      problems.push('freebuff.manifest.json has no modules list — run `npm run build`.')
      manifest = null
    }
  }
  if (manifest) {
    const listed = manifest.modules.map((module) => String(module?.name ?? ''))
    const unlisted = modules.filter((name) => !listed.includes(name))
    const gone = listed.filter((name) => !modules.includes(name))
    if (unlisted.length) {
      problems.push(`freebuff.manifest.json does not list ${unlisted.join(', ')} — it is stale. Run \`npm run build\`.`)
    }
    if (gone.length) {
      problems.push(`freebuff.manifest.json lists ${gone.join(', ')}, which ${workerRel} does not contain — it is stale. Run \`npm run build\`.`)
    }
    // The uploader follows each entry's path, so a name pointing somewhere else is
    // as broken as an entry for a file that is not there.
    const wrongPath = manifest.modules.filter((module) => module?.path !== `./${workerRel}/${module?.name}`)
    if (wrongPath.length) {
      problems.push(
        `freebuff.manifest.json has the wrong path for ${wrongPath.map((module) => String(module?.name ?? '?')).join(', ')}.`,
      )
    }
  }
}

// The whole tree, not just src/: package.json, the wrangler config and
// this project's scripts all decide what gets built and uploaded, and an edit to any
// of them after the build leaves dist/ describing a commit that is not what ships.
// Ignored files (dist/, node_modules/, .dev.vars) stay out of `git status` by design.
if (strict) {
  let dirty = ''
  try {
    dirty = git(['status', '--porcelain'])
  } catch {
    dirty = ''
  }
  if (dirty) problems.push(`Uncommitted changes will not match the stamped commit:\n${dirty}`)
}

if (problems.length) {
  console.error('build check failed:')
  for (const problem of problems) console.error(` - ${problem}`)
  process.exit(1)
}

console.log(`build check passed: dist holds ${head.slice(0, 12)} and every referenced asset exists.`)
