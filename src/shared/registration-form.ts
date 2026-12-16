/**
 * The registration form definition: one config, shared by the page that shows
 * the form, the admin builder and the server check.
 *
 * A field is either:
 * - a core field: it maps to a fixed column on the hiker record (`key`); the
 *   label, help text, order and required flag can change, the mapping cannot.
 * - a custom field: a new question with no column. Answers are stored in the
 *   hiker's `custom_fields` JSON bag, so adding a question never needs a
 *   database migration and removing one never deletes stored answers.
 *
 * TypeScript cannot hold a value of a type it has not seen, so user
 * configuration is plain data validated at the boundary.
 */

import { HIKING_YEAR_LABELS } from './hiking-years'

export type RegistrationFieldType =
  | 'short_text'
  | 'long_text'
  | 'number'
  | 'date'
  | 'email'
  | 'phone_international'
  | 'whatsapp_international'
  | 'select'
  | 'multi_select'
  | 'radio'
  | 'checkbox'
  | 'yes_no'
  | 'file'
  | 'photo'

export const FIELD_TYPE_LABELS: Record<RegistrationFieldType, string> = {
  short_text: 'Short text',
  long_text: 'Long text',
  number: 'Number',
  date: 'Date',
  email: 'Email',
  phone_international: 'Mobile number (international)',
  whatsapp_international: 'WhatsApp number (international)',
  select: 'Dropdown',
  multi_select: 'Multiple selection',
  radio: 'Single choice (radio)',
  checkbox: 'Checkbox',
  yes_no: 'Yes / No',
  file: 'File upload',
  photo: 'Profile photo',
}

export type RegistrationField = {
  /** Stable id. Core fields use their record key; custom fields use `custom_<id>`. */
  id: string
  /** Record key for core fields; custom fields store under `custom.<slug>`. */
  key: string
  label: string
  type: RegistrationFieldType
  required: boolean
  enabled: boolean
  section: string
  help: string
  placeholder: string
  options: string[]
  min: number | null
  max: number | null
  /** Comma-separated list, e.g. "jpg,png" or "pdf,doc". */
  accept: string
  /** Max file size in MB. */
  maxSizeMb: number
  core: boolean
  /** Core fields that must stay required for safety and identity. */
  lockedRequired?: boolean
}

export type RegistrationFormConfig = {
  version: number
  fields: RegistrationField[]
}

export type RegistrationFormState = {
  published: RegistrationFormConfig
  draft: RegistrationFormConfig
  previous: RegistrationFormConfig | null
  updatedAt: number | null
  publishedAt: number | null
}

export const REGISTRATION_FORM_KEY = 'registration_form_v1'

const f = (
  key: string,
  label: string,
  type: RegistrationFieldType,
  section: string,
  core: boolean,
  required = false,
  extra: Partial<RegistrationField> = {},
): RegistrationField => ({
  id: key,
  key,
  label,
  type,
  required,
  enabled: true,
  section,
  help: '',
  placeholder: '',
  options: [],
  min: null,
  max: null,
  accept: '',
  maxSizeMb: 4,
  core,
  ...extra,
})

/**
 * The shipped form, matching the fields the registration page collected before
 * the builder existed. Sections follow the page order. A stored config only
 * overrides this, so a fresh database renders exactly the old form.
 */
export const DEFAULT_REGISTRATION_FORM: RegistrationFormConfig = {
  version: 1,
  fields: [
    f('profilePhoto', 'Profile Photo', 'photo', 'Member details', true, true),
    f('name', 'Full Name', 'short_text', 'Member details', true, true, { placeholder: 'Your full name' }),
    f('email', 'Email Address', 'email', 'Member details', true, false, { placeholder: 'name@example.com', help: 'Contact email (optional).' }),
    f('dateOfBirth', 'Date of Birth', 'date', 'Member details', true, false, { help: 'Optional.' }),
    f('gender', 'Gender', 'radio', 'Member details', true, true, {
      options: ['Female', 'Male'],
      help: 'Choose Male or Female. Visible only to the master admin on a hike manifest.',
    }),
    f('nationality', 'Nationality', 'select', 'Member details', true, false, { options: [] }),
    f('mobileNumber', 'Mobile Number', 'phone_international', 'Member details', true, true, {
      placeholder: '+971500000000',
      help: 'Use international format, for example +971500000000.',
      lockedRequired: true,
    }),
    f('whatsappNumber', 'WhatsApp Number', 'whatsapp_international', 'Contact & safety', true, true, {
      placeholder: '+971 5X XXX XXXX',
      help: 'Required. Safety reminders and hike updates go to this number if you opt in below.',
      lockedRequired: true,
    }),
    f('homeBase', 'Home Base / Emirate', 'select', 'Member details', true, true, { lockedRequired: true }),
    // The old level stays in the config, and on the record, but disabled by
    // default: it is no longer asked, and its stored value is never deleted.
    f('level', 'Hiking Experience', 'select', 'Member details', true, false, { enabled: false }),
    f('hikingYears', 'Years of Hiking Experience', 'select', 'Member details', true, false, {
      options: [...HIKING_YEAR_LABELS],
      help: 'Optional. Choose how long you have been hiking.',
    }),
    f('fitnessNotes', 'Fitness & Hiking Notes', 'long_text', 'Member details', true, false, {
      help: "Optional: recent hikes, pace, injuries to be aware of, or what you're comfortable with.",
    }),
    f('bio', 'About You', 'long_text', 'Member details', true, false, { help: 'Optional: a short intro for the community.' }),
    f('emergencyName', 'Emergency Contact Name', 'short_text', 'Emergency & safety', true, true, { lockedRequired: true }),
    f('emergencyPhone', 'Emergency Contact Number', 'phone_international', 'Emergency & safety', true, true, { lockedRequired: true }),
    f('emergencyRelation', 'Relationship', 'select', 'Emergency & safety', true, false),
    f('bloodType', 'Blood Group', 'select', 'Emergency & safety', true, false, { help: 'Optional. Useful for responders.' }),
    f('allergies', 'Allergies', 'short_text', 'Emergency & safety', true, false, { help: 'Optional. Write “None” if there are none.', placeholder: 'Peanuts, bee stings…' }),
    f('medications', 'Regular Medications', 'long_text', 'Emergency & safety', true, false, { help: 'Optional. What you carry and when you take it.' }),
    f('medicalNotes', 'Medical Conditions or Notes', 'long_text', 'Emergency & safety', true, true, {
      help: 'Required for group hikes. Write “None” if not applicable.',
      lockedRequired: true,
    }),
    f('insuranceProvider', 'Travel / Medical Insurance', 'short_text', 'Emergency & safety', true, false, { help: 'Optional.', placeholder: 'Insurer or rescue cover' }),
    f('insurancePolicy', 'Policy / Member Number', 'short_text', 'Emergency & safety', true, false, { help: 'Optional.' }),
    f('address', 'Address', 'long_text', 'Member details', true, false, { help: 'Optional. Your home address.' }),
    f('whatsappOptIn', 'WhatsApp Reminders and Hike Updates', 'checkbox', 'Member details', true, false, {
      help: 'Allow Adventur Next to send safety reminders and hike updates on WhatsApp.',
    }),
    f('gear', 'Your Gear', 'multi_select', 'Your gear', true, false, { help: 'Tick what you already own.' }),
  ],
}

export const DEFAULT_REGISTRATION_STATE: RegistrationFormState = {
  published: DEFAULT_REGISTRATION_FORM,
  draft: DEFAULT_REGISTRATION_FORM,
  previous: null,
  updatedAt: null,
  publishedAt: null,
}

const FIELD_TYPES = new Set<string>(Object.keys(FIELD_TYPE_LABELS))
const OPTION_TYPES = new Set(['select', 'multi_select', 'radio'])

export function isOptionType(type: RegistrationFieldType): boolean {
  return OPTION_TYPES.has(type) || type === 'yes_no' || type === 'checkbox'
}

/** Core keys that must stay on the form, even if an admin disables them. */
export const CORE_REQUIRED_KEYS = DEFAULT_REGISTRATION_FORM.fields
  .filter((field) => field.lockedRequired)
  .map((field) => field.key)

function cleanString(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function cleanNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * Validate an untrusted config. Returns null when the shape is unsafe: a bad
 * config must never replace the shipped form. Core fields keep their mapping;
 * a core field an admin removed from the list still reappears here, disabled,
 * so the record keeps working and the data stays.
 */
export function sanitizeRegistrationForm(input: unknown): RegistrationFormConfig | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const list = raw.fields
  if (!Array.isArray(list) || list.length === 0 || list.length > 120) return null

  const coreByKey = new Map(DEFAULT_REGISTRATION_FORM.fields.map((field) => [field.key, field]))
  const seen = new Set<string>()
  const fields: RegistrationField[] = []

  for (const item of list) {
    if (!item || typeof item !== 'object') return null
    const r = item as Record<string, unknown>
    const id = cleanString(r.id, 80)
    const key = cleanString(r.key, 80)
    const label = cleanString(r.label, 120)
    const type = cleanString(r.type, 40) as RegistrationFieldType
    if (!id || !key || !label || !FIELD_TYPES.has(type)) return null
    if (seen.has(id)) return null
    seen.add(id)

    const core = coreByKey.get(key)
    const isCore = Boolean(core && r.core !== false && /^custom_/.test(id) === false)
    if (key === 'level' && core) {
      // Retired experience field: the stored value stays, the question does not.
      fields.push({ ...core, label, enabled: false, required: false, section: cleanString(r.section, 80) || core.section, help: cleanString(r.help, 400), placeholder: cleanString(r.placeholder, 120), type: core.type, options: core.options, min: core.min, max: core.max, accept: cleanString(r.accept, 120), maxSizeMb: Math.max(1, Math.min(25, cleanNumber(r.maxSizeMb) ?? 4)) })
      continue
    }
    if (key === 'hikingYears' && core) {
      fields.push({ ...core, label, enabled: r.enabled !== false, required: r.required === true, section: cleanString(r.section, 80) || core.section, help: cleanString(r.help, 400), placeholder: cleanString(r.placeholder, 120), type: core.type, options: [...core.options], min: null, max: null, accept: cleanString(r.accept, 120), maxSizeMb: Math.max(1, Math.min(25, cleanNumber(r.maxSizeMb) ?? 4)) })
      continue
    }
    if (isCore && core) {
      fields.push({
        ...core,
        label,
        enabled: r.enabled !== false,
        required: core.lockedRequired ? true : r.required === true,
        section: cleanString(r.section, 80) || core.section,
        help: cleanString(r.help, 400),
        placeholder: cleanString(r.placeholder, 120),
        options: Array.isArray(r.options) ? r.options.map((o) => cleanString(o, 120)).filter(Boolean).slice(0, 60) : core.options,
        min: cleanNumber(r.min) ?? core.min,
        max: cleanNumber(r.max) ?? core.max,
        accept: cleanString(r.accept, 120),
        maxSizeMb: Math.max(1, Math.min(25, cleanNumber(r.maxSizeMb) ?? 4)),
      })
    } else {
      if (!/^custom_[a-z0-9_-]+$/.test(id) || !/^custom_[a-z0-9_]+$/.test(key)) return null
      fields.push({
        id,
        key,
        label,
        type,
        required: r.required === true,
        enabled: r.enabled !== false,
        section: cleanString(r.section, 80) || 'Member details',
        help: cleanString(r.help, 400),
        placeholder: cleanString(r.placeholder, 120),
        options: Array.isArray(r.options) ? r.options.map((o) => cleanString(o, 120)).filter(Boolean).slice(0, 60) : [],
        min: cleanNumber(r.min),
        max: cleanNumber(r.max),
        accept: cleanString(r.accept, 120),
        maxSizeMb: Math.max(1, Math.min(25, cleanNumber(r.maxSizeMb) ?? 4)),
        core: false,
      })
    }
  }

  // Every core field stays in the config. One the admin left out comes back at
  // the end, hidden. Its saved values are untouched.
  for (const core of DEFAULT_REGISTRATION_FORM.fields) {
    if (!fields.some((field) => field.key === core.key)) {
      fields.push({ ...core, enabled: false })
    }
  }

  return { version: typeof raw.version === 'number' && raw.version > 0 ? Math.floor(raw.version) : 1, fields }
}

/** Sections in first-use order, with their fields in form order. */
export function groupFields(fields: RegistrationField[]): { section: string; fields: RegistrationField[] }[] {
  const out: { section: string; fields: RegistrationField[] }[] = []
  for (const field of fields) {
    const section = field.section.trim() || 'Member details'
    const group = out.find((g) => g.section === section)
    if (group) group.fields.push(field)
    else out.push({ section, fields: [field] })
  }
  return out
}

export function sectionOrder(fields: RegistrationField[]): string[] {
  return groupFields(fields).map((g) => g.section)
}

export function parseRegistrationState(raw: string | null | undefined): RegistrationFormState {
  if (!raw) return DEFAULT_REGISTRATION_STATE
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const published = sanitizeRegistrationForm(parsed.published)
    if (!published) return DEFAULT_REGISTRATION_STATE
    const draft = sanitizeRegistrationForm(parsed.draft) ?? published
    const previous = parsed.previous ? sanitizeRegistrationForm(parsed.previous) : null
    return {
      published,
      draft,
      previous,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : null,
      publishedAt: typeof parsed.publishedAt === 'number' ? parsed.publishedAt : null,
    }
  } catch {
    return DEFAULT_REGISTRATION_STATE
  }
}

export function serializeRegistrationState(state: RegistrationFormState): string {
  return JSON.stringify(state)
}
