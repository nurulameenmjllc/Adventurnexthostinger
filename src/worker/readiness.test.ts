import { describe, expect, it } from 'vitest'

import { tripReadiness, type ReadinessRow } from './readiness'

const row = (overrides: Partial<ReadinessRow> = {}): ReadinessRow => ({
  name: 'Ravi Kumar',
  rsvp_status: 'accepted',
  emergency_name: 'Anita Kumar',
  emergency_phone: '+971500000001',
  medical_notes: 'None',
  ...overrides,
})

describe('trip readiness', () => {
  it('counts accepted attendees with both safety fields filled as ready', () => {
    expect(tripReadiness([row(), row({ name: 'Mona Said' })])).toEqual({
      going: 2,
      ready: 2,
      missing: 0,
      missingNames: [],
    })
  })

  it('names the people missing an emergency contact or medical notes', () => {
    expect(
      tripReadiness([
        row(),
        row({ name: 'Aisha Noor', emergency_phone: ' ' }),
        row({ name: 'Zara Khan', medical_notes: null }),
        row({ name: 'Old Row', emergency_name: null }),
      ]),
    ).toEqual({
      going: 4,
      ready: 1,
      missing: 3,
      missingNames: ['Aisha Noor', 'Zara Khan', 'Old Row'],
    })
  })

  it('leaves waiters, no-shows and cancellations out of the check', () => {
    expect(
      tripReadiness([
        row(),
        row({ name: 'Waiting', rsvp_status: 'waiting' }),
        row({ name: 'No Show', rsvp_status: 'no_show', medical_notes: null }),
        row({ name: 'Cancelled', rsvp_status: 'cancelled', emergency_phone: null }),
      ]),
    ).toEqual({ going: 1, ready: 1, missing: 0, missingNames: [] })
  })

  it('is ready with nobody going, so a new hike is not shown as failing', () => {
    expect(tripReadiness([])).toEqual({ going: 0, ready: 0, missing: 0, missingNames: [] })
  })
})
