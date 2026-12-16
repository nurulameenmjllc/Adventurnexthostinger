// Wipes dist before every build.
//
// Vite empties the outDir of each environment it builds, but that only covers the
// paths the current config knows about: a build interrupted part-way, a changed
// outDir, or output written outside them can leave hashed chunks behind. Stale
// copies of the same bundle once pushed the upload past its 10 MiB budget and
// blocked deploys, so the build now starts from an empty dist instead of trusting
// Vite to have removed everything it wrote last time.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = join(fileURLToPath(new URL('..', import.meta.url)), 'dist')
rmSync(dist, { recursive: true, force: true })
console.log('[prebuild] cleared dist/')
