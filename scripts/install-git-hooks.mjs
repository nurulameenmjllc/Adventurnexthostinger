// Point git at the tracked hooks folder so .githooks/pre-push runs.
// Run once per clone: npm run hooks:install
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const hookPath = join(root, '.githooks', 'pre-push')

if (!existsSync(hookPath)) {
  console.error('[hooks] .githooks/pre-push is missing; nothing installed.')
  process.exit(1)
}

execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root, stdio: 'inherit' })

const set = execFileSync('git', ['config', '--get', 'core.hooksPath'], { cwd: root, encoding: 'utf8' }).trim()
console.log(`[hooks] core.hooksPath = ${set}`)
console.log('[hooks] pre-push guard is on: force pushes and deletes of main/hostinger are blocked.')
