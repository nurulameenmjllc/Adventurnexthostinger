import { describe, expect, it } from 'vitest'

import { parseCurrentWeather, sunTime, weatherCondition } from './WeatherWidget'

describe('sunTime', () => {
  it('keeps the clock digits the API returned', () => {
    expect(new Date(sunTime('2026-11-24T06:42')!).getUTCHours()).toBe(6)
    expect(new Date(sunTime('2026-11-24T06:42')!).getUTCMinutes()).toBe(42)
    expect(new Date(sunTime('2026-11-24T17:28')!).getUTCHours()).toBe(17)
    // 06:42 is 6:42 AM wherever the visitor's device is, not 02:42.
    expect(sunTime('2026-11-24T06:42')).toBe(Date.UTC(2026, 10, 24, 6, 42))
  })

  it('returns null rather than inventing a time', () => {
    expect(sunTime(null)).toBeNull()
    expect(sunTime(undefined)).toBeNull()
    expect(sunTime('')).toBeNull()
    expect(sunTime('not a time')).toBeNull()
  })
})

/** Copied from a live response for Dubai: the names are the API's own. */
const liveCurrent = { temperature: 25.7, windspeed: 6.8, weathercode: 0 }

describe('current weather', () => {
  it('reads wind from the field the API returns', () => {
    expect(parseCurrentWeather(liveCurrent)).toEqual({ temperature: 25.7, windSpeed: 6.8, condition: 'clear' })
    // `wind_speed` is not in the payload: reading it used to leave the default.
    expect(parseCurrentWeather({ ...liveCurrent, windspeed: undefined })).toMatchObject({ windSpeed: 10 })
  })

  it('reads the condition from the current weather code', () => {
    expect(parseCurrentWeather({ ...liveCurrent, weathercode: 2 }).condition).toBe('partly-cloudy')
    expect(parseCurrentWeather({ ...liveCurrent, weathercode: 3 }).condition).toBe('overcast')
    expect(parseCurrentWeather({ ...liveCurrent, weathercode: 61 }).condition).toBe('rain')
    expect(parseCurrentWeather({ ...liveCurrent, weathercode: 71 }).condition).toBe('snow')
    expect(parseCurrentWeather({ ...liveCurrent, weathercode: 45 }).condition).toBe('fog')
  })

  it('maps the WMO groups Open-Meteo uses', () => {
    expect(weatherCondition(0)).toBe('clear')
    expect(weatherCondition(1)).toBe('clear')
    expect(weatherCondition(2)).toBe('partly-cloudy')
    expect(weatherCondition(3)).toBe('overcast')
    expect(weatherCondition(48)).toBe('fog')
    expect(weatherCondition(53)).toBe('rain') // drizzle
    expect(weatherCondition(66)).toBe('rain') // freezing rain
    expect(weatherCondition(81)).toBe('rain') // rain showers
    expect(weatherCondition(96)).toBe('rain') // thunderstorm with hail
    expect(weatherCondition(77)).toBe('snow') // snow grains
    expect(weatherCondition(85)).toBe('snow') // snow showers
  })

  it('falls back to clear instead of guessing on a missing code', () => {
    expect(weatherCondition(undefined)).toBe('clear')
    expect(weatherCondition(null)).toBe('clear')
    expect(weatherCondition(Number.NaN)).toBe('clear')
  })
})
