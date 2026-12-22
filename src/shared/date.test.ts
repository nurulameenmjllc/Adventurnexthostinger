import { describe, expect, it } from 'vitest'

import {
  dmyInputToIso,
  isoDateToDmyInput,
  isoMonthToMyInput,
  myInputToIsoMonth,
  timeInputToHm,
} from './date'

describe('DD/MM/YYYY input helpers', () => {
  it('shows a stored date as DD/MM/YYYY', () => {
    expect(isoDateToDmyInput('2026-12-31')).toBe('31/12/2026')
    expect(isoDateToDmyInput('2026-01-05')).toBe('05/01/2026')
    expect(isoDateToDmyInput('')).toBe('')
    expect(isoDateToDmyInput('2026-02-30')).toBe('')
  })

  it('reads DD/MM/YYYY as a stored date', () => {
    expect(dmyInputToIso('31/12/2026')).toBe('2026-12-31')
    expect(dmyInputToIso('1/2/2026')).toBe('2026-02-01')
    expect(dmyInputToIso('05-01-2026')).toBe('2026-01-05')
    expect(dmyInputToIso('31.12.2026')).toBe('2026-12-31')
    expect(dmyInputToIso('31122026')).toBe('2026-12-31')
  })

  it('refuses month-first order and impossible dates', () => {
    expect(dmyInputToIso('12/31/2026')).toBeNull()
    expect(dmyInputToIso('31/02/2026')).toBeNull()
    expect(dmyInputToIso('2026-12-31')).toBeNull()
    expect(dmyInputToIso('')).toBeNull()
    expect(dmyInputToIso('abc')).toBeNull()
  })

  it('reads 24-hour times', () => {
    expect(timeInputToHm('6:30')).toBe('06:30')
    expect(timeInputToHm('18:05')).toBe('18:05')
    expect(timeInputToHm('0630')).toBe('06:30')
    expect(timeInputToHm('25:00')).toBeNull()
    expect(timeInputToHm('12:60')).toBeNull()
    expect(timeInputToHm('')).toBeNull()
  })

  it('shows and reads month values as MM/YYYY', () => {
    expect(isoMonthToMyInput('2026-12')).toBe('12/2026')
    expect(isoMonthToMyInput('2026-13')).toBe('')
    expect(myInputToIsoMonth('12/2026')).toBe('2026-12')
    expect(myInputToIsoMonth('2/2026')).toBe('2026-02')
    expect(myInputToIsoMonth('13/2026')).toBeNull()
    expect(myInputToIsoMonth('2026-12')).toBeNull()
  })
})
