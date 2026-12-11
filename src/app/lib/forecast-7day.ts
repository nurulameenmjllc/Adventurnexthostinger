import { useEffect, useState } from 'react'

import { placeCoords, type PlaceCoords } from '../../shared/weather'

/** Open-Meteo daily forecast for 7 days including precipitation, wind, and temp */
export interface DayForecast {
  date: string
  dayLabel: string
  maxC: number
  minC: number
  weatherCode: number
  precipitationMm: number
  windSpeedKmh: number
}

export type Forecast7DayState =
  | { status: 'ready'; days: DayForecast[]; place: PlaceCoords }
  | { status: 'idle' }
  | { status: 'far' }

const cache = new Map<string, Promise<DayForecast[] | null>>()

function loadForecast7Day(lat: number, lon: number, zone: string): Promise<DayForecast[] | null> {
  const key = `${lat.toFixed(2)}|${lon.toFixed(2)}|7day`
  const hit = cache.get(key)
  if (hit) return hit
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_sum,wind_speed_10m_max` +
    `&timezone=${encodeURIComponent(zone)}&forecast_days=7`
  const request = fetch(url, { cache: 'force-cache' })
    .then(async (response) => {
      if (!response.ok) return null
      const data = (await response.json()) as {
        daily?: {
          time?: string[]
          temperature_2m_max?: (number | null)[]
          temperature_2m_min?: (number | null)[]
          weather_code?: (number | null)[]
          precipitation_sum?: (number | null)[]
          wind_speed_10m_max?: (number | null)[]
        }
      }
      const daily = data.daily
      if (!daily?.time) return null
      const days: DayForecast[] = []
      for (let i = 0; i < daily.time.length; i++) {
        const maxC = daily.temperature_2m_max?.[i]
        const minC = daily.temperature_2m_min?.[i]
        if (maxC == null || minC == null) continue
        const date = daily.time[i]
        const dayLabel = new Intl.DateTimeFormat('en-GB', {
          timeZone: zone,
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        }).format(new Date(date))
        days.push({
          date,
          dayLabel,
          maxC: Math.round(maxC),
          minC: Math.round(minC),
          weatherCode: daily.weather_code?.[i] ?? 0,
          precipitationMm: daily.precipitation_sum?.[i] ?? 0,
          windSpeedKmh: daily.wind_speed_10m_max?.[i] ?? 0,
        })
      }
      return days.length ? days : null
    })
    .catch(() => null)
    .then((payload) => {
      if (!payload) cache.delete(key)
      return payload
    })
  cache.set(key, request)
  return request
}

export function use7DayForecast({
  meetingPoint,
  region,
  timezone,
}: {
  meetingPoint: string | null | undefined
  region: string | null | undefined
  timezone?: string | null
}): Forecast7DayState {
  const zone = timezone || 'Asia/Dubai'
  const [state, setState] = useState<Forecast7DayState>({ status: 'idle' })

  useEffect(() => {
    let alive = true
    const place = placeCoords(meetingPoint, region)
    if (!place) {
      setState({ status: 'idle' })
      return
    }
    loadForecast7Day(place.lat, place.lon, zone).then((days) => {
      if (!alive) return
      if (!days) {
        setState({ status: 'idle' })
        return
      }
      setState({ status: 'ready', days, place })
    })
    return () => {
      alive = false
    }
  }, [meetingPoint, region, zone])

  return state
}