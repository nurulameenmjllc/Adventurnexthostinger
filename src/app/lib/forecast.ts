import { useEffect, useState } from 'react'

import {
  DEFAULT_TIMEZONE,
  FORECAST_HORIZON_DAYS,
  daysUntil,
  forecastFromPayload,
  isHeatWarning,
  localParts,
  placeCoords,
  type ForecastPayload,
  type PlaceCoords,
  type TripForecast,
} from '../../shared/weather'

/** Same free, key-less source the community weather widget uses. */
export const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast'

export type ForecastState =
  | { status: 'ready'; forecast: TripForecast; place: PlaceCoords; heat: boolean }
  /** Nothing to show: no recognisable place, a past hike, or a failed fetch. */
  | { status: 'idle' }
  /** Further out than Open-Meteo forecasts. */
  | { status: 'far' }

/**
 * One request per place and day, shared by every card on the calendar and the
 * hike page. The promise itself is cached, so ten hikes in Hatta on the same
 * Saturday still make one call, including while the first is in flight.
 */
const cache = new Map<string, Promise<ForecastPayload | null>>()

function loadForecast(lat: number, lon: number, date: string, zone: string): Promise<ForecastPayload | null> {
  const key = `${lat.toFixed(2)}|${lon.toFixed(2)}|${date}|${zone}`
  const hit = cache.get(key)
  if (hit) return hit
  const url =
    `${OPEN_METEO_URL}?latitude=${lat}&longitude=${lon}` +
    `&start_date=${date}&end_date=${date}` +
    `&hourly=temperature_2m` +
    `&daily=temperature_2m_max,temperature_2m_min,weather_code` +
    `&timezone=${encodeURIComponent(zone)}`
  const request = fetch(url, { cache: 'force-cache' })
    .then(async (response) => (response.ok ? ((await response.json()) as ForecastPayload) : null))
    .catch(() => null)
    .then((payload) => {
      // A failed lookup is not cached, so it can be tried again later.
      if (!payload) cache.delete(key)
      return payload
    })
  cache.set(key, request)
  return request
}

/**
 * The forecast for the hour a hike sets off, plus the day's maximum. Hides
 * itself (status `idle`) rather than inventing numbers when the place is not
 * recognised, the date has passed, or the request fails.
 */
export function useTripForecast({
  meetingPoint,
  region,
  meetAt,
  timezone,
}: {
  meetingPoint: string | null | undefined
  region: string | null | undefined
  meetAt: number
  timezone?: string | null
}): ForecastState {
  const zone = timezone || DEFAULT_TIMEZONE
  const [state, setState] = useState<ForecastState>({ status: 'idle' })

  useEffect(() => {
    let alive = true
    const place = placeCoords(meetingPoint, region)
    // An hour of grace keeps a hike that has just set off from losing its
    // forecast while people are still reading the page at the meeting point.
    if (!place || meetAt < Date.now() - 3_600_000) {
      setState({ status: 'idle' })
      return
    }
    if (daysUntil(meetAt, zone) > FORECAST_HORIZON_DAYS) {
      setState({ status: 'far' })
      return
    }
    loadForecast(place.lat, place.lon, localParts(meetAt, zone).date, zone).then((payload) => {
      if (!alive) return
      const forecast = payload ? forecastFromPayload(payload, meetAt, zone) : null
      setState(forecast ? { status: 'ready', forecast, place, heat: isHeatWarning(forecast.maxC) } : { status: 'idle' })
    })
    return () => {
      alive = false
    }
  }, [meetingPoint, region, meetAt, zone])

  return state
}
