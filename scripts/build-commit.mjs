// Resolves the commit SHA that a build is stamped with.
//
// The checked-out Git commit is the source of truth: Hostinger clones the
// deployed branch and checks out the commit it builds, so `git rev-parse HEAD`
// names exactly the files in that build. A BUILD_SHA environment variable can
// stay behind from an older deployment and must not override the checkout.
// It remains a fallback for hosts that supply a source archive with no Git
// metadata (for example a manual build from a tarball).
import { execFileSync } from 'node:child_process'

export function resolveCommit(root) {
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (/^[0-9a-f]{7,40}$/i.test(head)) return head
  } catch {
    // Not a git checkout, or git is unavailable.
  }
  return process.env.BUILD_SHA?.trim() || ''
}
