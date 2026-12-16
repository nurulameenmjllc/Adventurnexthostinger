/**
 * Forecast helpers for a hike's start time.
 *
 * Pure functions only: the network lives in `src/app/lib/forecast.ts` and the
 * rendering in `src/app/components/trip-forecast.tsx`, so the heat rule and the
 * place lookup can be tested without a browser.
 */

/** The hard warning threshold: at or above this, the hike page says so loudly. */
export const HEAT_WARNING_C = 40

/** Open-Meteo forecasts run about sixteen days ahead; past that there is none. */
export const FORECAST_HORIZON_DAYS = 15

export const DEFAULT_TIMEZONE = 'Asia/Dubai'

export interface PlaceCoords {
  name: string
  lat: number
  lon: number
}

/**
 * Coarse gazetteer for the places this club actually walks. The forecast grid is
 * a few kilometres wide, so the nearest town or emirate is accurate enough; the
 * point is to read the right climate zone, not the exact car park.
 */
const PLACES: { name: string; lat: number; lon: number; keys: string[]; emirate?: boolean }[] = [
  { name: 'Hatta', lat: 24.8029, lon: 56.1157, keys: ['hatta'] },
  { name: 'Suhayla, Hatta', lat: 24.79, lon: 56.09, keys: ['suhayla'] },
  { name: 'Kalba', lat: 25.0636, lon: 56.3569, keys: ['kalba'] },
  { name: 'Khorfakkan', lat: 25.3392, lon: 56.3571, keys: ['khorfakkan', 'khor fakkan'] },
  { name: 'Rafisah Dam', lat: 25.32, lon: 56.38, keys: ['rafisah', 'rafisa'] },
  { name: 'Jebel Jais', lat: 25.9533, lon: 56.1362, keys: ['jebel jais', 'jais'] },
  { name: 'Masfout', lat: 24.7594, lon: 56.0503, keys: ['masfout'] },
  { name: 'Wadi Shawka', lat: 25.097, lon: 55.978, keys: ['wadi shawka', 'wadi shawkha', 'shawka', 'shawkha'] },
  { name: 'Wadi Diftah', lat: 25.83, lon: 56.03, keys: ['wadi diftah', 'diftah'] },
  { name: 'Wadi Al Museili', lat: 25.85, lon: 56.03, keys: ['museili', 'musaili'] },
  { name: 'Wadi Huwaylath', lat: 25.9, lon: 56.05, keys: ['huwaylath', 'huwaylat'] },
  { name: 'Wadi Kub', lat: 25.7, lon: 56.04, keys: ['wadi kub'] },
  { name: 'Wadi Shees', lat: 25.29, lon: 56.2, keys: ['wadi shees', 'shees'] },
  { name: 'Meliha', lat: 25.1, lon: 55.85, keys: ['meliha', 'maleha'] },
  { name: 'Dahir, Fujairah', lat: 25.13, lon: 56.28, keys: ['dahir'] },
  { name: 'Madha', lat: 25.28, lon: 56.28, keys: ['madha'] },
  { name: 'Musandam', lat: 26.15, lon: 56.3, keys: ['musandam'] },
  { name: 'Kholaiban', lat: 25.2, lon: 55.9, keys: ['kholaiban', 'khulaiban'] },
  { name: 'Kite Beach, Dubai', lat: 25.205, lon: 55.245, keys: ['kite beach'] },
  { name: 'Al Mamzar', lat: 25.29, lon: 55.35, keys: ['mamzar'] },
  { name: 'Al Garhoud', lat: 25.24, lon: 55.34, keys: ['garhoud'] },
  { name: 'Al Rigga', lat: 25.26, lon: 55.32, keys: ['rigga'] },
  { name: 'Dubai Media City', lat: 25.09, lon: 55.15, keys: ['media city'] },
  { name: 'Downtown Dubai', lat: 25.197, lon: 55.274, keys: ['downtown dubai', 'burj khalifa'] },
  { name: 'Deira, Dubai', lat: 25.266, lon: 55.321, keys: ['deira'] },
  { name: 'Abu Dhabi', lat: 24.4539, lon: 54.3773, keys: ['abu dhabi'], emirate: true },
  { name: 'Al Ain', lat: 24.2075, lon: 55.7447, keys: ['al ain'], emirate: true },
  { name: 'Ajman', lat: 25.4052, lon: 55.5136, keys: ['ajman'], emirate: true },
  { name: 'Umm Al Quwain', lat: 25.5647, lon: 55.5533, keys: ['umm al quwain', 'um al quwain'], emirate: true },
  { name: 'Ras Al Khaimah', lat: 25.7895, lon: 55.9432, keys: ['ras al khaimah', 'ras alkhaimah'], emirate: true },
  { name: 'Fujairah', lat: 25.1288, lon: 56.3265, keys: ['fujairah'], emirate: true },
  { name: 'Sharjah', lat: 25.3463, lon: 55.4209, keys: ['sharjah'], emirate: true },
  { name: 'Dubai', lat: 25.2048, lon: 55.2708, keys: ['dubai'], emirate: true },
]

/**
 * Named places are tried before emirates, so "Wadi Shawkha, Ras Al Khaimah"
 * reads as the wadi; within a group the longer key wins, so "Wadi Shawka" beats
 * "Shawka" and "Downtown Dubai" beats "Dubai".
 */
const MATCHERS = PLACES.flatMap((place) => place.keys.map((key) => ({ key, place }))).sort((a, b) => {
  const tier = Number(Boolean(a.place.emirate)) - Number(Boolean(b.place.emirate))
  return tier !== 0 ? tier : b.key.length - a.key.length
})

/**
 * Where to read the forecast for, from the free text members actually type.
 * The meeting point is checked before the region because it is the more precise
 * of the two, and a name with no UAE place in it returns null rather than a
 * forecast for the wrong country.
 */
export function placeCoords(
  meetingPoint: string | null | undefined,
  region: string | null | undefined,
): PlaceCoords | null {
  const text = `${meetingPoint ?? ''} ${region ?? ''}`.toLowerCase()
  if (!text.trim()) return null
  for (const { key, place } of MATCHERS) {
    if (text.includes(key)) return { name: place.name, lat: place.lat, lon: place.lon }
  }
  return null
}

/** The wall-clock pieces of a moment in the hike's own time zone. */
export function localParts(ts: number, zone?: string | null) {
  const timeZone = zone || DEFAULT_TIMEZONE
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ts))
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  const rawHour = get('hour')
  return {
    // en-CA gives YYYY-MM-DD, which is the shape Open-Meteo's daily rows use.
    date: `${get('year')}-${get('month')}-${get('day')}`,
    // Some engines print midnight as 24; Open-Meteo never does.
    hour: rawHour === '24' ? '00' : rawHour,
    minute: get('minute'),
  }
}

/** "Sat 28 November" in the hike's own zone. */
export function localDayLabel(ts: number, zone?: string | null): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone || DEFAULT_TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(ts))
}

export interface ForecastPayload {
  hourly?: { time?: string[]; temperature_2m?: (number | null)[] }
  daily?: {
    time?: string[]
    temperature_2m_max?: (number | null)[]
    temperature_2m_min?: (number | null)[]
    weather_code?: (number | null)[]
  }
}

export interface TripForecast {
  /** Local date of the hike, YYYY-MM-DD. */
  date: string
  dayLabel: string
  /** Start time as HH:MM in the hike's zone. */
  clock: string
  maxC: number
  minC: number | null
  /** Temperature at the start hour; null when the hourly row is missing. */
  atStartC: number | null
  code: number
}

function num(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null
}

/**
 * Reads the day's summary and the temperature at the meeting time. Returns null
 * when the payload has no row for that date, so the caller can show nothing
 * rather than a forecast for the wrong day.
 */
export function forecastFromPayload(
  payload: ForecastPayload,
  meetAt: number,
  zone?: string | null,
): TripForecast | null {
  const { date, hour, minute } = localParts(meetAt, zone)
  const daily = payload.daily
  const index = daily?.time?.indexOf(date) ?? -1
  if (!daily || index < 0) return null
  const maxC = num(daily.temperature_2m_max?.[index])
  if (maxC === null) return null

  let atStartC: number | null = null
  const times = payload.hourly?.time
  const temps = payload.hourly?.temperature_2m
  if (times && temps) {
    const target = `${date}T${hour}:00`
    let start = times.indexOf(target)
    // A missing exact hour falls back to the next one in the day, which is the
    // temperature around the time people set off.
    if (start < 0) start = times.findIndex((time) => time >= target && time.startsWith(date))
    if (start >= 0) atStartC = num(temps[start])
  }

  return {
    date,
    dayLabel: localDayLabel(meetAt, zone),
    clock: `${hour}:${minute}`,
    maxC,
    minC: num(daily.temperature_2m_min?.[index]),
    atStartC,
    code: Number(daily.weather_code?.[index] ?? 0),
  }
}

/** The one rule that matters: a forecast at or above 40 °C is a hard warning. */
export function isHeatWarning(maxC: number): boolean {
  return maxC >= HEAT_WARNING_C
}

/** Whole days from today's local date to the hike's, both in the hike's zone. */
export function daysUntil(meetAt: number, zone?: string | null, now: number = Date.now()): number {
  const day = localParts(meetAt, zone).date
  const today = localParts(now, zone).date
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}
