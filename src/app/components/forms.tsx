import { ImagePlus, MessageCircle } from 'lucide-react'
import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type FormEvent } from 'react'

import { api, removeTrailPhoto, uploadTrailPhoto, uploadTripPoster, useApiMutation, useDeleteTrip, useHikers, useMe, useTrails } from '../lib/api'
import { cx } from '../lib/cx'
import { deviceTimeZone, toZonedDateTimeInput, zoneLabel, zonedDateTimeInput } from '../lib/format'
import {
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  FOUR_BY_FOUR_OPTIONS,
  MONTHS,
  PACES,
  RECURRENCES,
  TRAIL_MARKINGS,
  TRAIL_TERRAIN_GROUPS,
  TRAIL_TYPES,
  UAE_EMIRATES,
  TRIP_CATEGORIES,
  type Difficulty,
  type FourByFour,
  type Pace,
  type Trail,
  type TrailMarking,
  type TrailType,
  type Trip,
  type TripCategory,
  type TripRecurrence,
  type Under18Policy,
} from '../../shared/types'
import { canonicalCountry } from '../../shared/community'
import { GEAR_ITEMS, type GearKey } from '../../shared/gear'
import { GearOption } from './gear'
import { CountrySelect } from './country-select'
import { DateInput } from './date-field'
import { ScheduleDateTimeInput } from './schedule-datetime'
import { TrailPicker, NEW_TRAIL } from './trail-picker'
import { WhatsAppGroupPreview } from './whatsapp-group'
import { isWhatsAppInviteUrl, type WhatsAppGroupInfo } from '../../shared/whatsapp'
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea, useFieldId, useToast } from './ui'

// Each form works for create and edit: pass `initial` to edit.

function FieldInput(props: ComponentPropsWithoutRef<typeof Input>) {
  const id = useFieldId()
  return <Input id={id} {...props} />
}
function FieldSelect(props: ComponentPropsWithoutRef<typeof Select>) {
  const id = useFieldId()
  return <Select id={id} {...props} />
}
function FieldTextarea(props: ComponentPropsWithoutRef<typeof Textarea>) {
  const id = useFieldId()
  return <Textarea id={id} {...props} />
}

const num = (value: string) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** Select value that swaps the region drop-down for a free-text field. */
const NEW_REGION = '__new_region__'

/**
 * Region picker shared by the trail and trip forms: every region already in the
 * library is a drop-down option, and "+ Add a new region…" reveals a text field
 * for a place nobody has added yet. A region that is not in the library yet
 * (an older trail, or one just typed) stays in the text field, so editing it
 * never loses the value.
 */
function RegionField({
  value,
  onChange,
  regions,
  required = true,
  error,
  name,
}: {
  value: string
  onChange: (value: string) => void
  regions: string[]
  required?: boolean
  /** Message shown under the field; set by the form that validates it. */
  error?: string
  /** Field name, so the form can focus the field that failed. */
  name?: string
}) {
  const options = [...new Set(regions.map((region) => region.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const typed = value.trim()
  const creating = !options.includes(typed)
  return (
    <Field label="Region" hint={creating ? 'A new region — it is offered in the list next time.' : undefined} error={error}>
      <FieldSelect
        required={required}
        value={creating ? NEW_REGION : typed}
        onChange={(e) => onChange(e.target.value === NEW_REGION ? '' : e.target.value)}
      >
        <option value="">{options.length ? 'Choose a region…' : 'No regions yet'}</option>
        {options.map((region) => (
          <option key={region} value={region}>
            {region}
          </option>
        ))}
        <option value={NEW_REGION}>+ Add a new region…</option>
      </FieldSelect>
      {creating && (
        <Input
          required={required}
          name={name}
          maxLength={100}
          aria-label="New region"
          className="mt-2"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Ras Al Khaimah, UAE"
        />
      )}
    </Field>
  )
}

/**
 * Country picker: the same list members pick from when they register, with the
 * community's home country first. A trail saved with a country that is not in
 * the list (an import, or a name typed before this was a drop-down) keeps its
 * value as an option so editing never silently changes or drops it.
 */
function CountryField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="Country">
      <CountrySelect value={value} onChange={onChange} />
    </Field>
  )
}

function TerrainField({
  value,
  onChange,
  other,
  onOtherChange,
}: {
  value: string[]
  onChange: (value: string[]) => void
  other: string
  onOtherChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    function handleClick(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])
  function toggle(option: string) {
    onChange(value.includes(option) ? value.filter((item) => item !== option) : [...value, option])
  }
  return (
    <div className="space-y-1">
      <span className="text-[13px] font-medium text-fg">Terrain</span>
      <span className="text-[12px] text-muted">Select all terrain types found on this trail.</span>
      <div ref={ref} className="relative">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="flex w-full items-center justify-between rounded-control border border-line bg-surface px-3 py-2 text-left text-[13px] text-fg"
        >
          <span>{value.length ? `${value.length} selected` : 'Select terrain…'}</span>
          <span className="text-muted">{open ? '▲' : '▼'}</span>
        </button>
        {open && (
          <div className="absolute z-50 mt-1 max-h-72 w-full overflow-auto rounded-card border border-line bg-surface p-2 shadow-lg">
            {TRAIL_TERRAIN_GROUPS.map((group) => (
              <div key={group.label} className="mb-2">
                <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-faint">{group.label}</div>
                {group.options.map((option) => (
                  <label key={option} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[12.5px] hover:bg-surface-2">
                    <input type="checkbox" checked={value.includes(option)} onChange={() => toggle(option)} />
                    {option}
                  </label>
                ))}
              </div>
            ))}
            <div className="border-t border-line pt-2">
              <button type="button" onClick={() => onChange([])} className="text-[12px] font-medium text-danger hover:underline">
                Clear all
              </button>
            </div>
          </div>
        )}
      </div>
      {value.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {value.map((tag) => (
            <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] text-fg">
              {tag}
              <button type="button" onClick={() => onChange(value.filter((item) => item !== tag))} aria-label={`Remove ${tag}`} className="text-muted hover:text-danger">
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {value.includes('Other') && (
        <Input className="mt-2" value={other} onChange={(e) => onOtherChange(e.target.value)} placeholder="Describe the terrain" maxLength={80} />
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- trails --- */

type TrailFormState = {
  name: string
  region: string
  country: string
  distanceKm: string
  elevationM: string
  elevationLossM: string
  hours: string
  difficulty: Difficulty
  trailType: TrailType | ''
  trailMarking: TrailMarking | ''
  emirate: string
  fourByFour: FourByFour | ''
  familyFriendly: boolean
  terrainTypes: string[]
  terrainOther: string
  bestSeasonFromMonth: number | ''
  bestSeasonToMonth: number | ''
  summary: string
  description: string
  wikilocUrl: string
  parkingUrl: string
  parkingName: string
  parkingAddress: string
  parkingLat: string
  parkingLng: string
  parkingPlaceId: string
}

function blankTrail(initial?: Trail): TrailFormState {
  return {
    name: initial?.name ?? '',
    region: initial?.region ?? '',
    // A country the list has renamed (the old 'Congo') opens at the entry it
    // stood for, like the stored distance, so saving does not change it.
    country: canonicalCountry(initial?.country ?? ''),
    // The server keeps distance at two decimals and metres whole, so the field
    // opens at the value that will be stored — 9.11 stays 9.11 — instead of at
    // float noise an import left behind, which would silently change on save.
    distanceKm: initial ? String(Math.round(initial.distanceKm * 100) / 100) : '',
    elevationM: initial ? String(Math.round(initial.elevationM)) : '',
    elevationLossM: initial ? String(Math.round(initial.elevationLossM)) : '',
    hours: initial ? String(Math.round((initial.durationMin / 60) * 10) / 10) : '',
    difficulty: initial?.difficulty ?? 'moderate',
    trailType: initial?.trailType ?? '',
    trailMarking: initial?.trailMarking ?? '',
    emirate: initial?.emirate ?? '',
    fourByFour: initial?.fourByFour ?? '',
    familyFriendly: initial?.familyFriendly ?? false,
    terrainTypes: initial?.terrainTypes ?? (initial?.terrain ? [initial.terrain] : []),
    terrainOther: (initial?.terrainTypes ?? []).find((t) => t.toLowerCase().startsWith('other'))?.replace(/^other:?\s*/i, '') ?? '',
    bestSeasonFromMonth: initial?.bestSeasonFromMonth ?? '',
    bestSeasonToMonth: initial?.bestSeasonToMonth ?? '',
    summary: initial?.summary ?? '',
    description: initial?.description ?? '',
    wikilocUrl: initial?.wikilocUrl ?? '',
    parkingUrl: initial?.parkingUrl ?? '',
    parkingName: initial?.parkingName ?? '',
    parkingAddress: initial?.parkingAddress ?? '',
    parkingLat: initial?.parkingLat != null ? String(initial.parkingLat) : '',
    parkingLng: initial?.parkingLng != null ? String(initial.parkingLng) : '',
    parkingPlaceId: initial?.parkingPlaceId ?? '',
  }
}

type TrailErrors = Partial<Record<'name' | 'distanceKm' | 'elevationM' | 'elevationLossM' | 'hours' | 'parkingUrl', string>>

/**
 * Mirrors the server's checks so a bad edit is explained under the field. The
 * browser's own validation is off: its tooltip never appears on this dialog's
 * submit button, which sits in the footer outside the form.
 */
function validateTrail(state: TrailFormState): TrailErrors {
  const errors: TrailErrors = {}
  if (!state.name.trim()) errors.name = 'A trail name is required.'
  if (!(num(state.distanceKm) > 0)) errors.distanceKm = 'Distance should be greater than zero.'
  if (state.elevationM.trim() && num(state.elevationM) < 0) errors.elevationM = 'Elevation cannot be negative.'
  if (state.elevationLossM.trim() && num(state.elevationLossM) < 0) errors.elevationLossM = 'Elevation loss cannot be negative.'
  if (state.hours.trim() && num(state.hours) < 0) errors.hours = 'Time cannot be negative.'
  if (state.parkingUrl.trim() && !/^https?:\/\//i.test(state.parkingUrl.trim())) {
    errors.parkingUrl = 'Paste a parking link starting with http:// or https://.'
  }
  return errors
}

export function TrailForm({
  open,
  onClose,
  initial,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  initial?: Trail
  onSaved?: (trail: Trail) => void
}) {
  const toast = useToast()
  // The region list comes from the library, so the same drop-down works here and
  // in the trip form.
  const { data: library } = useTrails({ sort: 'name' })
  const [form, setForm] = useState(blankTrail(initial))
  const [errors, setErrors] = useState<TrailErrors>({})
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [removePhoto, setRemovePhoto] = useState(false)
  useEffect(() => {
    if (open) {
      setForm(blankTrail(initial))
      setErrors({})
      setPhotoFile(null)
      setRemovePhoto(false)
    }
  }, [open, initial])
  // Once something is flagged, keep the messages in step with the fields as
  // they are fixed, rather than waiting for another submit.
  useEffect(() => {
    if (Object.keys(errors).length) setErrors(validateTrail(form))
  }, [form])

  const save = useApiMutation(
    async (input: TrailFormState) => {
      const payload = {
        name: input.name,
        region: input.region,
        country: input.country || null,
        distanceKm: num(input.distanceKm),
        elevationM: num(input.elevationM),
        elevationLossM: num(input.elevationLossM),
        durationMin: Math.round(num(input.hours) * 60),
        difficulty: input.difficulty,
        trailType: input.trailType || null,
        trailMarking: input.trailMarking || null,
        emirate: input.emirate || null,
        fourByFour: input.fourByFour || null,
        familyFriendly: input.familyFriendly,
        terrainTypes: [
          ...input.terrainTypes.filter((t) => t !== 'Other'),
          ...(input.terrainTypes.includes('Other') && input.terrainOther.trim() ? [`Other: ${input.terrainOther.trim()}`] : input.terrainTypes.includes('Other') ? ['Other'] : []),
        ],
        terrain: null,
        bestSeason: null,
        bestSeasonFromMonth: input.bestSeasonFromMonth || null,
        bestSeasonToMonth: input.bestSeasonToMonth || null,
        summary: input.summary || null,
        description: input.description || null,
        wikilocUrl: input.wikilocUrl.trim() || null,
        parkingUrl: input.parkingUrl.trim() || null,
        parkingName: input.parkingName.trim() || null,
        parkingAddress: input.parkingAddress.trim() || null,
        parkingLat: input.parkingLat.trim() ? Number(input.parkingLat) : null,
        parkingLng: input.parkingLng.trim() ? Number(input.parkingLng) : null,
        parkingPlaceId: input.parkingPlaceId.trim() || null,
      }
      const result = initial
        ? await api<{ trail: Trail }>(`/trails/${initial.id}`, { method: 'PATCH', json: payload })
        : await api<{ trail: Trail }>('/trails', { method: 'POST', json: payload })
      // The photo needs a trail id, so a new trail's photo is sent after the
      // create. A failed upload reports the error and leaves the trail saved.
      if (photoFile) await uploadTrailPhoto(result.trail.id, photoFile)
      else if (removePhoto && result.trail.photoUrl) await removeTrailPhoto(result.trail.id)
      return result
    },
    ['trails', 'trail', 'home', 'hiker'],
    {
      onSuccess: (result) => {
        toast(initial ? 'Trail updated' : 'Trail added to the library')
        onSaved?.(result.trail)
        onClose()
      },
    },
  )

  function submit(e: FormEvent) {
    e.preventDefault()
    const found = validateTrail(form)
    setErrors(found)
    const first = Object.keys(found)[0]
    if (first) {
      // The dialog scrolls on a phone: a message under a field above the fold is
      // as invisible as the browser's tooltip, so bring the field into view.
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`#trail-form [name="${first}"]`)?.focus()
      })
      return
    }
    save.mutate(form)
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={initial ? 'Edit trail' : 'Add a trail'}
      description="The details other members will see before they commit their Saturday to it."
      width={560}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="trail-form" loading={save.isPending}>
            {initial ? 'Save trail' : 'Add trail'}
          </Button>
        </>
      }
    >
      <form id="trail-form" onSubmit={submit} noValidate className="grid gap-4">
        <Field label="Trail name" error={errors.name}>
          <FieldInput required name="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Franconia Ridge Loop" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <RegionField value={form.region} onChange={(region) => setForm({ ...form, region })} regions={library?.regions ?? []} />
          <CountryField value={form.country} onChange={(country) => setForm({ ...form, country })} />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Distance (km)" error={errors.distanceKm}>
            <FieldInput type="number" min={0} step="any" required name="distanceKm" value={form.distanceKm} onChange={(e) => setForm({ ...form, distanceKm: e.target.value })} />
          </Field>
          <Field label="Elevation gain (m)" error={errors.elevationM}>
            <FieldInput type="number" min={0} step="any" name="elevationM" value={form.elevationM} onChange={(e) => setForm({ ...form, elevationM: e.target.value })} />
          </Field>
          <Field label="Elevation loss (m)" error={errors.elevationLossM}>
            <FieldInput type="number" min={0} step="any" name="elevationLossM" value={form.elevationLossM} onChange={(e) => setForm({ ...form, elevationLossM: e.target.value })} />
          </Field>
          <Field label="Time (hours)" error={errors.hours}>
            <FieldInput type="number" min={0} step="any" name="hours" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Difficulty">
            <FieldSelect value={form.difficulty} onChange={(e) => setForm({ ...form, difficulty: e.target.value as Difficulty })}>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {DIFFICULTY_LABEL[d]}
                </option>
              ))}
            </FieldSelect>
          </Field>
          <Field label="Trail type">
            <FieldSelect value={form.trailType} onChange={(e) => setForm({ ...form, trailType: e.target.value as TrailType | '' })}>
              <option value="">Not set</option>
              {TRAIL_TYPES.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </FieldSelect>
          </Field>
          <Field label="Marking">
            <FieldSelect value={form.trailMarking} onChange={(e) => setForm({ ...form, trailMarking: e.target.value as TrailMarking | '' })}>
              <option value="">Not set</option>
              {TRAIL_MARKINGS.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </FieldSelect>
          </Field>
          <TerrainField
            value={form.terrainTypes}
            onChange={(terrainTypes) => setForm({ ...form, terrainTypes })}
            other={form.terrainOther}
            onOtherChange={(terrainOther) => setForm({ ...form, terrainOther })}
          />
          <Field label="Best season (from)">
            <FieldSelect value={form.bestSeasonFromMonth} onChange={(e) => setForm({ ...form, bestSeasonFromMonth: e.target.value ? Number(e.target.value) : '' })}>
              <option value="">Not set</option>
              {MONTHS.map((month, index) => (
                <option key={month} value={index + 1}>
                  {month}
                </option>
              ))}
            </FieldSelect>
          </Field>
          <Field label="Best season (to)">
            <FieldSelect value={form.bestSeasonToMonth} onChange={(e) => setForm({ ...form, bestSeasonToMonth: e.target.value ? Number(e.target.value) : '' })}>
              <option value="">Not set</option>
              {MONTHS.map((month, index) => (
                <option key={month} value={index + 1}>
                  {month}
                </option>
              ))}
            </FieldSelect>
          </Field>
          <Field label="State (emirate)">
            <FieldSelect value={form.emirate} onChange={(e) => setForm({ ...form, emirate: e.target.value })}>
              <option value="">Not set</option>
              {UAE_EMIRATES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </FieldSelect>
          </Field>
          <Field label="4x4 access">
            <FieldSelect value={form.fourByFour} onChange={(e) => setForm({ ...form, fourByFour: e.target.value as FourByFour | '' })}>
              <option value="">Not set</option>
              {FOUR_BY_FOUR_OPTIONS.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </FieldSelect>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-[12.5px] text-fg">
          <Checkbox name="familyFriendly" checked={form.familyFriendly} onChange={(e) => setForm({ ...form, familyFriendly: e.target.checked })} />
          Family friendly
        </label>
        <Field label="Trail photo" hint="One photo that shows hikers what this hike looks like. JPG, PNG or WebP, up to 8 MB.">
          <div className="grid gap-2">
            {initial?.photoUrl && !removePhoto && (
              <img src={initial.photoUrl} alt="" className="h-28 w-full rounded-tile object-cover" />
            )}
            <input
              key={`${open}-${initial?.id ?? 'new'}`}
              type="file"
              accept="image/*"
              name="photo"
              onChange={(e) => {
                setPhotoFile(e.target.files?.[0] ?? null)
                setRemovePhoto(false)
              }}
              className="block w-full text-[12.5px] text-muted file:mr-3 file:rounded-control file:border-0 file:bg-surface-2 file:px-3 file:py-2 file:text-[12.5px] file:font-semibold file:text-fg"
            />
            {initial?.photoUrl && (
              <button
                type="button"
                onClick={() => {
                  setPhotoFile(null)
                  setRemovePhoto(!removePhoto)
                }}
                className="justify-self-start text-[12px] font-medium text-danger hover:underline"
              >
                {removePhoto ? 'Keep the current photo' : 'Remove photo'}
              </button>
            )}
          </div>
        </Field>
        <Field label="Wikiloc trail link" hint="Optional. Paste the recorded trail and hikers get its GPS track and elevation profile on the trail page.">
          <FieldInput value={form.wikilocUrl} onChange={(e) => setForm({ ...form, wikilocUrl: e.target.value })} placeholder="https://www.wikiloc.com/hiking-trails/hatta-sign-hike-80001097734829" />
        </Field>
        <Field label="Parking location name" hint="Name of the parking area or meeting point.">
          <FieldInput value={form.parkingName} onChange={(e) => setForm({ ...form, parkingName: e.target.value })} placeholder="Wadi Shawkha parking" />
        </Field>
        <p className="text-[12px] text-muted">Search Google Maps, then paste the coordinates or link here.</p>
        <Field label="One-line summary">
          <FieldInput value={form.summary} maxLength={240} onChange={(e) => setForm({ ...form, summary: e.target.value })} placeholder="Three summits linked by an open ridge." />
        </Field>
        <Field label="Route notes" hint="What should someone know before they go?">
          <FieldTextarea value={form.description} rows={5} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        {save.error && <p className="text-[13px] text-danger">{save.error.message}</p>}
      </form>
    </Dialog>
  )
}

/* ----------------------------------------------------------------- trips --- */

export function nextWeekAt(hour = 8): number {
  const date = new Date()
  date.setDate(date.getDate() + 7)
  date.setHours(hour, 0, 0, 0)
  return date.getTime()
}

/** Today at `hour` on this device's clock. Used only as the default start of a brand-new plan. */
export function todayAt(hour = 8): number {
  const date = new Date()
  date.setHours(hour, 0, 0, 0)
  return date.getTime()
}

/** Zones offered at the top of the picker; the rest of the world follows. */
const FAVOURITE_ZONES = ['Asia/Dubai', 'Asia/Muscat', 'Asia/Riyadh', 'Asia/Karachi', 'Asia/Kolkata', 'Europe/London', 'Asia/Bangkok', 'America/New_York', 'America/Los_Angeles', 'UTC']

const ALL_ZONES: string[] = (() => {
  try {
    const zones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
    return zones
  } catch {
    return []
  }
})()

const zoneOptionLabel = (zone: string) => `${zone.replace(/_/g, ' ')} · ${zoneLabel(zone)}`

export type JuniorSupervisionChoice = '' | 'parent_mandatory' | 'alternative_supervision'

export type TripFormState = {
  trailId: string
  category: TripCategory
  title: string
  when: string
  ends: string
  timezone: string
  repeat: TripRecurrence
  repeatUntil: string
  meetingPoint: string
  whatsapp: string
  pace: Pace
  capacity: string
  /** Set to true when APPROVAL is required before hikers can join. Defaults to false for hikes. */
  approvalRequired: boolean
  /** Organiser-defined sunrise classification for the Sunrise Explorer badge. */
  isSunriseHike: boolean
  /** '' means the organiser has not said, as on plans that predate the choice. */
  under18: Under18Policy | ''
  /** Junior Hiker supervision rule paired with under18. */
  supervision: JuniorSupervisionChoice
  /** Optional age limits in years; blank means no extra limit. */
  minAge: string
  maxAge: string
  /** Gear every joiner has to confirm they carry. Empty means no requirement. */
  requiredGear: GearKey[]
  details: string
  /** The sub of the host hiker (optional; defaults to the creator). */
  hostSub: string
  /** The sub of the hike lead (optional; defaults to the creator). */
  leadSub: string
  /** Whether the hike creator/admin is personally attending. Yes / No. */
  adminAttending: 'yes' | 'no' | ''
}

/** Default series length: eight weeks after the chosen date. */
function seriesEnd(when: string, timezone: string): string {
  const start = zonedDateTimeInput(when, timezone)
  const base = new Date(start ?? nextWeekAt())
  base.setDate(base.getDate() + 7 * 8)
  const month = String(base.getMonth() + 1).padStart(2, '0')
  const day = String(base.getDate()).padStart(2, '0')
  return `${base.getFullYear()}-${month}-${day}`
}

/** The attendance answer shown when an existing hike is opened for editing. */
export function adminAttendanceForTrip(initial: Trip | undefined, duplicate = false): 'yes' | 'no' | '' {
  if (!initial || duplicate) return ''
  if (initial.myRsvpStatus === 'accepted' || initial.myRsvpStatus === 'checked_in') return 'yes'
  if (initial.myRsvpStatus === 'cancelled') return 'no'
  return ''
}

/** Admins, Master Admins and the hike's original organiser may choose their own attendance. */
export function canChooseAdminAttendance(
  isAdmin: boolean,
  initial: Trip | undefined,
  duplicate: boolean,
  userSub: string | undefined,
): boolean {
  if (isAdmin) return true
  return Boolean(initial && !duplicate && userSub && initial.organizer.sub === userSub)
}

function blankTrip(initial?: Trip, defaultTrailId?: string, defaultCategory?: TripCategory, duplicate = false): TripFormState {
  const timezone = initial?.timezone ?? deviceTimeZone()
  return {
    trailId: initial?.trailId ?? initial?.trail?.id ?? defaultTrailId ?? '',
    category: initial?.category ?? defaultCategory ?? 'hike',
    title: initial?.title ?? '',
    when: toZonedDateTimeInput(initial?.meetAt ?? todayAt(), timezone),
    ends: initial?.endsAt ? toZonedDateTimeInput(initial.endsAt, timezone) : '',
    timezone,
    repeat: 'none',
    repeatUntil: '',
    meetingPoint: initial?.meetingPoint ?? '',
    whatsapp: initial?.whatsappUrl ?? '',
    pace: initial?.pace ?? 'steady',
    capacity: initial?.capacity ? String(initial.capacity) : '',
    // Approval is opt-in: a new hike lets hikers join directly, and an existing
    // plan keeps whatever it already says.
    approvalRequired: initial?.approvalRequired ?? false,
    isSunriseHike: initial?.isSunriseHike ?? false,
    // A new plan opens on adults-only: there is no guardian consent step yet, so
    // silence must not read as a welcome. An existing plan keeps whatever it
    // already says, including nothing, so renaming a hike cannot change its
    // under-18 policy.
    under18: initial ? (initial.under18 ?? '') : 'not_allowed',
    supervision: !initial ? 'parent_mandatory' : initial.supervision === 'alternative_supervision' || initial.under18 === 'supervised' ? 'alternative_supervision' : 'parent_mandatory',
    minAge: initial?.minAge != null ? String(initial.minAge) : '',
    maxAge: initial?.maxAge != null ? String(initial.maxAge) : '',
    requiredGear: initial?.requiredGear ?? [],
    details: initial?.details ?? '',
    hostSub: initial?.host?.sub ?? '',
    leadSub: initial?.lead?.sub ?? '',
    adminAttending: adminAttendanceForTrip(initial, duplicate),
  }
}

/** Select value that reveals the inline "add a new trail" fields. */
type NewTrailDraft = {
  name: string
  region: string
  distanceKm: string
  elevationM: string
  hours: string
  difficulty: Difficulty
}

const blankNewTrail = (): NewTrailDraft => ({
  name: '',
  region: '',
  distanceKm: '',
  elevationM: '',
  hours: '',
  difficulty: 'moderate',
})

type TripErrors = Partial<
  Record<'trailId' | 'newTrailName' | 'newTrailRegion' | 'newTrailDistance' | 'title' | 'when' | 'ends' | 'repeatUntil' | 'capacity' | 'minAge' | 'maxAge' | 'adminAttending' | 'whatsapp', string>
>

/**
 * Mirrors the server's checks so a refused plan is explained under the field
 * that caused it. The browser's own validation is off for the same reason as the
 * trail form: this dialog's submit button lives in the footer outside the form,
 * so a native tooltip could leave a required field looking like it simply did
 * nothing.
 */
/**
 * How the start field updates the end field when its date changes. Exported so
 * the behaviour can be tested directly.
 *
 * Rules:
 * - Only a complete, valid start date (YYYY-MM-DD) that differs from the
 *   current one triggers a sync; intermediate/empty/invalid values never do.
 * - The sync only follows when the end date was on the same day as the old
 *   start date (so a manually chosen multi-day end date is preserved).
 * - The end time is preserved; the end date becomes the new start date.
 * - A time-only change (same date) never touches the end field.
 */
export function applyStartChange(form: TripFormState, next: string): TripFormState {
  const newDate = next.split('T')[0]
  const oldDate = form.when.split('T')[0]
  const validDate = /^\d{4}-\d{2}-\d{2}$/
  const hasTime = next.includes('T') && next.split('T')[1]?.length === 5
  if (validDate.test(newDate) && validDate.test(oldDate) && newDate !== oldDate && hasTime && form.ends) {
    const endDate = form.ends.split('T')[0]
    if (endDate === oldDate) {
      const endTime = form.ends.split('T')[1] ?? ''
      return { ...form, when: next, ends: `${newDate}T${endTime}` }
    }
  }
  return { ...form, when: next }
}

/**
 * The end field only ever writes `ends`. It must never touch `when`, no matter
 * how it is changed (typing, the calendar icon, or the time picker).
 */
export function applyEndChange(form: TripFormState, next: string): TripFormState {
  return { ...form, ends: next }
}

export function validateTrip(state: TripFormState, newTrail: NewTrailDraft): TripErrors {
  const errors: TripErrors = {}
  const event = state.category === 'social'
  const addingTrail = state.trailId === NEW_TRAIL

  if (!state.trailId && event) errors.trailId = 'Choose the area this event is at.'
  if (addingTrail) {
    if (!newTrail.name.trim()) errors.newTrailName = event ? 'Add the name of the new area.' : 'Add the name of the new trail.'
    if (!newTrail.region.trim()) errors.newTrailRegion = event ? 'Add the region the new area is in.' : 'Add the region the new trail is in.'
    if (!event && !(num(newTrail.distanceKm) > 0)) errors.newTrailDistance = 'Add the distance of the new trail.'
  }

  if (!state.title.trim()) errors.title = event ? 'Give this event a title.' : 'Give this hike a title.'
  if (!state.when) errors.when = 'Choose a date and time.'
  if (!state.ends) errors.ends = event ? 'Choose when the event ends.' : 'Choose when the hike ends.'
  // Both values are wall clocks in the chosen zone, so they compare as text.
  else if (state.when && state.ends <= state.when) errors.ends = 'The end should be after the start.'

  if (state.repeat !== 'none') {
    if (!state.repeatUntil) errors.repeatUntil = 'Choose the last date of the series.'
    else if (state.when && state.repeatUntil < state.when.slice(0, 10)) errors.repeatUntil = 'The series should end after the first event.'
  }

  // Native min/max no longer guard the field, so the range is checked here.
  if (state.capacity.trim() && !(Number.isInteger(num(state.capacity)) && num(state.capacity) >= 1 && num(state.capacity) <= 200)) {
    errors.capacity = 'Choose between 1 and 200, or leave it blank.'
  }
  const minAgeN = state.minAge.trim() ? num(state.minAge) : null
  const maxAgeN = state.maxAge.trim() ? num(state.maxAge) : null
  if (minAgeN !== null && !(Number.isInteger(minAgeN) && minAgeN >= 0 && minAgeN <= 120)) errors.minAge = 'Choose an age from 0 to 120, or leave it blank.'
  if (maxAgeN !== null && !(Number.isInteger(maxAgeN) && maxAgeN >= 0 && maxAgeN <= 120)) errors.maxAge = 'Choose an age from 0 to 120, or leave it blank.'
  if (minAgeN !== null && maxAgeN !== null && minAgeN > maxAgeN) errors.maxAge = 'Maximum age cannot be below minimum age.'
  if (state.whatsapp.trim() && !isWhatsAppInviteUrl(state.whatsapp)) {
    errors.whatsapp = 'Paste the invite link WhatsApp gave you, e.g. https://chat.whatsapp.com/…'
  }
  return errors
}

// Same ceiling as the poster endpoint in src/worker/routes/trips.ts.
const POSTER_MAX_BYTES = 12 * 1024 * 1024

export function TripForm({
  open,
  onClose,
  initial,
  defaultTrailId,
  defaultCategory,
  onSaved,
  duplicate = false,
}: {
  open: boolean
  onClose: () => void
  initial?: Trip
  defaultTrailId?: string
  /** The list the reader was on when they asked to plan one, so the form opens on it. */
  defaultCategory?: TripCategory
  onSaved?: (trip: Trip) => void
  /** When true, treat `initial` as a template and create a brand-new hike. */
  duplicate?: boolean
}) {
  const toast = useToast()
  const { data: me } = useMe()
  // Only admins can create a trail (the server checks this on save). The form
  // must not offer "+ Add a new trail…" to anyone else, or the save will fail.
     const isAdmin = Boolean(me?.user?.isAdmin || me?.user?.isMasterAdmin)
   const isMasterAdmin = Boolean(me?.user?.isMasterAdmin)
  const canChooseAttendance = canChooseAdminAttendance(isAdmin, initial, duplicate, me?.user?.sub)
  const canCreateTrail = isAdmin
  const [form, setForm] = useState(blankTrip(initial, defaultTrailId, defaultCategory, duplicate))
  const { data: trails } = useTrails({ sort: 'name' })
  const [newTrail, setNewTrail] = useState<NewTrailDraft>(blankNewTrail())
  const [errors, setErrors] = useState<TripErrors>({})
  // A new plan takes its title from the trail until the organiser types one.
  const [titleTouched, setTitleTouched] = useState(false)
  const [poster, setPoster] = useState<File | null>(null)
  const [posterError, setPosterError] = useState<string | null>(null)
  const [posterPreview, setPosterPreview] = useState<string | null>(null)
  const [whatsappSetupOpen, setWhatsappSetupOpen] = useState(false)
  const posterInputRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    if (open) {
      const next = blankTrip(initial, defaultTrailId, defaultCategory, duplicate)
      // A duplicate starts from a copy of the source hike, but the old date
      // must never be carried over silently: the organiser picks a new one.
      if (duplicate) {
        next.when = ''
        next.ends = ''
        next.repeat = 'none'
        next.repeatUntil = ''
      }
      setForm(next)
      setNewTrail(blankNewTrail())
      setErrors({})
      setTitleTouched(false)
      setPoster(null)
      setPosterError(null)
      setWhatsappSetupOpen(false)
      if (posterInputRef.current) posterInputRef.current.value = ''
    }
    // `initial` is often rebuilt on every parent render (for example while a
    // hike detail page refreshes). Resetting on its identity would throw away
    // the dates the organiser just picked. Reset only when the dialog opens or
    // switches to a different hike.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial?.id, defaultTrailId, defaultCategory, duplicate])
  // A new hike shows its trail's name in the title until the organiser types
  // their own. The title is derived, never copied into the form, so nothing can
  // overwrite what they typed. An edited hike keeps its stored title.
  const trailName =
    form.trailId === NEW_TRAIL
      ? newTrail.name
      : (form.trailId ? trails?.items.find((trail) => trail.id === form.trailId)?.name : '') ?? ''
  const title = titleTouched || initial || form.category !== 'hike' || !trailName ? form.title : trailName
  const trailForWhatsapp =
    form.trailId === NEW_TRAIL
      ? {
          name: newTrail.name.trim() || undefined,
          difficulty: newTrail.difficulty,
          distanceKm: num(newTrail.distanceKm) || null,
          elevationM: num(newTrail.elevationM) || null,
          durationMin: Math.round(num(newTrail.hours) * 60) || null,
        }
      : (trails?.items.find((trail) => trail.id === form.trailId) ?? (initial?.trail?.id === form.trailId ? initial.trail : null))
  const whatsappInfo: WhatsAppGroupInfo = {
    title: title || 'Hike',
    meetAt: zonedDateTimeInput(form.when, form.timezone) ?? Date.now(),
    timezone: form.timezone,
    meetingPoint: form.meetingPoint,
    details: form.details,
    pace: form.pace,
    trail: trailForWhatsapp
      ? {
          name: trailForWhatsapp.name,
          difficulty: trailForWhatsapp.difficulty,
          distanceKm: trailForWhatsapp.distanceKm,
          elevationM: trailForWhatsapp.elevationM,
          durationMin: trailForWhatsapp.durationMin,
        }
      : null,
  }
  // Once something is flagged, keep the messages in step with the fields as
  // they are fixed, rather than waiting for another submit.
  useEffect(() => {
    if (Object.keys(errors).length) setErrors(validateTrip({ ...form, title }, newTrail))
  }, [form, newTrail, title])
  useEffect(() => {
    if (!poster) {
      setPosterPreview(null)
      return
    }
    const url = URL.createObjectURL(poster)
    setPosterPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [poster])

  function pickPoster(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setPosterError('Choose an image file for the poster.')
      return
    }
    if (file.size > POSTER_MAX_BYTES) {
      setPosterError('Poster is too large (max 12 MB).')
      return
    }
    setPosterError(null)
    setPoster(file)
  }

  function clearPoster() {
    setPoster(null)
    setPosterError(null)
    if (posterInputRef.current) posterInputRef.current.value = ''
  }

  const save = useApiMutation(
    async (input: TripFormState) => {
      let trailId = input.trailId
      // A first-time walk: the typed trail is added to the library, then the hike points at it.
      if (trailId === NEW_TRAIL) {
        const name = newTrail.name.trim()
        const region = newTrail.region.trim()
        if (!name) throw new Error('Add the name of the new trail.')
        if (!region) throw new Error('Add the region the new trail is in.')
        if (input.category !== 'social' && !(num(newTrail.distanceKm) > 0)) throw new Error('Add the distance of the new trail.')
        const created = await api<{ trail: Trail }>('/trails', {
          method: 'POST',
          json: {
            name,
            region,
            distanceKm: num(newTrail.distanceKm),
            elevationM: num(newTrail.elevationM),
            durationMin: Math.round(num(newTrail.hours) * 60),
            difficulty: newTrail.difficulty,
          },
        })
        trailId = created.trail.id
      }
      const payload = {
        trailId: trailId || null,
        category: input.category,
        title: input.title,
        meetAt: zonedDateTimeInput(input.when, input.timezone),
        endsAt: input.ends ? zonedDateTimeInput(input.ends, input.timezone) : null,
        timezone: input.timezone,
        meetingPoint: input.meetingPoint || null,
        // The server hides the saved link from editors who are not confirmed
        // participants, so an unchanged blank field must not wipe it on save.
        ...(!duplicate && initial && input.whatsapp.trim() === (initial.whatsappUrl ?? '').trim()
          ? {}
          : { whatsappUrl: input.whatsapp.trim() || null }),
        pace: input.pace,
        capacity: input.capacity ? Number(input.capacity) : null,
        // '' is "not stated": send null so an edit leaves a legacy plan unset.
        under18: input.under18 === 'supervised' ? 'supervised' : input.under18 === 'parent_accompanying' ? 'parent_accompanying' : input.under18 || null,
    supervision: !input.under18 || input.under18 === 'not_allowed' ? null : input.supervision === 'alternative_supervision' ? 'alternative_supervision' : 'parent_mandatory',
        minAge: input.minAge ? Number(input.minAge) : null,
        maxAge: input.maxAge ? Number(input.maxAge) : null,
        // The server keeps approval a hike-only policy, so this needs no
        // category check of its own.
        approvalRequired: input.approvalRequired === true,
        isSunriseHike: input.isSunriseHike === true && input.category === 'hike',
        requiredGear: input.requiredGear,
        details: input.details || null,
        hostSub: input.hostSub || null,
        leadSub: input.leadSub || null,
        recurrence: duplicate || !initial ? input.repeat : undefined,
        repeatUntil: (duplicate || !initial) && input.repeat !== 'none' ? input.repeatUntil : undefined,
      }
      const isCreate = duplicate || !initial
      const saved = isCreate
        ? await api<{ trip: Trip; count?: number }>('/trips', { method: 'POST', json: payload })
        : await api<{ trip: Trip; count?: number }>(`/trips/${initial!.id}`, { method: 'PATCH', json: payload })
      let posterUploadError: string | null = null
      if (isCreate && poster) {
        try {
          await uploadTripPoster(saved.trip.id, poster)
        } catch (e) {
          // The hike exists now; a failed poster must not make the form create it again.
          posterUploadError = e instanceof Error ? e.message : 'The poster could not be uploaded.'
        }
      }
      // Admin attendance: Yes records an accepted row; No records a cancelled
      // creator row so the creator is not counted as attending.
      // Use the trip ID (saved after create, or initial for edit)
      const tripIdForRsvp = isCreate ? saved.trip.id : initial!.id
      if (input.adminAttending === 'yes') {
        try {
          await api<{ ok: boolean }>('/trips/' + tripIdForRsvp + '/creator-rsvp', {
            method: 'POST',
            json: { status: 'accepted' },
          })
        } catch (e) {
          // Don't fail the whole save if RSVP creation fails; report the error.
          const msg = e instanceof Error ? e.message : 'Failed to record your attendance. You can join the hike manually.'
          throw new Error(msg)
        }
      } else if (input.adminAttending === 'no') {
        // Record No on create and edit. The server keeps a different source
        // (for example a self RSVP) and a leader-verified attendance mark.
        try {
          const result = await api<{ ok: boolean; message?: string }>('/trips/' + tripIdForRsvp + '/creator-rsvp', {
            method: 'POST',
            json: { status: 'cancelled' },
          })
          if (!result.ok) {
            // Show a visible warning that cancellation was not applied
            console.warn('Creator RSVP cancellation not applied:', result.message)
            // The RSVP may have been created outside this feature or may not exist
          }
        } catch (e) {
          // If cancellation fails, the RSVP may have been created outside this feature.
          // Do not fail the save; attendance choice is recorded but the RSVP persists.
          const msg = e instanceof Error ? e.message : 'Could not cancel your attendance. Your RSVP may remain on the hike.'
          // Report the warning but don't fail the save
          console.warn('Creator RSVP cancellation failed:', msg)
        }
      }

      return { ...saved, posterUploadError }
    },
    ['trips', 'trip', 'home', 'trail', 'hiker', 'trails'],
    {
      onSuccess: (result) => {
        const count = 'count' in result ? (result.count ?? 1) : 1
        const noun = result.trip.category === 'social' ? 'event' : 'hike'
        let savedMessage: string
  if (duplicate || !initial) {
    savedMessage = count > 1
      ? `${count} events are on the calendar`
      : `Your ${noun} is on the calendar`
    }
  else {
    // Edit case: hike already existed, show updated message
    savedMessage = `${result.trip.category === 'social' ? 'Event' : 'Hike'} updated`
  }
        toast(
          result.posterUploadError
            ? `${savedMessage}, but the poster could not be uploaded: ${result.posterUploadError}`
            : savedMessage,
        )
        onSaved?.(result.trip)
        onClose()
      },
    },
  )

  const deleteTrip = useDeleteTrip({
    onSuccess: () => {
      toast('Hike deleted')
      onClose()
      window.location.assign('/schedule')
    },
    onError: (error) => toast(error.message || 'The hike could not be deleted.', 'danger'),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    const state = { ...form, title }
    const found = validateTrip(state, newTrail)
    // The organiser and admins must answer the attendance question before saving a hike.
    if (canChooseAttendance && (state.adminAttending === '' || state.adminAttending === undefined)) {
      found.adminAttending = 'Please choose Yes or No.'
    }
    setErrors(found)
    const first = Object.keys(found)[0]
    if (first) {
      // The dialog scrolls on a phone: bring the field that needs attention into
      // view instead of leaving its message above the fold.
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`#trip-form [name="${first}"]`)?.focus()
      })
      return
    }
    save.mutate(state)
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={duplicate ? (form.category === 'social' ? 'Duplicate social event' : 'Duplicate hike') : initial ? (form.category === 'social' ? 'Edit social event' : 'Edit scheduled hike') : form.category === 'social' ? 'Plan a social event' : 'Plan a group hike'}
      description={duplicate ? 'Review the copied details, change the date and time, then publish as a new hike.' : 'Everyone in the community can see it and ask to come along.'}
      width={560}
      footer={
        <>
          {initial && isMasterAdmin && (
            <Button
              variant="danger"
              type="button"
              loading={deleteTrip.isPending}
              onClick={() => {
                if (window.confirm(`Delete “${initial.title}”? This cannot be undone.`)) deleteTrip.mutate(initial.id)
              }}
            >
              Delete hike
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="trip-form" loading={save.isPending}>
            {initial ? 'Save changes' : 'Put it on the calendar'}
          </Button>
        </>
      }
    >
      <form id="trip-form" onSubmit={submit} noValidate className="grid gap-4">
        <div className="space-y-2">
          <span className="text-[13px] font-medium text-fg">What kind of event is it?</span>
          <span className="text-[12px] text-muted">{TRIP_CATEGORIES.find((c) => c.key === form.category)?.hint}</span>
          <div className="grid gap-2 sm:grid-cols-3">
            {TRIP_CATEGORIES.map((category) => {
              const active = form.category === category.key
              return (
                <button
                  key={category.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setForm({ ...form, category: category.key })}
                  className={cx(
                    'flex items-center gap-1.5 rounded-control border px-3 py-2 text-left text-[13px] font-medium transition-colors',
                    active ? 'border-pine bg-pine font-semibold text-white' : 'border-line bg-surface text-muted hover:text-fg',
                  )}
                >
                  <span aria-hidden className={cx('grid size-3.5 shrink-0 place-items-center rounded-full text-[10px]', active ? 'bg-white/20' : 'bg-surface-2 text-transparent')}>
                    ✓
                  </span>
                  {category.label}
                </button>
              )
            })}
          </div>
        </div>
        {form.category !== 'urban' && (
        <TrailPicker
          label={form.category === 'social' ? 'Trail or area' : 'Trail'}
            hint={form.category === 'social' ? 'Anchors the event on the map and in the calendar.' : 'Optional. Leave blank to post the hike without a trail.'}
            error={errors.trailId}
            value={form.trailId}
            onChange={(trailId) => setForm({ ...form, trailId })}
            
            allowCreate={canCreateTrail}
            area={form.category === 'social'}
            required={form.category === 'social'}
            searchLabel=""
            findHint=""
          />
    )}
        {form.trailId === NEW_TRAIL && canCreateTrail && (
          <div className="mt-2 grid gap-3 rounded-control border border-line bg-surface-2/60 p-3">
            <p className="text-[12px] text-muted">
              {form.category === 'social'
                ? 'First time at this place? Name it here and it is added to the map library for everyone, together with this event.'
                : 'First time on this trail? Name it here and it is added to the trail library for everyone, together with this hike.'}
            </p>
            <Field label={form.category === 'social' ? 'Area name' : 'New trail name'} error={errors.newTrailName}>
              <FieldInput
                required
                name="newTrailName"
                maxLength={100}
                value={newTrail.name}
                onChange={(e) => setNewTrail({ ...newTrail, name: e.target.value })}
                placeholder="Wadi Shawka loop"
              />
            </Field>
            {form.category !== 'social' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <RegionField
                  value={newTrail.region}
                  onChange={(region) => setNewTrail({ ...newTrail, region })}
                  regions={trails?.regions ?? []}
                  error={errors.newTrailRegion}
                  name="newTrailRegion"
                />
                <Field label="Difficulty">
                  <FieldSelect
                    value={newTrail.difficulty}
                    onChange={(e) => setNewTrail({ ...newTrail, difficulty: e.target.value as Difficulty })}
                  >
                    {DIFFICULTIES.map((d) => (
                      <option key={d} value={d}>
                        {DIFFICULTY_LABEL[d]}
                      </option>
                    ))}
                  </FieldSelect>
                </Field>
              </div>
            )}
          </div>
        )}
        {form.trailId === NEW_TRAIL && canCreateTrail && form.category !== 'social' && (
          <div className="grid grid-cols-3 gap-3">
            <Field label="Distance (km)" error={errors.newTrailDistance}>
              <FieldInput
                required
                name="newTrailDistance"
                type="number"
                min={0.1}
                step="any"
                value={newTrail.distanceKm}
                onChange={(e) => setNewTrail({ ...newTrail, distanceKm: e.target.value })}
              />
            </Field>
            <Field label="Ascent (m)">
              <FieldInput
                type="number"
                min={0}
                step={10}
                value={newTrail.elevationM}
                onChange={(e) => setNewTrail({ ...newTrail, elevationM: e.target.value })}
              />
            </Field>
            <Field label="Time (hours)">
              <FieldInput
                type="number"
                min={0}
                step={0.25}
                value={newTrail.hours}
                onChange={(e) => setNewTrail({ ...newTrail, hours: e.target.value })}
              />
            </Field>
          </div>
        )}
        <Field label="Title" error={errors.title}>
          <FieldInput
            required
            name="title"
            value={title}
            maxLength={120}
            onChange={(e) => {
              setTitleTouched(true)
              setForm({ ...form, title: e.target.value })
            }}
            placeholder="Sunrise on the ridge"
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={form.category === 'social' ? 'Event starts' : 'Hike starts'}
            hint="Date DD/MM/YYYY · Time HH:MM (24-hour)."
            error={errors.when}
          >
            <ScheduleDateTimeInput
              required
              name="when"
              value={form.when}
              onChange={(next) => setForm((prev) => applyStartChange(prev, next))}
            />
          </Field>
          <Field
            label={form.category === 'social' ? 'Event ends' : 'Hike ends'}
            hint="Required. Date DD/MM/YYYY · Time HH:MM (24-hour)."
            error={errors.ends}
          >
            <ScheduleDateTimeInput
              required
              name="ends"
              value={form.ends}
              onChange={(next) => setForm((prev) => applyEndChange(prev, next))}
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Time zone" hint="The clock the start and end times are in.">
            <FieldSelect value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
              {[...new Set([form.timezone, ...FAVOURITE_ZONES])].map((zone) => (
                <option key={zone} value={zone}>
                  {zoneOptionLabel(zone)}
                </option>
              ))}
              {ALL_ZONES.filter((zone) => zone !== form.timezone && !FAVOURITE_ZONES.includes(zone)).length > 0 && (
                <optgroup label="All time zones">
                  {ALL_ZONES.filter((zone) => zone !== form.timezone && !FAVOURITE_ZONES.includes(zone)).map((zone) => (
                    <option key={zone} value={zone}>
                      {zone.replace(/_/g, ' ')}
                    </option>
                  ))}
                </optgroup>
              )}
            </FieldSelect>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={form.category === 'social' ? 'Maximum attendees' : 'Maximum hikers'}
            hint="Leave blank for no limit. Includes you. People already going keep their spot."
            error={errors.capacity}
          >
            <FieldInput
              type="number"
              min={1}
              max={200}
              name="capacity"
              value={form.capacity}
              onChange={(e) => setForm({ ...form, capacity: e.target.value })}
              placeholder="12"
            />
          </Field>
          <Field label="Meeting point">
            <FieldInput value={form.meetingPoint} onChange={(e) => setForm({ ...form, meetingPoint: e.target.value })} placeholder="Lafayette Place car park" />
          </Field>
        </div>
        {/* Host and Hike Lead selection */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Host" hint="The hiker hosting this hike.">
            <FieldSelect value={form.hostSub} onChange={(e) => setForm({ ...form, hostSub: e.target.value })}>
              <option value="">Creator (default)</option>
              {(useHikers().data?.items ?? []).map((h) => (
                <option key={h.sub} value={h.sub}>{h.name}</option>
              ))}
            </FieldSelect>
          </Field>
          <Field label="Hike Lead" hint="The hiker leading this hike.">
            <FieldSelect value={form.leadSub} onChange={(e) => setForm({ ...form, leadSub: e.target.value })}>
              <option value="">Creator (default)</option>
              {(useHikers().data?.items ?? []).map((h) => (
                <option key={h.sub} value={h.sub}>{h.name}</option>
              ))}
            </FieldSelect>
          </Field>
        </div>
        {/* Admin and organiser attendance confirmation */}
        {canChooseAttendance && (
          <div className="space-y-2">
            <span className="text-[13px] font-medium text-fg">Will you personally attend this hike?</span>
            <span className="text-[12px] text-muted">Required. Choose Yes or No.</span>
            {errors.adminAttending && <span className="text-[12px] text-danger">{errors.adminAttending}</span>}
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={form.adminAttending === 'yes'}
                onClick={() => { setForm({ ...form, adminAttending: 'yes' }); setErrors((e) => ({ ...e, adminAttending: undefined })) }}
                className={cx(
                  'flex items-center gap-1.5 rounded-control border px-3 py-2 text-left text-[13px] font-medium transition-colors',
                  form.adminAttending === 'yes' ? 'border-pine bg-pine font-semibold text-white' : 'border-line bg-surface text-muted hover:text-fg',
                )}
              >
                <span aria-hidden className={cx('grid size-3.5 shrink-0 place-items-center rounded-full text-[10px]', form.adminAttending === 'yes' ? 'bg-white/20' : 'bg-surface-2 text-transparent')}>
                  ✓
                </span>
                Yes, I will attend
              </button>
              <button
                type="button"
                aria-pressed={form.adminAttending === 'no'}
                onClick={() => { setForm({ ...form, adminAttending: 'no' }); setErrors((e) => ({ ...e, adminAttending: undefined })) }}
                className={cx(
                  'flex items-center gap-1.5 rounded-control border px-3 py-2 text-left text-[13px] font-medium transition-colors',
                  form.adminAttending === 'no' ? 'border-pine bg-pine font-semibold text-white' : 'border-line bg-surface text-muted hover:text-fg',
                )}
              >
                <span aria-hidden className={cx('grid size-3.5 shrink-0 place-items-center rounded-full text-[10px]', form.adminAttending === 'no' ? 'bg-white/20' : 'bg-surface-2 text-transparent')}>
                  ✓
                </span>
                No, I will not attend
              </button>
            </div>
            {form.adminAttending === '' && (
              <p className="mt-1 text-[12px] text-danger">Please choose Yes or No.</p>
            )}
          </div>
        )}
        <Field
          label="Age eligibility (18+ and Junior Hikers)"
          hint="Adults only – 18+ is the default. Junior Hikers need signed parental consent before they can register, and the server checks it on every join."
        >
          <FieldSelect
            value={form.under18 === 'supervised' ? 'supervised' : form.under18 === 'parent_accompanying' ? 'parent_accompanying' : form.under18}
            onChange={(e) => {
              const value = e.target.value as Under18Policy | ''
              setForm({
                ...form,
                under18: value,
                supervision:
                  value === 'supervised'
                    ? 'alternative_supervision'
                    : value === 'parent_accompanying'
                      ? 'parent_mandatory'
                      : form.supervision,
              })
            }}
          >
            <option value="not_allowed">Adults only – 18+</option>
            <option value="parent_accompanying">Junior Hikers — parent/legal guardian must accompany</option>
            <option value="supervised" disabled={!isAdmin}>
              Junior Hikers — alternative supervision arrangement (approval required)
            </option>
            {/* Only an existing plan can be undecided; a new one must choose. */}
            {initial && <option value="">Not stated — decide later</option>}
          </FieldSelect>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
            {form.under18 === 'not_allowed' || !form.under18
              ? 'No one under 18 may join this hike.'
              : form.under18 === 'supervised'
                ? 'Alternative supervision is hike-specific: record the reason, the designated responsible adult, and get the parent/guardian’s signed consent for this hike plus organiser approval before any Junior Hiker can register.'
                : 'Every Junior Hiker must be accompanied by their parent or legal guardian, registered for this same hike. General consent alone never allows attendance alone.'}
            {!isAdmin && form.under18 === 'supervised' ? ' This hike already uses an alternative arrangement; only an authorised organiser can change it.' : ''}
          </p>
        </Field>
        {form.under18 !== 'not_allowed' && form.under18 && (
          <Field
            label="Junior Hiker supervision"
            hint="The alternative option is for authorised organisers only and needs a recorded reason, a designated responsible adult, the parent/guardian’s signed consent for this hike, and organiser approval."
          >
            <FieldSelect
              value={form.supervision === 'alternative_supervision' ? 'alternative_supervision' : 'parent_mandatory'}
              onChange={(e) => {
                const value = e.target.value as JuniorSupervisionChoice
                setForm({
                  ...form,
                  supervision: value,
                  under18: value === 'alternative_supervision' ? 'supervised' : 'parent_accompanying',
                })
              }}
            >
              <option value="parent_mandatory">Parent/Legal Guardian Accompaniment Mandatory</option>
              <option value="alternative_supervision" disabled={!isAdmin}>
                Alternative Supervision Arrangement – Approval Required
              </option>
            </FieldSelect>
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Minimum age (optional)" hint="Leave blank for no minimum." error={errors.minAge}>
            <FieldInput
              type="number"
              min={0}
              max={120}
              name="minAge"
              value={form.minAge}
              onChange={(e) => setForm({ ...form, minAge: e.target.value })}
              placeholder="e.g. 12"
            />
          </Field>
          <Field label="Maximum age (optional)" hint="Leave blank for no maximum." error={errors.maxAge}>
            <FieldInput
              type="number"
              min={0}
              max={120}
              name="maxAge"
              value={form.maxAge}
              onChange={(e) => setForm({ ...form, maxAge: e.target.value })}
              placeholder="e.g. 17"
            />
          </Field>
        </div>
        {form.category !== 'social' && (
            <div className="space-y-2">
              <span className="text-[13px] font-medium text-fg">Mandatory gear</span>
              <span className="text-[12px] text-muted">Tick what every joiner must carry. They confirm the list before taking a place on this hike. Leave empty for no gear requirement.</span>
              <div className="grid gap-2 sm:grid-cols-2">
                {GEAR_ITEMS.map((item) => (
                  <GearOption
                    key={item.key}
                    gear={item.key}
                    checked={form.requiredGear.includes(item.key)}
                    onToggle={() =>
                      setForm({
                        ...form,
                        requiredGear: form.requiredGear.includes(item.key)
                          ? form.requiredGear.filter((key) => key !== item.key)
                          : [...form.requiredGear, item.key],
                      })
                  }
                />
              ))}
              </div>
            </div>
          )}
        {form.category === 'hike' && (
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-[12.5px] text-fg">
              <Checkbox name="approvalRequired" checked={form.approvalRequired} onChange={(e) => setForm({ ...form, approvalRequired: e.target.checked })} />
              Require approval to join
            </label>
            <span className="text-[12px] text-muted">Hikers ask to join; you accept or decline each request. Turning this off accepts any request already waiting.</span>
          </div>
        )}
        {form.category === 'hike' && (
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-[12.5px] text-fg">
              <Checkbox name="isSunriseHike" checked={form.isSunriseHike} onChange={(e) => setForm({ ...form, isSunriseHike: e.target.checked })} />
              This is a sunrise hike
            </label>
            <span className="text-[12px] text-muted">Tick only when this hike is planned as a sunrise hike. Members who complete it earn the Sunrise Explorer badge. An early start alone does not count.</span>
          </div>
        )}
        <div className="space-y-2">
          <span className="text-[13px] font-medium text-fg">WhatsApp group link</span>
          <span className="text-[12px] text-muted">Optional. Paste the invite link from this hike's WhatsApp group — hikers see a Join WhatsApp Group button. Example: https://chat.whatsapp.com/…</span>
          {errors.whatsapp && <span className="text-[12px] text-danger">{errors.whatsapp}</span>}
          <FieldInput
            name="whatsapp"
            value={form.whatsapp}
            maxLength={300}
            inputMode="url"
            placeholder="https://chat.whatsapp.com/…"
            onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
          />
          <div className="mt-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setWhatsappSetupOpen((open) => !open)}>
              <MessageCircle className="size-3.5" /> Create WhatsApp Group
            </Button>
          </div>
          {whatsappSetupOpen && (
            <div className="mt-3">
              <WhatsAppGroupPreview info={whatsappInfo} />
            </div>
          )}
        </div>
        {!initial && (
          <div className="rounded-control border border-line bg-surface-2/60 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Event type">
                <FieldSelect
                  value={form.repeat}
                  onChange={(e) => {
                    const repeat = e.target.value as TripRecurrence
                    setForm({ ...form, repeat, repeatUntil: repeat === 'none' ? '' : form.repeatUntil || seriesEnd(form.when, form.timezone) })
                  }}
                >
                  <option value="none">Single event</option>
                  <option value="weekly">Recurring — every week</option>
                  <option value="biweekly">Recurring — every 2 weeks</option>
                  <option value="monthly">Recurring — every month</option>
                </FieldSelect>
              </Field>
              {form.repeat !== 'none' && (
                <Field label="Last event" hint={`${RECURRENCES.find((r) => r.key === form.repeat)?.hint ?? ''} Date format: DD/MM/YYYY (Day/Month/Year).`} error={errors.repeatUntil}>
                  <DateInput
                    required
                    name="repeatUntil"
                    value={form.repeatUntil}
                    onChange={(next) => setForm({ ...form, repeatUntil: next })}
                  />
                </Field>
              )}
            </div>
            {form.repeat !== 'none' && (
              <p className="mt-2 text-[11.5px] text-faint">
                Each event is on the calendar separately, so people can join the ones they can make. Up to 26 events per series.
              </p>
            )}
          </div>
        )}
        {form.category !== 'social' && (
          <Field label="Pace">
            <FieldSelect value={form.pace} onChange={(e) => setForm({ ...form, pace: e.target.value as Pace })}>
              {PACES.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label} — {p.hint}
                </option>
              ))}
            </FieldSelect>
          </Field>
        )}
        <Field label={form.category === 'social' ? 'About this event' : 'Plan for the day'}>
          <FieldTextarea
            value={form.details}
            rows={4}
            onChange={(e) => setForm({ ...form, details: e.target.value })}
            placeholder={
              form.category === 'social'
                ? 'What is happening, where to meet, and anything people should bring.'
                : 'Start time, route, what to bring, and how long you expect to be out.'
            }
          />
        </Field>
        {!initial && (
          <Field
            label={form.category === 'social' ? 'Event poster' : 'Hike poster'}
            hint="Optional. The flyer shown on the page and when it is shared. For a recurring series it is added to the first event. Images up to 12 MB."
            error={posterError ?? undefined}
          >
            <div className="flex items-center gap-3">
              {posterPreview ? (
                <img
                  src={posterPreview}
                  alt="Poster preview"
                  className="h-20 w-20 shrink-0 rounded-tile border border-line object-cover"
                />
              ) : (
                <div className="grid h-20 w-20 shrink-0 place-items-center rounded-tile border border-dashed border-line bg-surface-2 text-faint">
                  <ImagePlus className="size-5" />
                </div>
              )}
              <div className="min-w-0">
                <input
                  ref={posterInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => pickPoster(e.target.files?.[0])}
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => posterInputRef.current?.click()}>
                    {poster ? 'Choose another poster' : 'Choose poster'}
                  </Button>
                  {poster && (
                    <Button type="button" size="sm" variant="ghost" onClick={clearPoster}>
                      Clear
                    </Button>
                  )}
                </div>
                {poster && <p className="mt-1.5 truncate text-[11.5px] text-faint">{poster.name}</p>}
              </div>
            </div>
          </Field>
        )}
        {save.error && <p className="text-[13px] text-danger">{save.error.message}</p>}
      </form>
    </Dialog>
  )
}
