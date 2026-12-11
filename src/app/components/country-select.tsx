import { canonicalCountry, COUNTRIES, HOME_COUNTRIES } from '../../shared/community'
import { Select } from './ui'

/**
 * A saved country that is not in the shared list: an import, or a name typed
 * before these were drop-downs. It is kept as an option so editing never drops
 * or silently changes it. A name the list has renamed (the old 'Congo') is not
 * unlisted: it edits as the entry it stood for.
 */
export function isUnlistedCountry(value: string): boolean {
  const named = canonicalCountry(value)
  return Boolean(named) && !COUNTRIES.includes(named)
}

/**
 * The one country picker: registration, settings and the trail form all render
 * this, so the wording and the order cannot drift apart again. The countries
 * the club hikes in come first, the rest of the world follows in one group, and
 * a value that is not in the list stays selectable and is explained underneath.
 * The placeholder and any helper text belong to this component, so call sites
 * pass the field's label and nothing else.
 */
export function CountrySelect({
  value,
  onChange,
  required,
  disabled,
  name,
}: {
  value: string
  onChange: (value: string) => void
  required?: boolean
  disabled?: boolean
  name?: string
}) {
  const typed = canonicalCountry(value)
  const unlisted = isUnlistedCountry(typed)
  const others = COUNTRIES.filter((country) => !HOME_COUNTRIES.includes(country))
  return (
    <>
      <Select value={typed} name={name} required={required} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a country…</option>
        {unlisted && <option value={typed}>{typed} (not in the list)</option>}
        {HOME_COUNTRIES.map((country) => (
          <option key={country} value={country}>
            {country}
          </option>
        ))}
        {others.length > 0 && (
          <optgroup label="All countries">
            {others.map((country) => (
              <option key={country} value={country}>
                {country}
              </option>
            ))}
          </optgroup>
        )}
      </Select>
      {unlisted && (
        <span className="text-[12px] text-faint">A saved value that is not in the list — it is kept until you pick a country.</span>
      )}
    </>
  )
}
