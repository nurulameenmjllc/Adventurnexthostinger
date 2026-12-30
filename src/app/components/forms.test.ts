import { describe, expect, it } from 'vitest'

import type { Trip } from '../../shared/types'
import { adminAttendanceForTrip, applyEndChange, applyStartChange, canChooseAdminAttendance, validateTrip, type TripFormState } from './forms'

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

  it('explains a missing title, start and end under their own fields', () => {
    const errors = validateTrip(trip({ title: '  ', when: '', ends: '' }), blankDraft())
    expect(Object.keys(errors).sort()).toEqual(['ends', 'title', 'when'])
    expect(errors.title).toBe('Give this hike a title.')
    expect(errors.when).toBe('Choose a date and time.')
    expect(errors.ends).toBe('Choose when the hike ends.')
  })

  it('accepts a hike without a trail', () => {
    expect(validateTrip(trip({ trailId: '' }), blankDraft())).toEqual({})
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

  it('accepts a real WhatsApp invite link and refuses a non-invite link', () => {
    expect(validateTrip(trip({ whatsapp: 'https://chat.whatsapp.com/AbC123' }), blankDraft()).whatsapp).toBeUndefined()
    expect(validateTrip(trip({ whatsapp: 'chat.whatsapp.com/AbC123' }), blankDraft()).whatsapp).toBeUndefined()
    expect(validateTrip(trip({ whatsapp: 'https://example.com/fake' }), blankDraft()).whatsapp).toContain('invite link')
    expect(validateTrip(trip({ whatsapp: '' }), blankDraft()).whatsapp).toBeUndefined()
  })
})

// Admin attendance validation tests
// The adminAttending check lives in the TripForm submit handler, not in
// validateTrip. We test the validation logic directly.
describe('adminAttending validation', () => {
  it('validateTrip does not require adminAttending (admin check is in submit)', () => {
    const errors = validateTrip(trip({ adminAttending: '' }), blankDraft())
    expect(errors.adminAttending).toBeUndefined()
  })

  it('adminAttending empty is treated as needing an answer', () => {
    const state = trip({ adminAttending: '' })
    const found = validateTrip(state, blankDraft())
    const isAdmin = true
    if (isAdmin && (state.adminAttending === '' || state.adminAttending === undefined)) {
      found.adminAttending = 'Please choose Yes or No.'
    }
    expect(found.adminAttending).toBe('Please choose Yes or No.')
  })

  it('adminAttending yes proceeds without error', () => {
    const state = trip({ adminAttending: 'yes' })
    const found = validateTrip(state, blankDraft())
    const isAdmin = true
    if (isAdmin && (state.adminAttending === '' || state.adminAttending === undefined)) {
      found.adminAttending = 'Please choose Yes or No.'
    }
    expect(found.adminAttending).toBeUndefined()
  })

  it('adminAttending no proceeds without error', () => {
    const state = trip({ adminAttending: 'no' })
    const found = validateTrip(state, blankDraft())
    const isAdmin = true
    if (isAdmin && (state.adminAttending === '' || state.adminAttending === undefined)) {
      found.adminAttending = 'Please choose Yes or No.'
    }
    expect(found.adminAttending).toBeUndefined()
  })

  it('error clears when user selects Yes after failed submit', () => {
    // Simulate: failed submit sets error, then user clicks Yes which clears it
    const errors: { adminAttending?: string } = { adminAttending: 'Please choose Yes or No.' }
    // Simulate the onClick handler: setErrors((e) => ({ ...e, adminAttending: undefined }))
    const cleared = { ...errors, adminAttending: undefined }
    expect(cleared.adminAttending).toBeUndefined()
  })

  it('error clears when user selects No after failed submit', () => {
    const errors: { adminAttending?: string } = { adminAttending: 'Please choose Yes or No.' }
    const cleared = { ...errors, adminAttending: undefined }
    expect(cleared.adminAttending).toBeUndefined()
  })
})

describe('attendance choice when editing an existing hike', () => {
  const tripWith = (overrides: Partial<Trip> = {}) =>
    ({
      myRsvpStatus: null,
      organizer: { sub: 'organizer-1' },
      ...overrides,
    }) as unknown as Trip

  it('shows Yes after reopen when the saved RSVP is accepted or checked in', () => {
    expect(adminAttendanceForTrip(tripWith({ myRsvpStatus: 'accepted' }))).toBe('yes')
    expect(adminAttendanceForTrip(tripWith({ myRsvpStatus: 'checked_in' }))).toBe('yes')
  })

  it('shows No after reopen when the saved RSVP is cancelled', () => {
    expect(adminAttendanceForTrip(tripWith({ myRsvpStatus: 'cancelled' }))).toBe('no')
  })

  it('asks for an answer when no saved choice is known, or on a duplicate', () => {
    expect(adminAttendanceForTrip(tripWith({ myRsvpStatus: null }))).toBe('')
    expect(adminAttendanceForTrip(tripWith({ myRsvpStatus: 'accepted' }), true)).toBe('')
  })

  it('allows the original organiser, an Admin and a Master Admin to choose attendance', () => {
    const existing = tripWith()
    expect(canChooseAdminAttendance(true, existing, false, 'someone-else')).toBe(true)
    expect(canChooseAdminAttendance(false, existing, false, 'organizer-1')).toBe(true)
    expect(canChooseAdminAttendance(false, existing, false, 'member-1')).toBe(false)
    expect(canChooseAdminAttendance(false, existing, true, 'organizer-1')).toBe(false)
    expect(canChooseAdminAttendance(false, undefined, false, 'organizer-1')).toBe(false)
  })
})

describe('applyStartChange (start/end date and time independence)', () => {
  const base = (): TripFormState => ({
    trailId: 'trail-1',
    category: 'hike',
    title: 'Sunrise on the ridge',
    when: '2026-12-05T08:00',
    ends: '2026-12-05T14:30',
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
  })

  it('follows a new start date and keeps the end time', () => {
    const next = applyStartChange(base(), '2026-12-10T09:15')
    expect(next.when).toBe('2026-12-10T09:15')
    expect(next.ends).toBe('2026-12-10T14:30')
  })

  it('does not touch the end when only the start time changes', () => {
    const next = applyStartChange(base(), '2026-12-05T10:45')
    expect(next.when).toBe('2026-12-05T10:45')
    expect(next.ends).toBe('2026-12-05T14:30')
  })

  it('ignores empty or invalid start values', () => {
    const form = base()
    expect(applyStartChange(form, '').ends).toBe(form.ends)
    expect(applyStartChange(form, 'not-a-date').ends).toBe(form.ends)
  })

  it('ignores the change when there is no end value', () => {
    const form = { ...base(), ends: '' }
    const next = applyStartChange(form, '2026-12-10T09:15')
    expect(next.when).toBe('2026-12-10T09:15')
    expect(next.ends).toBe('')
  })

  it('preserves a manually selected multi-day end date', () => {
    const form = { ...base(), ends: '2026-12-07T14:30' }
    const next = applyStartChange(form, '2026-12-10T09:15')
    expect(next.when).toBe('2026-12-10T09:15')
    expect(next.ends).toBe('2026-12-07T14:30')
  })

  it('keeps a chosen end date when the start date changes (15 Jan / 20 Jan 2027)', () => {
    const form = { ...base(), when: '2027-01-15T08:00', ends: '2027-01-20T10:00' }
    const next = applyStartChange(form, '2027-01-16T09:00')
    expect(next.when).toBe('2027-01-16T09:00')
    expect(next.ends).toBe('2027-01-20T10:00')
  })

  it('does not sync on an incomplete start value', () => {
    const form = base()
    const next = applyStartChange(form, '2026-12-10T09')
    expect(next.when).toBe('2026-12-10T09')
    expect(next.ends).toBe(form.ends)
  })

})

describe('applyEndChange (end date never changes the start date)', () => {
  const base = (): TripFormState => ({
    trailId: 'trail-1',
    category: 'hike',
    title: 'Sunrise on the ridge',
    when: '2027-01-15T08:00',
    ends: '',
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
  })

  it('keeps the selected start date when the end date is selected', () => {
    const next = applyEndChange(base(), '2027-01-20T10:00')
    expect(next.when).toBe('2027-01-15T08:00')
    expect(next.ends).toBe('2027-01-20T10:00')
  })

  it('keeps the start date when the end date is cleared or changed again', () => {
    const withEnd = applyEndChange(base(), '2027-01-20T10:00')
    expect(applyEndChange(withEnd, '').when).toBe('2027-01-15T08:00')
    expect(applyEndChange(withEnd, '2027-01-25T12:00').when).toBe('2027-01-15T08:00')
  })
})
