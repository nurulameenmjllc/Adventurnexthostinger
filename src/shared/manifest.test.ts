import { describe, expect, it } from 'vitest'

import { manifestLine, manifestText, type ManifestPerson, type ManifestTrip } from './manifest'

const trip: ManifestTrip = {
  title: 'Sunrise on the ridge',
  trailName: 'Wadi Shawkha',
  meetAt: Date.UTC(2026, 10, 21, 2, 30),
  meetingPoint: 'Wadi Shawkha car park',
  timezone: 'Asia/Dubai',
  requiredGear: ['poles-2', 'headlamp'],
}

const people: ManifestPerson[] = [
  {
    name: 'Nurul Ameen',
    phone: '+971500000000',
    mobileNumber: '+971500000000',
    whatsappNumber: '+971500000099',
    gear: ['poles-2', 'headlamp'],
    emergencyName: 'Saima',
    emergencyPhone: '+971500000011',
    emergencyRelation: 'Spouse',
    bloodType: 'A+',
    medicalNotes: 'None',
    status: 'accepted',
  },
  {
    name: 'Unregistered Detail',
    phone: null,
    mobileNumber: null,
    whatsappNumber: null,
    gear: [],
    emergencyName: null,
    emergencyPhone: null,
    emergencyRelation: null,
    bloodType: null,
    medicalNotes: null,
    status: 'checked_in',
  },
  {
    name: 'Experienced Hiker',
    phone: '+971555010101',
    mobileNumber: '+971555010101',
    whatsappNumber: '+971555010101',
    gear: ['boots', 'backpack-vest'],
    emergencyName: null,
    emergencyPhone: null,
    emergencyRelation: null,
    bloodType: 'B+',
    medicalNotes: 'None',
    status: 'accepted',
  },
]

describe('manifest text', () => {
  it('leads with what, when and where, then who is coming', () => {
    const text = manifestText(trip, people)
    expect(text).toContain('ADVENTUR NEXT — leader manifest')
    expect(text).toContain('Wadi Shawkha · Sunrise on the ridge')
    expect(text).toContain('Wadi Shawkha car park')
    expect(text).toContain('3 going')
    expect(text).toContain('1. Nurul Ameen')
    expect(text).toContain('Mobile: +971500000000')
    expect(text).toContain('WhatsApp: +971500000099')
    expect(text).toContain('Emergency: Saima (Spouse) +971500000011')
    expect(text).toContain('Blood: A+ · Medical: None')
    expect(text).toContain('Gear: Hiking Poles 2 Nos/Head Lamp')
    expect(text).toContain('⚠ Gear gap: Hiking Poles 2 Nos, Head Lamp')
  })

  it('marks who has checked in', () => {
    expect(manifestLine(people[1], 1)[0]).toBe('2. Unregistered Detail ✓')
  })

  it('shows a dash rather than inventing details that were never given', () => {
    const lines = manifestLine(people[1], 1, ['poles-2', 'headlamp'])
    expect(lines[1]).toBe('   Mobile: —')
    expect(lines[2]).toBe('   WhatsApp: —')
    expect(lines[3]).toBe('   Emergency: — —')
    expect(lines[4]).toBe('   Gear: —')
    expect(lines[5]).toBe('   ⚠ Gear gap: Hiking Poles 2 Nos, Head Lamp')
    expect(lines[6]).toBe('   Blood: — · Medical: —')
  })

  it('carries the local emergency numbers, since it may be read offline', () => {
    expect(manifestText(trip, people)).toContain('police 999')
  })
})
