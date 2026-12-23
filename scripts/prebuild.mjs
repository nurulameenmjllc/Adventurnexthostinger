// Wipes dist before every build.
//
// Vite empties the outDir of each environment it builds, but that only covers the
// paths the current config knows about: a build interrupted part-way, a changed
// outDir, or output written outside them can leave hashed chunks behind. Stale
// copies of the same bundle once pushed the upload past its 10 MiB budget and
// blocked deploys, so the build now starts from an empty dist instead of trusting
// Vite to have removed everything it wrote last time.
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

// A tracked root .env is how local placeholder administrator addresses can be
// copied into a host setup by mistake. Keep it out of the repository; the real
// values belong only in the host's environment settings and need owner approval.
function refuseTrackedEnvFile() {
  let tracked = ''
  try {
    tracked = execFileSync('git', ['ls-files', '--', '.env'], { cwd: root, encoding: 'utf8' }).trim()
  } catch {
    // Not a git checkout (for example a source archive). Nothing to check.
    return
  }
  if (tracked) {
    console.error(
      '[prebuild] refusing to build: .env is tracked in git. Keep local environment files out of the repository and never copy them to Hostinger. Fix with: git rm --cached .env',
    )
    process.exit(1)
  }
}

refuseTrackedEnvFile()

const dist = join(root, 'dist')
rmSync(dist, { recursive: true, force: true })
console.log('[prebuild] cleared dist/')
