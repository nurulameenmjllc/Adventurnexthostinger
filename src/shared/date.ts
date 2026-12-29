/** Shared DD/MM/YYYY date helpers. No React, so worker and app can both use them. */

export function formatDmyParts(day: number, month: number, year: number): string {
  const dd = String(day).padStart(2, '0')
  const mm = String(month).padStart(2, '0')
  return `${dd}/${mm}/${year}`
}

export function formatDmyDate(ts: number, zone?: string | null): string {
  try {
    const opts: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric', ...(zone ? { timeZone: zone } : {}) }
    const parts = new Intl.DateTimeFormat('en-GB', opts).formatToParts(new Date(ts))
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
    const dd = get('day')
    const mm = get('month')
    const yy = get('year')
    if (dd && mm && yy) return `${dd}/${mm}/${yy}`
  } catch {
    /* fall through */
  }
  const d = new Date(ts)
  return formatDmyParts(d.getDate(), d.getMonth() + 1, d.getFullYear())
}

export function formatDmyDateTime(ts: number, zone?: string | null): string {
  try {
    const opts: Intl.DateTimeFormatOptions = {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
      ...(zone ? { timeZone: zone } : {}),
    }
    const parts = new Intl.DateTimeFormat('en-GB', opts).formatToParts(new Date(ts))
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
    const dd = get('day'); const mm = get('month'); const yy = get('year'); const hh = get('hour'); const mi = get('minute')
    if (dd && mm && yy && hh && mi) return `${dd}/${mm}/${yy} ${hh}:${mi}`
  } catch {
    /* fall through */
  }
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${formatDmyParts(d.getDate(), d.getMonth() + 1, d.getFullYear())} ${hh}:${mi}`
}

/** The member's local calendar day (YYYY-MM-DD) for a moment, using the hike's own zone. */
export function localDay(ts: number, timeZone: string | null | undefined): string {
  const date = new Date(ts)
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
    const day = `${get('year')}-${get('month')}-${get('day')}`
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day
  } catch {
    // An unknown zone falls back to UTC rather than failing the request.
  }
  return date.toISOString().slice(0, 10)
}

/** YYYY-MM-DD -> DD/MM/YYYY. Returns the input when it is not a date. */
export function formatIsoDmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim())
  if (!m) return iso
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3])
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return iso
  return `${m[3]}/${m[2]}/${m[1]}`
}

/** True when y/m/d is a real calendar date. */
function isRealDate(year: number, month: number, day: number): boolean {
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const dt = new Date(Date.UTC(year, month - 1, day))
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day
}

/** YYYY-MM-DD -> DD/MM/YYYY for a date input box. Empty string when missing or invalid. */
export function isoDateToDmyInput(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? '').trim())
  if (!m) return ''
  if (!isRealDate(Number(m[1]), Number(m[2]), Number(m[3]))) return ''
  return `${m[3]}/${m[2]}/${m[1]}`
}

/** DD/MM/YYYY (or D/M/YYYY, with / . or -; also DDMMYYYY) -> YYYY-MM-DD. Null when invalid. */
export function dmyInputToIso(text: string): string | null {
  const raw = String(text ?? '').trim()
  let parts: string[]
  if (/^\d{8}$/.test(raw)) parts = [raw.slice(0, 2), raw.slice(2, 4), raw.slice(4, 8)]
  else parts = raw.split(/[\/.-]/)
  if (parts.length !== 3) return null
  const [dd, mm, yyyy] = parts.map((part) => part.trim())
  if (!/^\d{1,2}$/.test(dd) || !/^\d{1,2}$/.test(mm) || !/^\d{4}$/.test(yyyy)) return null
  const day = Number(dd); const month = Number(mm); const year = Number(yyyy)
  if (!isRealDate(year, month, day)) return null
  return `${yyyy}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** HH:MM or H:MM (24-hour; also HH.MM or HHMM) -> HH:MM. Null when invalid. */
export function timeInputToHm(text: string): string | null {
  const raw = String(text ?? '').trim()
  let hour = NaN
  let minute = NaN
  const spaced = /^(\d{1,2})[:.](\d{2})$/.exec(raw)
  if (spaced) {
    hour = Number(spaced[1]); minute = Number(spaced[2])
  } else {
    const compact = /^(\d{2})(\d{2})$/.exec(raw)
    if (!compact) return null
    hour = Number(compact[1]); minute = Number(compact[2])
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** YYYY-MM -> MM/YYYY for a month input box. Empty string when missing or invalid. */
export function isoMonthToMyInput(value: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(value ?? '').trim())
  if (!m) return ''
  const month = Number(m[2])
  if (month < 1 || month > 12) return ''
  return `${m[2]}/${m[1]}`
}

/** MM/YYYY (with / . or -) -> YYYY-MM. Null when invalid. */
export function myInputToIsoMonth(text: string): string | null {
  const parts = String(text ?? '').trim().split(/[\/.-]/)
  if (parts.length !== 2) return null
  const [mm, yyyy] = parts.map((part) => part.trim())
  if (!/^\d{1,2}$/.test(mm) || !/^\d{4}$/.test(yyyy)) return null
  const month = Number(mm)
  if (month < 1 || month > 12) return null
  return `${yyyy}-${String(month).padStart(2, '0')}`
}
