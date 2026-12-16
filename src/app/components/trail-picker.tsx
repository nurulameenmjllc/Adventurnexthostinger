import { useState } from 'react'

import { useTrails } from '../lib/api'
import { Field, Input, Select } from './ui'

/** The option that opens the "name a new trail" panel instead of picking an id. */
export const NEW_TRAIL = '__new__'

/**
 * One trail picker for the plan-a-hike and log-a-hike dialogs.
 *
 * The library is nearly a hundred trails, so a plain drop-down is a scroll wall:
 * a find box narrows it. The box is its own field, above the list, so a screen
 * reader hears "Find a trail" for the search and "Trail" for the picker rather
 * than one control with two names. The trail already chosen is always kept in the
 * list, so typing can never hide the value the form is about to submit.
 */
export function TrailPicker({
  value,
  onChange,
  label,
  hint,
  error,
  required,
  disabled,
  allowCreate = true,
  area = false,
  emptyLabel,
  createLabel,
  findHint,
  searchLabel,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  hint?: string
  error?: string
  required?: boolean
  disabled?: boolean
  /** Offer "add a new trail", which the caller renders its own form for. */
  allowCreate?: boolean
  /** Wording for a social event, where the library holds places as well as trails. */
  area?: boolean
  emptyLabel?: string
  createLabel?: string
  findHint?: string
  /** Override the "Find a trail" / "Find an area" search label. Pass an empty string to hide it. */
  searchLabel?: string
}) {
  const { data: trails } = useTrails({ sort: 'name' })
  const [filter, setFilter] = useState('')

  const needle = filter.trim().toLowerCase()
  const options = (trails?.items ?? []).filter(
    (trail) =>
      trail.id === value ||
      !needle ||
      `${trail.name} ${trail.region}`.toLowerCase().includes(needle),
  )
  const nothingMatches = Boolean(needle) && options.length === 0

  return (
    <>
      {!disabled && (
        <Field
          label={searchLabel ?? (area ? 'Find an area' : 'Find a trail')}
          hint={findHint ?? (area ? 'Place or region.' : 'Name or region.')}
        >
          <Input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={area ? 'Wadi Shawka, Hatta…' : 'Wadi Shawka, Jebel Jais…'}
            autoComplete="off"
          />
        </Field>
      )}

      <Field label={label} hint={hint} error={error}>
        <Select
          required={required}
          name="trailId"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">{emptyLabel ?? (area ? 'Choose an area…' : 'Choose a trail…')}</option>
          {options.map((trail) => (
            <option key={trail.id} value={trail.id}>
              {trail.name} — {trail.region}
            </option>
          ))}
          {allowCreate && (
            <option value={NEW_TRAIL}>
              {createLabel ?? (area ? '+ Add a new area…' : '+ Add a new trail…')}
            </option>
          )}
        </Select>
      </Field>

      {/* Outside the field: the label names the picker, not this message. */}
      {nothingMatches && (
        <p className="-mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
          Nothing matches "{filter.trim()}".
          <button
            type="button"
            onClick={() => setFilter('')}
            className="font-medium text-accent hover:underline"
          >
            Clear the search
          </button>
          {allowCreate ? 'or add it as a new one below.' : 'Try a shorter search.'}
        </p>
      )}
    </>
  )
}