import { useEffect, useMemo, useRef, useState } from 'react'

import { normalizePhone } from '../../shared/phone'
import { cx } from '../lib/cx'
import { useFieldId } from './ui'

type CountryCode = { code: string; dial: string; flag: string; name: string }

function flagFor(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return '🏳️'
  return String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65))
}

// Every country and territory with its calling code. The countries the club
// hikes in and other common ones come first; the rest follow by name.
const RAW_CALLING_CODES = `
AE|971|United Arab Emirates
OM|968|Oman
SA|966|Saudi Arabia
QA|974|Qatar
BH|973|Bahrain
KW|965|Kuwait
IN|91|India
PK|92|Pakistan
PH|63|Philippines
GB|44|United Kingdom
US|1|United States
CA|1|Canada
JO|962|Jordan
EG|20|Egypt
LB|961|Lebanon
LK|94|Sri Lanka
NP|977|Nepal
BD|880|Bangladesh
ID|62|Indonesia
ZA|27|South Africa
KE|254|Kenya
NG|234|Nigeria
DE|49|Germany
FR|33|France
IT|39|Italy
ES|34|Spain
NL|31|Netherlands
AU|61|Australia
NZ|64|New Zealand
SG|65|Singapore
MY|60|Malaysia
TR|90|Turkey
RU|7|Russia
KZ|7|Kazakhstan
CN|86|China
HK|852|Hong Kong
JP|81|Japan
KR|82|South Korea
BR|55|Brazil
MX|52|Mexico
AF|93|Afghanistan
AX|358|Åland Islands
AL|355|Albania
DZ|213|Algeria
AS|1|American Samoa
AD|376|Andorra
AO|244|Angola
AI|1|Anguilla
AQ|672|Antarctica
AG|1|Antigua and Barbuda
AR|54|Argentina
AM|374|Armenia
AW|297|Aruba
AT|43|Austria
AZ|994|Azerbaijan
BS|1|Bahamas
BB|1|Barbados
BY|375|Belarus
BE|32|Belgium
BZ|501|Belize
BJ|229|Benin
BM|1|Bermuda
BT|975|Bhutan
BO|591|Bolivia
BA|387|Bosnia and Herzegovina
BW|267|Botswana
BV|47|Bouvet Island
IO|246|British Indian Ocean Territory
VG|1|British Virgin Islands
BN|673|Brunei
BG|359|Bulgaria
BF|226|Burkina Faso
BI|257|Burundi
CV|238|Cabo Verde
KH|855|Cambodia
CM|237|Cameroon
BQ|599|Caribbean Netherlands
KY|1|Cayman Islands
CF|236|Central African Republic
TD|235|Chad
CL|56|Chile
CX|61|Christmas Island
CC|61|Cocos (Keeling) Islands
CO|57|Colombia
KM|269|Comoros
CK|682|Cook Islands
CR|506|Costa Rica
CI|225|Côte d'Ivoire
HR|385|Croatia
CU|53|Cuba
CW|599|Curaçao
CY|357|Cyprus
CZ|420|Czech Republic
DK|45|Denmark
DJ|253|Djibouti
DM|1|Dominica
DO|1|Dominican Republic
CD|243|DR Congo
EC|593|Ecuador
SV|503|El Salvador
GQ|240|Equatorial Guinea
ER|291|Eritrea
EE|372|Estonia
SZ|268|Eswatini
ET|251|Ethiopia
FK|500|Falkland Islands
FO|298|Faroe Islands
FJ|679|Fiji
FI|358|Finland
GF|594|French Guiana
PF|689|French Polynesia
TF|262|French Southern Territories
GA|241|Gabon
GM|220|Gambia
GE|995|Georgia
GH|233|Ghana
GI|350|Gibraltar
GR|30|Greece
GL|299|Greenland
GD|1|Grenada
GP|590|Guadeloupe
GU|1|Guam
GT|502|Guatemala
GG|44|Guernsey
GN|224|Guinea
GW|245|Guinea-Bissau
GY|592|Guyana
HT|509|Haiti
HM|672|Heard Island and McDonald Islands
HN|504|Honduras
HU|36|Hungary
IS|354|Iceland
IR|98|Iran
IQ|964|Iraq
IE|353|Ireland
IM|44|Isle of Man
IL|972|Israel
JM|1|Jamaica
JE|44|Jersey
KI|686|Kiribati
XK|383|Kosovo
KG|996|Kyrgyzstan
LA|856|Laos
LV|371|Latvia
LS|266|Lesotho
LR|231|Liberia
LY|218|Libya
LI|423|Liechtenstein
LT|370|Lithuania
LU|352|Luxembourg
MO|853|Macau
MG|261|Madagascar
MW|265|Malawi
MV|960|Maldives
ML|223|Mali
MT|356|Malta
MH|692|Marshall Islands
MQ|596|Martinique
MR|222|Mauritania
MU|230|Mauritius
YT|262|Mayotte
FM|691|Micronesia
MD|373|Moldova
MC|377|Monaco
MN|976|Mongolia
ME|382|Montenegro
MS|1|Montserrat
MA|212|Morocco
MZ|258|Mozambique
MM|95|Myanmar
NA|264|Namibia
NR|674|Nauru
NC|687|New Caledonia
NI|505|Nicaragua
NE|227|Niger
NU|683|Niue
NF|672|Norfolk Island
KP|850|North Korea
MK|389|North Macedonia
MP|1|Northern Mariana Islands
NO|47|Norway
PW|680|Palau
PS|970|Palestine
PA|507|Panama
PG|675|Papua New Guinea
PY|595|Paraguay
PE|51|Peru
PN|64|Pitcairn Islands
PL|48|Poland
PT|351|Portugal
PR|1|Puerto Rico
CG|242|Republic of the Congo
RE|262|Réunion
RO|40|Romania
RW|250|Rwanda
BL|590|Saint Barthélemy
SH|290|Saint Helena
KN|1|Saint Kitts and Nevis
LC|1|Saint Lucia
MF|590|Saint Martin
PM|508|Saint Pierre and Miquelon
VC|1|Saint Vincent and the Grenadines
WS|685|Samoa
SM|378|San Marino
ST|239|Sao Tome and Principe
SN|221|Senegal
RS|381|Serbia
SC|248|Seychelles
SL|232|Sierra Leone
SX|1|Sint Maarten
SK|421|Slovakia
SI|386|Slovenia
SB|677|Solomon Islands
SO|252|Somalia
GS|500|South Georgia
SS|211|South Sudan
SD|249|Sudan
SR|597|Suriname
SJ|47|Svalbard and Jan Mayen
SE|46|Sweden
CH|41|Switzerland
SY|963|Syria
TW|886|Taiwan
TJ|992|Tajikistan
TZ|255|Tanzania
TH|66|Thailand
TL|670|Timor-Leste
TG|228|Togo
TK|690|Tokelau
TO|676|Tonga
TT|1|Trinidad and Tobago
TN|216|Tunisia
TM|993|Turkmenistan
TC|1|Turks and Caicos Islands
TV|688|Tuvalu
VI|1|U.S. Virgin Islands
UG|256|Uganda
UA|380|Ukraine
UM|1|United States Minor Outlying Islands
UY|598|Uruguay
UZ|998|Uzbekistan
VU|678|Vanuatu
VA|39|Vatican City
VE|58|Venezuela
VN|84|Vietnam
WF|681|Wallis and Futuna
EH|212|Western Sahara
YE|967|Yemen
ZM|260|Zambia
ZW|263|Zimbabwe
`
  .trim()
  .split('\n')
  .map((line) => {
    const [code, dial, ...name] = line.split('|')
    return { code, dial, flag: flagFor(code), name: name.join('|') }
  })

const CALLING_CODES: CountryCode[] = RAW_CALLING_CODES

const SORTED_CODES = [...CALLING_CODES].sort((a, b) => b.dial.length - a.dial.length)

function parsePhone(value: string): { code: string; dial: string; national: string } {
  const raw = normalizePhone(value) ?? ''
  const digits = raw.startsWith('+') ? raw.slice(1) : raw.replace(/\D/g, '')
  if (!digits) return { code: 'AE', dial: '971', national: '' }
  const match = SORTED_CODES.find((c) => digits.startsWith(c.dial))
  if (match) return { code: match.code, dial: match.dial, national: digits.slice(match.dial.length) }
  // Unknown code: keep the full number so existing data is not lost.
  if (raw.startsWith('+')) return { code: '', dial: '', national: digits }
  return { code: 'AE', dial: '971', national: digits }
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
  const [selectedCode, setSelectedCode] = useState(parsed.code)
  const [dial, setDial] = useState(parsed.dial)
  const [national, setNational] = useState(parsed.national)

  const lastEmitted = useRef<string | null>(null)
  // Sync when the saved value changes from outside (load/reset). Skip our own
  // keystrokes so the cursor never jumps while typing.
  useEffect(() => {
    if (value === lastEmitted.current) return
    const next = parsePhone(value)
    setSelectedCode(next.code)
    setDial(next.dial)
    setNational(next.national)
  }, [value])

  const inputId = id ?? fieldId
  const selectId = `${inputId}-code`
  const selectValue = selectedCode || (dial ? `?${dial}` : '')

  function emit(nextDial: string, nextNational: string) {
    const next = buildValue(nextDial, nextNational)
    lastEmitted.current = next
    onChange(next)
  }

  return (
    <div className={cx('flex min-w-0 items-center gap-2', className)}>
      <label className="sr-only" htmlFor={selectId}>
        Country code
      </label>
      <select
        id={selectId}
        disabled={disabled}
        required={required}
        value={selectValue}
        onChange={(e) => {
          const nextCode = e.target.value
          if (!nextCode || nextCode.startsWith('?')) return
          const country = CALLING_CODES.find((c) => c.code === nextCode)
          if (!country) return
          setSelectedCode(country.code)
          setDial(country.dial)
          emit(country.dial, national)
        }}
        className="h-9 w-[9rem] shrink-0 rounded-control border border-line-strong bg-surface px-2 text-[13.5px] text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15 disabled:opacity-60 sm:w-[10.5rem]"
        aria-label="Country code"
      >
        <option value="">Code</option>
        {CALLING_CODES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.flag} +{c.dial} {c.name}
          </option>
        ))}
        {dial && !CALLING_CODES.some((c) => c.dial === dial) ? <option value={`?${dial}`}>+{dial}</option> : null}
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
