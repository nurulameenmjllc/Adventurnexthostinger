import type { ReactNode } from 'react'

import { FIELD_TYPE_LABELS, groupFields, isOptionType, type RegistrationField } from '../../shared/registration-form'
import { LEVELS } from '../../shared/types'
import { formatHikerName, formatHikerNameLive } from '../../shared/hiker-name'
import { HIKING_YEAR_LABELS, hikingYearsLabelForStored } from '../../shared/hiking-years'
import { RELATIONSHIPS } from '../lib/profile-options'
import { CountrySelect } from './country-select'
import { DateInput } from './date-field'
import { Field, Input, Select, Textarea } from './ui'
import { InternationalPhoneInput } from './phone-input'

export type RegistrationValue = string | number | boolean | string[] | null | undefined
export type RegistrationValues = Record<string, RegistrationValue>

type Props = {
  fields: RegistrationField[]
  values: RegistrationValues
  onChange?: (key: string, value: RegistrationValue) => void
  /** Special renderers for core fields that need app logic (photo, gear). */
  renderCore?: (field: RegistrationField) => ReactNode | null
  disabled?: boolean
  /** Show empty controls for the admin preview. */
  preview?: boolean
}

function asString(value: RegistrationValue): string {
  return value === null || value === undefined ? '' : String(value)
}

function asArray(value: RegistrationValue): string[] {
  return Array.isArray(value) ? value : []
}

function isChecked(value: RegistrationValue): boolean {
  return value === true || value === 'true' || value === 'Yes' || value === 'yes'
}

function optionsFor(field: RegistrationField, fallback: readonly string[] = []): string[] {
  const opts = field.options.length ? field.options : [...fallback]
  const seen = new Set<string>()
  const out: string[] = []
  for (const o of opts) {
    const key = o.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(o)
  }
  return out
}

export function fieldLabel(field: RegistrationField): string {
  return field.required ? `${field.label} *` : field.label
}

export function RegistrationFieldControl({ field, value, onChange, disabled, preview, renderCore }: {
  field: RegistrationField
  value: RegistrationValue
  onChange?: (key: string, value: RegistrationValue) => void
  disabled?: boolean
  preview?: boolean
  renderCore?: (field: RegistrationField) => ReactNode | null
}) {
  const set = (v: RegistrationValue) => onChange?.(field.key, v)
  const ro = disabled || preview || !onChange

  if (renderCore) {
    const custom = renderCore(field)
    if (custom !== null && custom !== undefined) return <>{custom}</>
  }

  // The hiker's full name only: the first letter of every part is put in
  // upper case as the member types, and the ends are trimmed on leave.
  if (field.key === 'name') {
    return (
      <Field label={fieldLabel(field)} hint={field.help || undefined}>
        <Input
          disabled={ro}
          required={field.required}
          value={asString(value)}
          placeholder={field.placeholder || undefined}
          maxLength={80}
          onChange={(e) => set(formatHikerNameLive(e.target.value))}
          onBlur={(e) => set(formatHikerName(e.target.value))}
        />
      </Field>
    )
  }

  if (field.key === 'nationality') {
    return (
      <Field label={fieldLabel(field)} hint={field.help || undefined}>
        <CountrySelect value={asString(value)} required={field.required} disabled={ro} onChange={(v) => set(v)} />
      </Field>
    )
  }

  if (field.key === 'homeBase') {
    const opts = optionsFor(field, ['Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah'])
    const current = asString(value)
    const merged = current && !opts.includes(current) ? [current, ...opts] : opts
    return (
      <Field label={fieldLabel(field)} hint={field.help || undefined}>
        <Select required={field.required} disabled={ro} value={current} onChange={(e) => set(e.target.value)}>
          <option value="">Select your emirate</option>
          {merged.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </Select>
      </Field>
    )
  }

  if (field.key === 'bloodType') {
    const opts = optionsFor(field, ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown'])
    const current = asString(value)
    const merged = current && !opts.includes(current) ? [current, ...opts] : opts
    return (
      <Field label={fieldLabel(field)} hint={field.help || undefined}>
        <Select disabled={ro} value={current} onChange={(e) => set(e.target.value)}>
          <option value="">Select Blood Group</option>
          {merged.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </Select>
      </Field>
    )
  }

  // Years given as a plain number on an old record shows as its range. The
  // control holds the range label; the page stores its representative number.
  if (field.key === 'hikingYears') {
    const current = asString(value)
    const selected = hikingYearsLabelForStored(current) ?? current
    // Unchanged plain number: the page re-sends the stored number (see
    // storedNumberForPickedRange); only a new pick replaces it.
    return (
      <Field label={fieldLabel(field)} hint={field.help || undefined}>
        <Select required={field.required} disabled={ro} value={selected} onChange={(e) => set(e.target.value)}>
          <option value="">Select years of experience</option>
          {HIKING_YEAR_LABELS.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </Select>
      </Field>
    )
  }

  if (field.key === 'level') {
    const opts = LEVELS.map((l) => l.key)
    const labels = new Map(LEVELS.map((l) => [l.key, l.label] as const))
    return (
      <Field label={fieldLabel(field)} hint={field.help || undefined}>
        <Select required={field.required} disabled={ro} value={asString(value) || 'curious'} onChange={(e) => set(e.target.value)}>
          {opts.map((o) => (
            <option key={o} value={o}>{labels.get(o)}</option>
          ))}
        </Select>
      </Field>
    )
  }

  if (field.key === 'emergencyRelation') {
    const opts = optionsFor(field, RELATIONSHIPS)
    const current = asString(value)
    const merged = current && !opts.includes(current) ? [current, ...opts] : opts
    return (
      <Field label={fieldLabel(field)} hint={field.help || undefined}>
        <Select disabled={ro} value={current} onChange={(e) => set(e.target.value)}>
          <option value="">Select Relationship</option>
          {merged.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </Select>
      </Field>
    )
  }

  if (field.key === 'gender') {
    const opts = optionsFor(field, ['Female', 'Male'])
    return (
      <Field label={fieldLabel(field)} hint={field.help || undefined}>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={field.label}>
          {opts.map((o) => {
            const lower = o.toLowerCase()
            const active = asString(value).toLowerCase() === lower
            return (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={ro}
                onClick={() => set(lower)}
                className={`inline-flex h-9 items-center rounded-control border px-3 text-[13px] font-medium transition-colors ${active ? 'border-pine bg-pine text-white' : 'border-line-strong bg-surface text-muted'}`}
              >
                {o}
              </button>
            )
          })}
        </div>
      </Field>
    )
  }

  switch (field.type) {
    case 'long_text':
      return (
        <Field label={fieldLabel(field)} hint={field.help || undefined}>
          <Textarea rows={3} disabled={ro} required={field.required} value={asString(value)} placeholder={field.placeholder || undefined} maxLength={2000} onChange={(e) => set(e.target.value)} />
        </Field>
      )
    case 'number':
      return (
        <Field label={fieldLabel(field)} hint={field.help || undefined}>
          <Input
            type="number"
            disabled={ro}
            required={field.required}
            min={field.min ?? undefined}
            max={field.max ?? undefined}
            step={1}
            inputMode="numeric"
            value={asString(value)}
            placeholder={field.placeholder || undefined}
            onChange={(e) => set(e.target.value === '' ? null : Number(e.target.value))}
          />
        </Field>
      )
    case 'date':
      return (
        <Field label={fieldLabel(field)} hint={field.help ? `${field.help} Date format: DD/MM/YYYY (Day/Month/Year).` : 'Date format: DD/MM/YYYY (Day/Month/Year).'}>
          <DateInput disabled={ro} required={field.required} value={asString(value)} onChange={(next) => set(next)} />
        </Field>
      )
    case 'email':
      return (
        <Field label={fieldLabel(field)} hint={field.help || undefined}>
          <Input type="email" disabled={ro} required={field.required} value={asString(value)} placeholder={field.placeholder || 'name@example.com'} maxLength={160} onChange={(e) => set(e.target.value)} />
        </Field>
      )
    case 'phone_international':
    case 'whatsapp_international': {
      // Same selector for every mobile number field: flag + calling code + number.
      const phoneHint = 'Choose a country code, then enter the number without spaces.'
      const hint = field.help?.includes('country code') ? field.help : [field.help, phoneHint].filter(Boolean).join(' ')
      return (
        <Field label={fieldLabel(field)} hint={hint}>
          <InternationalPhoneInput
            disabled={ro}
            required={field.required}
            value={asString(value)}
            onChange={(value) => set(value)}
          />
        </Field>
      )
    }
    case 'select': {
      const opts = optionsFor(field)
      const current = asString(value)
      const merged = current && opts.length && !opts.includes(current) ? [current, ...opts] : opts
      return (
        <Field label={fieldLabel(field)} hint={field.help || undefined}>
          <Select disabled={ro} required={field.required} value={current} onChange={(e) => set(e.target.value)}>
            <option value="">Select…</option>
            {merged.map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </Select>
        </Field>
      )
    }
    case 'radio': {
      const opts = optionsFor(field)
      return (
        <div className="space-y-1">
          <span className="text-[13px] font-medium text-fg">{fieldLabel(field)}</span>
          {field.help && <span className="text-[12px] text-muted">{field.help}</span>}
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={field.label}>
            {opts.map((o) => {
              const active = asString(value) === o
              return (
                <button
                  key={o}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={ro}
                  onClick={() => set(o)}
                  className={`inline-flex h-9 items-center rounded-control border px-3 text-[13px] font-medium transition-colors ${active ? 'border-pine bg-pine text-white' : 'border-line-strong bg-surface text-muted'}`}
                >
                  {o}
                </button>
              )
            })}
          </div>
        </div>
      )
    }
    case 'multi_select': {
      const opts = optionsFor(field)
      const current = asArray(value)
      return (
        <div className="space-y-1">
          <span className="text-[13px] font-medium text-fg">{fieldLabel(field)}</span>
          {field.help && <span className="text-[12px] text-muted">{field.help}</span>}
          <div className="flex flex-wrap gap-2">
            {opts.map((o) => {
              const active = current.includes(o)
              return (
                <label key={o} className={`inline-flex items-center gap-1.5 rounded-control border px-2.5 py-1.5 text-[12.5px] ${active ? 'border-pine bg-pine/[0.06]' : 'border-line'}`}>
                  <input
                    type="checkbox"
                    disabled={ro}
                    checked={active}
                    onChange={(e) => set(e.target.checked ? [...current, o] : current.filter((x) => x !== o))}
                  />
                  {o}
                </label>
              )
            })}
          </div>
        </div>
      )
    }
    case 'checkbox':
      return (
        <label className="flex items-start gap-2.5 text-[13px]">
          <input type="checkbox" disabled={ro} checked={isChecked(value)} onChange={(e) => set(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-pine" />
          <span>
            <span className="block font-medium">{fieldLabel(field)}</span>
            {field.help && <span className="mt-0.5 block text-[12.5px] leading-relaxed text-muted">{field.help}</span>}
          </span>
        </label>
      )
    case 'yes_no': {
      const opts = field.options.length ? field.options : ['Yes', 'No']
      return (
        <div className="space-y-1">
          <span className="text-[13px] font-medium text-fg">{fieldLabel(field)}</span>
          {field.help && <span className="text-[12px] text-muted">{field.help}</span>}
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={field.label}>
            {opts.map((o) => {
              const active = asString(value) === o
              return (
                <button
                  key={o}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={ro}
                  onClick={() => set(o)}
                  className={`inline-flex h-9 items-center rounded-control border px-3 text-[13px] font-medium transition-colors ${active ? 'border-pine bg-pine text-white' : 'border-line-strong bg-surface text-muted'}`}
                >
                  {o}
                </button>
              )
            })}
          </div>
        </div>
      )
    }
    case 'file':
    case 'photo':
      return (
        <Field label={fieldLabel(field)} hint={field.help || `PDF, DOC, JPG or PNG up to ${field.maxSizeMb} MB.`}>
          <div className="rounded-tile border border-dashed border-line bg-surface-2/40 px-4 py-5 text-center text-[12.5px] text-muted">
            {preview ? `Upload: ${field.label}` : 'Use the upload control on this form.'}
          </div>
        </Field>
      )
    default:
      return (
        <Field label={fieldLabel(field)} hint={field.help || undefined}>
          <Input disabled={ro} required={field.required} value={asString(value)} placeholder={field.placeholder || undefined} maxLength={400} onChange={(e) => set(e.target.value)} />
        </Field>
      )
  }
}

export function DynamicRegistrationFields({ fields, values, onChange, renderCore, disabled, preview }: Props) {
  const enabled = fields.filter((field) => field.enabled)
  const groups = groupFields(enabled)
  return (
    <>
      {groups.map((group) => (
        <section key={group.section} className="mt-6 first:mt-0">
          <h2 className="text-[14px] font-semibold">{group.section}</h2>
          <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {group.fields.map((field) => {
              const wide =
                field.key === 'profilePhoto' ||
                field.type === 'long_text' ||
                field.type === 'phone_international' ||
                field.type === 'whatsapp_international' ||
                field.type === 'file' ||
                field.type === 'photo' ||
                field.type === 'multi_select'
              return (
                <div key={field.id} className={wide ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
                  <RegistrationFieldControl field={field} value={values[field.key]} onChange={onChange} disabled={disabled} preview={preview} renderCore={renderCore} />
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}

export function fieldTypeLabel(field: RegistrationField): string {
  return FIELD_TYPE_LABELS[field.type]
}

export function needsOptions(field: RegistrationField): boolean {
  return isOptionType(field.type)
}
