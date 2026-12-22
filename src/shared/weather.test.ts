import { describe, expect, it } from 'vitest'

import {
  HEAT_WARNING_C,
  daysUntil,
  forecastFromPayload,
  isHeatWarning,
  localDayLabel,
  localParts,
  placeCoords,
} from './weather'

/** 06:30 on Saturday 28 November 2026 in Dubai (UTC+4). */
const MEET_AT = Date.UTC(2026, 10, 28, 2, 30)

describe('placeCoords', () => {
  it('prefers the meeting point over the region', () => {
    const place = placeCoords('Kalba corniche car park', 'Kalba, Sharjah')
    expect(place).toMatchObject({ name: 'Kalba', lat: 25.0636, lon: 56.3569 })
  })

  it('reads the place out of a long imported meeting-point sentence', () => {
    expect(placeCoords('Hatta Region or RAK — confirmed closer to the date', 'Hatta, Dubai')?.name).toBe('Hatta')
  })

  it('matches the longer key first', () => {
    // "Wadi Shawkha, Ras Al Khaimah" contains both a wadi and an emirate.
    expect(placeCoords(null, 'Wadi Shawkha, Ras Al Khaimah')?.name).toBe('Wadi Shawka')
    expect(placeCoords(null, 'Jebel Jais, Ras Al Khaimah')?.name).toBe('Jebel Jais')
  })

  it('falls back to the emirate when only that is given', () => {
    expect(placeCoords('To be confirmed', 'Fujairah')?.name).toBe('Fujairah')
  })

  it('returns null rather than a forecast for the wrong country', () => {
    expect(placeCoords('Kathmandu', 'Nepal')).toBeNull()
    expect(placeCoords(null, null)).toBeNull()
    expect(placeCoords('', '')).toBeNull()
  })
})

describe('heat warning', () => {
  it('starts at the threshold, not a degree below it', () => {
    expect(HEAT_WARNING_C).toBe(40)
    expect(isHeatWarning(39.9)).toBe(false)
    expect(isHeatWarning(40)).toBe(true)
    expect(isHeatWarning(46)).toBe(true)
  })
})

describe('local time', () => {
  it('reads the wall clock in the hike time zone', () => {
    expect(localParts(MEET_AT, 'Asia/Dubai')).toMatchObject({ date: '2026-11-28', hour: '06', minute: '30' })
    expect(localDayLabel(MEET_AT, 'Asia/Dubai')).toBe('28/11/2026')
  })

  it('counts whole days to the hike in that zone', () => {
    const now = Date.UTC(2026, 10, 26, 6) // 10:00 in Dubai, Thursday
    expect(daysUntil(MEET_AT, 'Asia/Dubai', now)).toBe(2)
    expect(daysUntil(MEET_AT, 'Asia/Dubai', MEET_AT)).toBe(0)
  })
})

const payload = {
  hourly: {
    time: ['2026-11-28T00:00', '2026-11-28T03:00', '2026-11-28T06:00', '2026-11-28T09:00'],
    temperature_2m: [26.4, 25.8, 29.2, 34.7],
  },
  daily: {
    time: ['2026-11-28'],
    temperature_2m_max: [40.6],
    temperature_2m_min: [24.2],
    weather_code: [0],
  },
}

describe('forecastFromPayload', () => {
  it('takes the day maximum and the temperature at the start hour', () => {
    expect(forecastFromPayload(payload, MEET_AT, 'Asia/Dubai')).toEqual({
      date: '2026-11-28',
      dayLabel: '28/11/2026',
      clock: '06:30',
      maxC: 41,
      minC: 24,
      atStartC: 29,
      code: 0,
    })
  })

  it('uses the next hour when the exact one is missing', () => {
    const sparse = {
      ...payload,
      hourly: { time: ['2026-11-28T00:00', '2026-11-28T09:00'], temperature_2m: [26, 34] },
    }
    expect(forecastFromPayload(sparse, MEET_AT, 'Asia/Dubai')?.atStartC).toBe(34)
  })

  it('returns null when the payload has no row for that date', () => {
    const otherDay = { ...payload, daily: { ...payload.daily, time: ['2026-11-27'] } }
    expect(forecastFromPayload(otherDay, MEET_AT, 'Asia/Dubai')).toBeNull()
    expect(forecastFromPayload({}, MEET_AT, 'Asia/Dubai')).toBeNull()
  })

  it('returns null rather than a zero when the maximum is missing', () => {
    const noMax = { ...payload, daily: { ...payload.daily, temperature_2m_max: [null] } }
    expect(forecastFromPayload(noMax, MEET_AT, 'Asia/Dubai')).toBeNull()
  })
})
