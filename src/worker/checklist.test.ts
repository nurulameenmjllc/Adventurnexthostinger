import { describe, expect, it } from 'vitest'

import { DISCLAIMER_VERSION } from '../shared/disclaimer'
import { tripChecklist, type ChecklistRow } from './checklist'

const row = (overrides: Partial<ChecklistRow> = {}): ChecklistRow => ({
  sub: 'hiker-1',
  name: 'Ravi Kumar',
  rsvp_status: 'accepted',
  date_of_birth: null,
  mobile_number: '+971500000001',
  emergency_name: 'Anita Kumar',
  emergency_phone: '+971500000002',
  medical_notes: 'None',
  undertaking_version: DISCLAIMER_VERSION,
  gear: '["shoes","headlamp"]',
  ...overrides,
})

const options = { requiredGear: ['shoes', 'headlamp'] as const }

describe('pre-hike checklist', () => {
  it('counts registered, confirmed, acknowledged and complete participants', () => {
    expect(
      tripChecklist([row(), row({ sub: 'hiker-2', name: 'Mona Said' })], {
        requiredGear: [...options.requiredGear],
      }),
    ).toMatchObject({
      totalRegistered: 2,
      confirmed: 2,
      pendingRequests: 0,
      waiting: 0,
      safetyAcknowledged: 2,
      incomplete: 0,
      gaps: [],
      emergencyContactsAvailable: 2,
    })
  })

  it('separates requests and waiters from confirmed people', () => {
    const result = tripChecklist(
      [
        row(),
        row({ sub: 'pending-1', rsvp_status: 'pending' }),
        row({ sub: 'waiting-1', rsvp_status: 'waiting' }),
        row({ sub: 'cancelled-1', rsvp_status: 'cancelled' }),
      ],
      { requiredGear: [] },
    )
    expect(result.totalRegistered).toBe(3)
    expect(result.confirmed).toBe(1)
    expect(result.pendingRequests).toBe(1)
    expect(result.waiting).toBe(1)
  })

  it('names each confirmed person and the exact item still missing', () => {
    const result = tripChecklist(
      [
        row(),
        row({ sub: 'no-ack', name: 'Zara Khan', undertaking_version: '0.9' }),
        row({ sub: 'no-contact', name: 'Aisha Noor', emergency_phone: ' ' }),
        row({ sub: 'no-medical', name: 'Omar Ali', medical_notes: null }),
        row({ sub: 'no-phone', name: 'Lina Haddad', mobile_number: null }),
      ],
      { requiredGear: [...options.requiredGear] },
    )
    expect(result.safetyAcknowledged).toBe(4)
    expect(result.incomplete).toBe(4)
    expect(result.gaps.map((gap) => gap.name)).toEqual(['Zara Khan', 'Aisha Noor', 'Omar Ali', 'Lina Haddad'])
    expect(result.gaps[0].missing).toEqual(['Safety acknowledgement (participant undertaking)'])
    expect(result.gaps[1].missing).toEqual(['Emergency contact phone number'])
    expect(result.gaps[2].missing).toEqual(['Medical notes'])
    expect(result.gaps[3].missing).toEqual(['Contact number'])
  })

  it('reports a gear gap with the gear names the hike requires', () => {
    const result = tripChecklist([row({ gear: '["shoes"]' })], {
      requiredGear: ['shoes', 'headlamp'],
    })
    expect(result.gaps[0].missing).toContain('Gear: Head Lamp')
  })

  it('counts Junior Hikers and whether their supervision is confirmed', () => {
    const result = tripChecklist(
      [
        row({ sub: 'junior-1', name: 'Arjun Nair Jr.', date_of_birth: '2011-01-01' }),
        row({ sub: 'junior-2', name: 'Maya Nair Jr.', date_of_birth: '2012-01-01' }),
      ],
      {
        requiredGear: [],
        supervision: [
          { sub: 'junior-1', name: 'Arjun Nair Jr.', status: 'approved', parentName: 'Priya', parentRegistered: true, route: 'parent_accompanying', blockReason: null },
          { sub: 'junior-2', name: 'Maya Nair Jr.', status: 'approved', parentName: 'Priya', parentRegistered: false, route: 'blocked', blockReason: 'Your parent or legal guardian must join this hike first.' },
        ],
      },
    )
    expect(result.juniors).toBe(2)
    expect(result.juniorsSupervisionConfirmed).toBe(1)
    expect(result.gaps.map((gap) => gap.name)).toEqual(['Maya Nair Jr.'])
    expect(result.gaps[0].missing[0]).toContain('Junior supervision')
  })

  it('counts a WhatsApp number as a contact number', () => {
    const result = tripChecklist([row({ mobile_number: null, whatsapp_number: '+971500000003' })], { requiredGear: [] })
    expect(result.gaps).toEqual([])
  })

  it('counts a blocked junior in the confirmed total, never in the confirmed count', () => {
    const result = tripChecklist([row({ sub: 'junior-x', date_of_birth: '2012-01-01' })], {
      requiredGear: [],
      supervision: [
        { sub: 'junior-x', name: 'Junior X', status: 'pending', parentName: null, parentRegistered: false, route: 'blocked', blockReason: 'Parent must join first.' },
      ],
    })
    expect(result.juniors).toBe(1)
    expect(result.juniorsSupervisionConfirmed).toBe(0)
    expect(result.gaps[0].missing).toEqual(['Junior supervision: Parent must join first.'])
  })

  it('does not treat an adult as a Junior Hiker', () => {
    const result = tripChecklist([row({ date_of_birth: '1990-05-05' })], { requiredGear: [] })
    expect(result.juniors).toBe(0)
    expect(result.juniorsSupervisionConfirmed).toBe(0)
  })
})
