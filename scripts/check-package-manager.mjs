#!/usr/bin/env node
/**
 * Preinstall check: keeps one package manager on node_modules.
 *
 * Bun is the install path here: package.json names it in `packageManager`, the
 * Docker build installs with it, and `bun.lock` is tracked. A package-lock.json
 * may also be present (older checkouts and the npm-based deploy still use one),
 * so its presence alone is not a reason to stop an install: the two lockfiles are
 * both tracked, and a fresh clone has no way to satisfy a rule that asks for only
 * one of them.
 *
 * The check therefore fails only when node_modules already exists, no bun
 * lockfile does, and npm's lockfile does: that combination is an npm-installed
 * tree in a bun project, which is what corrupts node_modules.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'

const NODE_MODULES = join(process.cwd(), 'node_modules')
/** Bun 1.2 and later write the text lockfile; older versions wrote the binary one. */
const BUN_LOCKFILES = ['bun.lock', 'bun.lockb']
const NPM_LOCKFILE = 'package-lock.json'

const bunLockfile = BUN_LOCKFILES.find((name) => existsSync(join(process.cwd(), name)))
const npmLockfileExists = existsSync(join(process.cwd(), NPM_LOCKFILE))

if (!existsSync(NODE_MODULES)) {
  console.log('✅ No node_modules directory found — first install, skipping check.')
  process.exit(0)
}

if (bunLockfile) {
  console.log(`✅ node_modules checkout looks bun-managed (${bunLockfile} present).`)
  process.exit(0)
}

if (npmLockfileExists) {
  console.warn(`⚠️  WARNING: node_modules has no ${BUN_LOCKFILES.join(' or ')} but a ${NPM_LOCKFILE} exists.`)
  console.warn('   npm may have written this tree. Mixing npm and bun can corrupt node_modules.')
  console.warn('   Remove node_modules and install with bun, so one tool owns it.')
  process.exit(1)
}

console.log('✅ node_modules origin check passed.')
process.exit(0)
