import { describe, expect, it } from 'vitest'

import { adminEmails, forgetStoredAdmins, isAdminUser, refreshStoredAdmins } from './admin'
import type { Env } from './env'

function stubDb(value: string | null) {
  const calls: string[] = []
  const db = {
    prepare(sql: string) {
      calls.push(sql)
      return { first: async () => (value === null ? null : { value }) }
    },
  }
  return { db: db as unknown as D1Database, calls }
}

const env = { ADMIN_EMAILS: 'Deployed.Admin@example.com' } as unknown as Env

describe('stored admin allowlist', () => {
  it('counts a promoted email that is not in ADMIN_EMAILS', async () => {
    forgetStoredAdmins()
    const { db } = stubDb('Promoted.Admin@example.com')
    await refreshStoredAdmins(db)
    expect(isAdminUser(env, { email: 'promoted.admin@example.com' })).toBe(true)
    expect(adminEmails(env)).toEqual(new Set(['deployed.admin@example.com', 'promoted.admin@example.com']))
  })

  it('still counts the deployment allowlist when the row is absent', async () => {
    forgetStoredAdmins()
    const { db } = stubDb(null)
    await refreshStoredAdmins(db)
    expect(isAdminUser(env, { email: 'deployed.admin@example.com' })).toBe(true)
    expect(isAdminUser(env, { email: 'nobody@example.com' })).toBe(false)
  })

  it('reads the row once, then serves from the cache', async () => {
    forgetStoredAdmins()
    const { db, calls } = stubDb('promoted.admin@example.com')
    await refreshStoredAdmins(db)
    await refreshStoredAdmins(db)
    expect(calls).toHaveLength(1)
  })

  it('never throws when the read fails, and keeps the env allowlist working', async () => {
    forgetStoredAdmins()
    const db = {
      prepare() {
        throw new Error('D1 unavailable')
      },
    } as unknown as D1Database
    await expect(refreshStoredAdmins(db)).resolves.toBeUndefined()
    expect(isAdminUser(env, { email: 'deployed.admin@example.com' })).toBe(true)
    expect(isAdminUser(env, { email: 'promoted.admin@example.com' })).toBe(false)
  })
})
