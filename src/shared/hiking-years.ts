/**
 * Years of Hiking Experience ranges.
 *
 * The database keeps one integer, `hiking_years`. A dropdown choice stores
 * one representative number for its range. A number stored before the
 * dropdown existed is mapped to its range for display only. The form
 * controls (Settings, Register, admin edit) compare the picked range with
 * the stored number before they send it, so a plain save with no change to
 * the control keeps the exact stored number. The separate `level` value is
 * untouched: it is not shown in the
 * experience fields any more, and it is never overwritten here.
 */
export const HIKING_YEAR_RANGES: { label: string; stored: number }[] = [
  { label: 'Less than 1 year', stored: 0 },
  { label: '1–2 years', stored: 1 },
  { label: '3–5 years', stored: 3 },
  { label: '6–10 years', stored: 6 },
  { label: '11–15 years', stored: 11 },
  { label: '16–20 years', stored: 16 },
  { label: 'More than 20 years', stored: 21 },
]

export const HIKING_YEAR_LABELS: string[] = HIKING_YEAR_RANGES.map((range) => range.label)

/** The stored number for an exact range label, or null when it is not a label. */
export function hikingYearsStoredForLabel(label: string | null | undefined): number | null {
  if (!label) return null
  const found = HIKING_YEAR_RANGES.find((range) => range.label === label.trim())
  return found ? found.stored : null
}

/** The range label for a stored number, or null when no years are stored. */
export function hikingYearsLabelForStored(stored: number | string | null | undefined): string | null {
  if (stored === null || stored === undefined || stored === '') return null
  const n = Number(stored)
  if (!Number.isFinite(n)) return null
  const years = Math.max(0, Math.min(80, Math.floor(n)))
  for (let i = HIKING_YEAR_RANGES.length - 1; i >= 0; i -= 1) {
    if (years >= HIKING_YEAR_RANGES[i].stored) return HIKING_YEAR_RANGES[i].label
  }
  return HIKING_YEAR_RANGES[0].label
}

/** The stored number to send for a picked range and the number already stored. */
export function storedNumberForPickedRange(picked: string | null | undefined, stored: number | string | null | undefined): number | null {
  const pickedNumber = hikingYearsStoredForLabel(picked ?? '')
  if (pickedNumber === null) return null
  const existing = stored === null || stored === undefined || stored === '' ? null : Number(stored)
  if (existing !== null && Number.isFinite(existing) && hikingYearsLabelForStored(existing) === hikingYearsLabelForStored(pickedNumber)) return existing
  return pickedNumber
}

/** The option value to pre-select: the range the stored number falls in. */
export function hikingYearsOptionForStored(stored: number | string | null | undefined): string {
  return hikingYearsLabelForStored(stored) ?? ''
}

