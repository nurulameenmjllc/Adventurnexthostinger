import { describe, expect, it } from 'vitest'

import {
  HIKING_YEAR_LABELS,
  hikingYearsLabelForStored,
  hikingYearsOptionForStored,
  hikingYearsStoredForLabel,
  storedNumberForPickedRange,
} from './hiking-years'

describe('hiking years ranges', () => {
  it('has exactly the seven requested options in order', () => {
    expect(HIKING_YEAR_LABELS).toEqual([
      'Less than 1 year',
      '1–2 years',
      '3–5 years',
      '6–10 years',
      '11–15 years',
      '16–20 years',
      'More than 20 years',
    ])
  })

  it('maps each label to its stored representative number', () => {
    expect(hikingYearsStoredForLabel('Less than 1 year')).toBe(0)
    expect(hikingYearsStoredForLabel('1–2 years')).toBe(1)
    expect(hikingYearsStoredForLabel('3–5 years')).toBe(3)
    expect(hikingYearsStoredForLabel('6–10 years')).toBe(6)
    expect(hikingYearsStoredForLabel('11–15 years')).toBe(11)
    expect(hikingYearsStoredForLabel('16–20 years')).toBe(16)
    expect(hikingYearsStoredForLabel('More than 20 years')).toBe(21)
    expect(hikingYearsStoredForLabel('3')).toBeNull()
    expect(hikingYearsStoredForLabel('')).toBeNull()
  })

  it('maps legacy stored numbers to their range without changing the number', () => {
    const cases: [number, string][] = [
      [0, 'Less than 1 year'],
      [1, '1–2 years'],
      [2, '1–2 years'],
      [3, '3–5 years'],
      [5, '3–5 years'],
      [6, '6–10 years'],
      [10, '6–10 years'],
      [11, '11–15 years'],
      [15, '11–15 years'],
      [16, '16–20 years'],
      [20, '16–20 years'],
      [21, 'More than 20 years'],
      [80, 'More than 20 years'],
    ]
    for (const [stored, label] of cases) {
      expect(hikingYearsLabelForStored(stored)).toBe(label)
      expect(hikingYearsOptionForStored(stored)).toBe(label)
    }
    expect(hikingYearsLabelForStored(null)).toBeNull()
    expect(hikingYearsLabelForStored(undefined)).toBeNull()
    expect(hikingYearsLabelForStored('')).toBeNull()
    expect(hikingYearsOptionForStored(null)).toBe('')
  })

  it('keeps the exact stored number when the same range is saved again', () => {
    expect(storedNumberForPickedRange('1–2 years', 2)).toBe(2)
    expect(storedNumberForPickedRange('16–20 years', 20)).toBe(20)
    expect(storedNumberForPickedRange('More than 20 years', 25)).toBe(25)
    expect(storedNumberForPickedRange('More than 20 years', 80)).toBe(80)
    expect(storedNumberForPickedRange('3–5 years', 2)).toBe(3)
    expect(storedNumberForPickedRange('3–5 years', null)).toBe(3)
    expect(storedNumberForPickedRange('', 2)).toBeNull()
  })
})
