import { Hono } from 'hono'
import type { FreebuffUser } from '@freebuff/auth'

import { authMode, privateJson } from '../auth'
import { adminEmails, isAdminUser, isMasterAdmin, masterEmails } from '../admin'
import { notifyAllAdmins } from '../notifications-helper'
import { hikerStats, mapHiker, now, hueFor } from '../db'
import type { AppContext, Env } from '../env'
import { readImageUpload } from '../image-metadata'
import { canonicalCountry } from '../../shared/community'
import { normalizeGear } from '../../shared/gear'
import { LEVELS, type WhatsappConsentEvent, type WhatsappConsentSource } from '../../shared/types'
import { DISCLAIMER_VERSION } from '../../shared/disclaimer'
import { REGISTRATION_FORM_KEY, parseRegistrationState } from '../../shared/registration-form'
import { formatHikerName } from '../../shared/hiker-name'
import { hikingYearsStoredForLabel } from '../../shared/hiking-years'
import { isUnder18 } from '../../shared/junior'
import { loadJunior, notifyJuniorSubmitted, reclassifyIfAdult, sendJuniorApprovalEmail } from '../junior'
import { recordAudit } from '../audit'
import { normalizePhone, internationalPhone } from '../../shared/phone'

export const me = new Hono<AppContext>()

const LEVEL_KEYS = new Set<string>(LEVELS.map((l) => l.key))

/** Every member has a hiker profile; it is created the first time they appear. */
export async function ensureHiker(db: D1Database, user: FreebuffUser, env?: Env) {
  const row = await db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(user.sub).first<Record<string, unknown>>()
  if (row) return mapHiker(row)
  const t = now()
  const name = formatHikerName((user.name?.trim() || user.email?.split('@')[0] || 'New hiker').slice(0, 80))
  await db
    .prepare(
      `INSERT INTO hikers (sub, name, bio, home_base, level, avatar_key, picture, hue, registration_complete, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, 'curious', NULL, ?, ?, 0, ?, ?)`,
    )
    .bind(user.sub, name, user.picture ?? null, hueFor(user.sub), t, t)
    .run()
  // Notify admins about the new member (best-effort, non-blocking).
  if (env) {
    const name = formatHikerName((user.name?.trim() || user.email?.split('@')[0] || 'New hiker').slice(0, 80))
    try {
      await notifyAllAdmins(db, env, {
        type: 'new_member',
        title: `New member: ${name}`,
        body: user.email ? `${name} (${user.email}) joined the community.` : `${name} joined the community.`,
        link: `/hikers/${encodeURIComponent(user.sub)}`,
      })
    } catch {
      // Best effort.
    }
  }
  const created = await db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(user.sub).first<Record<string, unknown>>()
  return mapHiker(created as Record<string, unknown>)
}

me.get('/', async (c) => {
  const user = c.get('user')
  const db = c.get('db')
  const hiker = await ensureHiker(db, user, c.env)
  const stats = await hikerStats(db, hiker.sub)
  const consentHistory = await whatsappConsentHistory(db, hiker.sub)
  return privateJson(c, {
    user: {
      sub: user.sub,
      name: user.name,
      email: user.email,
      picture: user.picture,
      isAdmin: isAdminUser(c.env, user),
      isMasterAdmin: isMasterAdmin(c.env, user),
    },
    hiker: { ...hiker, stats, whatsappConsentHistory: consentHistory },
    capabilities: {
      database: true,
      files: Boolean(c.env.FILES),
      auth: authMode(c.env, c.req.raw) === 'freebuff' ? 'freebuff' : authMode(c.env, c.req.raw) === 'local' ? 'local' : 'development',
    },
    diagnostics: {
      adminEmailsConfigured: adminEmails(c.env).size > 0,
      adminEmailsCount: adminEmails(c.env).size,
      masterAdminConfigured: masterEmails(c.env).size > 0,
      masterAdminsCount: masterEmails(c.env).size,
    },
  })
})

function text(value: unknown, max: number): string | null {
  if (value === undefined) return undefined as never
  if (value === null) return null
  const s = String(value).trim().slice(0, max)
  return s || null
}

function requiredText(value: unknown, max: number): string | null {
  if (value == null) return null
  const s = String(value).trim().slice(0, max)
  return s || null
}


// AN Membership Number: letters and numbers only, stored in upper case.
// Existing values are kept as they are; only a new or changed value is
// cleaned. Empty means none is assigned.
export function normalizeMembershipNumber(value: unknown): string | null {
  if (value == null) return null
  const raw = String(value).trim()
  if (!raw) return null
  if (raw.length > 120 || !/^[A-Za-z0-9]+$/.test(raw)) return null
  return raw.toUpperCase()
}


function dobLike(value: string | null): boolean {
  if (!value) return false
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function emailLike(value: string | null): boolean {
  if (!value) return false
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

export type ProfileInput = {
  name?: string
  bio?: string | null
  homeBase?: string | null
  level?: string
  hikingYears?: number | string | null
  address?: string | null
  customFields?: Record<string, unknown>
  phone?: string | null
  mobileNumber?: string | null
  whatsappNumber?: string | null
  emergencyName?: string | null
  emergencyPhone?: string | null
  emergencyRelation?: string | null
  medicalNotes?: string | null
  allergies?: string | null
  medications?: string | null
  bloodType?: string | null
  insuranceProvider?: string | null
  insurancePolicy?: string | null
  membershipNumber?: string | null
  fitnessNotes?: string | null
  dateOfBirth?: string | null
  email?: string | null
  nationality?: string | null
  gender?: string | null
  whatsappOptIn?: boolean
  gear?: string[]
  joinedOn?: string | null
  completeRegistration?: boolean
  acceptUndertaking?: boolean
  parentSub?: string | null
  parentEmail?: string | null
  guardianName?: string | null
  guardianRelationship?: string | null
  guardianEmail?: string | null
  guardianMobile?: string | null
}

function pickField(input: unknown, existing: unknown, max: number): string | null {
  if (input === undefined) return (existing as string | null) ?? null
  return text(input, max)
}

function pickRequired(input: unknown, existing: unknown, max: number): string | null {
  if (input === undefined) return (existing as string | null) ?? null
  return requiredText(input, max)
}

const SAFETY_FIELDS = ['emergencyName', 'emergencyPhone', 'medicalNotes'] as const

type CustomValue = string | number | boolean | string[] | null

type PublishedField = {
  key: string
  label: string
  type: string
  required: boolean
  enabled: boolean
  options?: string[]
  min?: number | null
  max?: number | null
  accept?: string
  maxSizeMb?: number
  core?: boolean
}

function publishedFieldsOf(input: ProfileInput): PublishedField[] | null {
  const raw = (input as ProfileInput & { _registrationForm?: unknown })._registrationForm as
    | { fields?: PublishedField[] }
    | undefined
  return Array.isArray(raw?.fields) ? raw.fields : null
}

function parseCustomBag(raw: unknown): Record<string, CustomValue> {
  const bag: Record<string, CustomValue> = {}
  if (typeof raw !== 'string' || !raw.trim()) return bag
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return bag
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) bag[k] = v as CustomValue
      else if (Array.isArray(v)) bag[k] = v.filter((x): x is string => typeof x === 'string').slice(0, 60)
    }
  } catch {
    return {}
  }
  return bag
}

function isEmptyCustom(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0)
}

function validateCustomValue(field: PublishedField, raw: unknown): { value?: CustomValue; error?: string } {
  const label = field.label || field.key
  if (isEmptyCustom(raw)) return { value: null }
  const options = (field.options ?? []).map((o) => String(o).trim()).filter(Boolean)
  switch (field.type) {
    case 'short_text': {
      const s = String(raw).trim().slice(0, 400)
      return s ? { value: s } : { value: null }
    }
    case 'long_text': {
      const s = String(raw).trim().slice(0, 2000)
      return s ? { value: s } : { value: null }
    }
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
      if (!Number.isFinite(n)) return { error: `${label} must be a number.` }
      if (field.min !== null && field.min !== undefined && n < field.min) return { error: `${label} must be ${field.min} or more.` }
      if (field.max !== null && field.max !== undefined && n > field.max) return { error: `${label} must be ${field.max} or less.` }
      return { value: n }
    }
    case 'date': {
      const s = String(raw).trim()
      if (!dobLike(s) || !Number.isFinite(Date.parse(`${s}T00:00:00Z`))) return { error: `${label} must be a valid date.` }
      return { value: s }
    }
    case 'email': {
      const s = String(raw).trim().toLowerCase().slice(0, 160)
      if (!emailLike(s)) return { error: `${label} must be a valid email address.` }
      return { value: s }
    }
    case 'phone_international':
    case 'whatsapp_international': {
      const s = normalizePhone(String(raw).trim().slice(0, 40))
      if (!s || !internationalPhone(s)) return { error: `${label} must use international format, for example +971500000000.` }
      return { value: s }
    }
    case 'select':
    case 'radio':
    case 'yes_no': {
      const s = String(raw).trim()
      if (options.length && !options.includes(s)) return { error: `${label} must be one of the choices on the form.` }
      return { value: s.slice(0, 200) }
    }
    case 'multi_select': {
      if (!Array.isArray(raw)) return { error: `${label} must be a list of choices.` }
      const values = raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 120)).filter(Boolean).slice(0, 60)
      if (options.length && values.some((v) => !options.includes(v))) return { error: `${label} must use only the choices on the form.` }
      return { value: values }
    }
    case 'checkbox': {
      if (typeof raw !== 'boolean') return { error: `${label} must be ticked or unticked.` }
      return { value: raw }
    }
    case 'file':
    case 'photo': {
      const s = String(raw).trim().slice(0, 500)
      if (!s) return { value: null }
      if (!/^[^\s/]+\/custom_[a-z0-9_]+\/[a-z0-9._-]+$/i.test(s)) {
        // Registration stores only the server upload key returned by /me/registration-file.
        return { error: `${label} must be uploaded with the upload control.` }
      }
      return { value: s }
    }
    default:
      return { value: String(raw).trim().slice(0, 2000) || null }
  }
}

function validateCustomFields(
  input: unknown,
  existingRaw: unknown,
  fields: PublishedField[] | null,
): { value: string | null; error?: string } {
  const bag = parseCustomBag(existingRaw)
  if (input === undefined) return { value: Object.keys(bag).length ? JSON.stringify(bag) : null }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fields ? { value: JSON.stringify(bag), error: 'Answers to the new questions are not valid.' } : { value: Object.keys(bag).length ? JSON.stringify(bag) : null }
  }

  if (!fields) {
    // Direct callers without a published form (older tests and admin edits) keep the safe merge.
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (!/^custom_[a-z0-9_]+$/.test(k)) continue
      if (v === null || v === undefined || v === '') bag[k] = null
      else if (typeof v === 'boolean') bag[k] = v
      else if (typeof v === 'number' && Number.isFinite(v)) bag[k] = v
      else if (Array.isArray(v)) bag[k] = v.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 120)).filter(Boolean).slice(0, 60)
      else bag[k] = String(v).trim().slice(0, 2000) || null
    }
    return { value: Object.keys(bag).length ? JSON.stringify(bag) : null }
  }

  const customFields = fields.filter((f) => f.key.startsWith('custom_'))
  const byKey = new Map(customFields.map((f, i) => [f.key, { ...f, label: f.label || `Question ${i + 1}` }] as const))
  for (const [k, raw] of Object.entries(input as Record<string, unknown>)) {
    const field = byKey.get(k)
    if (!field) continue
    const checked = validateCustomValue(field, raw)
    if (checked.error) return { value: JSON.stringify(bag), error: checked.error }
    bag[k] = checked.value ?? null
  }
  return { value: Object.keys(bag).length ? JSON.stringify(bag) : null }
}

export function validateAndBuildProfile(
  existing: Record<string, unknown>,
  input: ProfileInput,
  displayName: string,
): { error?: string; values?: Record<string, unknown> } {
  // Every save path (registration, profile edit and admin edit) stores the
  // name in the one shared form, so no caller can store it unformatted.
  const display = formatHikerName(displayName)
  if (!display) return { error: 'Your name cannot be empty.' }
  const bio = pickField(input.bio, existing.bio, 600)
  const homeBase = pickField(input.homeBase, existing.home_base, 80)
  const levelInput = input.level ?? ((existing.level as string | null) ?? 'curious')
  if (input.level !== undefined && !LEVEL_KEYS.has(input.level)) return { error: 'Choose a valid hiking level.' }
  const level = LEVEL_KEYS.has(levelInput) ? levelInput : 'curious'
  const rawYears = input.hikingYears === undefined ? existing.hiking_years : input.hikingYears
  let hikingYears: number | null = null
  if (rawYears !== null && rawYears !== undefined && String(rawYears).trim() !== '') {
    // Accept a range label from the form, or a number already stored on the record.
    const fromLabel = hikingYearsStoredForLabel(String(rawYears))
    const n = fromLabel ?? Number(rawYears)
    if (!Number.isFinite(n) || n < 0 || n > 80 || !Number.isInteger(n)) return { error: 'Choose a valid Years of Hiking Experience range.' }
    hikingYears = n
  }
  // New forms send a mobile number in place of the older single phone field, so
  // the member's contact number keeps one home on the record.
  const savedPhone = (existing.phone as string | null) ?? null
  const phone = normalizePhone(pickRequired(input.phone ?? input.mobileNumber, existing.phone, 40))
  const mobileNumber = normalizePhone(pickField(input.mobileNumber, (existing.mobile_number as string | null) ?? savedPhone, 40))
  const whatsappNumber = normalizePhone(pickField(input.whatsappNumber, (existing.whatsapp_number as string | null) ?? savedPhone, 40))
  const emergencyName = pickRequired(input.emergencyName, existing.emergency_name, 80)
  const emergencyPhone = normalizePhone(pickRequired(input.emergencyPhone, existing.emergency_phone, 40))
  const emergencyRelation = pickField(input.emergencyRelation, existing.emergency_relation, 60)
  const medicalNotes = pickRequired(input.medicalNotes, existing.medical_notes, 1000)
  const allergies = pickField(input.allergies, existing.allergies, 400)
  const medications = pickField(input.medications, existing.medications, 400)
  const bloodType = pickField(input.bloodType, existing.blood_type, 20)
  const insuranceProvider = pickField(input.insuranceProvider, existing.insurance_provider, 120)
  const insurancePolicy = pickField(input.insurancePolicy, existing.insurance_policy, 120)
  const membershipInput = pickField(input.membershipNumber, existing.membership_number, 120)
  const membershipNumber =
    membershipInput === (existing.membership_number as string | null)
      ? membershipInput
      : normalizeMembershipNumber(membershipInput)
  const fitnessNotes = pickField(input.fitnessNotes, existing.fitness_notes, 600)
  const address = pickField(input.address, existing.address, 400)
  const publishedFields = publishedFieldsOf(input)
  const customResult = validateCustomFields(input.customFields, existing.custom_fields, publishedFields)
  if (customResult.error) return { error: customResult.error }
  const customFields = customResult.value
  const dateOfBirth = pickField(input.dateOfBirth, existing.date_of_birth, 10)
  const parentSub = input.parentSub === undefined ? (existing.parent_sub as string | null) ?? null : (input.parentSub ? String(input.parentSub).trim() : null)
  const email = input.email === undefined ? ((existing.email as string | null) ?? null) : (text(input.email, 160)?.toLowerCase() ?? null)
  const savedNationality = pickField(input.nationality, existing.nationality, 80)
  const nationality = savedNationality === null ? null : canonicalCountry(savedNationality) || null
  const genderInput = pickField(input.gender, existing.gender, 10)
  if (genderInput && genderInput !== 'male' && genderInput !== 'female') {
    return { error: 'Choose male or female.' }
  }
  const gender = genderInput === 'male' || genderInput === 'female' ? genderInput : null
  const whatsappOptIn =
    input.whatsappOptIn === undefined
      ? Number(existing.whatsapp_opt_in ?? 0)
      : input.whatsappOptIn === true
        ? 1
        : 0
  // Left out of an edit, the existing checklist is kept, so settings and the
  // admin forms cannot wipe gear the member ticked at registration.
  const gear = input.gear === undefined ? ((existing.gear as string | null) ?? null) : JSON.stringify(normalizeGear(input.gear))

  if (phone && !internationalPhone(phone)) return { error: 'Enter mobile number in international format, for example +971500000000.' }
  if (whatsappNumber && !internationalPhone(whatsappNumber)) return { error: 'Enter WhatsApp number in international format, for example +971500000000.' }
  if (emergencyPhone && !internationalPhone(emergencyPhone)) return { error: 'Enter emergency contact number in international format, for example +971500000000.' }
  if (membershipInput && membershipInput !== (existing.membership_number as string | null) && !membershipNumber) {
    return { error: 'AN Membership Number must use letters and numbers only, for example AN00125.' }
  }
  if (dateOfBirth && !dobLike(dateOfBirth)) return { error: 'Enter a valid date of birth (YYYY-MM-DD).' }
  if (email && !emailLike(email)) return { error: 'Enter a valid email address.' }
  const guardianName = pickField(input.guardianName, existing.guardian_name, 120)
  const guardianRelationship = pickField(input.guardianRelationship, existing.guardian_relationship, 60)
  const guardianEmailRaw = pickField(input.guardianEmail, existing.guardian_email, 160)
  const guardianEmail = guardianEmailRaw ? guardianEmailRaw.toLowerCase() : null
  const guardianMobile = normalizePhone(pickField(input.guardianMobile, existing.guardian_mobile, 40))
  if (guardianEmail && !emailLike(guardianEmail)) return { error: 'Enter a valid parent/guardian email address.' }
  if (guardianMobile && !internationalPhone(guardianMobile)) return { error: 'Enter the parent/guardian mobile number in international format, for example +971500000000.' }
  const juniorByDob = isUnder18(dateOfBirth)

  const completing = Boolean(input.completeRegistration)
  const alreadyComplete = Boolean(existing.registration_complete)
  // Published form rules: a required field that is on the form must be present
  // when a member completes registration. Fields the form has hidden keep any
  // saved value and never block. Existing members are never locked out; they
  // are asked to fill the gap in Settings.
  const formConfigFields = publishedFields
  if (formConfigFields) {
    const missingRequired = (label: string) => ({ error: `${label} is required.` })
    const valueFor = (key: string): unknown => {
      switch (key) {
        case 'name': return display
        case 'email': return email
        case 'dateOfBirth': return dateOfBirth
        case 'gender': return gender
        case 'nationality': return nationality
        case 'mobileNumber': return mobileNumber ?? phone
        case 'whatsappNumber': return whatsappNumber
        case 'homeBase': return homeBase
        case 'level': return level
        case 'hikingYears': return hikingYears
        case 'fitnessNotes': return fitnessNotes
        case 'bio': return bio
        case 'address': return address
        case 'emergencyName': return emergencyName
        case 'emergencyPhone': return emergencyPhone
        case 'emergencyRelation': return emergencyRelation
        case 'bloodType': return bloodType
        case 'allergies': return allergies
        case 'medications': return medications
        case 'medicalNotes': return medicalNotes
        case 'insuranceProvider': return insuranceProvider
        case 'insurancePolicy': return insurancePolicy
        case 'medical': return medicalNotes
        default: {
          if (key.startsWith('custom_')) {
            try {
              const bag = customFields ? (JSON.parse(customFields) as Record<string, unknown>) : {}
              return bag[key]
            } catch {
              return null
            }
          }
          return undefined
        }
      }
    }
    const labelFor = (field: PublishedField) => field.label || field.key
    for (const field of formConfigFields) {
      if (!field.enabled || !field.required) continue
      if (field.key === 'profilePhoto' || field.key === 'gear' || field.key === 'whatsappOptIn') continue
      const v = valueFor(field.key)
      const empty = v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.length === 0)
      if (empty && completing && !alreadyComplete) return missingRequired(labelFor(field))
    }
  }
  if (completing && !alreadyComplete && input.acceptUndertaking !== true) {
    return { error: 'Accept the participant undertaking to complete your registration.' }
  }
  const editedSafety = SAFETY_FIELDS.some((key) => input[key] !== undefined)
  if ((editedSafety || completing) && !alreadyComplete) {
    if (!homeBase) return { error: 'Home base / emirate is required.' }
    if (!phone || !internationalPhone(phone)) return { error: 'A valid mobile number is required. Use international format, for example +971500000000.' }
    if (!whatsappNumber || !internationalPhone(whatsappNumber)) return { error: 'A valid WhatsApp number is required. Use international format, for example +971500000000.' }
    if (!emergencyName) return { error: 'An emergency contact name is required.' }
    if (!emergencyPhone || !internationalPhone(emergencyPhone)) return { error: 'A valid emergency contact number is required. Use international format, for example +971500000000.' }
    if (!medicalNotes) return { error: 'Medical notes are required (write "None" if not applicable).' }
  }
  if (completing && !alreadyComplete && gender !== 'male' && gender !== 'female') {
    return { error: 'Choose Male or Female for gender.' }
  }

  const registrationComplete = completing || alreadyComplete ? 1 : 0

  // A date of birth under 18 makes the member a Junior Hiker, whatever the
  // form tried to select. Registration completes, but the status stays
  // pending_parent_approval until a parent/guardian signs the consent.
  // Guardian details are required at completion; the invitation email is sent
  // by the PATCH handler after the profile is saved.
  let juniorStatus = (existing.junior_status as string | null) ?? null
  if (juniorByDob) {
    if (juniorStatus !== 'approved' && juniorStatus !== 'suspended' && juniorStatus !== 'admin_override' && juniorStatus !== 'consent_withdrawn' && juniorStatus !== 'rejected') {
      juniorStatus = 'pending_parent_approval'
    }
    if (completing && !alreadyComplete) {
      if (!guardianEmail) return { error: 'Enter the parent/guardian email address for a Junior Hiker.' }
      if (!guardianName) return { error: 'Enter the parent/guardian full name for a Junior Hiker.' }
      if (!guardianRelationship) return { error: 'Enter your relationship to the Junior Hiker.' }
      if (!guardianMobile) return { error: 'Enter the parent/guardian mobile number in international format, for example +971500000000.' }
    }
  } else if (dateOfBirth) {
    juniorStatus = 'adult'
  }

  let undertakingVersion = (existing.undertaking_version as string | null) ?? null
  let undertakingAcceptedAt = (existing.undertaking_accepted_at as number | null) ?? null
  if (input.acceptUndertaking === true) {
    undertakingVersion = DISCLAIMER_VERSION
    undertakingAcceptedAt = now()
  }
  let registeredAt: number | null
  if (input.joinedOn !== undefined) {
    if (input.joinedOn === null || String(input.joinedOn).trim() === '') {
      registeredAt = null
    } else {
      const v = String(input.joinedOn).trim()
      if (!dobLike(v)) return { error: 'Enter a valid join date (YYYY-MM-DD).' }
      const ms = Date.parse(v + 'T00:00:00Z')
      if (!Number.isFinite(ms)) return { error: 'Enter a valid join date (YYYY-MM-DD).' }
      registeredAt = ms
    }
  } else {
    registeredAt = completing && !alreadyComplete ? now() : ((existing.registered_at as number | null) ?? null)
  }

  return {
    values: {
      displayName: display, bio, homeBase, level, hikingYears, phone, mobileNumber, whatsappNumber,
      emergencyName, emergencyPhone, emergencyRelation,
      medicalNotes, allergies, medications, bloodType, insuranceProvider, insurancePolicy, membershipNumber,
      fitnessNotes, address, customFields, dateOfBirth, email, nationality, gender, whatsappOptIn, gear,
      registrationComplete, registeredAt,
      undertakingVersion, undertakingAcceptedAt,
      parentSub, juniorStatus, guardianName, guardianRelationship, guardianEmail, guardianMobile,
    },
  }
}

export async function recordUndertakingAcceptance(
  db: D1Database,
  sub: string,
  version: string,
  acceptedAt: number,
  source: 'registration' | 'update',
) {
  await db
    .prepare(
      `INSERT OR IGNORE INTO waiver_acceptances (id, hiker_sub, version, accepted_at, source)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), sub, version, acceptedAt, source)
    .run()
}

export async function whatsappConsentHistory(db: D1Database, sub: string): Promise<WhatsappConsentEvent[]> {
  const rows = await db
    .prepare(
      `SELECT granted, source, created_at FROM whatsapp_consent_events
       WHERE hiker_sub = ? ORDER BY created_at DESC, rowid DESC LIMIT 20`,
    )
    .bind(sub)
    .all<{ granted: number; source: string; created_at: number }>()
  return (rows.results ?? []).map((row) => ({
    granted: Number(row.granted) === 1,
    source: row.source === 'registration' ? 'registration' : row.source === 'sent_stop' ? 'sent_stop' : 'settings' as WhatsappConsentSource,
    createdAt: Number(row.created_at),
  }))
}

export async function recordWhatsappConsent(
  db: D1Database,
  sub: string,
  granted: boolean,
  source: WhatsappConsentSource,
) {
  await db
    .prepare(
      `INSERT INTO whatsapp_consent_events (id, hiker_sub, granted, source, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), sub, granted ? 1 : 0, source, now())
    .run()
}

export const MEMBERSHIP_NUMBER_TAKEN = 'That AN Membership Number is already used for another member.'

export async function membershipNumberTaken(
  db: D1Database,
  sub: string,
  membershipNumber: string | null,
): Promise<boolean> {
  if (!membershipNumber) return false
  const clash = await db
    .prepare(`SELECT sub FROM hikers WHERE upper(membership_number) = upper(?) AND sub <> ? LIMIT 1`)
    .bind(membershipNumber, sub)
    .first()
  return Boolean(clash)
}

export function isMembershipNumberConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /hikers_membership_number_unique|UNIQUE constraint failed/i.test(message)
}

export async function applyProfileUpdate(db: D1Database, sub: string, values: Record<string, unknown>) {
  await db
    .prepare(
      `UPDATE hikers
       SET name = ?, bio = ?, home_base = ?, level = ?, hiking_years = ?, address = ?, custom_fields = ?, phone = ?, mobile_number = ?, whatsapp_number = ?,
           emergency_name = ?, emergency_phone = ?, emergency_relation = ?,
           medical_notes = ?, allergies = ?, medications = ?, blood_type = ?,
           insurance_provider = ?, insurance_policy = ?, membership_number = ?,
           fitness_notes = ?, date_of_birth = ?, email = ?, nationality = ?, gender = ?, whatsapp_opt_in = ?, gear = ?,
           registration_complete = ?, registered_at = ?,
           undertaking_version = ?, undertaking_accepted_at = ?,
           parent_sub = ?, junior_status = ?, guardian_name = ?, guardian_relationship = ?, guardian_email = ?, guardian_mobile = ?, updated_at = ?
       WHERE sub = ?`,
    )
    .bind(
      values.displayName, values.bio, values.homeBase, values.level, values.hikingYears, values.address, values.customFields, values.phone,
      values.mobileNumber, values.whatsappNumber,
      values.emergencyName, values.emergencyPhone, values.emergencyRelation,
      values.medicalNotes, values.allergies, values.medications, values.bloodType,
      values.insuranceProvider, values.insurancePolicy, values.membershipNumber,
      values.fitnessNotes, values.dateOfBirth, values.email, values.nationality, values.gender, values.whatsappOptIn, values.gear,
      values.registrationComplete, values.registeredAt,
      values.undertakingVersion, values.undertakingAcceptedAt,
      values.parentSub, values.juniorStatus ?? null, values.guardianName ?? null, values.guardianRelationship ?? null, values.guardianEmail ?? null, values.guardianMobile ?? null, now(), sub,
    )
    .run()
}

me.patch('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const sub = user.sub

  await ensureHiker(db, user, c.env)
  const existing = await db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(sub).first<Record<string, unknown>>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)

  let input: ProfileInput
  try {
    input = await c.req.json<ProfileInput>()
  } catch {
    return c.json({ error: 'Invalid profile data.' }, 400)
  }
  const displayName =
    requiredText(input.name, 80) ??
    requiredText(existing.name, 80) ??
    requiredText(user.name, 80) ??
    requiredText(user.email?.split('@')[0], 80)
  if (!displayName) return c.json({ error: 'Your name cannot be empty.' }, 400)

  // Resolve parent email to sub for under-18 hikers
  if (input.parentEmail && !input.parentSub) {
    const parentRow = await db.prepare(`SELECT sub FROM hikers WHERE email = ? AND registration_complete = 1`).bind(String(input.parentEmail).trim().toLowerCase()).first<{ sub: string }>()
    if (parentRow) {
      input.parentSub = parentRow.sub
    } else {
      return c.json({ error: 'No registered parent found with that email. The parent must already be a registered member.' }, 400)
    }
  }
  const formRow = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(REGISTRATION_FORM_KEY).first<{ value: string }>()
  ;(input as ProfileInput & { _registrationForm?: unknown })._registrationForm = parseRegistrationState(formRow?.value).published
  const built = validateAndBuildProfile(existing, input, displayName)
  if (built.error) return c.json({ error: built.error }, 400)
  if (await membershipNumberTaken(db, sub, (built.values!.membershipNumber as string | null) ?? null)) {
    return c.json({ error: MEMBERSHIP_NUMBER_TAKEN }, 400)
  }
  try {
    await applyProfileUpdate(db, sub, built.values!)
  } catch (error) {
    if (isMembershipNumberConflict(error)) return c.json({ error: MEMBERSHIP_NUMBER_TAKEN }, 400)
    throw error
  }
  // Junior Hiker invitation: sent once when a first registration completes
  // with a date of birth under 18. A resend from Settings/Admin mints a fresh
  // token; this path never re-sends on plain profile edits.
  try {
    const freshJunior = await loadJunior(db, sub)
    if (freshJunior) {
      await reclassifyIfAdult(db, freshJunior)
      const current = (await loadJunior(db, sub)) ?? freshJunior
      const justCompleted = Boolean(input.completeRegistration) && !Number(existing.registration_complete ?? 0)
      const guardianChanged = input.guardianEmail !== undefined || input.parentEmail !== undefined
      if (isUnder18(current.date_of_birth) && justCompleted) {
        await notifyJuniorSubmitted(c, db, current)
        const sent = await sendJuniorApprovalEmail(c, db, current)
        await recordAudit(db, {
          actor: user,
          action: 'junior.registered',
          targetType: 'hiker',
          targetId: sub,
          targetLabel: current.name,
          details: { emailed: sent.sent },
        })
      } else if (isUnder18(current.date_of_birth) && guardianChanged && current.junior_status === 'pending_parent_approval') {
        await sendJuniorApprovalEmail(c, db, current)
      }
    }
  } catch (error) {
    console.error('[junior] registration invitation failed', error)
  }
  const wasOptedIn = Number(existing.whatsapp_opt_in ?? 0) === 1
  const isOptedIn = Number(built.values!.whatsappOptIn) === 1
  if (input.whatsappOptIn !== undefined && wasOptedIn !== isOptedIn) {
    await recordWhatsappConsent(db, sub, isOptedIn, input.completeRegistration ? 'registration' : 'settings')
  }
  if (input.acceptUndertaking === true) {
    await recordUndertakingAcceptance(
      db,
      sub,
      String(built.values!.undertakingVersion),
      Number(built.values!.undertakingAcceptedAt),
      existing.registration_complete ? 'update' : 'registration',
    )
  }

  const row = await db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(sub).first<Record<string, unknown>>()
  return privateJson(c, { hiker: mapHiker(row as Record<string, unknown>) })
})

me.post('/stop', async (c) => {
  const db = c.get('db')
  try {
    const body = await c.req.json()
    const phone = (body?.to ?? '').trim()
    const event = (body?.event ?? '').trim().toLowerCase()
    if (!phone || !['optout', 'stop'].includes(event)) {
      return c.json({ error: 'invalid_payload', message: 'Sent STOP webhook expected { to: phone, event: optout|stop }' }, 400)
    }
    const hikerRow = await db
      .prepare(`SELECT * FROM hikers WHERE whatsapp_number = ? OR phone = ? ORDER BY rowid LIMIT 1`)
      .bind(phone, phone)
      .first<{ sub: string }>()
    const sub = hikerRow?.sub
    if (sub) {
      await recordWhatsappConsent(db, sub, false, 'sent_stop')
      await db.prepare(`UPDATE hikers SET whatsapp_opt_in = 0, updated_at = ? WHERE sub = ?`).bind(Date.now(), sub).run()
    }
    return privateJson(c, { ok: true })
  } catch (error) {
    console.error('[whatsapp] stop webhook error', error)
    return c.json({ error: 'internal', message: 'Failed to process STOP webhook.' }, 500)
  }
})

me.get('/export', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized' }, 401)
  const sub = user.sub

  const run = async (sql: string, bind: unknown[]) => {
    const stmt = db.prepare(sql).bind(...bind)
    const result = await stmt.all()
    return (result as unknown as Record<string, unknown>[]) ?? []
  }

  const [hikers, rsvps, logs, waivers, consent, claims, photo_tags, safety_alerts, safety_nudges] = await Promise.all([
    run(`SELECT sub, name, home_base, gender, whatsapp_opt_in, created_at, updated_at FROM hikers WHERE sub = ?`, [sub]),
    run(`SELECT trip_id, status, note, created_at FROM rsvps WHERE hiker_sub = ?`, [sub]),
    run(`SELECT id, trail_id, trail_name, hiked_on, distance_km, created_at FROM logs WHERE hiker_sub = ?`, [sub]),
    run(`SELECT id, version, accepted_at, source FROM waiver_acceptances WHERE hiker_sub = ?`, [sub]),
    run(`SELECT id, granted, source, created_at FROM whatsapp_consent_events WHERE hiker_sub = ?`, [sub]),
    run(`SELECT id, trip_id, request_type, status, note, created_at FROM ascent_claims WHERE hiker_sub = ?`, [sub]),
    run(`SELECT photo_id FROM trip_photo_tags WHERE hiker_sub = ?`, [sub]),
    run(`SELECT trip_id, sent_at FROM safety_alerts WHERE hiker_sub = ?`, [sub]),
    // safety_alerts and safety_nudges are keyed by (trip_id, hiker_sub) and have
    // no id column (see db.ts); trip_id plus sent_at is the member's record.
    run(`SELECT trip_id, sent_at FROM safety_nudges WHERE hiker_sub = ?`, [sub]),
  ])

  const url = new URL(c.req.url ?? 'http://localhost', 'http://localhost')
  const wantZip = url.searchParams.get('format') === 'zip'
  const generatedAt = Date.now()

  if (wantZip) {
    let token = url.searchParams.get('token')
    if (!token) {
      token = crypto.randomUUID()
      await db.prepare(`INSERT INTO export_tokens (token, created_at) VALUES (?, ?)`).bind(token, Math.floor(Date.now() / 1000)).run()
    } else {
      const row = await db.prepare(`SELECT created_at, used FROM export_tokens WHERE token = ?`).bind(token).first<{ created_at: number; used: number }>()
      if (!row || row.used !== 0 || row.created_at < Math.floor(Date.now() / 1000) - 86400) {
        return c.json({ error: 'invalid_or_expired_token' }, 400)
      }
      await db.prepare(`UPDATE export_tokens SET used = 1 WHERE token = ?`).bind(token).run()
    }
    const jzip = await import('jszip')
    const ZIP = jzip.default ?? jzip
    const zip = new ZIP()
    const addTable = (name: string, rows: Record<string, unknown>[]) => {
      if (!rows.length) return
      const fields = Object.keys(rows[0])
      const header = fields.join('\t') + '\r\n'
      const rowsTxt = rows.map((row) => fields.map((f) => String(row[f] ?? '')).join('\t')).join('\r\n')
      zip.file(name + '.txt', header + '\r\n' + rowsTxt)
    }
    addTable('hikers', hikers)
    addTable('rsvps', rsvps)
    addTable('logs', logs)
    addTable('waivers', waivers)
    addTable('consent', consent)
    addTable('claims', claims)
    addTable('photo_tags', photo_tags)
    addTable('safety_alerts', safety_alerts)
    addTable('safety_nudges', safety_nudges)
    const blob = await zip.generateAsync({ type: 'blob' })
    const filename = `adventurnext-export-${sub}-${generatedAt}.zip`
    return new Response(blob, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store, must-revalidate',
        'X-Download-Token': token,
      },
    })
  }

  const data = { hikers, rsvps, logs, waivers, consent, claims, photo_tags, safety_alerts, safety_nudges }
  return privateJson(c, { data, generatedAt })
})

me.delete('/data', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized' }, 401)
  const sub = user.sub

  await db.prepare(`DELETE FROM hikers WHERE sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM rsvps WHERE hiker_sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM hike_attendance WHERE hiker_sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM logs WHERE hiker_sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM waiver_acceptances WHERE hiker_sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM whatsapp_consent_events WHERE hiker_sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM ascent_claims WHERE hiker_sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM trip_photo_tags WHERE hiker_sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM safety_alerts WHERE hiker_sub = ?`).bind(sub).run()
  await db.prepare(`DELETE FROM safety_nudges WHERE hiker_sub = ?`).bind(sub).run()
  // Hostinger copy: remove the local sign-in rows too, or the account would
  // come back with an orphaned credential. No-op tables on the live site.
  await db.prepare(`DELETE FROM local_credentials WHERE sub = ?`).bind(sub).run().catch(() => undefined)
  await db.prepare(`DELETE FROM local_sessions WHERE sub = ?`).bind(sub).run().catch(() => undefined)
  await db.prepare(`DELETE FROM password_reset_tokens WHERE sub = ?`).bind(sub).run().catch(() => undefined)
  return privateJson(c, { ok: true, deletedAt: now() })
})

const MAX_AVATAR = 4 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const REGISTRATION_FILE_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
  'application/pdf', 'text/plain',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
])

me.put('/registration-file', async (c) => {
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'File uploads need R2 storage named FILES.' }, 503)
  const db = c.get('db')
  const sub = c.get('user').sub
  const existing = await db.prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(sub).first<{ sub: string }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  const formRow = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(REGISTRATION_FORM_KEY).first<{ value: string }>()
  const config = parseRegistrationState(formRow?.value).published
  const form = await c.req.formData()
  const fieldKey = String(form.get('fieldKey') ?? '').trim()
  const field = config.fields.find((f) => f.key === fieldKey && f.core === false && (f.type === 'file' || f.type === 'photo') && f.enabled)
  if (!field) return c.json({ error: 'That upload field is not on the published form.' }, 400)
  const file = form.get('file')
  if (!(file instanceof File)) return c.json({ error: 'Choose a file to upload.' }, 400)
  const maxBytes = Math.max(1, Math.min(25, Number(field.maxSizeMb) || 5)) * 1024 * 1024
  if (file.size > maxBytes) return c.json({ error: `${field.label} is limited to ${Math.max(1, Math.min(25, Number(field.maxSizeMb) || 5))} MB.` }, 400)
  const accepted = String(field.accept ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  const typeOk = field.type === 'photo'
    ? IMAGE_TYPES.has(file.type) || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)
    : REGISTRATION_FILE_TYPES.has(file.type) || (ext ? accepted.some((a) => a === ext || a === `.${ext}`) : false)
  const acceptOk = !accepted.length || accepted.some((a) => a === file.type.toLowerCase() || a === ext || a === `.${ext}`)
  if (!typeOk || !acceptOk) return c.json({ error: `${field.label}: choose an allowed file type.` }, 400)
  const safeExt = /^[a-z0-9]{1,10}$/.test(ext) ? ext : 'bin'
  const key = `${sub}/${field.key}/${crypto.randomUUID()}.${safeExt}`
  const body = file.type.toLowerCase().startsWith('image/') ? await readImageUpload(file) : file.stream()
  await bucket.put(key, body, { httpMetadata: { contentType: file.type || 'application/octet-stream' } })
  return privateJson(c, { ok: true, key, fieldKey: field.key })
})

me.put('/avatar', async (c) => {
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Photo uploads need R2 storage named FILES.' }, 503)
  const db = c.get('db')
  const sub = c.get('user').sub
  const existing = await db.prepare(`SELECT avatar_key, previous_avatar_key, previous_avatar_expires_at FROM hikers WHERE sub = ?`).bind(sub).first<{ avatar_key: string | null; previous_avatar_key: string | null; previous_avatar_expires_at: number | null }>()
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || !IMAGE_TYPES.has(file.type)) return c.json({ error: 'Choose a PNG, JPEG, WebP or GIF image.' }, 400)
  if (file.size > MAX_AVATAR) return c.json({ error: 'Photos are limited to 4 MB.' }, 400)
  const baseKey = `${sub}/avatar/${crypto.randomUUID()}`
  const body = await readImageUpload(file)

  // Validate that the image can be decoded (catch corrupt files)
  try {
    const sharp = (await import('sharp')).default
    const metadata = await sharp(Buffer.from(body)).metadata()
    if (!metadata.width || !metadata.height) {
      return c.json({ error: 'The image file is corrupt or unreadable. Try a different photo.' }, 400)
    }
  } catch {
    // Sharp unavailable (Cloudflare Workers) — skip decode validation
  }

  const avatarSizes = [32, 64, 128, 256]
  // Store the original (sanitized) image
  await bucket.put(baseKey, body, { httpMetadata: { contentType: file.type } })
  // Generate and store resized variants using Sharp when available
  try {
    const sharp = (await import('sharp')).default
    const metadata = await sharp(Buffer.from(body)).metadata()
    if (metadata.width && metadata.height) {
      for (const size of avatarSizes) {
        const variantKey = `${baseKey}-${size}`
        const variantBody = await sharp(Buffer.from(body))
          .rotate()
          .resize(size, size, { fit: 'cover', position: 'centre' })
          .webp({ quality: 80 })
          .toBuffer()
        await bucket.put(variantKey, new Uint8Array(variantBody), {
          httpMetadata: { contentType: 'image/webp' },
        })
      }
    }
  } catch {
    // Sharp unavailable (e.g. Cloudflare Workers) — variants not generated;
    // the serve endpoint falls back to the original image.
  }
  // Record optimization metadata
  try {
    await db.prepare(
      `INSERT INTO image_optimisations (stored_key, original_key, original_format, original_size_bytes, optimized_size_bytes, savings_bytes, savings_percent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'))`
    ).bind(baseKey, baseKey, file.type, body.length, body.length, 0, 0).run()
  } catch {
    // Table may not exist; ignore
  }
  // Keep the previous avatar for 24 hours so the user can undo.
  const prevKey = existing.avatar_key
  const expiresAt = prevKey ? now() + 24 * 60 * 60 : null
  await db.prepare(`UPDATE hikers SET avatar_key = ?, previous_avatar_key = ?, previous_avatar_expires_at = ?, updated_at = ? WHERE sub = ?`).bind(baseKey, prevKey, expiresAt, now(), sub).run()
  // Delete old previous avatar if it exists and is expired
  if (existing.previous_avatar_key && existing.previous_avatar_expires_at && existing.previous_avatar_expires_at < now()) {
    const oldPrev = existing.previous_avatar_key
    await bucket.delete(oldPrev)
    for (const size of avatarSizes) {
      await bucket.delete(`${oldPrev}-${size}`)
    }
  }
  // Do NOT delete the current avatar yet — keep it as previous for undo.
  return privateJson(c, { ok: true, canUndo: Boolean(prevKey) })
  return privateJson(c, { ok: true })
})

me.post('/avatar/undo', async (c) => {
  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Photo uploads need R2 storage named FILES.' }, 503)
  const db = c.get('db')
  const sub = c.get('user').sub
  const row = await db.prepare(`SELECT avatar_key, previous_avatar_key, previous_avatar_expires_at FROM hikers WHERE sub = ?`).bind(sub).first<{ avatar_key: string | null; previous_avatar_key: string | null; previous_avatar_expires_at: number | null }>()
  if (!row) return c.json({ error: 'Not found.' }, 404)
  if (!row.previous_avatar_key) return c.json({ error: 'Nothing to undo.' }, 400)
  if (row.previous_avatar_expires_at && row.previous_avatar_expires_at < now()) {
    // Expired — clean up and reject
    await bucket.delete(row.previous_avatar_key)
    for (const size of [32, 64, 128, 256]) {
      await bucket.delete(`${row.previous_avatar_key}-${size}`)
    }
    await db.prepare(`UPDATE hikers SET previous_avatar_key = NULL, previous_avatar_expires_at = NULL, updated_at = ? WHERE sub = ?`).bind(now(), sub).run()
    return c.json({ error: 'Undo window has expired.' }, 400)
  }
  // Swap: current becomes "deleted", previous becomes current
  const currentKey = row.avatar_key
  await db.prepare(`UPDATE hikers SET avatar_key = ?, previous_avatar_key = NULL, previous_avatar_expires_at = NULL, updated_at = ? WHERE sub = ?`).bind(row.previous_avatar_key, now(), sub).run()
  // Delete the current (bad) avatar
  if (currentKey) {
    await bucket.delete(currentKey)
    for (const size of [32, 64, 128, 256]) {
      await bucket.delete(`${currentKey}-${size}`)
    }
  }
  return privateJson(c, { ok: true })
})

me.delete('/avatar', async (c) => {
  const db = c.get('db')
  const sub = c.get('user').sub
  const existing = await db.prepare(`SELECT avatar_key, previous_avatar_key FROM hikers WHERE sub = ?`).bind(sub).first<{ avatar_key: string | null; previous_avatar_key: string | null }>()
  await db.prepare(`UPDATE hikers SET avatar_key = NULL, previous_avatar_key = NULL, previous_avatar_expires_at = NULL, updated_at = ? WHERE sub = ?`).bind(now(), sub).run()
  if (existing?.avatar_key && c.env.FILES) {
    await c.env.FILES.delete(existing.avatar_key)
    for (const size of [32, 64, 128, 256]) {
      await c.env.FILES.delete(`${existing.avatar_key}-${size}`)
    }
  }
  if (existing?.previous_avatar_key && c.env.FILES) {
    await c.env.FILES.delete(existing.previous_avatar_key)
    for (const size of [32, 64, 128, 256]) {
      await c.env.FILES.delete(`${existing.previous_avatar_key}-${size}`)
    }
  }
  return privateJson(c, { ok: true })
})

// GET /lookup-parent - find a registered parent by email
me.get('/lookup-parent', async (c) => {
  const db = c.get('db')
  const email = c.req.query('email')
  if (!email) return c.json({ error: 'email required.' }, 400)

  const row = await db
    .prepare(`SELECT h.sub, h.name FROM hikers h WHERE h.email = ? AND h.registration_complete = 1`)
    .bind(email.toLowerCase())
    .first<{ sub: string; name: string }>()
  if (!row) return c.json({ error: 'No registered parent found with that email.' }, 404)

  return privateJson(c, { parent: { sub: row.sub, name: formatHikerName(row.name) } })
})

export const avatars = new Hono<AppContext>()

avatars.get('/:sub', async (c) => {
  const sub = c.req.param('sub')

  // Avatars are viewable by any authenticated user (community feature).
  // If avatar data becomes sensitive, restrict to owner:
  //   if (sub !== c.get('user').sub) return c.json({ error: 'Forbidden' }, 403)

  if (!c.env.FILES) return c.json({ error: 'Not found.' }, 404)
  const row = await c.get('db').prepare(`SELECT avatar_key FROM hikers WHERE sub = ?`).bind(sub).first<{ avatar_key: string | null }>()
  if (!row?.avatar_key) return c.json({ error: 'Not found.' }, 404)

  // Serve a resized variant when ?size= is requested (32, 64, 128, 256).
  const sizeParam = c.req.query('size')
  const allowedSizes = [32, 64, 128, 256]
  let key = row.avatar_key
  if (sizeParam && allowedSizes.includes(Number(sizeParam))) {
    const variantKey = `${row.avatar_key}-${sizeParam}`
    const variant = await c.env.FILES.get(variantKey)
    if (variant) {
      return new Response(variant.body, {
        headers: {
          'Content-Type': variant.httpMetadata?.contentType ?? 'image/webp',
          'Cache-Control': 'private, max-age=31536000, immutable',
          'ETag': `"${variantKey}"`,
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }
  }

  const object = await c.env.FILES.get(key)
  if (!object) return c.json({ error: 'Not found.' }, 404)
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'image/jpeg',
      'Cache-Control': 'private, max-age=300',
      'ETag': `"${row.avatar_key}"`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
})
