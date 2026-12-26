import { describe, expect, it } from 'vitest'

import { validateTrip, type TripFormState } from './forms'

const NEW_TRAIL = '__new__'

type NewTrailFixture = Parameters<typeof validateTrip>[1]

const blankDraft = (overrides: Partial<NewTrailFixture> = {}): NewTrailFixture => ({
  name: '',
  region: '',
  distanceKm: '',
  elevationM: '',
  hours: '',
  difficulty: 'moderate',
  ...overrides,
})

function trip(overrides: Partial<TripFormState> = {}): TripFormState {
  return {
    trailId: 'trail-1',
    category: 'hike',
    title: 'Sunrise on the ridge',
    when: '2026-12-05T08:00',
    ends: '2026-12-05T12:00',
    timezone: 'Asia/Dubai',
    repeat: 'none',
    repeatUntil: '',
    meetingPoint: '',
    whatsapp: '',
    hostSub: '',
    leadSub: '',
    adminAttending: '',
    pace: 'steady',
    capacity: '',
    approvalRequired: false,
    isSunriseHike: false,
    under18: 'parent_accompanying',
    supervision: 'parent_mandatory',
    minAge: '',
    maxAge: '',
    requiredGear: [],
    details: '',
    ...overrides,
  }
}

describe('validateTrip', () => {
  it('accepts a complete plan', () => {
    expect(validateTrip(trip(), blankDraft())).toEqual({})
  })

  it('explains a missing title, trail, start and end under their own fields', () => {
    const errors = validateTrip(trip({ trailId: '', title: '  ', when: '', ends: '' }), blankDraft())
    expect(Object.keys(errors).sort()).toEqual(['ends', 'title', 'trailId', 'when'])
    expect(errors.trailId).toBe('Choose the trail you are hiking.')
    expect(errors.title).toBe('Give this hike a title.')
    expect(errors.when).toBe('Choose a date and time.')
    expect(errors.ends).toBe('Choose when the hike ends.')
  })

  it('words the same checks for a social event', () => {
    const errors = validateTrip(trip({ category: 'social', trailId: '', title: '', ends: '' }), blankDraft())
    expect(errors.trailId).toBe('Choose the area this event is at.')
    expect(errors.title).toBe('Give this event a title.')
    expect(errors.ends).toBe('Choose when the event ends.')
  })

  it('refuses an end that is not after the start', () => {
    expect(validateTrip(trip({ ends: '2026-12-05T08:00' }), blankDraft()).ends).toBe('The end should be after the start.')
    expect(validateTrip(trip({ ends: '2026-12-05T07:59' }), blankDraft()).ends).toBe('The end should be after the start.')
    expect(validateTrip(trip({ ends: '2026-12-05T08:01' }), blankDraft()).ends).toBeUndefined()
  })

  it('needs a new trail name, region and distance when adding one', () => {
    const errors = validateTrip(trip({ trailId: NEW_TRAIL }), blankDraft())
    expect(errors.newTrailName).toBe('Add the name of the new trail.')
    expect(errors.newTrailRegion).toBe('Add the region the new trail is in.')
    expect(errors.newTrailDistance).toBe('Add the distance of the new trail.')
    // A distance is optional for a social event at a new area.
    expect(validateTrip(trip({ trailId: NEW_TRAIL, category: 'social' }), blankDraft()).newTrailDistance).toBeUndefined()
  })

  it('accepts a two-decimal distance for a new trail', () => {
    const draft = blankDraft({ name: 'Wadi Two Decimals', region: 'RAK', distanceKm: '9.11' })
    expect(validateTrip(trip({ trailId: NEW_TRAIL }), draft).newTrailDistance).toBeUndefined()
  })

  it('requires a series end after the first event', () => {
    expect(validateTrip(trip({ repeat: 'weekly' }), blankDraft()).repeatUntil).toBe('Choose the last date of the series.')
    expect(validateTrip(trip({ repeat: 'weekly', repeatUntil: '2026-12-04' }), blankDraft()).repeatUntil).toBe(
      'The series should end after the first event.',
    )
    expect(validateTrip(trip({ repeat: 'weekly', repeatUntil: '2026-12-05' }), blankDraft()).repeatUntil).toBeUndefined()
  })

  it('keeps the capacity inside the range the server clamps to', () => {
    const message = 'Choose between 1 and 200, or leave it blank.'
    expect(validateTrip(trip({ capacity: '0' }), blankDraft()).capacity).toBe(message)
    expect(validateTrip(trip({ capacity: '201' }), blankDraft()).capacity).toBe(message)
    expect(validateTrip(trip({ capacity: '2.5' }), blankDraft()).capacity).toBe(message)
    expect(validateTrip(trip({ capacity: '12' }), blankDraft()).capacity).toBeUndefined()
    expect(validateTrip(trip({ capacity: '' }), blankDraft()).capacity).toBeUndefined()
  })
})
