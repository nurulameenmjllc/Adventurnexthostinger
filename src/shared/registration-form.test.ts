import { describe, expect, it } from 'vitest'
import { HIKING_YEAR_LABELS } from './hiking-years'

import {
  DEFAULT_REGISTRATION_FORM,
  parseRegistrationState,
  sanitizeRegistrationForm,
} from './registration-form'

describe('registration form config', () => {
  it('keeps every shipped core field once, with no duplicate keys', () => {
    const keys = DEFAULT_REGISTRATION_FORM.fields.map((f) => f.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toContain('mobileNumber')
    expect(keys).toContain('whatsappNumber')
    expect(keys).toContain('homeBase')
    expect(keys).toContain('emergencyName')
    expect(keys).toContain('medicalNotes')
    expect(keys).toContain('address')
  })

  it('forces safety fields to stay mandatory and restores omitted core fields hidden', () => {
    const input = {
      version: 4,
      fields: DEFAULT_REGISTRATION_FORM.fields
        .filter((f) => f.key !== 'bio')
        .map((f) => ({ ...f, required: false })),
    }
    const clean = sanitizeRegistrationForm(input)
    expect(clean).not.toBeNull()
    const byKey = new Map(clean!.fields.map((f) => [f.key, f] as const))
    expect(byKey.get('mobileNumber')?.required).toBe(true)
    expect(byKey.get('whatsappNumber')?.required).toBe(true)
    expect(byKey.get('homeBase')?.required).toBe(true)
    expect(byKey.get('emergencyName')?.required).toBe(true)
    expect(byKey.get('medicalNotes')?.required).toBe(true)
    expect(byKey.get('bio')?.enabled).toBe(false)
  })

  it('keeps a renamed core field on its database key', () => {
    const clean = sanitizeRegistrationForm({
      version: 2,
      fields: DEFAULT_REGISTRATION_FORM.fields.map((f) =>
        f.key === 'homeBase' ? { ...f, label: 'Where do you live?' } : f,
      ),
    })
    expect(clean).not.toBeNull()
    const field = clean!.fields.find((f) => f.label === 'Where do you live?')
    expect(field?.key).toBe('homeBase')
    expect(field?.core).toBe(true)
  })

  it('rejects unsafe custom ids, duplicate ids, and blank labels', () => {
    const custom = {
      id: 'not-custom',
      key: 'custom_bad',
      label: 'Bad',
      type: 'short_text',
      required: false,
      enabled: true,
      section: 'Member details',
      help: '',
      placeholder: '',
      options: [],
      min: null,
      max: null,
      accept: '',
      maxSizeMb: 5,
      core: false,
    }
    expect(sanitizeRegistrationForm({ version: 1, fields: [custom] })).toBeNull()

    const good = { ...custom, id: 'custom_good', key: 'custom_good' }
    const clean = sanitizeRegistrationForm({ version: 1, fields: [good] })
    expect(clean).not.toBeNull()
    expect(clean!.fields.find((f) => f.key === 'custom_good')?.core).toBe(false)

    expect(
      sanitizeRegistrationForm({
        version: 1,
        fields: [good, { ...good, label: 'Another label' }],
      }),
    ).toBeNull()
    expect(
      sanitizeRegistrationForm({
        version: 1,
        fields: [{ ...good, label: '   ' }],
      }),
    ).toBeNull()
  })

  it('falls back to the shipped form when stored JSON is damaged', () => {
    expect(parseRegistrationState('{not json').published.version).toBe(1)
    expect(parseRegistrationState(null).published.fields.length).toBe(DEFAULT_REGISTRATION_FORM.fields.length)
  })

  it('keeps level hidden and hiking years as the fixed dropdown', () => {
    const bad = {
      version: 1,
      fields: DEFAULT_REGISTRATION_FORM.fields.map((field) =>
        field.key === 'level'
          ? { ...field, enabled: true, required: true }
          : field.key === 'hikingYears'
            ? { ...field, type: 'number', options: ['oops'], min: 0, max: 80 }
            : field,
      ),
    }
    const cleaned = sanitizeRegistrationForm(bad)
    const level = cleaned?.fields.find((field) => field.key === 'level')
    const years = cleaned?.fields.find((field) => field.key === 'hikingYears')
    expect(level?.enabled).toBe(false)
    expect(level?.required).toBe(false)
    expect(years?.type).toBe('select')
    expect(years?.options).toEqual(HIKING_YEAR_LABELS)
    expect(years?.enabled).toBe(true)
  })
})
