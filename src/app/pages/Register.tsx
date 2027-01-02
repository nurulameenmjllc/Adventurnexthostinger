import { Camera, CheckCircle2, Maximize2 } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { Avatar, Button, Dialog, Field, Input, useToast } from '../components/ui'
import { BrandLockup } from '../components/Brand'
import { DynamicRegistrationFields, type RegistrationValues } from '../components/DynamicRegistrationFields'
import { InternationalPhoneInput } from '../components/phone-input'
import { canonicalCountry } from '../../shared/community'
import { UndertakingSections } from '../components/undertaking'
import { api, uploadAvatar, uploadRegistrationFile, useMe, useRegistrationForm } from '../lib/api'
import { avatarUrl } from '../lib/format'
import { DISCLAIMER_REVIEW_NOTE, DISCLAIMER_SECTIONS, DISCLAIMER_TITLE, DISCLAIMER_VERSION } from '../../shared/disclaimer'
import { JUNIOR_REGISTER_MESSAGE, JUNIOR_STATUS_LABELS, ageYearsAt, displayNameWithJr, isUnder18, type JuniorStatus } from '../../shared/junior'
import { hikingYearsOptionForStored, storedNumberForPickedRange } from '../../shared/hiking-years'
import type { HikerLevel } from '../../shared/types'
import { GEAR_ITEMS, type GearKey } from '../../shared/gear'
import { GearOption } from '../components/gear'
import { DEFAULT_REGISTRATION_FORM, type RegistrationField } from '../../shared/registration-form'

type Form = {
  name: string
  email: string
  dateOfBirth: string
  gender: string
  nationality: string
  phone: string
  mobileNumber: string
  whatsappNumber: string
  homeBase: string
  level: HikerLevel
  hikingYears: string
  emergencyName: string
  emergencyPhone: string
  emergencyRelation: string
  emergencyRelationOther: string
  medicalNotes: string
  allergies: string
  medications: string
  bloodType: string
  insuranceProvider: string
  insurancePolicy: string
  fitnessNotes: string
  bio: string
  address: string
  whatsappOptIn: boolean
  gear: GearKey[]
  parentEmail: string
  parentSub: string | null
  guardianName: string
  guardianRelationship: string
  guardianEmail: string
  guardianMobile: string
  customFields: Record<string, string | number | boolean | string[] | null>
}

function required(v: string) {
  return v.trim().length > 0
}

/** The undertaking's clauses, set for reading rather than scanning. */
export function Register() {
  const { data: me } = useMe()
  const { data: publishedForm } = useRegistrationForm()
  const formConfig = publishedForm ?? DEFAULT_REGISTRATION_FORM
  const toast = useToast()

  const AVATAR_MAX_BYTES = 4 * 1024 * 1024
  const AVATAR_ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

  function validateAvatarFile(file: File): boolean {
    if (!AVATAR_ALLOWED_TYPES.includes(file.type)) {
      toast('Choose a PNG, JPEG, WebP or GIF image.', 'danger')
      return false
    }
    if (file.size > AVATAR_MAX_BYTES) {
      toast('Photos are limited to 4 MB.', 'danger')
      return false
    }
    if (file.size === 0) {
      toast('The file appears to be empty.', 'danger')
      return false
    }
    return true
  }
  const navigate = useNavigate()
  const client = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)
  const [uploadingField, setUploadingField] = useState<string | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [acceptedWaiver, setAcceptedWaiver] = useState(false)
  // The full text reads in its own window: the inline box is a preview only, so
  // nobody has to read 31 clauses through a letterbox.
  const [waiverOpen, setWaiverOpen] = useState(false)

  useEffect(() => {
    if (me && !form) {
      setForm({
        name: me.hiker.name || me.user.name || '',
        email: me.hiker.email ?? me.user.email ?? '',
        dateOfBirth: me.hiker.dateOfBirth ?? '',
        gender: me.hiker.gender ?? '',
        // A nationality the list has renamed (the old 'Congo') is offered as the
        // entry it stood for, so registering does not silently change it later.
        nationality: canonicalCountry(me.hiker.nationality ?? ''),
        phone: me.hiker.phone ?? '',
        mobileNumber: me.hiker.mobileNumber ?? me.hiker.phone ?? '',
        whatsappNumber: me.hiker.whatsappNumber ?? me.hiker.phone ?? '',
        homeBase: me.hiker.homeBase ?? '',
        level: me.hiker.level,
        hikingYears: hikingYearsOptionForStored(me.hiker.hikingYears),
        emergencyName: me.hiker.emergencyName ?? '',
        emergencyPhone: me.hiker.emergencyPhone ?? '',
        emergencyRelation: me.hiker.emergencyRelation ?? '',
        emergencyRelationOther: '',
        medicalNotes: me.hiker.medicalNotes ?? '',
        allergies: me.hiker.allergies ?? '',
        medications: me.hiker.medications ?? '',
        bloodType: me.hiker.bloodType ?? '',
        insuranceProvider: me.hiker.insuranceProvider ?? '',
        insurancePolicy: me.hiker.insurancePolicy ?? '',
        fitnessNotes: me.hiker.fitnessNotes ?? '',
        bio: me.hiker.bio ?? '',
        address: me.hiker.address ?? '',
        customFields: { ...((me.hiker.customFields ?? {}) as Record<string, string | number | boolean | string[] | null>) },
        // Off for a new member; an existing choice is kept when they reopen the form.
        whatsappOptIn: me.hiker.whatsappOptIn,
        gear: me.hiker.gear ?? [],
        parentEmail: '',
        parentSub: me.hiker.parentSub ?? null,
        guardianName: me.hiker.guardianName ?? '',
        guardianRelationship: me.hiker.guardianRelationship ?? '',
        guardianEmail: me.hiker.guardianEmail ?? '',
        guardianMobile: me.hiker.guardianMobile ?? '',
      })
    }
  }, [me, form])

  // Compute if hiker is minor (under 18) from dateOfBirth

  const save = useMutation({
    // acceptUndertaking stores the version the member ticked, as consent evidence.
    mutationFn: (input: Form) =>
      api('/me', {
        method: 'PATCH',
        json: {
          ...input,
          // "Other" stores the typed relationship, not the word itself.
          emergencyRelation:
            input.emergencyRelation === 'Other' ? input.emergencyRelationOther.trim() : input.emergencyRelation,
          phone: input.mobileNumber,
          hikingYears: storedNumberForPickedRange(input.hikingYears, me?.hiker.hikingYears),
          customFields: input.customFields,
          completeRegistration: true,
          acceptUndertaking: true,
          parentEmail: input.parentEmail || undefined,
          guardianName: input.guardianName || undefined,
          guardianRelationship: input.guardianRelationship || undefined,
          guardianEmail: input.guardianEmail || undefined,
          guardianMobile: input.guardianMobile || undefined,
        },
      }),
    onSuccess: async (result) => {
      await client.invalidateQueries()
      const status = (result as { hiker?: { juniorStatus?: string | null } })?.hiker?.juniorStatus
      if (status && status !== 'adult' && status !== 'approved') {
        toast('Junior Hiker registration submitted — parent approval pending')
        navigate('/settings', { replace: true })
        return
      }
      toast('Registration complete')
      navigate('/', { replace: true })
    },
    onError: (e: Error) => setError(e.message),
  })

  const upload = useMutation({
    mutationFn: uploadAvatar,
    onSuccess: async () => {
      toast('Photo updated')
      await client.invalidateQueries()
    },
    onError: (e: Error) => toast(e.message, 'danger'),
  })

  if (!me || !form) return null

  const photo = avatarUrl(me.hiker, 64) ?? me.hiker.picture

  const values: RegistrationValues = {
    name: form.name,
    email: form.email,
    dateOfBirth: form.dateOfBirth,
    gender: form.gender,
    nationality: form.nationality,
    mobileNumber: form.mobileNumber,
    whatsappNumber: form.whatsappNumber,
    homeBase: form.homeBase,
    level: form.level,
    hikingYears: form.hikingYears || null,
    fitnessNotes: form.fitnessNotes,
    bio: form.bio,
    address: form.address,
    emergencyName: form.emergencyName,
    emergencyPhone: form.emergencyPhone,
    emergencyRelation: form.emergencyRelation,
    bloodType: form.bloodType,
    allergies: form.allergies,
    medications: form.medications,
    medicalNotes: form.medicalNotes,
    insuranceProvider: form.insuranceProvider,
    insurancePolicy: form.insurancePolicy,
    whatsappOptIn: form.whatsappOptIn,
    ...form.customFields,
  }

  const enabledByKey = new Map(formConfig.fields.filter((f) => f.enabled).map((f) => [f.key, f] as const))

  const isEmptyValue = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.length === 0)

  const missingFromConfig = formConfig.fields
    .filter((f) => f.enabled && f.required && f.key !== 'profilePhoto' && f.key !== 'gear' && f.key !== 'whatsappOptIn')
    .filter((f) => {
      // Safety-critical fields follow the published form, but never block an
      // already-registered member who is only editing. The server is the final check.
      if (me.hiker.registrationComplete && (f.key === 'emergencyName' || f.key === 'emergencyPhone' || f.key === 'medicalNotes' || f.key === 'gender')) return false
      if (f.key === 'gender') return !(form.gender === 'male' || form.gender === 'female')
      if (f.key === 'mobileNumber') return !required(form.mobileNumber)
      return isEmptyValue(values[f.key])
    })
    .map((f) => f.label.toLowerCase())

  const isJunior = isUnder18(form.dateOfBirth)
  // The typed date of birth decides while the form is open: a saved 'adult'
  // must not show over a young date, and a saved junior status must not show
  // once the date is 18 or over. The server recomputes the same way on save.
  const savedStatus = me.hiker.juniorStatus as JuniorStatus | null | undefined
  const juniorStatus: JuniorStatus = isJunior
    ? savedStatus && savedStatus !== 'adult'
      ? savedStatus
      : 'pending_parent_approval'
    : 'adult'
  if (isJunior && !me.hiker.registrationComplete) {
    if (!required(form.guardianName)) missingFromConfig.push('parent/guardian full name')
    if (!required(form.guardianRelationship)) missingFromConfig.push('parent/guardian relationship')
    if (!required(form.guardianEmail)) missingFromConfig.push('parent/guardian email')
    if (!required(form.guardianMobile)) missingFromConfig.push('parent/guardian mobile number')
  }

  const missing = [...missingFromConfig]
  if (me.capabilities.files && enabledByKey.has('profilePhoto') && !photo && !missing.includes('profile photo')) missing.push('profile photo')
  const canSubmit = missing.length === 0 && acceptedWaiver

  const setValue = (key: string, value: RegistrationValues[string]) => {
    if (key.startsWith('custom_')) {
      setForm({ ...form, customFields: { ...form.customFields, [key]: value ?? null } })
      return
    }
    switch (key) {
      case 'name': setForm({ ...form, name: String(value ?? '') }); break
      case 'email': setForm({ ...form, email: String(value ?? '') }); break
      case 'dateOfBirth': setForm({ ...form, dateOfBirth: String(value ?? '') }); break
      case 'gender': setForm({ ...form, gender: String(value ?? '') }); break
      case 'nationality': setForm({ ...form, nationality: String(value ?? '') }); break
      case 'mobileNumber': setForm({ ...form, mobileNumber: String(value ?? ''), phone: String(value ?? '') }); break
      case 'whatsappNumber': setForm({ ...form, whatsappNumber: String(value ?? '') }); break
      case 'homeBase': setForm({ ...form, homeBase: String(value ?? '') }); break
      case 'level': setForm({ ...form, level: (value as HikerLevel) || form.level }); break
      case 'hikingYears': setForm({ ...form, hikingYears: value == null ? '' : String(value) }); break // holds the range label
      case 'fitnessNotes': setForm({ ...form, fitnessNotes: String(value ?? '') }); break
      case 'bio': setForm({ ...form, bio: String(value ?? '') }); break
      case 'address': setForm({ ...form, address: String(value ?? '') }); break
      case 'emergencyName': setForm({ ...form, emergencyName: String(value ?? '') }); break
      case 'emergencyPhone': setForm({ ...form, emergencyPhone: String(value ?? '') }); break
      case 'emergencyRelation': setForm({ ...form, emergencyRelation: String(value ?? '') }); break
      case 'bloodType': setForm({ ...form, bloodType: String(value ?? '') }); break
      case 'allergies': setForm({ ...form, allergies: String(value ?? '') }); break
      case 'medications': setForm({ ...form, medications: String(value ?? '') }); break
      case 'medicalNotes': setForm({ ...form, medicalNotes: String(value ?? '') }); break
      case 'insuranceProvider': setForm({ ...form, insuranceProvider: String(value ?? '') }); break
      case 'insurancePolicy': setForm({ ...form, insurancePolicy: String(value ?? '') }); break
      case 'whatsappOptIn': setForm({ ...form, whatsappOptIn: value === true }); break
      default: break
    }
  }

  const renderCore = (field: RegistrationField) => {
    if (field.key === 'profilePhoto') {
      return (
        <section className="rounded-tile border border-line bg-surface-2/50 p-4 sm:col-span-2">
          <div className="flex flex-wrap items-center gap-4">
            <Avatar name={form.name || me.hiker.name} hue={me.hiker.hue} src={photo} size={64} />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">{field.label}{field.required ? ' *' : ''}</p>
              <p className="mt-0.5 text-[12.5px] text-muted">
                {field.help || (me.capabilities.files ? 'Add a clear photo so hike leaders can recognise you. PNG, JPEG or WebP up to 4 MB.' : 'Photo uploads are unavailable until R2 storage (FILES) is attached.')}
              </p>
              <div className="mt-2">
                <Button size="sm" disabled={!me.capabilities.files || upload.isPending} loading={upload.isPending} onClick={() => fileInput.current?.click()}>
                  <Camera /> {photo ? 'Replace photo' : 'Upload photo'}
                </Button>
                {!photo && me.capabilities.files && field.required && <p className="mt-2 text-[12px] text-danger">Profile Photo Required</p>}
                <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) { if (!validateAvatarFile(file)) { e.target.value = ''; return } upload.mutate(file) } e.target.value = '' }} />
              </div>
            </div>
          </div>
        </section>
      )
    }
    if (field.key === 'gear') {
      return (
        <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
          {GEAR_ITEMS.map((item) => (
            <GearOption key={item.key} gear={item.key} checked={form.gear.includes(item.key)} onToggle={() => setForm({ ...form, gear: form.gear.includes(item.key) ? form.gear.filter((key) => key !== item.key) : [...form.gear, item.key] })} />
          ))}
        </div>
      )
    }
    if (!field.core && (field.type === 'file' || field.type === 'photo')) {
      const stored = typeof values[field.key] === 'string' ? String(values[field.key]) : ''
      return (
        <Field label={`${field.label}${field.required ? ' *' : ''}`} hint={field.help || `Allowed files up to ${field.maxSizeMb} MB.`}>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!me.capabilities.files || uploadingField !== null}
              loading={uploadingField === field.key}
              onClick={() => {
                const input = document.createElement('input')
                input.type = 'file'
                input.accept = field.accept || (field.type === 'photo' ? 'image/png,image/jpeg,image/webp,image/gif' : '')
                input.onchange = async () => {
                  const file = input.files?.[0]
                  if (!file) return
                  setUploadingField(field.key)
                  try {
                    const key = await uploadRegistrationFile(field.key, file)
                    setValue(field.key, key)
                    toast('File uploaded')
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Upload failed.', 'danger')
                  } finally {
                    setUploadingField(null)
                  }
                }
                input.click()
              }}
            >
              <Camera /> {stored ? 'Replace file' : 'Upload file'}
            </Button>
            {stored && <span className="text-[12px] text-muted">File saved on your record.</span>}
            {!me.capabilities.files && <span className="text-[12px] text-muted">Uploads are unavailable on this site right now.</span>}
          </div>
        </Field>
      )
    }
    if (field.key === 'emergencyRelation' && form.emergencyRelation === 'Other') {
      return (
        <Field label="Relationship to your emergency contact *" hint="You picked Other above.">
          <Input value={form.emergencyRelationOther} maxLength={60} required placeholder="Neighbour, teacher…" onChange={(e) => setForm({ ...form, emergencyRelationOther: e.target.value })} />
        </Field>
      )
    }
    return null
  }

  return (
    // The action bar below is fixed, so the form needs room to scroll clear of it
    // — without this the last field sits permanently underneath the bar on a phone.
    <div className="mx-auto max-w-[760px] px-5 pb-32 pt-6 sm:px-8 sm:pb-28 sm:pt-8">
      <div className="rounded-card border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-col items-start gap-5 border-b border-line pb-5 sm:flex-row sm:items-center sm:justify-between">
          <BrandLockup markSize={56} className="w-[200px] items-start text-left" />
          <div className="max-w-[360px]">
            <h1 className="display text-[24px] font-semibold tracking-[-0.02em]">
              {me.hiker.registrationComplete ? 'Member registration' : 'Complete your member registration'}
            </h1>
            <p className="mt-1 text-[13.5px] leading-relaxed text-muted">
              This helps the group plan hikes safely and contact the right person in an emergency. Your emergency and medical
              details are kept on your member record and are not shown on the public hikers list.
            </p>
          </div>
        </div>

        <form
          id="register-form"
          className="mt-6 space-y-6 pb-28"
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            if (canSubmit) save.mutate(form)
          }}
        >
          <DynamicRegistrationFields fields={formConfig.fields} values={values} onChange={setValue} renderCore={renderCore} />
          {isJunior && (
            <section className="mt-3 space-y-4 rounded-tile border border-warning bg-warning-soft/60 p-4">
              <div>
                <p className="text-[13.5px] font-semibold">Junior Hiker registration</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{JUNIOR_REGISTER_MESSAGE}</p>
                <p className="mt-2 text-[12.5px] leading-relaxed">
                  You will be shown as <span className="font-semibold">{displayNameWithJr(form.name.trim() || me.hiker.name || 'your name', form.dateOfBirth) || 'your name'}</span> Age: {ageYearsAt(form.dateOfBirth) ?? 'under 18'}.
                  Status: <span className="font-semibold">{JUNIOR_STATUS_LABELS[juniorStatus] ?? juniorStatus}</span>
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-muted">
                  Your parent or legal guardian must independently review and sign the consent form from the email we send them.
                  Nothing is approved until they sign it. Opening the email link alone is not consent, and you cannot approve your own registration.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Parent/legal guardian full name *">
                  <Input value={form.guardianName} maxLength={120} placeholder="Full legal name" onChange={(e) => setForm({ ...form, guardianName: e.target.value })} />
                </Field>
                <Field label="Relationship to you *">
                  <Input value={form.guardianRelationship} maxLength={60} placeholder="Mother, father, legal guardian…" onChange={(e) => setForm({ ...form, guardianRelationship: e.target.value })} />
                </Field>
                <Field label="Parent/guardian email *">
                  <Input type="email" value={form.guardianEmail} placeholder="parent@example.com" onChange={(e) => setForm({ ...form, guardianEmail: e.target.value })} />
                </Field>
                <Field label="Parent/guardian mobile *" hint="Choose a country code, then enter the number without spaces.">
                  <InternationalPhoneInput
                    required
                    value={form.guardianMobile}
                    onChange={(value) => setForm({ ...form, guardianMobile: value })}
                  />
                </Field>
              </div>
              <p className="text-[12px] leading-relaxed text-muted">
                We send the approval link to the email above. If that email is also a registered member, we link your profiles so your
                parent can sign in and manage or withdraw consent in Settings.
              </p>
              <Field label="Parent email (registered member, optional link)">
                <Input type="email" value={form.parentEmail} placeholder="parent@example.com" onChange={(e) => setForm({ ...form, parentEmail: e.target.value, parentSub: null })} />
              </Field>
            </section>
          )}
          <section className="rounded-tile border border-line bg-surface-2/40 p-4">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <h2 className="text-[14px] font-semibold">{DISCLAIMER_TITLE}</h2>
              <span className="metric inline-flex h-6 items-center rounded-full border border-line bg-surface px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">
                Version {DISCLAIMER_VERSION}
              </span>
            </div>
            <p className="mt-2 rounded-tile border-l-2 border-warning bg-warning-soft px-3 py-2 text-[12px] leading-relaxed text-fg">
              {DISCLAIMER_REVIEW_NOTE}
            </p>
            <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
              Please read the undertaking below — {DISCLAIMER_SECTIONS.length} clauses. You must accept it to complete your registration.
            </p>
            <div className="relative mt-3">
              <div className="scrollbar-thin max-h-[420px] overflow-y-auto rounded-tile border border-line bg-surface p-4 sm:max-h-[520px] lg:max-h-[620px]">
                <UndertakingSections compact />
              </div>
              <div className="pointer-events-none absolute inset-x-px bottom-px h-10 rounded-b-tile bg-gradient-to-t from-surface to-transparent" aria-hidden />
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => setWaiverOpen(true)} className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent hover:underline">
                <Maximize2 className="size-3.5" aria-hidden /> Read the full undertaking in a larger window
              </button>
              <span className="text-[11.5px] text-faint">Version {DISCLAIMER_VERSION}</span>
            </div>
            <label className="mt-3 flex items-start gap-2.5 text-[12.5px]">
              <input type="checkbox" className="mt-1 size-4 shrink-0 accent-pine" checked={acceptedWaiver} onChange={(e) => setAcceptedWaiver(e.target.checked)} />
              <span>I have read, understood and freely agree to the Participant Undertaking, Assumption of Risk &amp; Liability Disclaimer above. I confirm that I am voluntarily participating and that I am at least 18 years old (or, if under 18, that my parent or legal guardian has accepted this undertaking on my behalf and will accompany me).</span>
            </label>
          </section>

          {error && <p className="text-[13px] text-danger">{error}</p>}
        </form>

        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 shadow-pop backdrop-blur">
          <div className="mx-auto flex max-w-[760px] flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-8">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[12px] text-faint">
                <CheckCircle2 className="size-3.5" /> Signed in as {me.user.email ?? me.user.name ?? 'member'}
              </p>
              <p className="mt-1 text-[12px] text-muted">
                {missing.length > 0 ? `Still needed: ${missing.join(', ')}.` : 'All required details are filled in.'}
              </p>
            </div>
            <Button
              form="register-form"
              variant="primary"
              type="submit"
              loading={save.isPending}
              disabled={!canSubmit}
            >
              {me.hiker.registrationComplete ? 'Save registration' : 'Complete registration'}
            </Button>
          </div>
        </div>

        {/* Full-text reader: roomy line length, real type size, its own scroll. */}
        <Dialog
          open={waiverOpen}
          onClose={() => setWaiverOpen(false)}
          title={DISCLAIMER_TITLE}
          description={`Version ${DISCLAIMER_VERSION} · ${DISCLAIMER_SECTIONS.length} clauses`}
          width={760}
          footer={
            <>
              <span className="mr-auto hidden text-[11.5px] text-faint sm:block">Awaiting review by a UAE-qualified lawyer.</span>
              <Button variant="primary" onClick={() => setWaiverOpen(false)} className="w-full sm:w-auto">
                <span className="sm:hidden">Done reading</span>
                <span className="hidden sm:inline">Close and return to registration</span>
              </Button>
            </>
          }
        >
          <p className="rounded-tile border-l-2 border-warning bg-warning-soft px-3 py-2 text-[12.5px] leading-relaxed text-fg">
            {DISCLAIMER_REVIEW_NOTE}
          </p>
          <div className="mx-auto mt-4 max-w-[68ch]">
            <UndertakingSections />
          </div>
        </Dialog>
      </div>
    </div>
  )
}
