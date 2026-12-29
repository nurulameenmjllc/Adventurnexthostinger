// Render test for the organiser's Junior Hiker supervision panel.
//
// The panel data comes from GET /api/trips/:id. The server sends it at the
// top level (data.juniorSupervision); it never sends trip.juniorSupervision.
// This test feeds the page that exact top-level shape, with the organiser
// as the signed-in member, and checks the panel text is in the output.
// If the page read the field from inside trip, this test fails.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import type { Me, TripDetail as TripDetailPayload } from '../../shared/types'

const hooks = vi.hoisted(() => ({
  tripResult: null as unknown,
  meResult: null as unknown,
  attendanceClick: undefined as (() => void) | undefined,
  cancelClick: undefined as (() => void) | undefined,
  tripFormInitial: undefined as { myRsvpStatus?: string | null } | undefined,
  buttons: new Map<string, () => void>(),
}))

const apiSpies = vi.hoisted(() => ({
  markAttendance: vi.fn(async () => ({ ok: true, myAttendance: true, createdAt: 1 })),
  cancelAttendance: vi.fn(async () => ({ ok: true, myAttendance: false })),
  api: vi.fn(async (_url: string, _init?: unknown) => ({ ok: true })),
}))

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return {
    ...actual,
    useTrip: () => hooks.tripResult,
    useMe: () => hooks.meResult,
    useRideOffers: () => ({ offers: [], isLoading: false, isError: false }),
    useTripManifest: () => ({ data: undefined, isLoading: false, isError: false }),
    markAttendance: apiSpies.markAttendance,
    cancelAttendance: apiSpies.cancelAttendance,
    api: apiSpies.api,
    useApiMutation: (
      fn: (vars?: unknown) => unknown,
      _invalidates: string[],
      options?: { onSuccess?: (result: unknown, vars?: unknown) => void },
    ) => ({
      mutate: (vars?: unknown) => {
        void Promise.resolve(fn(vars)).then((result) => options?.onSuccess?.(result, vars))
      },
      isPending: false,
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
      if (typeof props.children === 'string') {
        if (props.children.includes('I Was on This Hike')) hooks.attendanceClick = props.onClick
        if (props.children.includes('Cancel Confirmation')) hooks.cancelClick = props.onClick
        if (props.onClick) hooks.buttons.set(props.children, props.onClick)
      }
      return React.createElement(actual.Button, props as never)
    },
  }
})

vi.mock('../lib/freebuff-realtime-browser', () => ({
  connectRealtime: () => ({ close: () => {}, broadcast: () => true, presence: () => true }),
}))

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>()
  return {
    ...actual,
    useParams: () => ({ id: 'trip-test' }),
  }
})

vi.mock('../components/forms', () => ({
  LogForm: () => null,
  TripForm: (props: { initial?: { myRsvpStatus?: string | null }; duplicate?: boolean }) => {
    if (!props.duplicate) hooks.tripFormInitial = props.initial
    return null
  },
}))


vi.mock('../components/trip-forecast', () => ({
  TripForecast: () => null,
}))

vi.mock('../components/add-to-calendar', () => ({
  AddToCalendarLink: () => null,
}))

vi.mock('../components/trail', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/trail')>()
  return {
    ...actual,
    ElevationProfile: () => null,
  }
})

import { WhatsAppGroupDialog } from '../components/whatsapp-group'
import { TripDetail } from './TripDetail'

const ORGANISER_SUB = 'organiser-1'

function organiserMe(): Me {
  const now = Date.now()
  return {
    user: { sub: ORGANISER_SUB, name: 'Test Organiser', email: 'organiser@example.com', isAdmin: false },
    hiker: {
      sub: ORGANISER_SUB,
      name: 'Test Organiser',
      hue: 120,
      avatarKey: null,
      picture: null,
      dateOfBirth: '1990-01-01',
      juniorStatus: 'adult',
      bio: null,
      homeBase: null,
      level: 'regular',
      hikingYears: null,
      phone: null,
      emergencyName: null,
      emergencyPhone: null,
      emergencyRelation: null,
      medicalNotes: null,
      allergies: null,
      medications: null,
      bloodType: null,
      insuranceProvider: null,
      insurancePolicy: null,
      membershipNumber: null,
      fitnessNotes: null,
      email: 'organiser@example.com',
      nationality: null,
      gender: null,
      whatsappOptIn: false,
      gear: [],
      registrationComplete: true,
      registeredAt: now,
      undertakingVersion: null,
      undertakingAcceptedAt: null,
      createdAt: now,
      stats: {
        hikes: 0,
        distanceKm: 0,
        elevationM: 0,
        durationMin: 0,
        trails: 0,
        hosted: 0,
        hardHikes: 0,
        seasonTrails: 0,
        nightHikes: 0,
        photoWins: 0,
        photoApproved: 0,
        photoBestVotes: 0,
        lastHikeOn: null,
      } as Me['hiker']['stats'],
    },
    capabilities: { database: true, files: false, auth: 'local' },
    diagnostics: {
      adminEmailsConfigured: false,
      adminEmailsCount: 0,
      masterAdminConfigured: false,
      masterAdminsCount: 0,
    },
  } as unknown as Me
}

function organiserPayload(options: {
  meetAt?: number
  isOrganizer?: boolean
  myAttendance?: boolean
} = {}): TripDetailPayload {
  const now = Date.now()
  const meetAt = options.meetAt ?? now + 7 * 24 * 60 * 60 * 1000
  const isOrganizer = options.isOrganizer ?? true
  const payload = {
    trip: {
      id: 'trip-test',
      trailId: 'trail-test',
      title: 'Test hike',
      category: 'hike',
      meetAt,
      endsAt: meetAt + 3 * 60 * 60 * 1000,
      safeAt: null,
      completedAt: null,
      whatsappUrl: null,
      meetingPoint: 'Car park',
      pace: 'steady',
      capacity: 10,
      under18: 'supervised',
      supervision: 'alternative_supervision',
      supervisionVersion: 1,
      isSunriseHike: false,
      minAge: null,
      maxAge: null,
      requiredGear: [],
      approvalRequired: false,
      details: 'A test hike.',
      status: 'open',
      timezone: 'Asia/Dubai',
      seriesId: null,
      recurrence: 'none',
      provenance: 'member',
      createdAt: now,
      updatedAt: now,
      going: 1,
      spotsLeft: 9,
      isGoing: !isOrganizer,
      isOrganizer,
      myRsvpStatus: isOrganizer ? null : 'accepted',
      trail: {
        isSummit: false,
        summitName: null,
        id: 'trail-test',
        name: 'Test trail',
        region: 'Dubai',
        difficulty: 'easy',
        distanceKm: 5,
        elevationM: 100,
        durationMin: 120,
        parkingUrl: null,
        photoUrl: null,
        fourByFour: null,
        familyFriendly: false,
        terrain: null,
        summary: null,
        description: null,
        bestSeason: null,
        wikilocUrl: null,
        hue: 120,
      },
      organizer: {
        sub: ORGANISER_SUB,
        name: 'Test Organiser',
        hue: 120,
        avatarKey: null,
        picture: null,
      },
    },
    attendees: [],
    readiness: null,
    myRsvpStatus: isOrganizer ? null : 'accepted',
    myClaim: null,
    myAttendance: options.myAttendance ?? false,
    attendance: null,
    claims: null,
    notes: [],
    photos: [],
    canAddPhoto: false,
    poster: null,
    canManagePoster: false,
    seriesEvents: [],
    // Top level, exactly as the server sends it. No juniorSupervision in trip.
    juniorSupervision: {
      mode: 'alternative_supervision',
      effectiveRoute: 'blocked',
      blockReason: null,
      alternative: {
        id: null,
        status: 'none',
        supervisorName: null,
        parentConsentSigned: false,
        organiserApproved: false,
        juniorCount: 0,
        expiresAt: null,
      },
      mine: null,
      alternativeRecord: null,
    },
    juniorParticipants: [],
    checklist: null,
    myChecklist: null,
    closing: null,
  }
  return payload as unknown as TripDetailPayload
}

describe('TripDetail without a linked trail', () => {
  it('renders the hike with no trail link or trail-only sections', () => {
    const payload = organiserPayload()
    payload.trip.trailId = null
    payload.trip.trail = null

    const html = renderDetail(payload, organiserMe())

    expect(html).toContain('Test hike')
    expect(html).not.toContain('href="/hikes/')
    expect(html).not.toContain('Trail details')
    expect(html).not.toContain('Hiking level')
  })
})

describe('TripDetail junior supervision panel', () => {
  it('renders the panel for the organiser from top-level juniorSupervision', () => {
    const payload = organiserPayload()
    expect(payload.trip).not.toHaveProperty('juniorSupervision')
    expect(payload.juniorSupervision?.mode).toBe('alternative_supervision')

    hooks.tripResult = { data: payload, isLoading: false }
    hooks.meResult = { data: organiserMe() }

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const html = renderToString(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/trips/trip-test']}>
          <TripDetail />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(html).toContain('Junior Hiker supervision')
    expect(html).toContain('Alternative Supervision Arrangement')
  })
})

function regularMemberMe(): Me {
  const me = organiserMe()
  return {
    ...me,
    user: { ...me.user, sub: 'member-1', name: 'Regular Member', email: 'member@example.com', isAdmin: false },
    hiker: { ...me.hiker, sub: 'member-1', name: 'Regular Member', email: 'member@example.com' },
  }
}

function renderDetail(payload: TripDetailPayload, me: Me) {
  hooks.tripResult = { data: payload, isLoading: false }
  hooks.meResult = { data: me }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderToString(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/trips/trip-test']}>
        <TripDetail />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('TripDetail I Was on This Hike attendance flow', () => {
  const DAY_MS = 24 * 60 * 60 * 1000

  it('hides the button on an upcoming hike', () => {
    hooks.attendanceClick = undefined
    const html = renderDetail(
      organiserPayload({ meetAt: Date.now() + 7 * DAY_MS, isOrganizer: false }),
      regularMemberMe(),
    )
    expect(html).not.toContain('I Was on This Hike')
    expect(html).not.toContain('Already confirmed your participation')
    expect(hooks.attendanceClick).toBeUndefined()
  })

  it('shows the button on a past hike and the click saves attendance', () => {
    hooks.attendanceClick = undefined
    apiSpies.markAttendance.mockClear()
    const html = renderDetail(
      organiserPayload({ meetAt: Date.now() - DAY_MS, isOrganizer: false, myAttendance: false }),
      regularMemberMe(),
    )
    expect(html).toContain('I Was on This Hike')
    expect(html).not.toContain('Already confirmed your participation')
    expect(html).not.toContain('Cancel Confirmation')
    const click = hooks.attendanceClick as (() => void) | undefined
    expect(typeof click).toBe('function')
    click?.()
    expect(apiSpies.markAttendance).toHaveBeenCalledWith('trip-test')
  })

  it('shows the button on a past hike whose status is not open', () => {
    hooks.attendanceClick = undefined
    const payload = organiserPayload({ meetAt: Date.now() - DAY_MS, isOrganizer: false, myAttendance: false })
    payload.trip.status = 'cancelled'
    const html = renderDetail(payload, regularMemberMe())
    expect(html).toContain('I Was on This Hike')
  })

  it('keeps the confirmation after refresh and shows Cancel Confirmation', () => {
    hooks.attendanceClick = undefined
    hooks.cancelClick = undefined
    const html = renderDetail(
      organiserPayload({ meetAt: Date.now() - DAY_MS, isOrganizer: false, myAttendance: true }),
      regularMemberMe(),
    )
    expect(html).toContain('Verified: Already confirmed your participation')
    expect(html).toContain('Cancel Confirmation')
    expect(html).not.toContain('I Was on This Hike')
    expect(hooks.attendanceClick).toBeUndefined()
  })

  it('asks first, cancels own attendance after yes, and restores the confirm button', () => {
    hooks.cancelClick = undefined
    apiSpies.cancelAttendance.mockClear()
    renderDetail(
      organiserPayload({ meetAt: Date.now() - DAY_MS, isOrganizer: false, myAttendance: true }),
      regularMemberMe(),
    )
    const cancel = hooks.cancelClick as (() => void) | undefined
    expect(typeof cancel).toBe('function')

    vi.stubGlobal('window', { confirm: vi.fn(() => true) })
    cancel?.()
    vi.unstubAllGlobals()
    expect(apiSpies.cancelAttendance).toHaveBeenCalledWith('trip-test')

    const restored = renderDetail(
      organiserPayload({ meetAt: Date.now() - DAY_MS, isOrganizer: false, myAttendance: false }),
      regularMemberMe(),
    )
    expect(restored).toContain('I Was on This Hike')
    expect(restored).not.toContain('Cancel Confirmation')
  })

  it('keeps the confirmation when the member declines the prompt', () => {
    hooks.cancelClick = undefined
    apiSpies.cancelAttendance.mockClear()
    renderDetail(
      organiserPayload({ meetAt: Date.now() - DAY_MS, isOrganizer: false, myAttendance: true }),
      regularMemberMe(),
    )
    const confirm = vi.fn(() => false)
    vi.stubGlobal('window', { confirm })
    ;(hooks.cancelClick as (() => void) | undefined)?.()
    vi.unstubAllGlobals()
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Cancel your attendance confirmation'))
    expect(apiSpies.cancelAttendance).not.toHaveBeenCalled()
  })
})

describe('TripDetail edit form attendance state', () => {
  it('passes the saved RSVP status to the edit form so Yes or No shows after reopen', () => {
    hooks.tripFormInitial = undefined
    const payload = organiserPayload({ meetAt: Date.now() - 24 * 60 * 60 * 1000, isOrganizer: true })
    payload.myRsvpStatus = 'accepted'
    renderDetail(payload, organiserMe())
    expect(hooks.tripFormInitial).toMatchObject({ myRsvpStatus: 'accepted' })

    payload.myRsvpStatus = 'cancelled'
    renderDetail(payload, organiserMe())
    expect(hooks.tripFormInitial).toMatchObject({ myRsvpStatus: 'cancelled' })
  })
})

describe('TripDetail WhatsApp group link from the dialog', () => {
  it('shows Join WhatsApp Group after saving a valid invite link, and hides it after removal', async () => {
    const payload = organiserPayload()
    payload.trip.whatsappUrl = null
    payload.trip.myRsvpStatus = 'accepted'
    payload.myRsvpStatus = 'accepted'
    const me = organiserMe()
    const typedLink = 'chat.whatsapp.com/AbCdEf123456'
    const savedLink = 'https://chat.whatsapp.com/AbCdEf123456'

    apiSpies.api.mockReset()
    apiSpies.api.mockImplementation(async (url, init) => {
      const body = (init as { json?: { whatsappUrl?: string | null } } | undefined)?.json
      if (url === '/trips/trip-test' && body && 'whatsappUrl' in body) {
        payload.trip.whatsappUrl = body.whatsappUrl ?? null
      }
      return { ok: true }
    })

    expect(renderDetail(payload, me)).not.toContain('Join WhatsApp Group')

    hooks.buttons.clear()
    renderToString(<WhatsAppGroupDialog trip={payload.trip} currentUrl={typedLink} onClose={() => {}} />)
    hooks.buttons.get('Save link')?.()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(payload.trip.whatsappUrl).toBe(savedLink)
    expect(renderDetail(payload, me)).toContain('Join WhatsApp Group')

    hooks.buttons.clear()
    renderToString(<WhatsAppGroupDialog trip={payload.trip} currentUrl={savedLink} onClose={() => {}} />)
    hooks.buttons.get('Remove invitation link')?.()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(payload.trip.whatsappUrl).toBeNull()
    expect(renderDetail(payload, me)).not.toContain('Join WhatsApp Group')
  })

  it('shows Join WhatsApp Group only for a confirmed participant', () => {
    const link = 'https://chat.whatsapp.com/ConfirmedOnly'
    const cases: [string | null, boolean][] = [
      ['accepted', true],
      ['checked_in', true],
      ['pending', false],
      ['waiting', false],
      ['cancelled', false],
      ['rejected', false],
      ['no_show', false],
      [null, false],
    ]
    for (const [status, visible] of cases) {
      const payload = organiserPayload({ isOrganizer: false })
      payload.trip.whatsappUrl = link
      payload.myRsvpStatus = status as TripDetailPayload['myRsvpStatus']
      const html = renderDetail(payload, regularMemberMe())
      if (visible) expect(html, String(status)).toContain('Join WhatsApp Group')
      else expect(html, String(status)).not.toContain('Join WhatsApp Group')
    }
  })

  it('hides Join WhatsApp Group from an admin who is not a confirmed participant', () => {
    const payload = organiserPayload()
    payload.trip.whatsappUrl = 'https://chat.whatsapp.com/AdminNoPlace'
    payload.myRsvpStatus = null
    const admin = organiserMe()
    admin.user = { ...admin.user, isAdmin: true }
    expect(renderDetail(payload, admin)).not.toContain('Join WhatsApp Group')
  })
})
