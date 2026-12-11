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

/** YYYY-MM-DD -> DD/MM/YYYY. Returns the input when it is not a date. */
export function formatIsoDmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim())
  if (!m) return iso
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3])
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return iso
  return `${m[3]}/${m[2]}/${m[1]}`
}
