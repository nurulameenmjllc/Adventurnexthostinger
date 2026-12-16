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
}))

function unusedMutation() {
  return {
    mutate: () => {},
    isPending: false,
    error: null,
    data: undefined,
  }
}

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return {
    ...actual,
    useTrip: () => hooks.tripResult,
    useMe: () => hooks.meResult,
    useRideOffers: () => ({ offers: [], isLoading: false, isError: false }),
    useTripManifest: () => ({ data: undefined, isLoading: false, isError: false }),
    useApiMutation: () => unusedMutation(),
  }
})

vi.mock('../lib/freebuff-realtime-browser', () => ({
  connectRealtime: () => ({ close: () => {}, broadcast: () => true, presence: () => true }),
}))

vi.mock('../components/forms', () => ({
  LogForm: () => null,
  TripForm: () => null,
}))

vi.mock('../components/smart-carpool', () => ({
  SmartCarpool: () => null,
}))

vi.mock('../components/env-trip-panel', () => ({
  EnvTripPanel: () => null,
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

function organiserPayload(): TripDetailPayload {
  const now = Date.now()
  const meetAt = now + 7 * 24 * 60 * 60 * 1000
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
      isGoing: false,
      isOrganizer: true,
      myRsvpStatus: null,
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
    myRsvpStatus: null,
    myClaim: null,
    myAttendance: false,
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
