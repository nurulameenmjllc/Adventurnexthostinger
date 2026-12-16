import { useEffect, useMemo, useRef, useState } from 'react'

import { normalizePhone } from '../../shared/phone'
import { cx } from '../lib/cx'
import { useFieldId } from './ui'

type CountryCode = { code: string; dial: string; flag: string; name: string }

// Common calling codes. UAE is first because most members use it.
const CALLING_CODES: CountryCode[] = [
  { code: 'AE', dial: '971', flag: '🇦🇪', name: 'United Arab Emirates' },
  { code: 'OM', dial: '968', flag: '🇴🇲', name: 'Oman' },
  { code: 'SA', dial: '966', flag: '🇸🇦', name: 'Saudi Arabia' },
  { code: 'QA', dial: '974', flag: '🇶🇦', name: 'Qatar' },
  { code: 'BH', dial: '973', flag: '🇧🇭', name: 'Bahrain' },
  { code: 'KW', dial: '965', flag: '🇰🇼', name: 'Kuwait' },
  { code: 'IN', dial: '91', flag: '🇮🇳', name: 'India' },
  { code: 'PK', dial: '92', flag: '🇵🇰', name: 'Pakistan' },
  { code: 'PH', dial: '63', flag: '🇵🇭', name: 'Philippines' },
  { code: 'GB', dial: '44', flag: '🇬🇧', name: 'United Kingdom' },
  { code: 'US', dial: '1', flag: '🇺🇸', name: 'United States / Canada' },
  { code: 'JO', dial: '962', flag: '🇯🇴', name: 'Jordan' },
  { code: 'EG', dial: '20', flag: '🇪🇬', name: 'Egypt' },
  { code: 'LB', dial: '961', flag: '🇱🇧', name: 'Lebanon' },
  { code: 'LK', dial: '94', flag: '🇱🇰', name: 'Sri Lanka' },
  { code: 'NP', dial: '977', flag: '🇳🇵', name: 'Nepal' },
  { code: 'BD', dial: '880', flag: '🇧🇩', name: 'Bangladesh' },
  { code: 'ID', dial: '62', flag: '🇮🇩', name: 'Indonesia' },
  { code: 'ZA', dial: '27', flag: '🇿🇦', name: 'South Africa' },
  { code: 'KE', dial: '254', flag: '🇰🇪', name: 'Kenya' },
  { code: 'NG', dial: '234', flag: '🇳🇬', name: 'Nigeria' },
  { code: 'DE', dial: '49', flag: '🇩🇪', name: 'Germany' },
  { code: 'FR', dial: '33', flag: '🇫🇷', name: 'France' },
  { code: 'IT', dial: '39', flag: '🇮🇹', name: 'Italy' },
  { code: 'ES', dial: '34', flag: '🇪🇸', name: 'Spain' },
  { code: 'NL', dial: '31', flag: '🇳🇱', name: 'Netherlands' },
  { code: 'AU', dial: '61', flag: '🇦🇺', name: 'Australia' },
  { code: 'NZ', dial: '64', flag: '🇳🇿', name: 'New Zealand' },
  { code: 'SG', dial: '65', flag: '🇸🇬', name: 'Singapore' },
  { code: 'MY', dial: '60', flag: '🇲🇾', name: 'Malaysia' },
  { code: 'TR', dial: '90', flag: '🇹🇷', name: 'Turkey' },
  { code: 'RU', dial: '7', flag: '🇷🇺', name: 'Russia / Kazakhstan' },
  { code: 'CN', dial: '86', flag: '🇨🇳', name: 'China' },
  { code: 'HK', dial: '852', flag: '🇭🇰', name: 'Hong Kong' },
  { code: 'JP', dial: '81', flag: '🇯🇵', name: 'Japan' },
  { code: 'KR', dial: '82', flag: '🇰🇷', name: 'South Korea' },
  { code: 'BR', dial: '55', flag: '🇧🇷', name: 'Brazil' },
  { code: 'MX', dial: '52', flag: '🇲🇽', name: 'Mexico' },
]

const SORTED_CODES = [...CALLING_CODES].sort((a, b) => b.dial.length - a.dial.length)

function parsePhone(value: string): { dial: string; national: string } {
  const raw = normalizePhone(value) ?? ''
  const digits = raw.startsWith('+') ? raw.slice(1) : raw.replace(/\D/g, '')
  if (!digits) return { dial: '971', national: '' }
  const match = SORTED_CODES.find((c) => digits.startsWith(c.dial))
  if (match) return { dial: match.dial, national: digits.slice(match.dial.length) }
  // Unknown code: keep the full number so existing data is not lost.
  if (raw.startsWith('+')) return { dial: '', national: digits }
  return { dial: '971', national: digits }
}

function buildValue(dial: string, national: string): string {
  const nat = national.replace(/\D/g, '')
  if (!nat && !dial) return ''
  if (!dial) return nat ? `+${nat}` : ''
  return nat ? `+${dial}${nat}` : ''
}

type Props = {
  value: string
  onChange: (value: string) => void
  required?: boolean
  disabled?: boolean
  id?: string
  name?: string
  placeholder?: string
  className?: string
}

export function InternationalPhoneInput({ value, onChange, required, disabled, id, name, placeholder = '501234567', className }: Props) {
  const fieldId = useFieldId()
  const parsed = useMemo(() => parsePhone(value), [value])
  const [dial, setDial] = useState(parsed.dial)
  const [national, setNational] = useState(parsed.national)

  const lastEmitted = useRef<string | null>(null)
  // Sync when the saved value changes from outside (load/reset). Skip our own
  // keystrokes so the cursor never jumps while typing.
  useEffect(() => {
    if (value === lastEmitted.current) return
    const next = parsePhone(value)
    setDial(next.dial)
    setNational(next.national)
  }, [value])

  const inputId = id ?? fieldId
  const selectId = `${inputId}-code`

  function emit(nextDial: string, nextNational: string) {
    const next = buildValue(nextDial, nextNational)
    lastEmitted.current = next
    onChange(next)
  }

  return (
    <div className={cx('flex min-w-0 items-center gap-2', className)}>
      <label className="sr-only" htmlFor={selectId}>Country code</label>
      <select
        id={selectId}
        disabled={disabled}
        required={required}
        value={dial}
        onChange={(e) => {
          const nextDial = e.target.value
          setDial(nextDial)
          emit(nextDial, national)
        }}
        className="h-9 w-[8.5rem] shrink-0 rounded-control border border-line-strong bg-surface px-2 text-[13.5px] text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15 disabled:opacity-60"
        aria-label="Country code"
      >
        <option value="">Code</option>
        {CALLING_CODES.map((c) => (
          <option key={`${c.code}-${c.dial}`} value={c.dial}>
            {c.flag} +{c.dial} {c.code}
          </option>
        ))}
        {dial && !CALLING_CODES.some((c) => c.dial === dial) ? <option value={dial}>+{dial}</option> : null}
      </select>
      <input
        id={inputId}
        name={name}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        disabled={disabled}
        required={required}
        value={national}
        placeholder={placeholder}
        maxLength={20}
        pattern="[0-9]{6,14}"
        title="Enter the phone number digits"
        onChange={(e) => {
          const nextNational = e.target.value.replace(/\D/g, '').slice(0, 14)
          setNational(nextNational)
          emit(dial, nextNational)
        }}
        className="h-9 min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-3 text-[13.5px] text-fg placeholder:text-faint transition-[border-color,box-shadow] focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15 disabled:opacity-60"
      />
    </div>
  )
}
