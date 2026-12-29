// Render test for the member-facing Past Hikes list (the Schedule "Past" tab).
// Every signed-in member must see "I Was on This Hike" on a past hike, even
// when they never joined it and their registration is unfinished.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import type { Me, Trip } from '../../shared/types'

const hooks = vi.hoisted(() => ({
  tripsResult: null as unknown,
  meResult: null as unknown,
  attendanceClick: undefined as (() => void) | undefined,
  cancelClick: undefined as (() => void) | undefined,
}))

const apiSpies = vi.hoisted(() => ({
  markAttendance: vi.fn(async () => ({ ok: true, myAttendance: true, createdAt: 1 })),
  cancelAttendance: vi.fn(async () => ({ ok: true, myAttendance: false })),
}))

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return {
    ...actual,
    useTrips: () => hooks.tripsResult,
    useMe: () => hooks.meResult,
    useSiteContent: () => ({ data: undefined }),
    markAttendance: apiSpies.markAttendance,
    cancelAttendance: apiSpies.cancelAttendance,
    useApiMutation: (fn: (vars?: unknown) => unknown) => ({
      mutate: (vars?: unknown) => fn(vars),
      isPending: false,
      variables: undefined,
      error: null,
      data: undefined,
    }),
  }
})

vi.mock('../components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/ui')>()
  const React = await import('react')
  return {
    ...actual,
    Button: (props: { children?: unknown; onClick?: () => void }) => {
      if (typeof props.children === 'string' && props.children.includes('I Was on This Hike')) {
        hooks.attendanceClick = props.onClick
      }
      if (typeof props.children === 'string' && props.children.includes('Cancel Confirmation')) {
        hooks.cancelClick = props.onClick
      }
      return React.createElement(actual.Button, props as never)
    },
  }
})

vi.mock('../lib/freebuff-realtime-browser', () => ({
  connectRealtime: () => ({ close: () => {}, broadcast: () => true, presence: () => true }),
}))

vi.mock('../components/forms', () => ({
  TripForm: () => null,
}))

vi.mock('../components/trip-forecast', () => ({
  TripForecast: () => null,
}))

import { Schedule } from './Schedule'

const DAY_MS = 24 * 60 * 60 * 1000

function pastTrip(options: {
  meetAt?: number
  myAttendance?: boolean
  myAttendanceVerification?: 'pending' | 'approved' | 'rejected' | null
  myAttendanceVerificationReason?: string | null
} = {}): Trip {
  const meetAt = options.meetAt ?? Date.now() - DAY_MS
  return {
    id: 'past-trip',
    trailId: 'trail-test',
    title: 'Past test hike',
    category: 'hike',
    meetAt,
    endsAt: meetAt + 3 * 60 * 60 * 1000,
    safeAt: null,
    completedAt: null,
    whatsappUrl: null,
    meetingPoint: 'Car park',
    pace: 'steady',
    capacity: 10,
    under18: 'allowed',
    supervision: null,
    minAge: null,
    maxAge: null,
    requiredGear: [],
    approvalRequired: false,
    details: 'A past test hike.',
    status: 'open',
    timezone: 'Asia/Dubai',
    seriesId: null,
    recurrence: 'none',
    provenance: 'member',
    createdAt: meetAt,
    updatedAt: meetAt,
    going: 0,
    spotsLeft: 10,
    isGoing: false,
    isOrganizer: false,
    myRsvpStatus: null,
    myAttendance: options.myAttendance ?? false,
    myAttendanceVerification: options.myAttendanceVerification ?? null,
    myAttendanceVerificationReason: options.myAttendanceVerificationReason ?? null,
    trail: {
      id: 'trail-test',
      name: 'Test trail',
      region: 'Dubai',
      difficulty: 'easy',
      distanceKm: 5,
      elevationM: 100,
      durationMin: 120,
    },
    organizer: {
      sub: 'organiser-1',
      name: 'Test Organiser',
      hue: 120,
      avatarKey: null,
      picture: null,
    },
  } as unknown as Trip
}

/** A signed-in member who never joined the hike and has not finished registration. */
function unregisteredMemberMe(): Me {
  return {
    user: { sub: 'member-1', name: 'Regular Member', email: 'member@example.com', isAdmin: false },
    hiker: {
      sub: 'member-1',
      name: 'Regular Member',
      hue: 120,
      avatarKey: null,
      picture: null,
      dateOfBirth: '1990-01-01',
      juniorStatus: 'adult',
      email: 'member@example.com',
      gear: [],
      registrationComplete: false,
      registeredAt: null,
      stats: {},
    },
    capabilities: { database: true, files: false, auth: 'local' },
    diagnostics: { adminEmailsConfigured: false, adminEmailsCount: 0, masterAdminConfigured: false, masterAdminsCount: 0 },
  } as unknown as Me
}

function renderSchedule(trip: Trip, me: Me | undefined) {
  hooks.tripsResult = {
    data: {
      items: [trip],
      records: [],
      order: [{ kind: 'trip', key: trip.id }],
      counts: { upcoming: 0, going: 0, past: 1 },
      total: 1,
      page: 1,
      pageSize: 50,
      hasMore: false,
      years: [new Date(trip.meetAt).getUTCFullYear()],
    },
    isLoading: false,
  }
  hooks.meResult = { data: me }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToString(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/schedule?scope=past']}>
        <Schedule />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Past Hikes list I Was on This Hike flow', () => {
  it('shows the button on a past hike to a signed-in member who never joined it', () => {
    hooks.attendanceClick = undefined
    apiSpies.markAttendance.mockClear()
    const html = renderSchedule(pastTrip({ meetAt: Date.now() - DAY_MS }), unregisteredMemberMe())
    expect(html).toContain('I Was on This Hike')
    expect(html).not.toContain('Already confirmed your participation')
    const click = hooks.attendanceClick as (() => void) | undefined
    expect(typeof click).toBe('function')
    click?.()
    expect(apiSpies.markAttendance).toHaveBeenCalledWith('past-trip')
  })

  it('shows the confirmed status and Cancel Confirmation instead of the button after confirmation', () => {
    hooks.attendanceClick = undefined
    hooks.cancelClick = undefined
    const html = renderSchedule(pastTrip({ meetAt: Date.now() - DAY_MS, myAttendance: true }), unregisteredMemberMe())
    expect(html).toContain('Already confirmed your participation')
    expect(html).toContain('Cancel Confirmation')
    expect(html).not.toContain('I Was on This Hike')
    expect(hooks.attendanceClick).toBeUndefined()
  })

  it('asks first, cancels only after yes, and restores the button afterwards', () => {
    hooks.attendanceClick = undefined
    hooks.cancelClick = undefined
    apiSpies.cancelAttendance.mockClear()
    const html = renderSchedule(pastTrip({ meetAt: Date.now() - DAY_MS, myAttendance: true }), unregisteredMemberMe())
    expect(html).toContain('Cancel Confirmation')
    const cancel = hooks.cancelClick as (() => void) | undefined
    expect(typeof cancel).toBe('function')

    vi.stubGlobal('window', { confirm: vi.fn(() => true) })
    cancel?.()
    vi.unstubAllGlobals()
    expect(apiSpies.cancelAttendance).toHaveBeenCalledWith('past-trip')

    const restored = renderSchedule(pastTrip({ meetAt: Date.now() - DAY_MS, myAttendance: false }), unregisteredMemberMe())
    expect(restored).toContain('I Was on This Hike')
    expect(restored).not.toContain('Cancel Confirmation')
  })

  it('keeps the confirmation when the member declines the prompt', () => {
    hooks.cancelClick = undefined
    apiSpies.cancelAttendance.mockClear()
    renderSchedule(pastTrip({ meetAt: Date.now() - DAY_MS, myAttendance: true }), unregisteredMemberMe())
    const confirm = vi.fn(() => false)
    vi.stubGlobal('window', { confirm })
    ;(hooks.cancelClick as (() => void) | undefined)?.()
    vi.unstubAllGlobals()
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Cancel your attendance confirmation'))
    expect(apiSpies.cancelAttendance).not.toHaveBeenCalled()
  })

  it('shows the waiting state and Cancel Request while admin verification is pending', () => {
    hooks.attendanceClick = undefined
    hooks.cancelClick = undefined
    const html = renderSchedule(
      pastTrip({ meetAt: Date.now() - DAY_MS, myAttendance: false, myAttendanceVerification: 'pending' }),
      unregisteredMemberMe(),
    )
    expect(html).toContain('Your attendance confirmation is waiting for admin verification.')
    expect(html).toContain('Cancel Request')
    expect(html).not.toContain('I Was on This Hike')
    expect(hooks.attendanceClick).toBeUndefined()
  })

  it('shows the rejection reason and lets the member ask again', () => {
    hooks.attendanceClick = undefined
    const html = renderSchedule(
      pastTrip({
        meetAt: Date.now() - DAY_MS,
        myAttendance: false,
        myAttendanceVerification: 'rejected',
        myAttendanceVerificationReason: 'Not on the roster',
      }),
      unregisteredMemberMe(),
    )
    expect(html).toContain('Your attendance request was not approved.')
    expect(html).toContain('Reason: Not on the roster')
    expect(html).toContain('I Was on This Hike')
  })

  it('lets an admin or the organiser confirm directly even beside an old pending request', () => {
    hooks.attendanceClick = undefined
    const pending = pastTrip({ meetAt: Date.now() - DAY_MS, myAttendance: false, myAttendanceVerification: 'pending' })
    const admin = { ...unregisteredMemberMe(), user: { ...unregisteredMemberMe().user, isAdmin: true } } as Me
    const adminHtml = renderSchedule(pending, admin)
    expect(adminHtml).toContain('I Was on This Hike')
    expect(adminHtml).not.toContain('waiting for admin verification')
    const organizerTrip = { ...pending, isOrganizer: true }
    const organizerHtml = renderSchedule(organizerTrip, unregisteredMemberMe())
    expect(organizerHtml).toContain('I Was on This Hike')
    expect(organizerHtml).not.toContain('waiting for admin verification')
  })

  it('hides the button on an upcoming hike', () => {
    hooks.attendanceClick = undefined
    const html = renderSchedule(pastTrip({ meetAt: Date.now() + DAY_MS }), unregisteredMemberMe())
    expect(html).not.toContain('I Was on This Hike')
    expect(html).not.toContain('Already confirmed your participation')
  })

  it('hides the button from a visitor who is not signed in', () => {
    hooks.attendanceClick = undefined
    const html = renderSchedule(pastTrip({ meetAt: Date.now() - DAY_MS }), undefined)
    expect(html).not.toContain('I Was on This Hike')
    expect(html).not.toContain('Already confirmed your participation')
  })
})

describe('Schedule hike card without a linked trail', () => {
  it('renders the card with no trail details or broken trail link', () => {
    const trip = pastTrip({ meetAt: Date.now() - DAY_MS })
    trip.trailId = null
    trip.trail = null

    const html = renderSchedule(trip, unregisteredMemberMe())

    expect(html).toContain('Past test hike')
    expect(html).not.toContain('/hikes/')
    expect(html).not.toContain('undefined')
  })
})

describe('Past Hikes overdue safety status', () => {
  function organiserMe(): Me {
    return {
      ...unregisteredMemberMe(),
      hiker: { ...unregisteredMemberMe().hiker, sub: 'organiser-1', name: 'Test Organiser' },
    }
  }

  it('shows both Organising and Going when the organiser chose to attend, and only Organising when not', () => {
    const attending = pastTrip({ meetAt: Date.now() - DAY_MS })
    attending.isOrganizer = true
    attending.isGoing = true
    const attendingHtml = renderSchedule(attending, organiserMe())
    expect(attendingHtml).toContain('Organising')
    expect(attendingHtml).toContain('Going')

    const notAttending = pastTrip({ meetAt: Date.now() - DAY_MS })
    notAttending.isOrganizer = true
    notAttending.isGoing = false
    const notAttendingHtml = renderSchedule(notAttending, organiserMe())
    expect(notAttendingHtml).toContain('Organising')
    expect(notAttendingHtml).not.toContain('Going')
  })

  it('shows a clear safety status to the organiser when the hike ended unmarked within 7 days', () => {
    const trip = pastTrip({ meetAt: Date.now() - DAY_MS })
    trip.isOrganizer = true
    const html = renderSchedule(trip, organiserMe())
    expect(html).toContain('Safety check overdue — group not marked safe')
  })

  it('hides the status from a regular member on the same hike', () => {
    const trip = pastTrip({ meetAt: Date.now() - DAY_MS })
    const html = renderSchedule(trip, unregisteredMemberMe())
    expect(html).not.toContain('Safety check overdue')
  })

  it('hides the status once the group is marked safe', () => {
    const trip = pastTrip({ meetAt: Date.now() - DAY_MS })
    trip.isOrganizer = true
    trip.safeAt = Date.now() - 60_000
    const html = renderSchedule(trip, organiserMe())
    expect(html).not.toContain('Safety check overdue')
  })

  it('hides the status on an old archived hike beyond the alert window', () => {
    const trip = pastTrip({ meetAt: Date.now() - 30 * DAY_MS })
    trip.isOrganizer = true
    const html = renderSchedule(trip, organiserMe())
    expect(html).not.toContain('Safety check overdue')
  })
})
