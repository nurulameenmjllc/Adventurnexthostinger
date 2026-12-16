// The gear checklist a member ticks at registration. The keys are stored on the
// hiker row; the labels and pictures live with the app so they can change
// without a migration.

export const GEAR_ITEMS = [
  { key: 'shoes', label: 'Hiking Shoes' },
  { key: 'boots', label: 'Hiking shoes with ankle support' },
  { key: 'poles-2', label: 'Hiking Poles 2 Nos' },
  { key: 'poles-1', label: 'Hiking Poles 1 Nos' },
  { key: 'headlamp', label: 'Head Lamp' },
  { key: 'backpack-vest', label: 'Backpack with chest & vest straps' },
  { key: 'backpack-normal', label: 'Backpack - Normal' },
] as const

export type GearKey = (typeof GEAR_ITEMS)[number]['key']

export const GEAR_KEYS: GearKey[] = GEAR_ITEMS.map((item) => item.key)

/** The words for a gear key. An unknown key shows as itself. */
export function gearLabel(key: string): string {
  return GEAR_ITEMS.find((item) => item.key === key)?.label ?? key
}

/** Keeps only known keys, once each, in checklist order. */
export function normalizeGear(value: unknown): GearKey[] {
  if (!Array.isArray(value)) return []
  const picked = new Set(value.filter((key): key is GearKey => typeof key === 'string' && (GEAR_KEYS as string[]).includes(key)))
  return GEAR_KEYS.filter((key) => picked.has(key))
}

/** A stored JSON string from the hiker row, tolerant of old or empty values. */
export function parseGear(value: unknown): GearKey[] {
  if (typeof value !== 'string' || !value) return []
  try {
    return normalizeGear(JSON.parse(value))
  } catch {
    return []
  }
}
