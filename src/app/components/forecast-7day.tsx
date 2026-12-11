import { Cloud, CloudFog, CloudRain, CloudSnow, CloudSun, Droplets, Sun, Wind } from 'lucide-react'

import { use7DayForecast } from '../lib/forecast-7day'

function ConditionIcon({ code, className }: { code: number; className?: string }) {
  if (code === 0 || code === 1) return <Sun className={className} />
  if (code === 2) return <CloudSun className={className} />
  if (code === 3) return <Cloud className={className} />
  if (code === 45 || code === 48) return <CloudFog className={className} />
  if (code >= 71 && code <= 77) return <CloudSnow className={className} />
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return <CloudRain className={className} />
  return <CloudSun className={className} />
}

type Props = {
  meetingPoint: string | null | undefined
  region: string | null | undefined
  timezone?: string | null
}

export function Forecast7DayPanel({ meetingPoint, region, timezone }: Props) {
  const state = use7DayForecast({ meetingPoint, region, timezone })

  if (state.status === 'idle') return null

  if (state.status === 'ready') {
    const { days, place } = state
    return (
      <div className="rounded-card border border-line bg-surface p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[13px] font-semibold">7-day forecast</h3>
          <span className="text-[10.5px] text-muted">{place.name} · Open-Meteo</span>
        </div>
        <div className="grid grid-cols-7 gap-1">
          {days.map((day) => (
            <div key={day.date} className="flex flex-col items-center gap-1 rounded-[8px] border border-line bg-surface-2/40 p-2 text-center">
              <span className="text-[10px] font-medium text-muted">{day.dayLabel}</span>
              <ConditionIcon code={day.weatherCode} className="size-4 text-muted" />
              <span className="text-[11.5px] font-semibold">
                {day.maxC}° / {day.minC}°
              </span>
              {day.precipitationMm > 0 && (
                <span className="flex items-center gap-0.5 text-[9.5px] text-blue-500">
                  <Droplets className="size-3" /> {day.precipitationMm}mm
                </span>
              )}
              {day.windSpeedKmh > 20 && (
                <span className="flex items-center gap-0.5 text-[9.5px] text-muted">
                  <Wind className="size-3" /> {Math.round(day.windSpeedKmh)}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    )
  }

  return null
}