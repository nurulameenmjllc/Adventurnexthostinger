import { describe, expect, it } from 'vitest'

import { DISCLAIMER_VERSION } from '../shared/disclaimer'
import { validateAndBuildProfile } from './routes/me'

/**
 * Consent evidence. Bumping DISCLAIMER_VERSION is the only edit a wording change
 * needs: whatever version the constant holds is what a new acceptance records.
 */

const baseHiker = {
  sub: 'hiker-1',
  name: 'Test Hiker',
  bio: null,
  home_base: 'Dubai',
  level: 'curious',
  phone: '+971500000000',
  gender: 'female',
  emergency_name: 'Sara',
  emergency_phone: '+971500000001',
  emergency_relation: 'Sister',
  medical_notes: 'None',
  registration_complete: 0,
  registered_at: null,
  undertaking_version: null,
  undertaking_accepted_at: null,
}

describe('undertaking version', () => {
  it('records the current version and a date when registration is accepted', () => {
    const built = validateAndBuildProfile(baseHiker, { completeRegistration: true, acceptUndertaking: true }, 'Test Hiker')
    expect(built.error).toBeUndefined()
    expect(built.values?.undertakingVersion).toBe(DISCLAIMER_VERSION)
    expect(typeof built.values?.undertakingAcceptedAt).toBe('number')
  })

  it('never rewrites evidence when the safety record is edited later', () => {
    const stored = { ...baseHiker, registration_complete: 1, undertaking_version: '1.0', undertaking_accepted_at: 1_700_000_000_000 }
    const built = validateAndBuildProfile(stored, { completeRegistration: true, phone: '+971500000002' }, 'Test Hiker')
    expect(built.values?.undertakingVersion).toBe('1.0')
    expect(built.values?.undertakingAcceptedAt).toBe(1_700_000_000_000)
  })

  it('stores hiking years and rejects an invalid value', () => {
    const ok = validateAndBuildProfile(baseHiker, { hikingYears: 3 }, 'Test Hiker')
    expect(ok.error).toBeUndefined()
    expect(ok.values?.hikingYears).toBe(3)
    expect(validateAndBuildProfile(baseHiker, { hikingYears: -1 }, 'Test Hiker').error).toContain('Years of Hiking Experience')
    expect(validateAndBuildProfile(baseHiker, { hikingYears: 2.5 }, 'Test Hiker').error).toContain('Years of Hiking Experience')
    expect(validateAndBuildProfile(baseHiker, { hikingYears: 'three' }, 'Test Hiker').error).toContain('Years of Hiking Experience')
  })

  it('accepts a years range label and preserves the old level value', () => {
    const stored = { ...baseHiker, level: 'veteran', hiking_years: 2 }
    const built = validateAndBuildProfile(stored, { hikingYears: '6–10 years' }, 'Test Hiker')
    expect(built.error).toBeUndefined()
    expect(built.values?.hikingYears).toBe(6)
    expect(built.values?.level).toBe('veteran')
  })

  it('requires the mobile number in international format', () => {
    expect(validateAndBuildProfile(baseHiker, { phone: '0500000000' }, 'Test Hiker').error).toContain('international format')
    expect(validateAndBuildProfile(baseHiker, { phone: '+971500000000' }, 'Test Hiker').error).toBeUndefined()
    const spaced = validateAndBuildProfile(baseHiker, { phone: '+971 50 000 0000' }, 'Test Hiker')
    expect(spaced.error).toBeUndefined()
    expect(spaced.values?.phone).toBe('+971500000000')
  })

  it('stores the full name with the first letter of every part capitalised', () => {
    const built = validateAndBuildProfile(baseHiker, {}, '  nurul ameen  ')
    expect(built.error).toBeUndefined()
    expect(built.values?.displayName).toBe('Nurul Ameen')
    const hyphen = validateAndBuildProfile(baseHiker, {}, 'liju jose-varghese')
    expect(hyphen.values?.displayName).toBe('Liju Jose-Varghese')
  })

  it('rejects a changed membership number with bad characters instead of storing a cleaned value', () => {
    const stored = { ...baseHiker, membership_number: 'AN001' }
    const bad = validateAndBuildProfile(stored, { membershipNumber: 'AN-002' }, 'Test Hiker')
    expect(bad.error).toContain('AN Membership Number')
    const good = validateAndBuildProfile(stored, { membershipNumber: 'an002' }, 'Test Hiker')
    expect(good.error).toBeUndefined()
    expect(good.values?.membershipNumber).toBe('AN002')
    const kept = validateAndBuildProfile(stored, {}, 'Test Hiker')
    expect(kept.values?.membershipNumber).toBe('AN001')
    const legacy = { ...baseHiker, membership_number: 'AN-1' }
    const keptLegacy = validateAndBuildProfile(legacy, {}, 'Test Hiker')
    expect(keptLegacy.error).toBeUndefined()
    expect(keptLegacy.values?.membershipNumber).toBe('AN-1')
  })

  it('keeps no acceptance when none was given', () => {
    const built = validateAndBuildProfile(baseHiker, { phone: '+971500000003' }, 'Test Hiker')
    expect(built.values?.undertakingVersion).toBeNull()
    expect(built.values?.undertakingAcceptedAt).toBeNull()
  })
})
