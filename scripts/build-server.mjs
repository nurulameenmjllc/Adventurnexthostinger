// Bundles the portable Node server and its command-line tools into one file
// each: dist-server/server.mjs, restore.mjs and copy-backup.mjs.
//
// The app itself is unchanged: this only packages src/server/index.ts, which
// imports the same Worker app. esbuild is already a Vite dependency, so no new
// tool is needed. node:sqlite and the other node: builtins stay external —
// they are part of the Node runtime, not the bundle.
//
// The client and Worker bundles are stamped by scripts/postbuild.mjs. This
// script stamps server.mjs the same way, so /api/health reports the real
// commit instead of the __BUILD_SHA__ / __BUILD_TIME__ placeholders.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const outdir = join(root, 'dist-server')
mkdirSync(outdir, { recursive: true })

const options = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['node:*'],
  logLevel: 'info',
}

// Source file name and the bundle name it is written to.
const entries = { index: 'server', restore: 'restore', 'copy-backup': 'copy-backup', 'junior-test-seed': 'junior-test-seed' }
for (const [entry, outfile] of Object.entries(entries)) {
  await build({ ...options, entryPoints: [join(root, 'src', 'server', `${entry}.ts`)], outfile: join(outdir, `${outfile}.mjs`) })
  console.log(`[build-server] wrote ${join(outdir, `${outfile}.mjs`)}`)
}
if (!existsSync(join(root, 'dist', 'client', 'index.html'))) {
  console.warn('[build-server] no dist/client yet; run the normal build (bun run build) for the static site.')
}

// Hostinger detects the entry file from package.json. Keep both fields on the
// Node server so a fresh detection never picks the Cloudflare Worker bundle.
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const expectedEntry = 'dist-server/server.mjs'
if (pkg.main !== expectedEntry || !String(pkg.scripts?.start ?? '').includes(expectedEntry)) {
  console.error(`[build-server] package.json must have "main": "${expectedEntry}" and a "start" script that runs it.`)
  process.exit(1)
}
if (!existsSync(join(outdir, 'server.mjs'))) {
  console.error(`[build-server] ${expectedEntry} was not written.`)
  process.exit(1)
}

// --- Build stamp -------------------------------------------------------------
// Only server.mjs needs it: it is the bundle that answers /api/health.
// restore.mjs and copy-backup.mjs never report a commit.

function commitSha() {
  const fromEnv = process.env.BUILD_SHA?.trim()
  if (fromEnv) return fromEnv
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

const sha = commitSha()
if (!sha) {
  // Same rule as postbuild.mjs: keep the placeholders rather than guess.
  // A host with no git history sets BUILD_SHA at build time (docs/hostinger.md).
  console.warn('[build-server] no commit SHA available; server.mjs keeps its placeholders.')
} else {
  const file = join(outdir, 'server.mjs')
  const builtAt = new Date().toISOString()
  const source = readFileSync(file, 'utf8')
  writeFileSync(file, source.replaceAll('__BUILD_SHA__', sha).replaceAll('__BUILD_TIME__', builtAt))
  console.log(`[build-server] stamped server.mjs with ${sha.slice(0, 12)} (${builtAt})`)
}
