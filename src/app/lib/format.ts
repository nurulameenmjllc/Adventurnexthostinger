import { formatDmyDate, formatDmyDateTime, formatIsoDmy } from '../../shared/date'

const number = new Intl.NumberFormat('en-US')

export const count = (value: number) => number.format(Math.round(value))

export function km(value: number): string {
  if (!value) return '0 km'
  return `${Number(value.toFixed(2))} km`
}

export function metres(value: number): string {
  return `${count(value)} m`
}

export function feet(value: number): string {
  return `${count(value * 3.28084)} ft`
}

export function duration(minutes: number): string {
  if (!minutes) return '—'
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

export function relativeTime(ts: number, now = Date.now()): string {
  const diff = now - ts
  const minutes = Math.round(diff / 60_000)
  if (Math.abs(minutes) < 1) return 'just now'
  if (Math.abs(minutes) < 60) return minutes > 0 ? `${minutes}m ago` : `in ${-minutes}m`
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return hours > 0 ? `${hours}h ago` : `in ${-hours}h`
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 7) return days > 0 ? `${days}d ago` : `in ${-days}d`
  return formatDateDMY(ts)
}

// DD/MM/YYYY date formatting (site-wide standard). One shared helper pair
// lives in src/shared/date.ts so the app, mail and manifest cannot drift apart.
export const formatDateDMY = (ts: number, zone?: string | null) => formatDmyDate(ts, zone)
export const formatDateTimeDMY = (ts: number, zone?: string | null) => formatDmyDateTime(ts, zone)

/** The site's date: DD/MM/YYYY. */
export const fullDate = (ts: number) => formatDateDMY(ts)
export const monthShort = (ts: number) => new Date(ts).toLocaleDateString('en-US', { month: 'short' }).toUpperCase()
/** "December 2026" as seen in the trip's own zone, not the viewer's device. */
export const monthYearIn = (ts: number, zone?: string | null) =>
  new Date(ts).toLocaleDateString('en-US', { month: 'long', year: 'numeric', ...(zone ? { timeZone: zone } : {}) })
export const dayNumber = (ts: number) => String(new Date(ts).getDate())
export const timeOfDay = (ts: number) =>
  new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

export function dateTime(ts: number): string {
  return `${formatDateDMY(ts)} ${timeOfDay(ts)}`
}

/** Turns a YYYY-MM-DD logbook date into "DD/MM/YYYY". */
export function hikedOnLabel(iso: string): string {
  return formatIsoDmy(iso)
}

export const yearOf = (iso: string) => iso.slice(0, 4)

export function untilLabel(ts: number): string {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const days = Math.round((new Date(ts).setHours(0, 0, 0, 0) - start.getTime()) / 86_400_000)
  if (days < 0) return 'past'
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days < 7) return `in ${days} days`
  const weeks = Math.round(days / 7)
  return weeks === 1 ? 'next week' : `in ${weeks} weeks`
}

export const plural = (value: number, one: string, many: string) => (value === 1 ? one : many)

export const toDateInput = (ts: number | null) =>
  ts ? new Date(ts - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : ''

export const fromDateInput = (value: string) => (value ? new Date(`${value}T09:00:00`).getTime() : null)

export function toDateTimeInput(ts: number | null): string {
  if (!ts) return ''
  const date = new Date(ts - new Date().getTimezoneOffset() * 60_000)
  return date.toISOString().slice(0, 16)
}

export function fromDateTimeInput(value: string): number | null {
  if (!value) return null
  const ts = new Date(value).getTime()
  return Number.isNaN(ts) ? null : ts
}

/** IANA zone of this device, e.g. "Asia/Dubai". */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function zoneParts(ts: number, zone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ts))
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: pick('year'), month: pick('month'), day: pick('day'), hour: pick('hour'), minute: pick('minute'), second: pick('second') }
}

/** How far `zone` is ahead of UTC at `ts`, in milliseconds. */
export function zoneOffset(ts: number, zone: string): number {
  const p = zoneParts(ts, zone)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000
}

/** Reads a datetime-local value as a wall clock in `zone`. */
export function zonedDateTimeInput(value: string, zone?: string | null): number | null {
  if (!value) return null
  if (!zone) return fromDateTimeInput(value)
  const [datePart, timePart = '00:00'] = value.split('T')
  const [y, m, d] = datePart.split('-').map(Number)
  const [h, mi] = timePart.split(':').map(Number)
  const wall = Date.UTC(y, (m ?? 1) - 1, d ?? 1, h ?? 0, mi ?? 0)
  const first = wall - zoneOffset(wall, zone)
  const settled = wall - zoneOffset(first, zone)
  return Number.isNaN(settled) ? null : settled
}

/** datetime-local value for `ts`, shown as the wall clock in `zone`. */
export function toZonedDateTimeInput(ts: number | null, zone?: string | null): string {
  if (!ts) return ''
  if (!zone) return toDateTimeInput(ts)
  const p = zoneParts(ts, zone)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`
}

/** Short zone name such as "GST" or "GMT+4", or '' when no zone is set. */
export function zoneLabel(zone?: string | null, ts = Date.now()): string {
  if (!zone) return ''
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }).formatToParts(new Date(ts))
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? zone
  } catch {
    return zone
  }
}

export const fullDateIn = (ts: number, zone?: string | null) => formatDateDMY(ts, zone)

export const timeOfDayIn = (ts: number, zone?: string | null) =>
  new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) })

export const monthShortIn = (ts: number, zone?: string | null) =>
  new Date(ts).toLocaleDateString('en-US', { month: 'short', ...(zone ? { timeZone: zone } : {}) }).toUpperCase()

/** Weekday abbreviation (SUN, MON, …) in the hike's own time zone. */
export const weekdayShortIn = (ts: number, zone?: string | null) => {
  try {
    return new Date(ts).toLocaleDateString('en-US', { weekday: 'short', ...(zone ? { timeZone: zone } : {}) }).toUpperCase()
  } catch {
    return new Date(ts).toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()
  }
}

/** Short day/month in DD/MM style (no year); used where space is tight. */
export const monthDayIn = (ts: number, zone?: string | null) => {
  try {
    return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', ...(zone ? { timeZone: zone } : {}) }).format(new Date(ts))
  } catch {
    return formatDateDMY(ts, zone).slice(0, 5)
  }
}

export const dayNumberIn = (ts: number, zone?: string | null) =>
  String(Number(new Date(ts).toLocaleDateString('en-US', { day: 'numeric', ...(zone ? { timeZone: zone } : {}) })))

export function avatarUrl(hiker: { sub: string; avatarKey?: string | null }, size?: number): string | null {
  if (!hiker.avatarKey) return null
  const params = new URLSearchParams()
  params.set('v', hiker.avatarKey.split('/').at(-1) ?? '')
  if (size && [32, 64, 128, 256].includes(size)) params.set('size', String(size))
  return `/api/avatars/${encodeURIComponent(hiker.sub)}?${params.toString()}`
}
