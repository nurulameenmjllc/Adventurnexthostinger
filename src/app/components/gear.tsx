import { useEffect, useState } from 'react'

import { GEAR_ITEMS, type GearKey } from '../../shared/gear'
import { Button, Dialog } from './ui'

/**
 * Line drawings for the gear checklist. They are drawn in the app rather than
 * shipped as photos: the set stays crisp at tick-box size and on the profile,
 * and inherits the theme's colours.
 */
export function GearGlyph({ gear, className }: { gear: GearKey; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {gear === 'shoes' && (
        <>
          <path d="M6 42v-9l6-1 5 4 8 3c4 1 6 3 6 6v3H6z" />
          <path d="M6 48h25M9 33l4 5M15 32l4 5M21 35l4 4" />
          <path d="M35 46v-9l5-1 4 3 6 2c3 1 5 2 5 5v4H35z" />
          <path d="M35 50h20M38 36l3 4" />
        </>
      )}
      {gear === 'boots' && (
        <>
          <path d="M20 14h13v13l3 7 12 4c3 1 5 3 5 6v3H20z" />
          <path d="M20 47h33" />
          <path d="M20 22h13M20 29h15M23 42l3-3 4 3 3-3 4 3 4-3 4 3" />
          <path d="M18 12h17v4H18z" />
        </>
      )}
      {gear === 'poles-2' && (
        <>
          <path d="M22 8l-6 48M16 50h9" />
          <path d="M42 8l6 48M37 50h9" />
          <path d="M20 13h7M40 13h7" />
          <path d="M17 29h9M38 29h9" />
        </>
      )}
      {gear === 'poles-1' && (
        <>
          <path d="M32 8l-6 48M23 50h12" />
          <path d="M29 13h8M26 29h10" />
          <path d="M45 20c3 4 3 9 0 13" strokeDasharray="3 4" />
        </>
      )}
      {gear === 'headlamp' && (
        <>
          <path d="M14 30c-3-3-3-9 1-12 6-4 14-4 20 0 3 3 3 7 1 9" />
          <path d="M14 30h24" />
          <rect x="34" y="24" width="12" height="14" rx="4" />
          <path d="M46 28h4M46 34h4M49 24c5 2 7 5 7 7s-2 5-7 7" strokeDasharray="3 4" />
          <path d="M20 36v6M18 42h4" />
        </>
      )}
      {gear === 'backpack-vest' && (
        <>
          <path d="M23 20c0-4 3-6 9-6s9 2 9 6v24H23z" />
          <path d="M20 22h-4v12h4M44 22h4v12h-4" />
          <path d="M23 28h18M23 35h18" />
          <path d="M27 14V9h10v5" />
          <path d="M23 44c-3 4-3 8 0 10M41 44c3 4 3 8 0 10" />
        </>
      )}
      {gear === 'backpack-normal' && (
        <>
          <path d="M23 20c0-4 3-6 9-6s9 2 9 6v24H23z" />
          <path d="M23 26h18v8H23z" />
          <path d="M27 14V9h10v5" />
          <path d="M20 24v-4M44 24v-4" />
          <path d="M29 44v10M35 44v10" />
        </>
      )}
    </svg>
  )
}

/** Confirms the organiser's mandatory gear list before a place is taken. */
export function GearConfirmDialog({
  open,
  gear,
  onClose,
  onConfirm,
  loading,
  confirmLabel = 'Confirm and join',
  description = 'This hike has mandatory gear. Tick each item you are bringing before you join.',
  initialChecked,
}: {
  open: boolean
  gear: GearKey[]
  onClose: () => void
  onConfirm: () => void
  loading?: boolean
  confirmLabel?: string
  description?: string
  initialChecked?: GearKey[]
}) {
  const [checked, setChecked] = useState<GearKey[]>([])
  useEffect(() => {
    if (open) setChecked(initialChecked ?? [])
  }, [open, initialChecked])
  const ready = gear.length > 0 && gear.every((key) => checked.includes(key))

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Confirm your gear"
      description={description}
      width={520}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} loading={loading} onClick={onConfirm}>
            {ready ? confirmLabel : 'Tick every item to join'}
          </Button>
        </>
      }
    >
      <ul className="grid gap-2 sm:grid-cols-2">
        {GEAR_ITEMS.filter((item) => gear.includes(item.key)).map((item) => (
          <li key={item.key}>
            <GearOption
              gear={item.key}
              checked={checked.includes(item.key)}
              onToggle={() =>
                setChecked(checked.includes(item.key) ? checked.filter((key) => key !== item.key) : [...checked, item.key])
              }
            />
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

/** One tickable gear item with its picture, used in registration. */
export function GearOption({
  gear,
  checked,
  onToggle,
}: {
  gear: GearKey
  checked: boolean
  onToggle: () => void
}) {
  const item = GEAR_ITEMS.find((entry) => entry.key === gear)!
  return (
    <label
      className={
        'flex cursor-pointer items-center gap-3 rounded-tile border p-3 transition-colors ' +
        (checked ? 'border-accent bg-accent-soft/60 text-fg' : 'border-line bg-surface hover:bg-surface-2')
      }
    >
      <input type="checkbox" className="sr-only text-[16px]" checked={checked} onChange={onToggle} />
      <span className={'grid size-11 shrink-0 place-items-center rounded-[10px] ' + (checked ? 'bg-surface text-accent' : 'bg-surface-2 text-muted')}>
        <GearGlyph gear={gear} className="size-8" />
      </span>
      <span className="min-w-0 flex-1 text-[12.5px] font-medium leading-snug">{item.label}</span>
      <span
        className={
          'grid size-5 shrink-0 place-items-center rounded-full border ' +
          (checked ? 'border-accent bg-accent text-white' : 'border-line-strong text-transparent')
        }
        aria-hidden
      >
        <svg viewBox="0 0 20 20" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 10.5l4 4 8-9" />
        </svg>
      </span>
    </label>
  )
}
