import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'

import { adminEmails, isAdminUser, isMasterAdmin, masterEmails, rememberStoredAdmins } from './admin'
import { missingAdminEnvVariables, missingAdminEnvWarnings } from './admin-env'
import type { Env } from './env'

const root = fileURLToPath(new URL('../..', import.meta.url))

describe('administrator environment variables', () => {
  beforeEach(() => {
    rememberStoredAdmins('')
  })

  it('uses only the configured addresses and never adds a default admin', () => {
    const env = {
      ADMIN_EMAILS: ' Owner@Example.com ',
      MASTER_ADMIN_EMAIL: 'Master@Example.com',
    } as Env

    expect(adminEmails(env)).toEqual(new Set(['owner@example.com']))
    expect(masterEmails(env)).toEqual(new Set(['master@example.com']))
    expect(missingAdminEnvVariables(env)).toEqual([])
    expect(missingAdminEnvWarnings(env)).toEqual([])
    expect(isAdminUser(env, { email: 'admin@adventurnext.com' })).toBe(false)
    expect(isMasterAdmin(env, { email: 'master@adventurnext.com' })).toBe(false)
  })

  it('reports missing variables clearly and grants no default admin access', () => {
    const env = {} as Env
    expect(missingAdminEnvVariables(env)).toEqual(['ADMIN_EMAILS', 'MASTER_ADMIN_EMAIL'])

    const warnings = missingAdminEnvWarnings(env)
    expect(warnings).toHaveLength(2)
    expect(warnings.join(' ')).toContain('ADMIN_EMAILS')
    expect(warnings.join(' ')).toContain('MASTER_ADMIN_EMAIL')
    expect(warnings.join(' ')).not.toContain('@')

    expect(adminEmails(env).size).toBe(0)
    expect(masterEmails(env).size).toBe(0)
    expect(isAdminUser(env, { email: 'admin@adventurnext.com' })).toBe(false)
    expect(isMasterAdmin(env, { email: 'master@adventurnext.com' })).toBe(false)
  })

  it('does not add a default master when only ADMIN_EMAILS is configured', () => {
    const env = { ADMIN_EMAILS: 'owner@example.com' } as Env
    expect(missingAdminEnvVariables(env)).toEqual(['MASTER_ADMIN_EMAIL'])
    expect(adminEmails(env)).toEqual(new Set(['owner@example.com']))
    expect(masterEmails(env).size).toBe(0)
    expect(isAdminUser(env, { email: 'admin@adventurnext.com' })).toBe(false)
    expect(isMasterAdmin(env, { email: 'master@adventurnext.com' })).toBe(false)
  })
})

describe('administrator configuration repository guard', () => {
  it('does not track a root .env file', () => {
    const tracked = execFileSync('git', ['ls-files', '--', '.env'], { cwd: root, encoding: 'utf8' }).trim()
    expect(tracked).toBe('')
  })

  it('has no script or workflow that replaces Hostinger environment variables', () => {
    const files = [
      ...walk(join(root, 'scripts')),
      ...walk(join(root, '.github')),
    ]
    const forbidden = /replace-environment-variables|restart-application|start-build/
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      expect(text, file).not.toMatch(forbidden)
    }
  })
})

function walk(dir: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) found.push(...walk(path))
    else found.push(path)
  }
  return found
}
