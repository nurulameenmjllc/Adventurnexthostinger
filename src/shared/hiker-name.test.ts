import { describe, expect, it } from 'vitest'

import { formatHikerName, formatHikerNameLive } from './hiker-name'

describe('formatHikerName', () => {
  it('capitalises the first letter of every name part', () => {
    expect(formatHikerName('nurul ameen')).toBe('Nurul Ameen')
    expect(formatHikerName('mohammed ashraf')).toBe('Mohammed Ashraf')
    expect(formatHikerName('liju jose varghese')).toBe('Liju Jose Varghese')
    expect(formatHikerName('abdul rahman mohammed')).toBe('Abdul Rahman Mohammed')
  })

  it('leaves the rest of each part exactly as typed', () => {
    expect(formatHikerName('nURUL aMEEN')).toBe('NURUL AMEEN')
    expect(formatHikerName('Nurul Ameen')).toBe('Nurul Ameen')
    expect(formatHikerName('McDonald')).toBe('McDonald')
  })

  it('capitalises after a hyphen and keeps the hyphen', () => {
    expect(formatHikerName('mary-jane watson')).toBe('Mary-Jane Watson')
    expect(formatHikerName('jean-luc picard')).toBe('Jean-Luc Picard')
  })

  it('keeps an apostrophe inside a name without capitalising after it', () => {
    expect(formatHikerName("o'brien")).toBe("O'brien")
    expect(formatHikerName("mary o'connor")).toBe("Mary O'connor")
  })

  it('removes leading and trailing spaces and keeps inner spaces', () => {
    expect(formatHikerName('  nurul ameen  ')).toBe('Nurul Ameen')
    expect(formatHikerName('nurul  ameen')).toBe('Nurul  Ameen')
    expect(formatHikerName('   ')).toBe('')
    expect(formatHikerName('')).toBe('')
  })

  it('while typing does not eat the space before the next name', () => {
    expect(formatHikerNameLive('nurul ')).toBe('Nurul ')
    expect(formatHikerNameLive('nurul a')).toBe('Nurul A')
    expect(formatHikerNameLive('  nurul ameen')).toBe('  Nurul Ameen')
  })

  it('supports international names', () => {
    expect(formatHikerName('josé garcía')).toBe('José García')
    expect(formatHikerName('łukasz')).toBe('Łukasz')
    expect(formatHikerName('zoë')).toBe('Zoë')
    expect(formatHikerName('ßa')).toBe('SSa')
  })
})
