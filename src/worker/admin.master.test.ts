import { describe, expect, it } from 'vitest'

import { isAdminUser, isMasterAdmin, masterEmails } from './admin'
import type { Env } from './env'

const envWith = (value: string | undefined) => ({ MASTER_ADMIN_EMAIL: value }) as unknown as Env

describe('master admins', () => {
  it('treats a single configured address the way it always did', () => {
    const env = envWith('Master@Example.com')
    expect(masterEmails(env)).toEqual(new Set(['master@example.com']))
    expect(isMasterAdmin(env, { email: 'master@example.com' })).toBe(true)
    expect(isMasterAdmin(env, { email: 'someone@example.com' })).toBe(false)
  })

  it('accepts a comma-separated list as a second way in', () => {
    const env = envWith(' first@example.com , second@example.com,, ')
    expect(masterEmails(env)).toEqual(new Set(['first@example.com', 'second@example.com']))
    expect(isMasterAdmin(env, { email: 'first@example.com' })).toBe(true)
    expect(isMasterAdmin(env, { email: 'SECOND@example.com' })).toBe(true)
    expect(isMasterAdmin(env, { email: 'third@example.com' })).toBe(false)
  })

  it('is nobody when the variable is unset, blank or missing an email', () => {
    for (const value of [undefined, '', '   ', ', ,']) {
      const env = envWith(value)
      expect(masterEmails(env).size).toBe(0)
      expect(isMasterAdmin(env, { email: 'master@example.com' })).toBe(false)
    }
  })

  it('ignores a signed-in user with no email', () => {
    const env = envWith('master@example.com')
    expect(isMasterAdmin(env, null)).toBe(false)
    expect(isMasterAdmin(env, { email: null } as never)).toBe(false)
  })

  it('is an admin everywhere, even when ADMIN_EMAILS does not list them', () => {
    // The two lists are configured separately; a master must never be locked out
    // of an admin-gated route (gallery, site content, planning hikes, promote)
    // because nobody repeated their address in the other variable.
    const env = envWith('master@example.com')
    expect(isAdminUser(env, { email: 'master@example.com' })).toBe(true)
    expect(isAdminUser(env, { email: 'MASTER@example.com' })).toBe(true)
    expect(isAdminUser(env, { email: 'someone@example.com' })).toBe(false)
    expect(isAdminUser(env, null)).toBe(false)
  })

  it('does not make an ordinary admin a master', () => {
    const env = ({ ADMIN_EMAILS: 'admin@example.com' } as unknown) as Env
    expect(isAdminUser(env, { email: 'admin@example.com' })).toBe(true)
    expect(isMasterAdmin(env, { email: 'admin@example.com' })).toBe(false)
  })
})
