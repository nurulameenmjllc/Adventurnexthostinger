import { Cloud, CloudFog, CloudRain, CloudSnow, CloudSun, Sun, Thermometer, TriangleAlert } from 'lucide-react'

import { useTripForecast } from '../lib/forecast'
import { cx } from '../lib/cx'

/** Plain-words label for the WMO code Open-Meteo returns. */
export function conditionLabel(code: number): string {
  if (code === 0 || code === 1) return 'Sunny'
  if (code === 2) return 'Partly cloudy'
  if (code === 3) return 'Cloudy'
  if (code === 45 || code === 48) return 'Fog'
  if (code === 71 || code === 73 || code === 75 || code === 77) return 'Snow'
  if (code >= 95) return 'Thunderstorms'
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'Rain'
  return 'Clear'
}

function ConditionIcon({ code, className }: { code: number; className?: string }) {
  if (code === 0 || code === 1) return <Sun className={className} />
  if (code === 2) return <CloudSun className={className} />
  if (code === 3) return <Cloud className={className} />
  if (code === 45 || code === 48) return <CloudFog className={className} />
  if (code >= 71 && code <= 77) return <CloudSnow className={className} />
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return <CloudRain className={className} />
  return <CloudSun className={className} />
}

const ATTRIBUTION = 'https://open-meteo.com'

type Props = {
  meetingPoint: string | null | undefined
  region: string | null | undefined
  meetAt: number
  timezone?: string | null
}

/**
 * The forecast beside the meeting point: the day's maximum and the temperature
 * at the start time, for the place the meeting point names.
 *
 * `warning` draws the hard heat alert on its own, so a hike page can put it at
 * the top of the page rather than inside the meeting-point list; both variants
 * read the same cached request.
 */
export function TripForecast({ variant = 'detail', ...props }: Props & { variant?: 'detail' | 'warning' | 'compact' }) {
  const state = useTripForecast(props)

  if (variant === 'warning') {
    if (state.status !== 'ready' || !state.heat) return null
    return (
      <div className="mt-4 flex gap-2.5 rounded-tile border border-danger/40 bg-danger-soft px-3.5 py-3">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-danger">
            {state.forecast.maxC} °C forecast for {state.forecast.dayLabel} — extreme heat warning
          </p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-fg">
            Heat is the main hazard on UAE hikes. Carry 3–4 litres of water per person, set off before sunrise, keep to
            shaded or higher ground, and turn back if anyone stops sweating, feels dizzy or gets confused.
          </p>
        </div>
      </div>
    )
  }

  if (state.status === 'far') {
    if (variant === 'compact') return null
    return <p className="mt-1 text-[11.5px] text-faint">The forecast appears about two weeks before the hike.</p>
  }

  if (state.status !== 'ready') return null
  const { forecast, place, heat } = state

  if (variant === 'compact') {
    return (
      <span className="inline-flex items-center gap-1" title={`Forecast by Open-Meteo for ${place.name}`}>
        <Thermometer className="size-3 shrink-0" aria-hidden />
        <span className={cx(heat && 'font-semibold text-danger')}>{forecast.maxC}°C max</span>
        {heat && (
          <span className="inline-flex items-center gap-0.5 font-semibold text-danger">
            <TriangleAlert className="size-3 shrink-0" aria-hidden /> heat
          </span>
        )}
      </span>
    )
  }

  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px]" title={`Forecast by Open-Meteo for ${place.name}`}>
      <ConditionIcon code={forecast.code} className="size-3.5 shrink-0 text-muted" />
      <span className={cx('font-medium', heat ? 'text-danger' : 'text-fg')}>{forecast.maxC}°C max</span>
      <span className="text-muted">
        · {forecast.dayLabel}
        {forecast.atStartC !== null ? ` · ${forecast.atStartC}°C at ${forecast.clock}` : ''} · {conditionLabel(forecast.code)} ·{' '}
        {place.name}
      </span>
      <a
        href={ATTRIBUTION}
        target="_blank"
        rel="noreferrer"
        className="text-[10.5px] text-faint underline underline-offset-2 hover:text-muted"
      >
        Open-Meteo
      </a>
    </span>
  )
}
