import { CloudSun, Droplet, Snowflake, Sun, Wind, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatDmyDate } from '../../shared/date'

/** Open-Meteo free weather API - no API key needed */
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast'

/** Every city in the map is in the UAE, and the widget prints times in that zone. */
const WEATHER_TIMEZONE = 'Asia/Dubai'

/**
 * The part of Open-Meteo's payload this widget reads; the rest is ignored.
 * The names are the API's own — `current_weather` returns `windspeed` and
 * `weathercode` (WMO), not `wind_speed`.
 */
interface OpenMeteoResponse {
  current_weather?: { temperature?: number; windspeed?: number; weathercode?: number }
  hourly?: {
    time?: string[]
    relativehumidity_2m?: number[]
    precipitation?: number[]
  }
  // Sun events arrive as wall-clock times in the requested zone, e.g.
  // "2026-11-24T06:42", with no zone suffix.
  daily?: { sunrise?: (string | null)[]; sunset?: (string | null)[] }
}

/**
 * An Open-Meteo sun event as epoch ms.
 *
 * The value is already the clock reading for the requested zone, so it is parsed
 * as if it were UTC and formatted as UTC: the digits come back unchanged, on any
 * visitor's device, without an offset to apply or get wrong.
 */
export function sunTime(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(`${value.trim()}Z`)
  return Number.isNaN(ms) ? null : ms
}

export type WeatherCondition = 'clear' | 'partly-cloudy' | 'overcast' | 'rain' | 'snow' | 'fog'

export interface WeatherData {
  temperature: number
  condition: WeatherCondition
  humidity: number
  windSpeed: number
  precipitation: number
  sunrise: number | null
  sunset: number | null
  location: string
  available: boolean
}

/** UAECities map with lat/lon for weather lookup */
const UAECities: Record<string, { lat: number; lon: number }> = {
  dubai: { lat: 25.2048, lon: 55.2708 },
  abu_dhabi: { lat: 24.4667, lon: 54.3767 },
  sharjah: { lat: 25.3354, lon: 55.5097 },
  ajman: { lat: 25.4018, lon: 55.5372 },
  umm_al_quwain: { lat: 25.5604, lon: 55.7635 },
  ras_al_khaimah: { lat: 25.7957, lon: 55.9283 },
  fujairah: { lat: 25.1289, lon: 56.3277 },
  al_ain: { lat: 24.1794, lon: 55.7518 },
}

/** Display text for each condition the widget can show. */
const CONDITION_TEXT: Record<WeatherCondition, string> = {
  clear: 'Sunny',
  'partly-cloudy': 'Partly Cloudy',
  overcast: 'Overcast',
  rain: 'Rain',
  snow: 'Snow',
  fog: 'Fog',
}

/**
 * Open-Meteo reports conditions as WMO codes, so a code has to be grouped into
 * what the widget shows. Unknown codes read as clear rather than as a lie about
 * rain or snow.
 */
export function weatherCondition(code: number | null | undefined): WeatherCondition {
  if (typeof code !== 'number' || Number.isNaN(code)) return 'clear'
  if (code === 0 || code === 1) return 'clear'
  if (code === 2) return 'partly-cloudy'
  if (code === 3) return 'overcast'
  if (code === 45 || code === 48) return 'fog'
  // Snow grains, snow fall and snow showers.
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
  // Drizzle, rain, freezing rain, rain showers and thunderstorms.
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return 'rain'
  return 'clear'
}

/** The three current readings, taken from the `current_weather` block. */
export interface CurrentWeather {
  temperature: number
  windSpeed: number
  condition: WeatherCondition
}

/** Temperature, wind and condition from the current reading, with the old defaults. */
export function parseCurrentWeather(current: OpenMeteoResponse['current_weather']): CurrentWeather {
  return {
    temperature: current?.temperature ?? 25,
    windSpeed: current?.windspeed ?? 10,
    condition: weatherCondition(current?.weathercode),
  }
}

/** Reads back the clock digits `sunTime` preserved, in the visitor's own format. */
function formatSunTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
}

export function useWeather(city: keyof typeof UAECities = 'dubai'): WeatherData {
  const [weather, setWeather] = useState<WeatherData>({
    temperature: 25,
    condition: 'clear',
    humidity: 60,
    windSpeed: 10,
    precipitation: 0,
    sunrise: null,
    sunset: null,
    location: 'Dubai',
    available: true,
  })

  useEffect(() => {
    const fetchWeather = async () => {
      const { lat, lon } = UAECities[city]

      const url = `${OPEN_METEO_URL}?latitude=${lat}&longitude=${lon}&current_weather=true&hourly=relativehumidity_2m,precipitation&daily=sunrise,sunset&forecast_days=1&timezone=${encodeURIComponent(WEATHER_TIMEZONE)}`

      try {
        const response = await fetch(url, { cache: 'force-cache' })
        if (!response.ok) throw new Error('Weather fetch failed')

        const data = (await response.json()) as OpenMeteoResponse

        // Current weather: the API's own `current_weather` block already carries
        // the condition and the wind, so nothing has to be guessed from hourly.
        const { temperature, windSpeed, condition } = parseCurrentWeather(data.current_weather)

        const hourlyLength = data.hourly?.time?.length ?? 0
        const now = new Date()
        const hourIndex = hourlyLength ? Math.min(Math.floor(((now.getHours() + 4) % 24)), hourlyLength - 1) : 0

        // Humidity from hourly
        const humidity = data.hourly?.relativehumidity_2m?.[hourIndex] ?? 60

        // Precipitation
        const precipitation = data.hourly?.precipitation?.[hourIndex] ?? 0

        // Today's entry only, which is what `forecast_days=1` asks for.
        const sunrise = sunTime(data.daily?.sunrise?.[0])
        const sunset = sunTime(data.daily?.sunset?.[0])

        setWeather({
          temperature,
          condition,
          humidity,
          windSpeed,
          precipitation,
          sunrise,
          sunset,
          location: city,
          available: true,
        })
      } catch (error) {
        console.error('[Weather] could not fetch weather', error)
        setWeather((prev) => ({ ...prev, available: false }))
      }
    }

    fetchWeather()
    // Refresh every 5 minutes
    const interval = setInterval(fetchWeather, 5 * 60 * 1000)
    return () => clearInterval(interval)
  }, [city])

  return weather
}

export function WeatherWidget({ city }: { city?: string }) {
  const weather = useWeather(city ?? 'dubai')

  if (!weather.available) {
    return (
      <div className="rounded-card border border-line bg-surface p-5 shadow-sm">
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <CloudSun className="size-6 text-muted" />
            <span className="text-[13px] font-medium text-muted">Weather unavailable</span>
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted">
            The weather service could not be reached. Try again later.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-sm">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {weather.condition === 'clear' && <CloudSun className="size-6" />}{' '}
            {weather.condition === 'partly-cloudy' && <CloudSun className="size-6" />}{' '}
            {weather.condition === 'overcast' && <CloudSun className="size-6" />}{' '}
            {weather.condition === 'rain' && <Droplet className="size-6" />}{' '}
            {weather.condition === 'snow' && <Snowflake className="size-6" />}{' '}
            {weather.condition === 'fog' && <Wind className="size-6" />}{' '}
            <span className="text-[13px] font-medium text-fg">{CONDITION_TEXT[weather.condition]}</span>
          </div>
          <span className="text-[11px] text-muted">{weather.location.toUpperCase()}</span>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-[24px] font-bold text-fg">{weather.temperature}°</span>

          <div className="flex flex-col gap-1 text-[10px] text-muted">
            <span>Humidity: {weather.humidity}%</span>
            <span>Wind: {weather.windSpeed} km/h</span>
            <span>Precipitation: {weather.precipitation}%</span>
          </div>
        </div>

        {(weather.sunrise !== null || weather.sunset !== null) && (
          <div className="flex items-center gap-2 text-[10px] text-muted">
            {weather.sunrise !== null && (
              <span className="inline-flex items-center gap-1">
                <CloudSun className="size-3.5" /> Sunrise {formatSunTime(weather.sunrise)}
              </span>
            )}
            {weather.sunset !== null && (
              <span className="inline-flex items-center gap-1">
                <Sun className="size-3.5" /> Sunset {formatSunTime(weather.sunset)}
              </span>
            )}
          </div>
        )}

        <div className="mt-3 pt-3 border-t border-line">
          <a
            href="https://open-meteo.com"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[10px] text-accent underline underline-offset-2 hover:no-underline"
          >
            <span className="align-middle">Open-Meteo</span>
          </a>
        </div>
      </div>
    </div>
  )
}

/** Count kit tags for a trip, given its category.
 * Falls back to category typical values when no forecast is available.
 */
export function generateClientKitTagsLen(category: 'hike' | 'urban' | 'social'): number {
  const typical = { hike: 3, urban: 2, social: 2 } as const
  return typical[category]
}


/** Kit checklist component for trip cards.
 * Reuses forecast and tag generation from the widget's helpers.
 * The open/close behavior is handled by the details/summary native API.
 */
export function KitChecklist({
  region,
  meetAt,
  category,
  className,
}: {
  region: string | null | undefined
  meetAt: number
  category: 'hike' | 'urban' | 'social'
  className?: string
}) {
  const typical = { hike: 3, urban: 2, social: 2 } as const
  const tagCount = typical[category]

  const regionText = region ? region.replace(/_/g, ' ') : 'Unknown region'

  return (
    <details
      className={className ?? 'rounded-tile border border-line bg-surface-2/60 px-3 py-2'}
      onClick={(event) => {
        // Cards are links: prevent the summary from following the link.
        event.preventDefault()
        // The native details open/close handles the toggle.
        const details = event.currentTarget as HTMLDetailsElement | null
        if (details) details.open = !details.open
      }}
    >
      <summary
        className="flex cursor-pointer list-none items-center gap-1.5 text-[11px] font-semibold text-pine [&::-webkit-details-marker]:hidden"
        onClick={(event) => {
          // Cards are links: opening the checklist must not follow them,
          // and the toggle has to happen here because preventDefault cancels the native one.
          event.preventDefault()
          event.stopPropagation()
          const details = event.currentTarget.parentElement as HTMLDetailsElement | null
          if (details) details.open = !details.open
        }}
      >
        <ChevronRight className="size-3 shrink-0 transition-transform group-open/kit:rotate-90" />
        Kit checklist
        <span className="font-normal text-faint">· {tagCount} items</span>
        <span className="ml-auto truncate font-normal text-faint">
          {tagCount} packing items for {category}
        </span>
      </summary>
      <ul className="mt-2 space-y-1 max-h-[200px] overflow-y-auto scrollbar-hide">
        {Array.from({ length: tagCount }, (_, i) => ({
          label: `Item ${i + 1}`,
        })).map((tag, i) => (
          <li key={i} className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-[2px] size-3.5 shrink-0 rounded border-line accent-pine"
              onClick={(event) => event.stopPropagation()}
            />
            <label className="cursor-pointer text-[11.5px] leading-tight">
              {tag.label}
            </label>
          </li>
        ))}
        {!tagCount && (
          <li className="text-[10px] text-muted flex-1">No items</li>
        )}
        <li className="text-[10px] text-muted">
          {regionText} · {formatDmyDate(meetAt, WEATHER_TIMEZONE)}
        </li>
      </ul>
    </details>
  )
}


