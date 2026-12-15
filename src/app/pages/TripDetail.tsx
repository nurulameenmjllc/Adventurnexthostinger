import { ArrowLeft, CalendarDays, Camera, Check, ChevronLeft, ChevronRight, Clock, Copy, ImagePlus, MapPin, MessageCircle, Mountain, Navigation, Pencil, Phone, Plus, Repeat, Route, ShieldAlert, ShieldCheck, Trash2, TrendingUp, Users, WifiOff, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'

import { LogForm, TripForm } from '../components/forms'
import { AddToCalendarLink } from '../components/add-to-calendar'
import { TripForecast } from '../components/trip-forecast'
import { DifficultyChip, ElevationProfile, MountainScene, Under18Chip } from '../components/trail'
import { GearConfirmDialog, GearGlyph } from '../components/gear'
import { GEAR_ITEMS, type GearKey } from '../../shared/gear'
import { Avatar, Button, Card, ConfirmDialog, Dialog, EmptyState, Menu, Skeleton, inputClass, useToast } from '../components/ui'
import {
  ApiError,
  api,
  claimPastHike,
  markAttendance,
  unmarkAttendance,
  claimWaitlistPlace,
  markTripSafe,
  setTripCompleted,
  setGateStatus,
  saveHikeClosing,
  proposeAlternativeSupervision,
  decideAlternativeSupervision,
  sendAlternativeConsentLink,
  promoteWaitingHiker,
  removeTripPoster,
  reviewTripClaim,
  submitHikeReview,
  uploadTripPhoto,
  uploadTripPoster,
  useApiMutation,
  useInvalidate,
  useMe,
  useTrip,
  useTripManifest,
  useRideOffers,
} from '../lib/api'
import { JUNIOR_ADULTS_ONLY_MESSAGE, JUNIOR_NOT_APPROVED_MESSAGE, JUNIOR_PARENT_ACCOMPANY_MESSAGE, JUNIOR_SUPERVISION_NOT_APPROVED_MESSAGE, ageYearsAt, isUnder18 } from '../../shared/junior'
import { manifestText, type ManifestPerson } from '../../shared/manifest'
import { readCachedManifest, writeCachedManifest } from '../lib/manifest-cache'
import { connectRealtime } from '../lib/freebuff-realtime-browser'
import { mapsHref, mapsLabel } from '../../shared/maps'
import { avatarUrl, dayNumberIn, duration, fullDateIn, km, metres, monthDayIn, monthShortIn, timeOfDayIn, untilLabel, zoneLabel } from '../lib/format'
import { formatDmyDate } from '../../shared/date'
import { galleryThumb } from '../lib/images'
import {
  FOUR_BY_FOUR_LABEL,
  PACES,
  RECURRENCE_LABEL,
  GATE_CHOICES,
  gateResultLabel,
  HIKE_OUTCOME_LABEL,
  RSVP_STATUS_LABEL,
  RSVP_PLACE_STATUSES,
  TRIP_CATEGORY_LABEL,
  type GalleryPhoto,
  type RsvpStatus,
  type TripJuniorSupervision,
  type TripAttendee,
  type TripJuniorParticipant,
  type HikeClosing,
  type HikeOutcome,
  type Trail,
} from '../../shared/types'

/**
 * One meeting-point result per confirmed person. `status` drives the words and
 * the badge colour, so both cards read the same result the same way.
 */
function meetingPoint(attendees: TripAttendee[]) {
  const people = attendees
    .filter(
      (person) =>
        person.rsvpStatus === 'accepted' ||
        person.rsvpStatus === 'checked_in' ||
        person.rsvpStatus === 'no_show' ||
        (person.gateStatus === 'refused' && person.rsvpStatus === 'rejected'),
    )
    .filter((person, index, all) => all.findIndex((other) => other.sub === person.sub) === index)
  const counts = { accepted: 0, checkedIn: 0, noShow: 0 }
  for (const person of people) {
    if (person.rsvpStatus === 'accepted') counts.accepted++
    else if (person.rsvpStatus === 'checked_in') counts.checkedIn++
    else if (person.rsvpStatus === 'no_show') counts.noShow++
  }
  return { people, counts }
}

/**
 * Roster badges. Accepted is the normal state and shows no badge; every other
 * RSVP state gets its own tone, so someone queued on the waitlist cannot be
 * mistaken for a rejected sign-up.
 */
/**
 * What the roster place list shows for a person whose attendance is already
 * decided. `checked_in` and `no_show` are attendance, not place decisions, so
 * the list shows the nearest place value and never offers to set them. A
 * safety refusal stays visible through its own badge and the meeting point
 * check.
 */
const PLACE_SELECT_VALUE: Record<RsvpStatus, RsvpStatus> = {
  accepted: 'accepted',
  pending: 'accepted',
  rejected: 'rejected',
  waiting: 'waiting',
  cancelled: 'cancelled',
  // Present at the meeting point: the place is held.
  checked_in: 'accepted',
  // Did not come: no place is held. The meeting point check owns this result.
  no_show: 'cancelled',
}

const RSVP_TONE: Record<RsvpStatus, string> = {
  accepted: 'bg-accent-soft text-accent',
  checked_in: 'bg-accent-soft text-accent',
  waiting: 'bg-warning-soft text-warning',
  pending: 'bg-warning-soft text-warning',
  rejected: 'bg-danger-soft text-danger',
  cancelled: 'bg-surface-2 text-muted',
  no_show: 'bg-surface-2 text-muted',
}

export function TripDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { data, isLoading } = useTrip(id)
  const { data: me } = useMe()
  const [searchParams, setSearchParams] = useSearchParams()
  const autoClaimStarted = useRef(false)
  const rideData = useRideOffers(id ?? "")
  // The viewer's own carpool row, when they have set an offer or a need
  const myRide = rideData.offers.find((o) => o.sub === me?.user?.sub)
  const toast = useToast()
  const [editOpen, setEditOpen] = useState(false)
  const [myGearOpen, setMyGearOpen] = useState(false)
  const [gearJoinOpen, setGearJoinOpen] = useState(false)
  const [heatJoin, setHeatJoin] = useState<{
    message: string
    input: { waitlist: boolean; gearConfirmed?: boolean }
  } | null>(null)
  const [logOpen, setLogOpen] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoView, setPhotoView] = useState<number | null>(null)
  const [photoDialogOpen, setPhotoDialogOpen] = useState(false)
  const [photoFiles, setPhotoFiles] = useState<File[]>([])
  const [posterBusy, setPosterBusy] = useState(false)
  const [photoTags, setPhotoTags] = useState<Set<string>>(new Set())
  const photoInputRef = useRef<HTMLInputElement | null>(null)
  const posterInputRef = useRef<HTMLInputElement | null>(null)
  const invalidate = useInvalidate()
  // Keep the latest invalidate without re-opening the socket on every render.
  const invalidateRef = useRef(invalidate)
  invalidateRef.current = invalidate

  // Another member joining, leaving or changing attendance reaches this page as
  // the same rsvp_update message the schedule uses. Refresh this hike and its
  // carpool list, so seats freed by someone else show here without a reload.
  useEffect(() => {
    if (!id) return
    const connection = connectRealtime({
      room: `trip:${id}`,
      onMessage(message) {
        if (message.type !== 'rsvp_update') return
        void invalidateRef.current('trip', 'trips', 'ride-offers')
      },
    })
    return () => connection.close()
  }, [id])

  // Ride offer/need form state: the driver's pickup and spare seats, and the
  // rider's pickup and seats needed.
  const [rideOfferFormOpen, setRideOfferFormOpen] = useState(false)
  const [ridePickup, setRidePickup] = useState('')
  const [rideSeats, setRideSeats] = useState('')
  const [rideNeedCount, setRideNeedCount] = useState('')
  // One way at a time: a person either drives or needs a ride on this hike.
  const [rideMode, setRideMode] = useState<'drive' | 'need'>('drive')

  // Review submission state — declared before the early returns so the hook
  // order stays stable across the loading -> loaded transition.
  const [difficultyRating, setDifficultyRating] = useState<number>(0)
  const [conditionRating, setConditionRating] = useState<number>(0)
  const [reviewText, setReviewText] = useState<string>('')
  const [reviewSubmitting, setReviewSubmitting] = useState<boolean>(false)
  const [reviewError, setReviewError] = useState<string>('')

  const submitRideOffer = useApiMutation(
    ({ offer_ride, seats, need_ride, pickup }: { offer_ride?: string; seats?: number; need_ride?: number; pickup?: string }) =>
      api(`/trips/${id}/ride-offer`, { method: 'POST', json: { offer_ride, seats, need_ride, pickup } }),
    ['ride-offers'],
    { onSuccess: () => toast('Carpool details updated') },
  )
  const assignRide = useApiMutation(
    ({ riderSub, driverSub }: { riderSub: string; driverSub: string | null }) =>
      api(`/trips/${id}/ride-assignment`, { method: 'PATCH', json: { riderSub, driverSub } }),
    ['ride-offers'],
    { onSuccess: () => toast('Carpool assignment updated') },
  )

  const claim = useApiMutation(() => claimPastHike(id ?? ''), ['trip', 'trips', 'home', 'trail', 'hiker', 'hikers', 'logs'], {
    onSuccess: () => toast('Request sent to the master admin'),
  })
  const markOnHike = useApiMutation(() => markAttendance(id ?? ''), ['trip', 'trips'], {
    onSuccess: () => toast('Marked — you were on this hike'),
  })
  // A mistaken mark needs a way back. Undo stays open whenever the mark
  // exists, so a hike the organiser has reopened cannot strand it.
  const unmarkOnHike = useApiMutation(() => unmarkAttendance(id ?? ''), ['trip', 'trips'], {
    onSuccess: () => toast('Mark removed — you are no longer counted'),
  })
  const reviewClaim = useApiMutation(
    ({ sub, status }: { sub: string; status: 'accepted' | 'rejected' }) => reviewTripClaim(id ?? '', sub, status),
    ['trip', 'trips', 'home', 'trail', 'hiker', 'hikers', 'logs'],
    { onSuccess: () => toast('Attendance request updated') },
  )
  // A full hike queues the hiker instead of refusing them, so the toast has to
  // say which of the two happened.
  const join = useApiMutation(
    (input: { waitlist: boolean; gearConfirmed?: boolean; heatAcknowledged?: boolean }) =>
      api(`/trips/${id}/join`, {
        method: 'POST',
        json: {
          gearConfirmed: input.gearConfirmed === true,
          ...(input.heatAcknowledged ? { heatAcknowledged: true } : {}),
        },
      }),
    ['trip', 'trips', 'home', 'trail', 'hiker'],
    {
      onSuccess: (result) => {
        const status = (result as { trip?: { myRsvpStatus?: RsvpStatus | null } }).trip?.myRsvpStatus
        toast(
          status === 'pending'
            ? 'Request sent — the organiser will approve or decline it.'
            : status === 'waiting'
              ? "You're on the waitlist. We'll let you know when a place opens — you'll have 24 hours to claim it."
              : "You're on the list. See you out there.",
        )
      },
      onError: (error, input) => {
        // The server blocks an unacknowledged sign-up on an extreme-heat day.
        // Turn that refusal into a dialog rather than a red error on the page.
        if (error instanceof ApiError && error.code === 'extreme_heat') {
          setHeatJoin({ message: error.message, input })
        }
      },
    },
  )
  const promoteFromWaitlist = useApiMutation(
    ({ hikerSub }: { hikerSub: string }) => promoteWaitingHiker(id ?? '', hikerSub),
    ['trip', 'trips', 'home', 'hiker', 'hikers'],
    { onSuccess: () => toast('Place given to that hiker') },
  )
  const claimPlace = useApiMutation(
    () => claimWaitlistPlace(id ?? ''),
    ['trip', 'trips', 'home', 'trail', 'hiker'],
    { onSuccess: () => toast('Place claimed — see you out there.') },
  )
  const [altReason, setAltReason] = useState('')
  const [altSupervisor, setAltSupervisor] = useState('')
  const [altSupervisorRole, setAltSupervisorRole] = useState('')
  const [altAgeOk, setAltAgeOk] = useState('')
  const [altConfirm, setAltConfirm] = useState(false)
  const proposeAlt = useApiMutation(
    () =>
      proposeAlternativeSupervision(id ?? '', {
        reason: altReason.trim(),
        supervisorName: altSupervisor.trim(),
        supervisorRole: altSupervisorRole.trim() || null,
        ageAppropriateness: altAgeOk.trim(),
        confirmAppropriate: altConfirm,
      }),
    ['trip'],

  )
  const decideAlt = useApiMutation(
    (action: 'approve' | 'reject' | 'revoke') => decideAlternativeSupervision(id ?? '', action),
    ['trip'],

  )
  const sendAltLink = useApiMutation(
    (hikerSub: string) => sendAlternativeConsentLink(id ?? '', hikerSub),
    ['trip'],

  )
  const setGate = useApiMutation(
    (input: { sub: string; gate: (typeof GATE_CHOICES)[number]['key'] }) =>
      setGateStatus(id ?? '', input.sub, input.gate),
    ['trip', 'trips', 'trip-manifest'],
  )
  const setAttendance = useApiMutation(
    ({ sub, status }: { sub: string; status: RsvpStatus }) =>
      api<{ ok: boolean; status: RsvpStatus }>(`/trips/${id}/attendees/${encodeURIComponent(sub)}`, { method: 'PATCH', json: { status } }),
    ['trip', 'trips', 'home', 'hiker', 'ride-offers', 'trip-manifest'],
    {
      // Accepting a request on a full hike queues the hiker instead, and the
      // organiser should not have to work that out from the roster.
      onSuccess: (result, input) =>
        toast(
          input.status === 'accepted' && result.status === 'waiting'
            ? 'Hike is full — they are on the waitlist.'
            : 'Attendance updated',
        ),
    },
  )
  const saveMyGear = useApiMutation(
    (gear: GearKey[]) => api('/me', { method: 'PATCH', json: { gear } }),
    ['me', 'trip', 'hiker'],
    {
      onSuccess: () => {
        toast('Gear confirmed. Thank you.')
        setMyGearOpen(false)
      },
      onError: (error) => toast(error.message, 'danger'),
    },
  )
  const leave = useApiMutation(() => api(`/trips/${id}/join`, { method: 'DELETE' }), ['trip', 'trips', 'home', 'trail', 'hiker', 'ride-offers'], {
    onSuccess: () => toast('You have left this hike'),
  })
  const cancel = useApiMutation(() => api(`/trips/${encodeURIComponent(id ?? '')}`, { method: 'DELETE' }), ['trip', 'trips', 'home', 'trail', 'hiker', 'hikers'], {
    onSuccess: () => {
      toast('Hike cancelled')
      navigate('/schedule')
    },
  })

  const markSafe = useApiMutation(
    () => markTripSafe(id ?? ''),
    ['trip', 'trips', 'home', 'hiker'],
    { onSuccess: () => toast('Group marked safe — no overdue alert will be sent') },
  )
  const setCompleted = useApiMutation(
    (completed: boolean) => setTripCompleted(id ?? '', completed),
    ['trip', 'trips', 'home', 'hiker'],
    {
      onError: (error) => toast(error.message),
    },
  )


  async function onAddHikePhoto() {
    if (photoFiles.length === 0 || !id) return
    setPhotoBusy(true)
    try {
      for (const file of photoFiles) {
        await uploadTripPhoto(id, file, undefined, [...photoTags])
      }
      await invalidate('trip')
      await invalidate('gallery')
      toast(`${photoFiles.length} photo(s) added. They will appear in the Photo Gallery.`) 
      setPhotoDialogOpen(false)
      setPhotoFiles([])
      setPhotoTags(new Set())
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add photos.')
    } finally {
      setPhotoBusy(false)
      if (photoInputRef.current) photoInputRef.current.value = ''
    }
  }

  async function onPosterPicked(file: File | undefined) {
    if (!file || !id) return
    setPosterBusy(true)
    try {
      await uploadTripPoster(id, file)
      await invalidate('trip')
      toast('Poster posted')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not post the poster.')
    } finally {
      setPosterBusy(false)
      if (posterInputRef.current) posterInputRef.current.value = ''
    }
  }

  async function onRemovePoster() {
    if (!id || !window.confirm('Remove this poster?')) return
    setPosterBusy(true)
    try {
      await removeTripPoster(id)
      await invalidate('trip')
      toast('Poster removed')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the poster.')
    } finally {
      setPosterBusy(false)
    }
  }

  // Must run before the early returns below: calling a hook only once the data
  // has arrived changes the hook order and crashes the whole app.
  const logTrail = useMemo<Trail | null>(() => {
    const trip = data?.trip
    if (!trip) return null
    return {
      id: trip.trail.id,
      name: trip.trail.name,
      region: trip.trail.region ?? '',
      country: null,
      distanceKm: trip.trail.distanceKm,
      elevationM: trip.trail.elevationM,
      elevationLossM: 0,
      durationMin: trip.trail.durationMin,
      difficulty: trip.trail.difficulty,
      trailType: null,
      trailMarking: null,
      emirate: null,
      parkingUrl: null,
      photoUrl: null,
      fourByFour: null,
      familyFriendly: false,
      terrain: null,
      summary: null,
      description: null,
      bestSeason: null,
      wikilocUrl: trip.trail.wikilocUrl,
      hue: trip.trail.hue,
      createdAt: trip.createdAt,
      updatedAt: trip.updatedAt,
      ascents: 0,
      hikers: 0,
      upcoming: 0,
      avgRating: null,
      createdBy: '',
    }
  }, [data])

  // A waitlist offer email/WhatsApp link carries ?claim=waitlist. Claim it as
  // soon as the page has the offer, then remove the marker so a refresh does
  // not try again. The ref also stops a re-render from double-submitting.
  useEffect(() => {
    if (autoClaimStarted.current) return
    if (searchParams.get('claim') !== 'waitlist' || !data) return
    autoClaimStarted.current = true
    const clearClaimParam = () => {
      const next = new URLSearchParams(searchParams)
      next.delete('claim')
      setSearchParams(next, { replace: true })
    }
    if (data.myRsvpStatus !== 'waiting' || data.myWaitlistOfferExpiresAt == null) {
      clearClaimParam()
      return
    }
    claimPlace.mutate(undefined, { onSettled: clearClaimParam })
  }, [data, searchParams, setSearchParams, claimPlace])

  if (isLoading) {
    return (
      <div className="mx-auto max-w-[1120px] space-y-4 p-5 sm:p-8">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-[210px] rounded-card" />
        <Skeleton className="h-[160px] rounded-card" />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-[1120px] p-5 sm:p-8">
        <EmptyState icon={<CalendarDays />} title="Hike not found" description="It may have been cancelled." action={<Link to="/schedule"><Button>Back to schedule</Button></Link>} />
      </div>
    )
  }

  const {
    trip,
    attendees,
    myRsvpStatus = null,
    myWaitlistPosition = null,
    myWaitlistOfferExpiresAt = null,
    notes,
    photos = [],
    canAddPhoto,
    myClaim = null,
    myAttendance = false,
    attendance = null,
    claims = null,
    poster = null,
    canManagePoster = false,
    seriesEvents = [],
    readiness = null,
    checklist = null,
    myChecklist = null,
    closing = null,
  } = data
  const past = trip.meetAt < Date.now()
  const submitReview = async () => {
    if (difficultyRating < 1 || conditionRating < 1 || !reviewText) {
      setReviewError('Please fill in all fields (ratings 1-5, and write a review)')
      return
    }
    setReviewSubmitting(true)
    setReviewError('')
    try {
      await submitHikeReview(id ?? '', difficultyRating, conditionRating, reviewText)
      setDifficultyRating(0)
      setConditionRating(0)
      setReviewText('')
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Failed to submit')
    } finally {
      setReviewSubmitting(false)
    }
  }
  const full = trip.spotsLeft !== null && trip.spotsLeft === 0
  const isMine = trip.isOrganizer || trip.organizer.sub === me?.hiker.sub
  // Asking the master admin for credit is not gated on completion: imported past
  // hikes are never completed, so a gate would leave them with no way to be
  // credited. It follows the server rule instead — past, not cancelled, not the
  // organiser, and no mark yet.
  const canAskForCredit = past && !isMine && !myAttendance && trip.status === 'open'
  const isAdmin = Boolean(me?.user.isAdmin)
  // Organiser or admin: can mark each hiker Accepted, Rejected, Cancelled or Checked In.
  const canManageAttendance = isMine || isAdmin
  // Joining needs the emergency and medical details from member registration.
  const registered = Boolean(me?.hiker.registrationComplete)

  const viewerDob = me?.hiker.dateOfBirth ?? null
  const viewerJunior = ageYearsAt(viewerDob) !== null && isUnder18(viewerDob)
  const juniorApproved = me?.hiker.juniorStatus === 'approved'
  const juniorPolicy = trip?.under18 ?? null
  const serverSupervisionMine = data.juniorSupervision?.mine ?? null
  const juniorAgeBlock: string | null = !viewerJunior
    ? null
    : serverSupervisionMine && serverSupervisionMine.isJunior
      ? serverSupervisionMine.blockReason
      : !juniorPolicy || juniorPolicy === 'not_allowed'
        ? JUNIOR_ADULTS_ONLY_MESSAGE
        : !juniorApproved
          ? JUNIOR_NOT_APPROVED_MESSAGE
          : (trip?.minAge != null && ageYearsAt(viewerDob)! < trip.minAge)
            ? `This hike is for participants aged ${trip.minAge} and above.`
            : (trip?.maxAge != null && ageYearsAt(viewerDob)! > trip.maxAge)
              ? `This hike is for participants aged ${trip.maxAge} and under.`
              : juniorPolicy === 'supervised'
                ? JUNIOR_SUPERVISION_NOT_APPROVED_MESSAGE
                : JUNIOR_PARENT_ACCOMPANY_MESSAGE
  const noteFor = (sub: string) => notes.find((n) => n.sub === sub)?.note

  // Compute attendance counts
  // Anyone past the capacity is 'waiting'; the server hands out the rows oldest
  // first, so this list is already the queue in join order.
  const pending = attendees.filter((a) => a.rsvpStatus === 'pending')
  // Requests in flight are answered in their own card, not shown as if they were
  // part of the group.
  const roster = attendees.filter((a) => a.rsvpStatus !== 'pending')
  const { people: gatePeople, counts: gateCounts } = meetingPoint(roster)
  const waiting = roster.filter((a) => a.rsvpStatus === 'waiting')
  const isWaiting = myRsvpStatus === 'waiting'
  const isPending = myRsvpStatus === 'pending'
  // A live offer is the one waiting place that can be claimed right now.
  const hasWaitlistOffer = isWaiting && myWaitlistOfferExpiresAt != null

  // Carpool rows split the same list into drivers and riders. A rider counts as
  // unassigned when their driver is gone or no longer offering seats.
  const rideDrivers = rideData.offers.filter((o) => o.seats > 0)
  const rideRiders = rideData.offers.filter((o) => o.needRide > 0)
  const rideDriverSubs = new Set(rideDrivers.map((o) => o.sub))
  const rideUnassigned = rideRiders.filter((r) => !r.driverSub || !rideDriverSubs.has(r.driverSub))
  const myDriver = myRide?.driverSub ? rideData.offers.find((o) => o.sub === myRide.driverSub) : undefined
  const seatsUsedBy = (driverSub: string) =>
    rideRiders.filter((r) => r.driverSub === driverSub).reduce((sum, r) => sum + r.needRide, 0)

  const acceptedCount = roster.filter((a) => a.rsvpStatus === 'accepted').length
  const checkedInCount = roster.filter((a) => a.rsvpStatus === 'checked_in').length
  const noShowCount = roster.filter((a) => a.rsvpStatus === 'no_show').length
  // The DB can have no explicit end time on older plans; the list already falls
  // back to the trail's duration, and the overdue card uses the same end.
  const effectiveEndsAt =
    trip.endsAt ?? trip.meetAt + (trip.trail.durationMin > 0 ? trip.trail.durationMin : 120) * 60_000
  // The sweep only escalates the last seven days, so an archived hike beyond
  // that must not open on an "Overdue" card that will never alert anyone.
  const now = Date.now()
  const recentEnoughForOverdue = effectiveEndsAt >= now - 7 * 24 * 60 * 60 * 1000
  const overdueAt = trip.safeAt == null && effectiveEndsAt < now && recentEnoughForOverdue
  const showGroupCheckIn =
    canManageAttendance &&
    trip.status === 'open' &&
    (trip.safeAt != null || (trip.meetAt <= now && recentEnoughForOverdue))
  // "I Was on This Hike" is open only on a hike the organiser/admin has
  // officially completed and whose scheduled end has passed. The same fields
  // gate the API; hiding the button here is only the display half.
  const attendanceOpen =
    trip.status === 'open' && trip.completedAt != null && effectiveEndsAt <= now
  const showCompletedControl =
    canManageAttendance && trip.status === 'open' && effectiveEndsAt <= now

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <Link to="/schedule" className="inline-flex items-center gap-1.5 text-[12.5px] text-muted transition-colors hover:text-fg">
        <ArrowLeft className="size-3.5" /> Back to schedule
      </Link>

      {/* No overflow clipping here: the actions menu opens below the header and
          was cut off by it. Only the mountain banner needs its corners rounded. */}
      <section className="mt-3 rounded-card bg-surface shadow-card">
        <div className="relative h-[120px] overflow-hidden rounded-t-card bg-pine">
          {trip.trail.photoUrl ? (
            <img src={trip.trail.photoUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
          ) : (
            <MountainScene hue={trip.trail.hue} seed={trip.trail.name} muted className="opacity-70" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-pine/80 to-transparent" />
          <div className="absolute left-5 top-4 flex items-center gap-2">
            {trip.category === 'hike' ? (
              <DifficultyChip difficulty={trip.trail.difficulty} className="bg-white/90" />
            ) : (
              <span className="inline-flex h-6 items-center rounded-[8px] bg-white/90 px-2 text-[11.5px] font-semibold text-pine">{TRIP_CATEGORY_LABEL[trip.category]}</span>
            )}
            <span className="inline-flex h-6 items-center gap-1 rounded-[8px] bg-white/15 px-2 text-[11.5px] font-medium text-white backdrop-blur-sm">
              <Users className="size-3" /> {trip.going}{trip.capacity ? `/${trip.capacity}` : ''} going
            </span>
            {readiness && readiness.going > 0 && (
              <span
                title={
                  readiness.missing
                    ? `Missing emergency contact or medical notes: ${readiness.missingNames.join(', ')}`
                    : 'Every attendee has an emergency contact and medical notes'
                }
                className={
                  'inline-flex h-6 items-center gap-1 rounded-[8px] px-2 text-[11.5px] font-semibold ' +
                  (readiness.missing ? 'bg-warning text-warning-ink' : 'bg-accent-soft text-pine')
                }
              >
                {readiness.missing ? <ShieldAlert className="size-3" aria-hidden /> : <Check className="size-3" aria-hidden />}
                {readiness.missing ? `${readiness.missing} of ${readiness.going} not ready` : `All ${readiness.going} safety-ready`}
              </span>
            )}
            {trip.recurrence !== 'none' && (
              <span className="inline-flex h-6 items-center gap-1 rounded-[8px] bg-white/15 px-2 text-[11.5px] font-medium text-white backdrop-blur-sm">
                <Repeat className="size-3" /> {RECURRENCE_LABEL[trip.recurrence]}
              </span>
            )}
            {trip.status !== 'open' && (
              <span className="inline-flex h-6 items-center rounded-[8px] bg-danger px-2 text-[11.5px] font-medium text-danger-ink">Cancelled</span>
            )}
          </div>
        </div>

        <div className="px-5 pb-5 sm:px-7">
          <div className="mt-4 grid grid-cols-[58px_minmax(0,1fr)] items-start gap-x-3.5 gap-y-3 sm:flex sm:flex-wrap sm:items-end sm:gap-4">
            <div className="flex w-[58px] shrink-0 flex-col items-center overflow-hidden rounded-[14px] border border-line bg-surface shadow-card sm:w-[62px]">
              <span className="w-full bg-pine py-1 text-center text-[10px] font-semibold tracking-[0.14em] text-white/80">
                {monthShortIn(trip.meetAt, trip.timezone)}
              </span>
              <span className="display py-1 text-[26px] font-semibold leading-none">{dayNumberIn(trip.meetAt, trip.timezone)}</span>
              <span className="pb-1 text-[10px] uppercase tracking-wider text-faint">
                {monthDayIn(trip.meetAt, trip.timezone)}
              </span>
            </div>
            <div className="min-w-0 pb-1 sm:flex-1">
              <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-faint sm:text-[11.5px]">
                {fullDateIn(trip.meetAt, trip.timezone)} · {timeOfDayIn(trip.meetAt, trip.timezone)}
                {trip.timezone ? ` ${zoneLabel(trip.timezone, trip.meetAt)}` : ''}
              </p>
              <h1 className="display mt-1 text-[23px] font-semibold leading-[1.14] tracking-[-0.02em] sm:text-[27px]">{trip.title}</h1>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                <Link to={`/hikes/${trip.trail.id}`} className="font-medium text-fg hover:underline">
                  {trip.trail.name}
                </Link>
                {trip.trail.region ? ` · ${trip.trail.region}` : ''}
                {trip.category !== 'social' && (
                  <> · <span className="inline-flex items-center gap-1.5 rounded-[6px] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-fg">{PACES.find((p) => p.key === trip.pace)?.label ?? 'Steady'} pace</span></>
                )}
              </p>
            </div>

            <div className="col-span-2 flex flex-wrap items-center gap-2 pb-1 sm:col-span-1">
              {!past && trip.status === 'open' && !isMine && (
                trip.isGoing ? (
                  <Button onClick={() => leave.mutate(undefined)} loading={leave.isPending}>
                    <Check /> You are going
                  </Button>
                ) : isWaiting ? (
                  <>
                    {hasWaitlistOffer && (
                      <Button variant="primary" onClick={() => claimPlace.mutate(undefined)} loading={claimPlace.isPending}>
                        <Check /> Claim your place
                      </Button>
                    )}
                    <Button
                      variant={hasWaitlistOffer ? 'secondary' : 'primary'}
                      onClick={() => leave.mutate(undefined)}
                      loading={leave.isPending}
                    >
                      <Clock /> {hasWaitlistOffer ? 'Leave it for someone else' : 'On the waitlist — leave'}
                    </Button>
                  </>
                ) : isPending ? (
                  <Button variant="secondary" onClick={() => leave.mutate(undefined)} loading={leave.isPending}>
                    <Clock /> Approval pending — withdraw request
                  </Button>
                ) : !registered ? (
                  <Link to="/register">
                    <Button variant="primary">Complete registration to join</Button>
                  </Link>
                ) : juniorAgeBlock ? (
                  <Button variant="secondary" disabled title={juniorAgeBlock}>
                    {juniorPolicy === 'parent_accompanying' && juniorApproved ? 'Parent/guardian joins first' : 'Not available for Junior Hikers'}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    loading={join.isPending}
                    onClick={() =>
                      trip.requiredGear.length > 0
                        ? setGearJoinOpen(true)
                        : join.mutate({ waitlist: full })
                    }
                  >
                    {trip.approvalRequired ? 'Request to join' : full ? 'Join the waitlist' : 'Join this hike'}
                  </Button>
                )
              )}
              {past && (
                <Button onClick={() => setLogOpen(true)}>
                  <Plus /> Log this hike
                </Button>
              )}
              {myAttendance ? (
                <Button variant="secondary" onClick={() => unmarkOnHike.mutate(undefined)} loading={unmarkOnHike.isPending}>
                  <Check /> You attended this hike — undo
                </Button>
              ) : attendanceOpen ? (
                <Button variant="secondary" onClick={() => markOnHike.mutate(undefined)} loading={markOnHike.isPending}>
                  I Was on This Hike
                </Button>
              ) : null}
              {(isMine || isAdmin) && trip.status === 'open' && (
                <Menu
                  trigger={<Button variant="secondary" size="icon" aria-label="Hike actions"><Pencil /></Button>}
                  items={[
                    { label: 'Edit hike', icon: <Pencil />, onSelect: () => setEditOpen(true) },
                    ...(isMine ? [{ label: 'Cancel hike', icon: <Trash2 />, danger: true, onSelect: () => setConfirmCancel(true) }] : []),
                  ]}
                />
              )}
            </div>
          </div>
        </div>
      </section>

      {isWaiting && (
        <section
          className={
            'mt-4 rounded-card border p-4 sm:p-5 ' +
            (hasWaitlistOffer ? 'border-warning/40 bg-warning-soft' : 'border-line bg-surface')
          }
        >
          <div className="flex flex-wrap items-start gap-3">
            <span
              className={
                'grid size-9 shrink-0 place-items-center rounded-[10px] ' +
                (hasWaitlistOffer ? 'bg-warning text-warning-ink' : 'bg-surface-2 text-muted')
              }
            >
              {hasWaitlistOffer ? <Clock className="size-4" /> : <Users className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-semibold">
                {hasWaitlistOffer
                  ? 'A place is being held for you'
                  : `You are #${myWaitlistPosition ?? '?'} on the waitlist`}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">
                {hasWaitlistOffer && myWaitlistOfferExpiresAt
                  ? `Claim it by ${fullDateIn(myWaitlistOfferExpiresAt, trip.timezone)} at ${timeOfDayIn(myWaitlistOfferExpiresAt, trip.timezone)}. If you do not, it goes to the next hiker.`
                  : "We'll let you know when a place opens. You then have 24 hours to claim it before it moves on."}
              </p>
              {claimPlace.error && <p className="mt-1.5 text-[12px] text-danger">{claimPlace.error.message}</p>}
            </div>
            {hasWaitlistOffer && (
              <Button variant="primary" onClick={() => claimPlace.mutate(undefined)} loading={claimPlace.isPending}>
                <Check /> Claim my place
              </Button>
            )}
          </div>
        </section>
      )}

      {/* Heat is the dominant hazard here, so the warning sits above the plan,
          not buried in the meeting-point list. */}
      <TripForecast
        variant="warning"
        meetingPoint={trip.meetingPoint}
        region={trip.trail.region}
        meetAt={trip.meetAt}
        timezone={trip.timezone}
      />

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="text-[14px] font-semibold">The plan</h2>
            {trip.details ? (
              <p className="mt-2.5 whitespace-pre-line break-words text-[13.5px] leading-relaxed text-muted">{trip.details}</p>
            ) : (
              <p className="mt-2.5 text-[13px] text-muted">The organiser has not added extra notes yet.</p>
            )}
            {/* The same chip the list rows show, so the policy reads identically
                everywhere; a plan with no answer keeps its own quiet label, since
                the chip draws nothing rather than claiming a policy. */}
            {trip.under18 === 'allowed' || trip.under18 === 'not_allowed' || trip.under18 === 'parent_accompanying' || trip.under18 === 'supervised' || trip.minAge != null || trip.maxAge != null ? (
              <div className="mt-3">
                <Under18Chip policy={trip.under18} minAge={trip.minAge} maxAge={trip.maxAge} />
              </div>
            ) : (
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[11.5px] font-medium text-fg">
                Adults only – 18+ (not stated)
              </p>
            )}
            {juniorAgeBlock && (
              <p className="mt-2 rounded-tile border border-warning bg-warning-soft px-3 py-2 text-[12px] font-medium leading-relaxed text-fg">
                {juniorAgeBlock}
              </p>
            )}
            {!juniorAgeBlock && viewerJunior && juniorPolicy === 'supervised' && (
              <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                Junior Hikers may join this hike with approved alternative supervision. The organiser confirms the arrangement for each hike.
              </p>
            )}
            {!juniorAgeBlock && viewerJunior && (juniorPolicy === 'parent_accompanying' || juniorPolicy === 'allowed') && (
              <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                A parent or legal guardian must accompany you on this hike. Your parent/guardian needs to join first.
              </p>
            )}
            <dl className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-2 text-muted"><MapPin className="size-4" /></span>
                <div>
                  <dt className="text-[11.5px] text-faint">Meeting point</dt>
                  <dd className="text-[13px] font-medium">
                    {trip.meetingPoint ? (
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {/* Imported trips paste a maps link here; show it as a label. */}
                        <span className="min-w-0 [overflow-wrap:anywhere]">{mapsLabel(trip.meetingPoint)}</span>
                        <a
                          href={mapsHref(trip.meetingPoint)}
                          target="_blank"
                          rel="noreferrer"
                          title={`Directions to ${mapsLabel(trip.meetingPoint)}`}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[7px] border border-line bg-surface-2 px-2 text-[11.5px] font-semibold text-muted transition-colors hover:border-accent/40 hover:text-accent"
                        >
                          <Navigation className="size-3" /> Directions
                        </a>
                      </span>
                    ) : (
                      'To be decided'
                    )}
                    {/* The same file a visitor can download, so a member keeps the
                        meet time in the calendar they already use. It sits with
                        the map directions, and shows even before one is set. */}
                    <span className="mt-1.5 flex">
                      <AddToCalendarLink tripId={trip.id} compact />
                    </span>
                    <TripForecast
                      meetingPoint={trip.meetingPoint}
                      region={trip.trail.region}
                      meetAt={trip.meetAt}
                      timezone={trip.timezone}
                    />
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-2 text-muted"><Users className="size-4" /></span>
                <div>
                  <dt className="text-[11.5px] text-faint">Hikers</dt>
                  <dd className="text-[13px] font-medium">
                    {trip.capacity
                      ? trip.spotsLeft === 0
                        ? `${trip.going} of ${trip.capacity} — full`
                        : `${trip.going} of ${trip.capacity} · ${trip.spotsLeft} ${trip.spotsLeft === 1 ? 'place' : 'places'} left`
                      : `${trip.going} going · no limit`}
                  </dd>
                </div>
              </div>
              {trip.approvalRequired && (
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-2 text-muted"><ShieldCheck className="size-4" /></span>
                  <div>
                    <dt className="text-[11.5px] text-faint">Joining</dt>
                    <dd className="text-[13px] font-medium">
                      Approval required — the organiser approves each joiner
                    </dd>
                  </div>
                </div>
              )}
              {trip.category !== 'social' && (
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-2 text-muted"><Mountain className="size-4" /></span>
                  <div>
                    <dt className="text-[11.5px] text-faint">Hiking level</dt>
                    <dd className="text-[13px] font-medium">
                      <DifficultyChip difficulty={trip.trail.difficulty} />
                    </dd>
                  </div>
                </div>
              )}
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-2 text-muted"><Clock className="size-4" /></span>
                <div>
                  <dt className="text-[11.5px] text-faint">When</dt>
                  <dd className="text-[13px] font-medium">
                    {fullDateIn(trip.meetAt, trip.timezone)} at {timeOfDayIn(trip.meetAt, trip.timezone)}
                    {trip.endsAt
                      ? fullDateIn(trip.endsAt, trip.timezone) === fullDateIn(trip.meetAt, trip.timezone)
                        ? ` – ${timeOfDayIn(trip.endsAt, trip.timezone)}`
                        : ` – ${fullDateIn(trip.endsAt, trip.timezone)} at ${timeOfDayIn(trip.endsAt, trip.timezone)}`
                      : ''}
                    {trip.timezone ? ` (${zoneLabel(trip.timezone, trip.meetAt)} · ${trip.timezone.replace(/_/g, ' ')})` : ''}
                  </dd>
                </div>
              </div>
            </dl>
            {trip.whatsappUrl && (
              <a
                href={trip.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 flex items-center gap-3 rounded-tile border border-[#25D366]/40 bg-[#25D366]/10 px-3 py-2.5 transition-colors hover:bg-[#25D366]/20"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[#25D366] text-white">
                  <MessageCircle className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">Join this hike's WhatsApp group</span>
                  <span className="block text-[11.5px] text-muted">Questions, lifts and last-minute changes for this hike only.</span>
                </span>
                <span className="shrink-0 text-[12px] font-semibold text-[#128C4A]">Open</span>
              </a>
            )}
            {!past && <p className="mt-3 text-[12px] text-faint">{untilLabel(trip.meetAt)}</p>}
          </Card>

          {/* The trail's shared recording, so hikers can study the route and the
              climb before they turn up on the day. */}
          {trip.trail.wikilocUrl && (
            <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div className="min-w-0">
                <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                  <Route className="size-4 text-faint" aria-hidden /> GPS track
                </h2>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                  Hikers recorded this route and shared the track on Wikiloc — check the map, the climb and the download before you set off.
                </p>
              </div>
              <a
                href={trip.trail.wikilocUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control bg-pine px-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-pine-2"
              >
                Open on Wikiloc
              </a>
            </Card>
          )}

          {/* One plan can put several dates on the calendar, each with its own
              join list. Show the rest of them so this page is not a dead end. */}
          {seriesEvents.length > 1 && (
            <Card className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold">This hike repeats</h2>
                <span className="text-[12px] text-faint">
                  {RECURRENCE_LABEL[trip.recurrence]} · {seriesEvents.length} dates
                </span>
              </div>
              <p className="mt-1.5 text-[12.5px] text-muted">Join the ones you can make.</p>
              <ul className="mt-2 divide-y divide-line">
                {seriesEvents.map((event) =>
                  event.id === trip.id ? (
                    <li key={event.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                      <span className="font-medium">
                        {fullDateIn(event.meetAt, trip.timezone)}
                        <span className="ml-1.5 font-normal text-faint">{timeOfDayIn(event.meetAt, trip.timezone)}</span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-accent">
                        <Check className="size-3.5" aria-hidden /> This hike
                      </span>
                    </li>
                  ) : (
                    <li key={event.id}>
                      <Link to={`/schedule/${event.id}`} className="flex items-center justify-between gap-3 py-2 text-[13px] hover:underline">
                        <span>{fullDateIn(event.meetAt, trip.timezone)}</span>
                        <span className="shrink-0 text-[12px] text-faint">
                          {timeOfDayIn(event.meetAt, trip.timezone)}
                          {event.status !== 'open' ? ' · cancelled' : ''}
                        </span>
                      </Link>
                    </li>
                  ),
                )}
              </ul>
            </Card>
          )}

          {(canAskForCredit) || (claims && claims.length > 0) || (attendance && attendance.length > 0) ? (
            <Card className="p-5">
              {canAskForCredit && (
                <>
                  <h2 className="text-[14px] font-semibold">Were you on this hike?</h2>
                  {myClaim === 'accepted' ? (
                    <p className="mt-2 text-[13px] text-muted">
                      The master admin confirmed your attendance — this hike is on your profile and in your logbook.
                    </p>
                  ) : myClaim === 'pending' ? (
                    <p className="mt-2 text-[13px] text-muted">
                      Your request is with the master admin. The hike appears on your profile once it is accepted.
                    </p>
                  ) : (
                    <>
                      <p className="mt-2 text-[13px] text-muted">
                        {myClaim === 'rejected'
                          ? 'Your last request was rejected. You can ask the master admin again if you were there.'
                          : 'Ask the master admin to credit this past hike to your profile. It stays hidden until they accept.'}
                      </p>
                      <Button
                        className="mt-3"
                        variant="primary"
                        loading={claim.isPending}
                        onClick={() => claim.mutate(undefined)}
                      >
                        I was on this hike
                      </Button>
                    </>
                  )}
                  {claim.error && <p className="mt-2 text-[12.5px] text-danger">{claim.error.message}</p>}
                </>
              )}

              {attendance && attendance.length > 0 && (
                <div className={(past && !isMine) || (claims && claims.length > 0) ? 'mt-4 border-t border-line pt-4' : ''}>
                  <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                    Members who marked this hike <span className="rounded-[6px] bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">Admin only</span>
                  </h2>
                  <ul className="mt-3 space-y-2.5">
                    {attendance.map((entry) => (
                      <li key={entry.hiker.sub} className="flex flex-wrap items-center gap-2">
                        <Avatar name={entry.hiker.name} hue={entry.hiker.hue} src={avatarUrl(entry.hiker) ?? entry.hiker.picture} size={26} />
                        <Link to={`/hikers/${encodeURIComponent(entry.hiker.sub)}`} className="min-w-0 flex-1 truncate text-[13px] font-medium hover:underline">
                          {entry.hiker.name}
                        </Link>
                        <span className="text-[12px] text-muted">
                          {fullDateIn(entry.createdAt, trip.timezone)} at {timeOfDayIn(entry.createdAt, trip.timezone)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {claims && claims.length > 0 && (
                <div className={past && !isMine ? 'mt-4 border-t border-line pt-4' : ''}>
                  <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                    Attendance requests <span className="rounded-[6px] bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">Master admin</span>
                  </h2>
                  <p className="mt-1 text-[12px] text-muted">
                    Accepting a request adds the hike to that hiker's profile and logbook.
                  </p>
                  <ul className="mt-3 space-y-2.5">
                    {claims.map((entry) => (
                      <li key={entry.hiker.sub} className="flex flex-wrap items-center gap-2">
                        <Avatar name={entry.hiker.name} hue={entry.hiker.hue} src={avatarUrl(entry.hiker) ?? entry.hiker.picture} size={26} />
                        <Link to={`/hikers/${encodeURIComponent(entry.hiker.sub)}`} className="min-w-0 flex-1 truncate text-[13px] font-medium hover:underline">
                          {entry.hiker.name}
                        </Link>
                        {entry.status === 'pending' ? (
                          <span className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="primary"
                              loading={reviewClaim.isPending && reviewClaim.variables?.sub === entry.hiker.sub}
                              onClick={() => reviewClaim.mutate({ sub: entry.hiker.sub, status: 'accepted' })}
                            >
                              Accept
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={reviewClaim.isPending}
                              onClick={() => reviewClaim.mutate({ sub: entry.hiker.sub, status: 'rejected' })}
                            >
                              Reject
                            </Button>
                          </span>
                        ) : (
                          <span
                            className={
                              'rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ' +
                              (entry.status === 'accepted' ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-muted')
                            }
                          >
                            {entry.status === 'accepted' ? 'Accepted' : 'Rejected'}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {reviewClaim.error && <p className="mt-2 text-[12.5px] text-danger">{reviewClaim.error.message}</p>}
                </div>
              )}
            </Card>
          ) : null}

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">{trip.category === 'social' ? 'The area' : 'The trail'}</h2>
              <Link to={`/hikes/${trip.trail.id}`} className="text-[12.5px] text-muted hover:text-fg">
                Trail details
              </Link>
            </div>
            <p className="display mt-2 text-[18px] font-semibold">{trip.trail.name}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-muted">
              <Mountain className="size-3.5" /> {trip.trail.region}
            </p>
            {trip.category !== 'social' && (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-muted">
                  <span className="inline-flex items-center gap-1.5"><Route className="size-4" /> {km(trip.trail.distanceKm)}</span>
                  <span className="inline-flex items-center gap-1.5"><TrendingUp className="size-4" /> {metres(trip.trail.elevationM)}</span>
                  <span className="inline-flex items-center gap-1.5"><Clock className="size-4" /> {duration(trip.trail.durationMin)}</span>
                  {trip.endsAt && (
                    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-faint">
                      <Clock className="size-3.5" /> {untilLabel(trip.endsAt)}
                    </span>
                  )}
                </div>
                {(trip.trail.familyFriendly || trip.trail.fourByFour || trip.trail.parkingUrl) && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {trip.trail.familyFriendly && (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-accent-soft px-2.5 text-[11px] font-medium text-accent">
                        <Users className="size-3" /> Family friendly
                      </span>
                    )}
                    {trip.trail.fourByFour && (
                      <span className="inline-flex h-6 items-center rounded-full bg-surface-2 px-2.5 text-[11px] font-medium text-muted">
                        {FOUR_BY_FOUR_LABEL[trip.trail.fourByFour]}
                      </span>
                    )}
                    {trip.trail.parkingUrl && (
                      <a
                        href={trip.trail.parkingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-6 items-center gap-1 rounded-full bg-surface-2 px-2.5 text-[11px] font-medium text-muted transition-colors hover:text-fg"
                      >
                        <MapPin className="size-3" /> Parking location <span aria-hidden>↗</span>
                      </a>
                    )}
                  </div>
                )}
                <div className="mt-3">
                  <ElevationProfile name={trip.trail.name} height={92} />
                </div>
              </>
            )}
          </Card>

          {trip.requiredGear.length > 0 && (
            <Card className="p-5">
              <h2 className="text-[14px] font-semibold">Mandatory gear</h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                Every joiner confirms this list before taking a place. Bring each item on the day.
              </p>
              <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {GEAR_ITEMS.filter((item) => trip.requiredGear.includes(item.key)).map((item) => (
                  <li key={item.key} className="rounded-tile border border-line bg-surface-2/60 p-2">
                    <span className="grid h-12 place-items-center text-pine dark:text-accent">
                      <GearGlyph gear={item.key} className="size-9" />
                    </span>
                    <span className="mt-1 block text-center text-[10.5px] font-medium leading-tight">{item.label}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-[14px] font-semibold"><Camera className="size-4 text-faint" /> Hike photos</h2>
                <p className="mt-1 text-[12px] text-faint">
                  {canAddPhoto
                    ? 'You joined this hike — add photos here. They appear in the Photo Gallery automatically. Only admins can remove photos once uploaded.'
                    : 'Photos from this hike. Photos added by participants appear in the Photo Gallery. Only admins can remove photos.'}
                </p>
              </div>
              {canAddPhoto && (
                <Button type="button" variant="primary" size="sm" className="gap-1.5" disabled={photoBusy} onClick={() => setPhotoDialogOpen(true)}>
                  <Plus className="size-4" /> {photoBusy ? 'Uploading…' : 'Add photo'}
                </Button>
              )}
            </div>
            {photos.length === 0 ? (
              <p className="mt-3 text-[13px] text-muted">No photos yet.{canAddPhoto ? ' Be the first to share a moment from this hike.' : ''}</p>
            ) : (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {photos.map((photo: GalleryPhoto, i: number) => (
                  <div key={photo.id} className="overflow-hidden rounded-tile bg-raised">
                    <button type="button" className="group block w-full text-left" onClick={() => setPhotoView(i)} aria-label={`View hike photo ${i + 1}`}>
                      <img src={galleryThumb(photo.src)} alt={photo.caption || `${trip.title} photo ${i + 1}`} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]" />
                    </button>
                    {photo.tagged && photo.tagged.length > 0 && (
                      <p className="px-2 py-1 text-[10.5px] text-muted">
                        {photo.tagged.map((t) => t.name).join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <aside className="space-y-4">
          {(isMine || me?.user.isMasterAdmin) && <LeaderManifest tripId={trip.id} />}
          {(poster || canManagePoster) && (
            <Card className="p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold">Hike poster</h2>
                {poster && canManagePoster && (
                  <button
                    type="button"
                    disabled={posterBusy}
                    onClick={() => void onRemovePoster()}
                    className="text-[12px] text-muted transition-colors hover:text-danger disabled:opacity-50"
                  >
                    Remove
                  </button>
                )}
              </div>
              {poster ? (
                <a
                  href={poster.src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2.5 block overflow-hidden rounded-tile border border-line bg-surface-2"
                  title="Open the full poster"
                >
                  <img
                    src={poster.src}
                    alt={`Poster for ${trip.title}`}
                    loading="lazy"
                    decoding="async"
                    className="w-full object-contain"
                  />
                </a>
              ) : (
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                  No poster yet. Post the flyer for this hike so everyone can share it.
                </p>
              )}
              {canManagePoster && (
                <>
                  <input
                    ref={posterInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void onPosterPicked(e.target.files?.[0])}
                  />
                  <Button
                    size="sm"
                    className="mt-3 w-full"
                    loading={posterBusy}
                    onClick={() => posterInputRef.current?.click()}
                  >
                    <ImagePlus className="size-4" /> {poster ? 'Replace poster' : 'Post a poster'}
                  </Button>
                </>
              )}
            </Card>
          )}
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">Who's coming</h2>
              <span className="text-[12px] text-faint">
                {trip.going}
                {trip.capacity ? ` / ${trip.capacity}` : ''}
                {canManageAttendance && waiting.length > 0 ? ` · ${waiting.length} waiting` : ''}
              </span>
            </div>
            {trip.capacity && (
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (trip.going / trip.capacity) * 100)}%` }} />
              </div>
            )}
            <ul className="mt-3 space-y-3">
              {roster.map((person) => (
                <li key={person.sub} className="flex items-start gap-2.5">
                  <Avatar name={person.name} hue={person.hue} src={avatarUrl(person) ?? person.picture} size={30} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                      <Link to={`/hikers/${encodeURIComponent(person.sub)}`} className="hover:underline">
                        {person.name}
                      </Link>
                      {person.dateOfBirth && (() => { const dob = new Date(person.dateOfBirth); const today = new Date(); let age = today.getFullYear() - dob.getFullYear(); const m = today.getMonth() - dob.getMonth(); if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--; return age >= 10 && age <= 17; })() ? (
                        <span className="rounded-[6px] bg-amber-100 text-amber-700 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5">Junior Hiker</span>
                      ) : null}
                      {person.sub === trip.organizer.sub && (
                        <span className="rounded-[6px] bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">Host</span>
                      )}
                    </p>
                    {noteFor(person.sub) && <p className="text-[11.5px] text-faint">{noteFor(person.sub)}</p>}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {person.rsvpStatus !== 'accepted' && (
                        <span
                          className={
                            'inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ' +
                            RSVP_TONE[person.rsvpStatus]
                          }
                        >
                          {person.rsvpStatus === 'waiting' && <Clock className="size-3" aria-hidden />}
                          {RSVP_STATUS_LABEL[person.rsvpStatus]}
                        </span>
                      )}
                      {person.gateStatus === 'equipment_issue' && (
                        <span className="inline-flex items-center gap-1 rounded-[6px] bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
                          <ShieldAlert className="size-3" aria-hidden /> Equipment issue
                        </span>
                      )}
                      {person.gateStatus === 'refused' && (
                        <span className="inline-flex items-center gap-1 rounded-[6px] bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-danger">
                          <ShieldAlert className="size-3" aria-hidden /> Refused – safety
                        </span>
                      )}
                      {canManageAttendance && person.sub !== trip.organizer.sub && (
                        // Place only: attendance is set by the buttons in the
                        // Attendance card, through the same endpoint. This list
                        // cannot offer it, and a marked result is kept.
                        <select
                          aria-label={`Place for ${person.name}`}
                          value={PLACE_SELECT_VALUE[person.rsvpStatus]}
                          disabled={setAttendance.isPending && setAttendance.variables?.sub === person.sub}
                          onChange={(e) => setAttendance.mutate({ sub: person.sub, status: e.target.value as RsvpStatus })}
                          className="h-6 rounded-[6px] border border-line bg-surface px-1.5 text-[11px] font-medium text-muted focus:border-pine focus:outline-none"
                        >
                          {RSVP_PLACE_STATUSES.map((option) => (
                            <option key={option.key} value={option.key}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                </li>
              ))}

            </ul>
            {trip.spotsLeft !== null && trip.spotsLeft > 0 && !past && (
              <p className="mt-3 border-t border-line pt-3 text-[11.5px] text-faint">
                {trip.spotsLeft} {trip.spotsLeft === 1 ? 'space' : 'spaces'} left
              </p>
            )}
            {isMine && <p className="mt-3 border-t border-line pt-3 text-[11.5px] text-faint">You are organising this hike.</p>}
          </Card>

          {canManageAttendance && pending.length > 0 && (
            <Card className="p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold">Join requests</h2>
                <span className="text-[12px] text-faint">{pending.length} awaiting approval</span>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                This hike requires approval. Accepting gives them a place (or the waitlist if it is full); declining turns the request down.
              </p>
              <ul className="mt-3 space-y-2.5">
                {pending.map((person) => (
                  <li key={person.sub} className="flex flex-wrap items-center gap-2">
                    <Avatar name={person.name} hue={person.hue} src={avatarUrl(person) ?? person.picture} size={26} />
                    <Link
                      to={`/hikers/${encodeURIComponent(person.sub)}`}
                      className="min-w-0 flex-1 truncate text-[13px] font-medium hover:underline"
                    >
                      {person.name}
                    </Link>
                    <span className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="primary"
                        loading={setAttendance.isPending && setAttendance.variables?.sub === person.sub}
                        onClick={() => setAttendance.mutate({ sub: person.sub, status: 'accepted' })}
                      >
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={setAttendance.isPending}
                        onClick={() => setAttendance.mutate({ sub: person.sub, status: 'rejected' })}
                      >
                        Decline
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
              {setAttendance.error && <p className="mt-2 text-[12px] text-danger">{setAttendance.error.message}</p>}
            </Card>
          )}

          {canManageAttendance && waiting.length > 0 && (
            <Card className="p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold">Waitlist</h2>
                <span className="text-[12px] text-faint">{waiting.length} waiting</span>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                In the order they joined. When a place frees up, the next hiker is offered it automatically and has 24 hours to claim it.
              </p>
              <ul className="mt-3 space-y-2.5">
                {waiting.map((person, index) => (
                  <li key={person.sub} className="flex flex-wrap items-center gap-2">
                    <span className="w-4 shrink-0 text-[11px] tabular-nums text-faint">{index + 1}</span>
                    <Avatar name={person.name} hue={person.hue} src={avatarUrl(person) ?? person.picture} size={26} />
                    <Link
                      to={`/hikers/${encodeURIComponent(person.sub)}`}
                      className="min-w-0 flex-1 truncate text-[13px] font-medium hover:underline"
                    >
                      {person.name}
                    </Link>
                    {person.offerExpiresAt ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-[10.5px] font-semibold text-warning">
                        <Clock className="size-3" /> Offer sent
                      </span>
                    ) : null}
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={full}
                      loading={promoteFromWaitlist.isPending && promoteFromWaitlist.variables?.hikerSub === person.sub}
                      onClick={() => promoteFromWaitlist.mutate({ hikerSub: person.sub })}
                    >
                      Give place
                    </Button>
                  </li>
                ))}
              </ul>
              {full && (
                <p className="mt-3 border-t border-line pt-3 text-[11.5px] text-faint">
                  No place is free yet. Offering one opens when someone drops out.
                </p>
              )}
              {promoteFromWaitlist.error && (
                <p className="mt-2 text-[12px] text-danger">{promoteFromWaitlist.error.message}</p>
              )}
            </Card>
          )}

                    {/* One leader flow, in hike order: before, juniors, meeting point, after.
                        Detail is unchanged; only the card borders are gone. */}
          {canManageAttendance && checklist && (
            <Card className="p-5 @container">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[12px] font-bold text-accent">1</span>
                  <h2 className="text-[14px] font-semibold">Before the hike</h2>
                </div>
                <span
                  className={
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ' +
                    (checklist.incomplete ? 'bg-warning-soft text-warning' : 'bg-accent-soft text-pine')
                  }
                >
                  {checklist.incomplete ? <ShieldAlert className="size-3" aria-hidden /> : <Check className="size-3" aria-hidden />}
                  {checklist.incomplete ? `${checklist.incomplete} need attention` : 'All requirements met'}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 @sm:grid-cols-4">
                <div className="rounded-tile bg-surface-2 p-2.5">
                  <p className="text-[17px] font-semibold tabular-nums">{checklist.totalRegistered}</p>
                  <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted break-words">Registered</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {checklist.confirmed} confirmed
                    {checklist.pendingRequests ? ` · ${checklist.pendingRequests} pending` : ''}
                    {checklist.waiting ? ` · ${checklist.waiting} waiting` : ''}
                  </p>
                </div>
                <div className="rounded-tile bg-surface-2 p-2.5">
                  <p className="text-[17px] font-semibold tabular-nums">
                    {checklist.safetyAcknowledged}
                    <span className="text-[12px] font-normal text-muted">/{checklist.confirmed}</span>
                  </p>
                  <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted break-words">Safety acknowledged</p>
                  <p className="mt-0.5 text-[11px] text-muted">Current participant undertaking</p>
                </div>
                <div className="rounded-tile bg-surface-2 p-2.5">
                  <p className="text-[17px] font-semibold tabular-nums">
                    {checklist.juniorsSupervisionConfirmed}
                    <span className="text-[12px] font-normal text-muted">/{checklist.juniors}</span>
                  </p>
                  <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted break-words">Junior supervision</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {checklist.juniors === 0
                      ? 'No Junior Hikers'
                      : checklist.juniorsSupervisionConfirmed < checklist.juniors
                        ? `${checklist.juniors - checklist.juniorsSupervisionConfirmed} not confirmed`
                        : 'All confirmed'}
                  </p>
                </div>
                <div className="rounded-tile bg-surface-2 p-2.5">
                  <p className="text-[17px] font-semibold tabular-nums">{checklist.incomplete}</p>
                  <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted break-words">Incomplete</p>
                  <p className="mt-0.5 text-[11px] text-muted">Requirements still open</p>
                </div>
              </div>
              {checklist.gaps.length > 0 && (
                <ul className="mt-3 divide-y divide-line border-t border-line">
                  {checklist.gaps.map((gap) => (
                    <li key={gap.sub} className="py-2 text-[12px] leading-relaxed">
                      <span className="font-medium">{gap.name}</span>
                      <span className="text-muted"> — {gap.missing.join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 border-t border-line pt-3 text-[11.5px] leading-relaxed text-muted">
                Emergency contacts on record: <span className="font-semibold text-fg">{checklist.emergencyContactsAvailable}</span> of {checklist.confirmed}
                {checklist.emergencyContactsAvailable < checklist.confirmed
                  ? `. ${checklist.confirmed - checklist.emergencyContactsAvailable} still missing one — ask them to add it in Settings.`
                  : '. Names and numbers are in the leader manifest below.'}
              </p>

              <div className="mt-5 border-t border-line pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[12px] font-bold text-accent">2</span>
                  <h3 className="text-[14px] font-semibold">Junior supervision</h3>
                </div>
                {canManageAttendance && data.juniorSupervision && (
            <JuniorSupervisionPanel
              supervision={(data.juniorSupervision) as TripJuniorSupervision}
              participants={data.juniorParticipants ?? null}
              canPropose={(data.juniorSupervision)?.mode === 'alternative_supervision'}
              reason={altReason} supervisor={altSupervisor} supervisorRole={altSupervisorRole} ageOk={altAgeOk} confirm={altConfirm}
              onReason={setAltReason} onSupervisor={setAltSupervisor} onSupervisorRole={setAltSupervisorRole} onAgeOk={setAltAgeOk} onConfirm={setAltConfirm}
              onPropose={() => proposeAlt.mutate()}
              proposing={proposeAlt.isPending}
              onDecide={(a) => decideAlt.mutate(a)}
              deciding={decideAlt.isPending}
              onSendLink={(sub) => sendAltLink.mutate(sub)}
              sending={sendAltLink.isPending}
              error={proposeAlt.error?.message ?? decideAlt.error?.message ?? sendAltLink.error?.message ?? null}
            />
          )}
              </div>
            </Card>
          )}

                    {canManageAttendance && (
            <Card className="p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[12px] font-bold text-accent">3</span>
                <h2 className="text-[14px] font-semibold">At the meeting point</h2>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-tile bg-surface-2 p-2">
                  <p className="text-[17px] font-semibold tabular-nums">{gateCounts.accepted}</p>
                  <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Accepted</p>
                </div>
                <div className="rounded-tile bg-surface-2 p-2">
                  <p className="text-[17px] font-semibold tabular-nums">{gateCounts.checkedIn}</p>
                  <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">Checked in</p>
                </div>
                <div className="rounded-tile bg-surface-2 p-2">
                  <p className="text-[17px] font-semibold tabular-nums">{gateCounts.noShow}</p>
                  <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted">No-show</p>
                </div>
              </div>
              <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
                Mark each participant when they arrive. “Present” records them as checked in. An equipment issue keeps them present but flagged. A refusal for safety removes their place. Emergency and medical details live on each hiker’s profile.
              </p>
              <ul className="mt-3 space-y-2.5">
                {gatePeople.map((person) => {
                    const current = gateResultLabel(person.rsvpStatus, person.gateStatus)
                    const busy = setGate.isPending && setGate.variables?.sub === person.sub
                    return (
                      <li key={person.sub} className="rounded-tile border border-line p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium">
                            <span className="truncate">{person.name}</span>
                            {person.sub === trip.organizer.sub && (
                              <span className="rounded-[6px] bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">Host</span>
                            )}
                          </span>
                          <span
                            className={
                              'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ' +
                              (person.gateStatus === 'refused'
                                ? 'bg-danger-soft text-danger'
                                : person.gateStatus === 'equipment_issue'
                                  ? 'bg-warning-soft text-warning'
                                  : person.gateStatus === 'cleared'
                                    ? 'bg-accent-soft text-accent'
                                    : person.rsvpStatus === 'no_show'
                                      ? 'bg-surface-2 text-muted'
                                      : 'bg-surface-2 text-faint')
                            }
                          >
                            {current ?? 'Not checked yet'}
                          </span>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-1.5">
                          {GATE_CHOICES.map((choice) => {
                            const active =
                              choice.key === 'absent'
                                ? person.rsvpStatus === 'no_show' && !person.gateStatus
                                : person.gateStatus === choice.key
                            return (
                              <button
                                key={choice.key}
                                type="button"
                                aria-pressed={active}
                                disabled={busy}
                                onClick={() => setGate.mutate({ sub: person.sub, gate: choice.key })}
                                className={
                                  'h-8 rounded-[7px] border px-2 text-[11px] font-medium leading-tight transition-colors disabled:opacity-60 ' +
                                  (active
                                    ? 'border-pine bg-pine text-white'
                                    : 'border-line bg-surface text-muted hover:border-accent/40 hover:text-fg')
                                }
                              >
                                {choice.label}
                              </button>
                            )
                          })}
                        </div>
                      </li>
                  )
                })}
              </ul>
              {gatePeople.length === 0 && (
                <p className="mt-3 text-[11.5px] text-faint">Nobody is confirmed for this hike yet.</p>
              )}
              {setGate.error && <p className="mt-2 text-[12px] text-danger">{setGate.error.message}</p>}
            </Card>
          )}

          {canManageAttendance && (trip.meetAt <= now || showGroupCheckIn || showCompletedControl) && (
            <Card className="p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[12px] font-bold text-accent">4</span>
                <h2 className="text-[14px] font-semibold">After the hike</h2>
              </div>
              {trip.meetAt <= now && (
                <ClosingChecklist key={closing?.updatedAt ?? 'new'} tripId={trip.id} closing={closing} />
              )}
              {(showGroupCheckIn || showCompletedControl) && (
                <div className="mt-5 border-t border-line pt-4">
              {showGroupCheckIn && (
                <>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-[14px] font-semibold">Group check-in</h3>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                    {trip.safeAt != null
                      ? 'Everyone is accounted for. This hike will not trigger an overdue alert.'
                      : overdueAt
                        ? 'The planned end time has passed. Mark the group safe once everyone is back.'
                        : 'When the group is back, mark them safe so the overdue sweep stands down.'}
                  </p>
                </div>
                {trip.safeAt != null ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-white">
                    <ShieldCheck className="size-3" /> Safe
                  </span>
                ) : overdueAt ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-danger px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-white">
                    <ShieldAlert className="size-3" /> Overdue
                  </span>
                ) : null}
              </div>
              {trip.safeAt != null ? (
                <p className="mt-3 border-t border-accent/20 pt-3 text-[12px] font-medium">
                  Marked safe on {fullDateIn(trip.safeAt, trip.timezone)} at {timeOfDayIn(trip.safeAt, trip.timezone)}.
                </p>
              ) : (
                <>
                  <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
                    {overdueAt
                      ? 'The organiser and master admins are alerted automatically if this is still unmarked. The alert includes the roster and emergency contacts.'
                      : 'This is separate from attendance: it tells the overdue sweep that the whole group is safely off the trail.'}
                  </p>
                  <Button
                    variant={overdueAt ? 'primary' : 'secondary'}
                    size="sm"
                    className="mt-3"
                    onClick={() => markSafe.mutate(undefined)}
                    loading={markSafe.isPending}
                  >
                    <ShieldCheck className="size-4" /> Mark group safe
                  </Button>
                  {markSafe.error && <p className="mt-2 text-[12px] text-danger">{markSafe.error.message}</p>}
                </>
              )}
                </>
              )}
              {showCompletedControl && (
                <div className="mt-4 border-t border-line pt-4">
                  {trip.completedAt != null ? (
                    <>
                      <p className="text-[12px] font-medium">
                        Completed on {fullDateIn(trip.completedAt, trip.timezone)} at {timeOfDayIn(trip.completedAt, trip.timezone)}. Members can now mark ‘I Was on This Hike’.
                      </p>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="mt-3"
                        onClick={() => setCompleted.mutate(false)}
                        loading={setCompleted.isPending}
                      >
                        Reopen hike
                      </Button>
                      <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                        Reopening hides the attendance button again. Existing attendance marks are kept.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-[12px] leading-relaxed text-muted">
                        Mark this hike completed when the hike is finished. The scheduled end has passed; members can record ‘I Was on This Hike’ only after you do this.
                      </p>
                      <Button
                        variant="primary"
                        size="sm"
                        className="mt-3"
                        onClick={() => setCompleted.mutate(true)}
                        loading={setCompleted.isPending}
                      >
                        Mark as Completed
                      </Button>
                    </>
                  )}
                  {setCompleted.error && <p className="mt-2 text-[12px] text-danger">{setCompleted.error.message}</p>}
                </div>
              )}
                </div>
              )}
            </Card>
          )}

          {/* The viewer's own open pre-hike items. Only their own gaps are sent
              (myChecklist); other people's gaps stay with the organiser panel. */}
          {myChecklist && !past && (
            <Card className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold">Before the hike — your open items</h2>
                <span
                  className={
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ' +
                    (myChecklist.missing.length ? 'bg-warning-soft text-warning' : 'bg-accent-soft text-pine')
                  }
                >
                  {myChecklist.missing.length ? <ShieldAlert className="size-3" aria-hidden /> : <Check className="size-3" aria-hidden />}
                  {myChecklist.missing.length ? `${myChecklist.missing.length} still open` : 'All done'}
                </span>
              </div>
              {myChecklist.missing.length === 0 ? (
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                  You have no open items for this hike. See you at the meeting point.
                </p>
              ) : (
                <>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                    Please finish these before the day. Each one opens the page where it is fixed.
                  </p>
                  <ul className="mt-3 divide-y divide-line border-t border-line">
                    {myChecklist.missing.map((item) => {
                      const isGear = item.startsWith('Gear:')
                      const isUndertaking = item.startsWith('Safety acknowledgement')
                      const isSupervision = item.startsWith('Junior supervision')
                      return (
                        <li key={item} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px] leading-relaxed">
                          <span className="min-w-0">
                            <span className="font-medium">{item}</span>
                          </span>
                          {isGear ? (
                            <Button size="sm" variant="primary" onClick={() => setMyGearOpen(true)}>
                              Confirm gear
                            </Button>
                          ) : isUndertaking ? (
                            <Link to="/settings#pre-hike-undertaking" className="shrink-0 text-[12.5px] font-semibold text-accent hover:underline">
                              Accept the undertaking
                            </Link>
                          ) : isSupervision ? (
                            <span className="shrink-0 text-[11.5px] text-muted">Ask the organiser</span>
                          ) : (
                            <Link to="/settings#pre-hike-requirements" className="shrink-0 text-[12.5px] font-semibold text-accent hover:underline">
                              Fix in Settings
                            </Link>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </>
              )}
            </Card>
          )}

          <Card className="p-5">
            <h2 className="text-[14px] font-semibold">Organiser</h2>
            <Link to={`/hikers/${encodeURIComponent(trip.organizer.sub)}`} className="mt-3 flex items-center gap-2.5">
              <Avatar name={trip.organizer.name} hue={trip.organizer.hue} src={avatarUrl(trip.organizer) ?? trip.organizer.picture} size={38} />
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-medium hover:underline">{trip.organizer.name}</span>
                <span className="block text-[11.5px] text-faint">Hosting this hike</span>
              </span>
            </Link>
          </Card>
        </aside>
      </div>

      <section className="rounded-card bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-medium text-muted">Carpooling</h2>
          {rideData.offers.length > 0 && (
            <span className="text-[11.5px] text-muted">
              {rideDrivers.length} driver{rideDrivers.length === 1 ? '' : 's'} · {rideRiders.length} rider{rideRiders.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
        {rideData.isLoading
          ? <Skeleton className="h-6 rounded-card" />
          : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <h3 className="text-[13px] font-medium text-muted mb-2">Offer rides</h3>
                {rideData.offers.filter((o) => o.offerRide || o.seats > 0).length === 0
                  ? <p className="text-[12px] text-muted">No rides offered yet</p>
                  : (
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {rideData.offers
                        .filter((o) => o.offerRide || o.seats > 0)
                        .map((o) => (
                          <div key={o.sub} className="p-3 rounded-card bg-surface-2">
                            <div className="flex items-start gap-3">
                              <Avatar name={o.name} hue={o.hue} src={avatarUrl(o) ?? o.picture} size={32} />
                              <div className="flex-1 min-w-0">
                                <p className="text-[12px] font-medium">{o.name}</p>
                                <p className="text-[11px] text-muted">
                                  {o.seats > 0
                                    ? `${Math.max(0, o.seats - seatsUsedBy(o.sub))} of ${o.seats} seat${o.seats === 1 ? '' : 's'} left`
                                    : 'Seats not set'}
                                  {' · '}{o.offerRide || 'Pickup not set'}
                                </p>
                              </div>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
              </div>
              <div>
                <h3 className="text-[13px] font-medium text-muted mb-2">Need rides</h3>
                {rideRiders.length === 0
                  ? <p className="text-[12px] text-muted">No one needs a ride yet</p>
                  : (
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {rideRiders.map((o) => {
                        const driver = o.driverSub ? rideData.offers.find((d) => d.sub === o.driverSub) : undefined
                        return (
                          <div key={o.sub} className="p-3 rounded-card bg-surface-2">
                            <div className="flex items-start gap-3">
                              <Avatar name={o.name} hue={o.hue} src={avatarUrl(o) ?? o.picture} size={32} />
                              <div className="flex-1 min-w-0">
                                <p className="text-[12px] font-medium">{o.name}</p>
                                <p className="text-[11px] text-muted">
                                  Needs {o.needRide} seat{o.needRide === 1 ? '' : 's'}
                                  {' · '}{o.pickup || 'Pickup not set'}
                                </p>
                                {driver ? (
                                  <p className="text-[11px] text-accent">Riding with {driver.name}</p>
                                ) : (
                                  <p className="text-[11px] text-warning">Waiting for a driver</p>
                                )}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
              </div>
            </div>
          )}

        {canManageAttendance && (rideDrivers.length > 0 || rideRiders.length > 0) && (
          <div className="rounded-tile border border-line bg-surface-2/50 p-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[13px] font-semibold">Who is driving whom</h3>
              {rideUnassigned.length > 0 && (
                <span className="text-[11px] text-warning">{rideUnassigned.length} still need a seat</span>
              )}
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Assign each rider to a car. A driver cannot take more seats than they offered.
            </p>
            {rideDrivers.length === 0 ? (
              <p className="mt-3 text-[12px] text-muted">No one has offered seats yet.</p>
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {rideDrivers.map((driver) => {
                  const assigned = rideRiders.filter((r) => r.driverSub === driver.sub)
                  const used = assigned.reduce((sum, r) => sum + r.needRide, 0)
                  return (
                    <div key={driver.sub} className="min-w-0 overflow-hidden rounded-tile border border-line bg-surface p-3">
                      <div className="flex items-center gap-2">
                        <Avatar name={driver.name} hue={driver.hue} src={avatarUrl(driver) ?? driver.picture} size={28} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12.5px] font-medium">{driver.name}</p>
                          <p className="truncate text-[11px] text-muted">
                            {driver.seats} seat{driver.seats === 1 ? '' : 's'} · {driver.offerRide || 'Pickup not set'}
                          </p>
                        </div>
                        <span className="shrink-0 text-[10.5px] font-semibold tabular-nums text-muted">{used}/{driver.seats}</span>
                      </div>
                      <div className="mt-2 space-y-1.5">
                        {assigned.length === 0 ? (
                          <p className="text-[11.5px] text-muted">No riders assigned.</p>
                        ) : (
                          assigned.map((rider) => (
                            <div key={rider.sub} className="flex items-center gap-2 rounded-[7px] bg-surface-2 px-2 py-1.5">
                              <span className="min-w-0 flex-1 truncate text-[11.5px]">
                                {rider.name} · {rider.needRide} seat{rider.needRide === 1 ? '' : 's'} · {rider.pickup || 'Pickup not set'}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="shrink-0 hover:bg-danger-soft hover:text-danger"
                                disabled={assignRide.isPending}
                                onClick={() => assignRide.mutate({ riderSub: rider.sub, driverSub: null })}
                              >
                                Remove
                              </Button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {rideUnassigned.length > 0 && (
              <div className="mt-3 border-t border-line pt-3">
                <p className="text-[11.5px] font-semibold">Still need a seat</p>
                <div className="mt-2 space-y-2">
                  {rideUnassigned.map((rider) => (
                    <div key={rider.sub} className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 text-[12px]">
                        {rider.name} · {rider.needRide} seat{rider.needRide === 1 ? '' : 's'} · {rider.pickup || 'Pickup not set'}
                      </span>
                      <select
                        className={inputClass + ' sm:w-auto sm:min-w-[180px]'}
                        value=""
                        disabled={assignRide.isPending || rideDrivers.filter((d) => d.sub !== rider.sub).length === 0}
                        onChange={(e) => {
                          if (e.target.value) assignRide.mutate({ riderSub: rider.sub, driverSub: e.target.value })
                        }}
                      >
                        <option value="">Assign to…</option>
                        {rideDrivers
                          .filter((d) => d.sub !== rider.sub)
                          .map((d) => <option key={d.sub} value={d.sub}>{d.name} ({d.seats} seats)</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {assignRide.error && <p className="mt-2 text-[12px] text-danger">{assignRide.error.message}</p>}
          </div>
        )}

        {/* Ride offer/need form for the current user */}
        {me?.user?.sub && (
          <div className="pt-3 border-t border-surface-2">
            <h3 className="text-[11px] text-muted mb-2">Give or get a ride</h3>
            {rideOfferFormOpen
              ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ['drive', 'I can drive'],
                        ['need', 'I need a ride'],
                      ] as const
                    ).map(([mode, label]) => (
                      <Button
                        key={mode}
                        variant={rideMode === mode ? 'primary' : 'secondary'}
                        onClick={() => setRideMode(mode)}
                        aria-pressed={rideMode === mode}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  {rideMode === 'drive' ? (
                    <>
                      <input
                        placeholder="Pickup point where you can collect riders"
                        value={ridePickup}
                        onChange={(e) => setRidePickup(e.target.value)}
                        className={inputClass}
                      />
                      <input
                        type="number"
                        min={0}
                        max={8}
                        placeholder="Spare seats you can offer"
                        value={rideSeats}
                        onChange={(e) => setRideSeats(e.target.value)}
                        className={inputClass}
                      />
                    </>
                  ) : (
                    <>
                      <input
                        placeholder="Your pickup point"
                        value={ridePickup}
                        onChange={(e) => setRidePickup(e.target.value)}
                        className={inputClass}
                      />
                      <input
                        type="number"
                        min={1}
                        max={8}
                        placeholder="Seats you need"
                        value={rideNeedCount}
                        onChange={(e) => setRideNeedCount(e.target.value)}
                        className={inputClass}
                      />
                    </>
                  )}
                  {submitRideOffer.error && (
                    <p className="text-[12px] text-danger">{submitRideOffer.error.message}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      loading={submitRideOffer.isPending}
                      onClick={() => {
                        submitRideOffer.mutate(
                          rideMode === 'drive'
                            ? {
                                offer_ride: ridePickup.trim() || undefined,
                                seats: rideSeats ? Number(rideSeats) : 0,
                                need_ride: 0,
                                pickup: undefined,
                              }
                            : {
                                offer_ride: undefined,
                                seats: 0,
                                need_ride: rideNeedCount ? Number(rideNeedCount) : 0,
                                pickup: ridePickup.trim() || undefined,
                              },
                          {
                            onSuccess: () => setRideOfferFormOpen(false),
                            onError: () => setRideOfferFormOpen(true),
                          },
                        )
                      }}
                      disabled={(rideMode === 'drive'
                        ? !(ridePickup.trim() || rideSeats)
                        : !(ridePickup.trim() || rideNeedCount))}
                    >
                      {submitRideOffer.isPending ? 'Saving…' : 'Save'}
                    </Button>
                    <Button variant="secondary" onClick={() => setRideOfferFormOpen(false)}>Cancel</Button>
                  </div>
                </div>
              )
              : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="-ml-2 text-accent hover:text-accent"
                  onClick={() => {
                    setRidePickup(myRide?.offerRide ?? myRide?.pickup ?? '')
                    setRideSeats(myRide?.seats ? String(myRide.seats) : '')
                    setRideNeedCount(myRide?.needRide ? String(myRide.needRide) : '')
                    setRideMode(myRide && myRide.seats <= 0 && myRide.needRide > 0 ? 'need' : 'drive')
                    submitRideOffer.reset()
                    setRideOfferFormOpen(true)
                  }}
                >
                  Offer/Need a ride
                </Button>
              )}
            {myRide?.offerRide && (
              <p className="text-[11px] text-muted mt-1">
                You offered a ride from {myRide.offerRide}{myRide.seats ? ` · ${myRide.seats} seat${myRide.seats === 1 ? '' : 's'}` : ''}
              </p>
            )}
            {myRide && myRide.seats > 0 && !myRide.offerRide && (
              <p className="text-[11px] text-muted mt-1">You have {myRide.seats} spare seat{myRide.seats === 1 ? '' : 's'}.</p>
            )}
            {myRide && myRide.needRide > 0 && (
              <p className="text-[11px] text-muted mt-1">
                You need {myRide.needRide} seat{myRide.needRide === 1 ? '' : 's'}{myRide.pickup ? ` from ${myRide.pickup}` : ''}
                {myDriver ? ` · riding with ${myDriver.name}` : ''}.
              </p>
            )}
          </div>
        )}
      </section>

      <TripForm open={editOpen} onClose={() => setEditOpen(false)} initial={trip} />
      <GearConfirmDialog
        open={gearJoinOpen}
        gear={trip.requiredGear}
        loading={join.isPending}
        confirmLabel={full ? 'Confirm and join waitlist' : 'Confirm and join'}
        onClose={() => setGearJoinOpen(false)}
        onConfirm={() => {
          join.mutate({ waitlist: full, gearConfirmed: true })
          setGearJoinOpen(false)
        }}
      />
      <GearConfirmDialog
        open={myGearOpen}
        gear={trip.requiredGear}
        loading={saveMyGear.isPending}
        confirmLabel="Confirm gear"
        description="Tick each mandatory item you are bringing for this hike. Items you already confirmed stay ticked."
        initialChecked={(me?.hiker.gear ?? []).filter((key) => trip.requiredGear.includes(key))}
        onClose={() => setMyGearOpen(false)}
        onConfirm={() => {
          const merged = [...new Set([...(me?.hiker.gear ?? []), ...trip.requiredGear])]
          saveMyGear.mutate(merged)
        }}
      />
      {logTrail && <LogForm open={logOpen} onClose={() => setLogOpen(false)} defaultTrail={logTrail} />}
      <ConfirmDialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        onConfirm={() => cancel.mutate(undefined)}
        loading={cancel.isPending}
        title="Cancel this hike?"
        description="Everyone who joined is removed from the list, and the hike disappears from the calendar. This cannot be undone."
        confirmLabel="Cancel hike"
      />
      <ConfirmDialog
        open={heatJoin !== null}
        onClose={() => setHeatJoin(null)}
        onConfirm={() => {
          const pending = heatJoin
          setHeatJoin(null)
          if (pending) join.mutate({ ...pending.input, heatAcknowledged: true })
        }}
        loading={join.isPending}
        title="Extreme heat forecast"
        description={heatJoin?.message ?? ''}
        confirmLabel="Join anyway"
      />

      <Dialog
        open={photoDialogOpen}
        onClose={() => { setPhotoDialogOpen(false); setPhotoFiles([]); setPhotoTags(new Set()) }}
        title="Add a hike photo"
        description="Tag the hikers who appear in the photo."
        width={480}
        footer={
          <>
            <Button onClick={() => { setPhotoDialogOpen(false); setPhotoFiles([]); setPhotoTags(new Set()) }}>Cancel</Button>
            <Button variant="primary" loading={photoBusy} disabled={photoFiles.length === 0} onClick={() => void onAddHikePhoto()}>
              {photoBusy ? 'Uploading…' : 'Upload'}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => setPhotoFiles([...(e.target.files ?? [])])}
          />
          {roster.length > 0 && (
            <div>
              <p className="text-[12px] font-semibold text-muted">Tag hikers</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {roster.map((person) => {
                  const selected = photoTags.has(person.sub)
                  return (
                    <button
                      key={person.sub}
                      type="button"
                      onClick={() => {
                        setPhotoTags((prev) => {
                          const next = new Set(prev)
                          if (next.has(person.sub)) next.delete(person.sub)
                          else next.add(person.sub)
                          return next
                        })
                      }}
                      className={
                        'rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ' +
                        (selected ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg')
                      }
                    >
                      {person.name}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </Dialog>

      {photoView !== null && photos[photoView] && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-3 sm:p-6" role="dialog" aria-modal="true">
          <button type="button" className="absolute right-3 top-3 grid size-10 place-items-center rounded-control bg-white/10 text-white hover:bg-white/20" onClick={() => setPhotoView(null)} aria-label="Close">
            <X className="size-5" />
          </button>
          {photos.length > 1 && (
            <>
              <button type="button" className="absolute left-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-control bg-white/10 text-white hover:bg-white/20 sm:left-4" onClick={() => setPhotoView((v) => ((v ?? 0) - 1 + photos.length) % photos.length)} aria-label="Previous photo">
                <ChevronLeft className="size-6" />
              </button>
              <button type="button" className="absolute right-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-control bg-white/10 text-white hover:bg-white/20 sm:right-4" onClick={() => setPhotoView((v) => ((v ?? 0) + 1) % photos.length)} aria-label="Next photo">
                <ChevronRight className="size-6" />
              </button>
            </>
          )}
          <div className="max-h-full max-w-[min(1100px,100%)]">
            <img src={photos[photoView].src} alt={photos[photoView].caption || 'Hike photo'} className="max-h-[78vh] w-auto max-w-full rounded-tile object-contain shadow-xl" />
        {/* Review submission */}
          {reviewError && (
            <p className="text-[10px] text-danger mb-3">{reviewError}</p>
          )}
        <div className="mt-6 rounded-card bg-surface p-5" data-testid="review-form">
          <h3 className="text-[13px] font-medium text-muted mb-3">Leave a hike review</h3>
          {myRsvpStatus === "accepted" || myRsvpStatus === "checked_in" ? (
            <form onSubmit={(e) => { e.preventDefault(); void submitReview() }}>
              <div className="grid gap-2 mb-3">
                <label className="text-[10px] text-faint mb-1">Difficulty (1-5)</label>
                <select
                  value={difficultyRating}
                  onChange={(e) => setDifficultyRating(Number(e.target.value))}
                  className="w-full rounded-card border border-line bg-surface p-2 text-[12px]"
                >
                  <option value="">Select difficulty</option>
                  <option value={1}>1 — Easy</option>
                  <option value={2}>2 — Moderate</option>
                  <option value={3}>3 — Challenging</option>
                  <option value={4}>4 — Hard</option>
                  <option value={5}>5 — Very Hard</option>
                </select>
              </div>
              <div className="grid gap-2 mb-3">
                <label className="text-[10px] text-faint mb-1">Trail conditions (1-5)</label>
                <select
                  value={conditionRating}
                  onChange={(e) => setConditionRating(Number(e.target.value))}
                  className="w-full rounded-card border border-line bg-surface p-2 text-[12px]"
                >
                  <option value="">Select conditions</option>
                  <option value={1}>1 — Poor</option>
                  <option value={2}>2 — Fair</option>
                  <option value={3}>3 — Good</option>
                  <option value={4}>4 — Great</option>
                  <option value={5}>5 — Excellent</option>
                </select>
              </div>
              <div className="mb-3">
                <label className="text-[10px] text-faint mb-1">Review text</label>
                <textarea
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  rows={3}
                  className="w-full rounded-card border border-line bg-surface p-2 text-[12px] resize-none min-h-[60px] max-h-[200px]"
                  placeholder="Share your experience..."
                />
              </div>
              <button
                type="submit"
                disabled={reviewSubmitting}
                className="w-full rounded-card bg-pine text-white py-2.5 text-[12px] font-medium hover:bg-pine/90 transition-colors"
              >
                {reviewSubmitting ? "Submitting..." : "Submit review"}
              </button>
            </form>
          ) : (
            <p className="text-[11px] text-muted">
              Only hikers who have joined and completed the hike can leave a review
            </p>
          )}
        </div>
            <p className="mt-3 text-center text-[12px] text-white/60">{(photoView ?? 0) + 1} / {photos.length}</p>
          </div>
        </div>
      )}
    </div>
  )
}
/**
 * The leader's manifest: everyone going, with the phone, emergency contact and
 * medical note they filled in at registration. The text copy is what gets pasted
 * into the group chat; the same text is cached on this device so the leader can
 * read it on the mountain, where there is no signal.
 */
function LeaderManifest({ tripId }: { tripId: string }) {
  const toast = useToast()
  const { data, isError, isLoading } = useTripManifest(tripId, true)
  const [saved, setSaved] = useState(() => readCachedManifest(tripId))
  const text = data ? manifestText(data.trip, data.people) : (saved?.text ?? '')

  // Cache automatically: a leader should not have to remember a second button
  // before walking out of signal.
  useEffect(() => {
    if (!data) return
    const entry = writeCachedManifest(tripId, manifestText(data.trip, data.people))
    if (entry) setSaved(entry)
  }, [data, tripId])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast('Manifest copied — paste it into the group chat')
    } catch {
      toast('Could not copy. Select the text and copy it by hand.', 'danger')
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <ShieldAlert className="size-4 text-accent" /> Leader manifest
          </h2>
          <p className="mt-0.5 text-[12px] leading-snug text-muted">
            Everyone going, with the details they gave at registration. Only you and the master admin can see this.
          </p>
        </div>
        <Button size="sm" disabled={!text} onClick={() => void copy()}>
          <Copy className="size-3.5" /> Copy
        </Button>
      </div>

      {isLoading ? (
        <div className="mt-3 space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : isError && saved ? (
        // Offline or the request failed: show the cached copy rather than nothing.
        <div className="mt-3 rounded-tile border border-warning/30 bg-warning-soft p-3">
          <p className="flex items-center gap-1.5 text-[12px] font-medium">
            <WifiOff className="size-3.5" /> Saved copy from {formatDmyDate(saved.savedAt)}
          </p>
          <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed">{saved.text}</pre>
        </div>
      ) : isError ? (
        <p className="mt-3 text-[12.5px] text-danger">Could not load the manifest. Check your connection and try again.</p>
      ) : !data || data.people.length === 0 ? (
        <p className="mt-3 text-[12.5px] text-muted">Nobody has joined yet. The manifest fills as members RSVP.</p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-line">
            {data.people.map((person) => (
              <ManifestRow key={`${person.name}-${person.mobileNumber ?? person.phone ?? ''}`} person={person} requiredGear={data.trip.requiredGear ?? []} />
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] text-faint">
            {data.people.filter((person) => person.status === 'no_show' || person.gateStatus === 'refused').length > 0
              ? `${data.people.length} people · ${data.people.filter((person) => person.status === 'no_show' || person.gateStatus === 'refused').length} not present · saved on this device for offline use`
              : `${data.people.length} going · saved on this device for offline use`}
          </p>
        </>
      )}
    </Card>
  )
}

function ManifestRow({ person, requiredGear }: { person: ManifestPerson; requiredGear: GearKey[] }) {
  const phone = (person.mobileNumber ?? person.phone)?.trim()
  const whatsapp = (person.whatsappNumber ?? person.phone)?.trim()
  const emergency = [person.emergencyName, person.emergencyRelation].filter(Boolean).join(' · ')
  const missing = (requiredGear ?? []).filter((key) => !(person.gear ?? []).includes(key))
  return (
    <li className="py-2.5 first:pt-0 last:pb-0">
      <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
        {person.name}
        {person.gender && (
          <span className="rounded-[6px] bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
            {person.gender === 'male' ? 'Male' : 'Female'}
          </span>
        )}
        {person.status === 'no_show' || person.gateStatus === 'refused' ? (
          <span className="rounded-[6px] bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-danger">
            {gateResultLabel(person.status, person.gateStatus)}
          </span>
        ) : person.gateStatus === 'equipment_issue' ? (
          <span className="rounded-[6px] bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
            {gateResultLabel(person.status, person.gateStatus)}
          </span>
        ) : person.gateStatus === 'cleared' || person.status === 'checked_in' ? (
          <span className="rounded-[6px] bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
            {gateResultLabel(person.status, person.gateStatus)}
          </span>
        ) : (
          <span className="rounded-[6px] bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
            Not checked yet
          </span>
        )}
      </p>
      <div className="mt-0.5 space-y-0.5 text-[12px] text-muted">
        <p className="flex items-center gap-1.5">
          <Phone className="size-3 shrink-0" />
          {phone ? (
            <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="hover:underline">
              Mobile: {phone}
            </a>
          ) : (
            <span className="text-danger">no mobile number on record</span>
          )}
        </p>
        <p className="flex items-center gap-1.5">
          <Phone className="size-3 shrink-0" />
          {whatsapp ? (
            <a href={`https://wa.me/${whatsapp.replace(/[^\d+]/g, '')}`} target="_blank" rel="noreferrer" className="hover:underline">
              WhatsApp: {whatsapp}
            </a>
          ) : (
            <span className="text-danger">no WhatsApp number on record</span>
          )}
        </p>
        <p>
          Emergency: {emergency || '—'} {person.emergencyPhone ? `· ${person.emergencyPhone}` : <span className="text-danger">· no emergency number</span>}
        </p>
        <p>
          Blood {person.bloodType || '—'} · Medical {person.medicalNotes || '—'}
        </p>
        {person.gear && person.gear.length > 0 && (
          <p className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-faint">Gear:</span>
            {person.gear
              .map((key) => GEAR_ITEMS.find((g) => g.key === key))
              .filter((item): item is typeof GEAR_ITEMS[number] => !!item)
              .map((item) => (
                <span key={item.key} className="inline-flex items-center gap-1 rounded-[6px] bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                  <GearGlyph gear={item.key} className="size-3.5" />
                  {item.label}
                </span>
              ))}
          </p>
        )}
        {missing.length > 0 && (
          <p className="flex items-center gap-1.5 mt-1.5 text-[11px] font-medium text-warning">
            <span className="rounded-[5px] bg-warning-soft px-2 py-0.5 text-[9px] font-medium">
              Gap: {missing
                .map((key) => {
                  const item = GEAR_ITEMS.find((g) => g.key === key)
                  return item ? item.label : key
                })
                .join(', ')}
            </span>
          </p>
        )}
        {(person.equipmentIssues ?? []).map((issue) => (
          <p key={`${issue.label}-${issue.status}`} className="mt-1 text-[11px] font-medium text-warning">
            Equipment issue: {issue.label} — {issue.status === 'missing' ? 'Missing' : issue.status === 'not_suitable' ? 'Not suitable' : 'Pending inspection'}
            {issue.remarks ? ` (${issue.remarks})` : ''}
          </p>
        ))}
      </div>
    </li>
  )
}


function JuniorSupervisionPanel(props: {
  supervision: TripJuniorSupervision
  participants: TripJuniorParticipant[] | null
  canPropose: boolean
  reason: string
  supervisor: string
  supervisorRole: string
  ageOk: string
  confirm: boolean
  onReason: (v: string) => void
  onSupervisor: (v: string) => void
  onSupervisorRole: (v: string) => void
  onAgeOk: (v: string) => void
  onConfirm: (v: boolean) => void
  onPropose: () => void
  proposing: boolean
  onDecide: (a: 'approve' | 'reject' | 'revoke') => void
  deciding: boolean
  onSendLink: (sub: string) => void
  sending: boolean
  error: string | null
}) {
  const { supervision, participants } = props
  const alt = supervision.alternative
  const record = supervision.alternativeRecord ?? null
  const modeLabel =
    supervision.mode === 'alternative_supervision'
      ? 'Alternative Supervision Arrangement – Approval Required'
      : supervision.mode === 'adults_only'
        ? 'Adults only (18+)'
        : 'Parent/Legal Guardian Accompaniment Mandatory'
  const statusLabel: Record<string, string> = {
    none: 'No alternative record',
    pending: 'Pending parent consent / organiser approval',
    approved: 'Approved for this hike only',
    rejected: 'Rejected',
    revoked: 'Revoked',
    withdrawn: 'Withdrawn',
    expired: 'Expired',
  }
  const canProposeValid = props.reason.trim() && props.supervisor.trim() && props.ageOk.trim() && props.confirm && !props.proposing
  return (
    <div>
      <h3 className="text-[13px] font-semibold">Junior Hiker supervision</h3>
      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
        <span className="font-medium text-fg">{modeLabel}.</span>{' '}
        {supervision.mode === 'alternative_supervision'
          ? 'A Junior Hiker may join only with a parent/guardian on this hike, or under the approved hike-specific alternative below after the parent/guardian signs for this hike.'
          : supervision.mode === 'adults_only'
            ? 'No Junior Hiker may join.'
            : 'Every Junior Hiker on this hike must have their parent or legal guardian registered for this same hike. General consent alone never allows attendance alone.'}
      </p>

      {supervision.mode === 'alternative_supervision' && (
        <div className="mt-3 rounded-tile border border-line bg-surface-2/50 p-3 text-[12px] leading-relaxed">
          <p>
            <span className="font-medium">Alternative status:</span> {statusLabel[alt.status] ?? alt.status}
          </p>
          {alt.supervisorName && (
            <p className="mt-0.5">
              <span className="font-medium">Designated responsible adult:</span> {alt.supervisorName}
            </p>
          )}
          {record && (
            <>
              <p className="mt-0.5">
                <span className="font-medium">Reason:</span> {record.reason}
              </p>
              <p className="mt-0.5">
                <span className="font-medium">Appropriate for age/activity:</span> {record.ageAppropriateness}
              </p>
            </>
          )}
          <p className="mt-0.5">
            Parent/guardian consent signed: <span className="font-medium">{alt.parentConsentSigned ? 'yes' : 'not yet'}</span>
            {' · '}Organiser approved: <span className="font-medium">{alt.organiserApproved ? 'yes' : 'not yet'}</span>
            {' · '}Junior Hikers covered: <span className="font-medium">{alt.juniorCount}</span>
          </p>
          {alt.status !== 'none' && (
            <>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {alt.status === 'pending' && (
              <>
            <Button size="sm" variant="secondary" loading={props.deciding} disabled={!alt.parentConsentSigned} title={!alt.parentConsentSigned ? 'A parent/guardian must sign specific consent for this hike first.' : undefined} onClick={() => props.onDecide('approve')}>
              Approve arrangement
            </Button>
            <Button size="sm" variant="secondary" loading={props.deciding} onClick={() => props.onDecide('reject')}>
              Reject
            </Button>
              </>
            )}
            {(alt.status === 'approved' || alt.status === 'expired') && (
            <Button size="sm" variant="ghost" loading={props.deciding} onClick={() => props.onDecide('revoke')}>
              Revoke
            </Button>
            )}
          </div>
          {alt.status === 'pending' && !alt.parentConsentSigned && (
          <p className="mt-1.5 text-[11.5px] text-muted">
            Approve is blocked until a parent/guardian has signed the hike-specific consent. Approval applies to this hike only.
          </p>
          )}
          {alt.status === 'approved' && (
          <p className="mt-1.5 text-[11.5px] text-muted">
            Approved for this hike only.
          </p>
          )}
            </>
          )}
        </div>
      )}

      {props.canPropose && (
        <div className="mt-3 space-y-2.5 border-t border-line pt-3">
          <p className="text-[12px] font-semibold">Propose or replace the alternative arrangement</p>
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Reason parent/guardian accompaniment is not required</span>
            <textarea className={inputClass + ' min-h-[64px] w-full'} value={props.reason} onChange={(e) => props.onReason(e.target.value)} placeholder="Why this hike needs an alternative arrangement" />
          </label>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted">Designated responsible adult (name)</span>
              <input className={inputClass + ' w-full'} value={props.supervisor} onChange={(e) => props.onSupervisor(e.target.value)} placeholder="Full name" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted">Supervisor role (optional)</span>
              <input className={inputClass + ' w-full'} value={props.supervisorRole} onChange={(e) => props.onSupervisorRole(e.target.value)} placeholder="e.g. Assistant hike leader" />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Why appropriate for the child’s age and this activity</span>
            <textarea className={inputClass + ' min-h-[56px] w-full'} value={props.ageOk} onChange={(e) => props.onAgeOk(e.target.value)} placeholder="Age, activity and supervision fit" />
          </label>
          <label className="flex items-start gap-2 text-[12px] leading-relaxed">
            <input type="checkbox" className="mt-0.5" checked={props.confirm} onChange={(e) => props.onConfirm(e.target.checked)} />
            <span>I confirm this arrangement is appropriate for the Junior Hiker’s age and this activity.</span>
          </label>
          <Button size="sm" disabled={!canProposeValid} loading={props.proposing} onClick={props.onPropose}>
            Propose arrangement
          </Button>
          <p className="text-[11.5px] leading-relaxed text-muted">
            Proposing sends each Junior Hiker’s parent/guardian a secure, single-use link for this hike. Nothing is approved until they sign and you approve the record.
          </p>
        </div>
      )}

      {participants && participants.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-[12px] font-semibold">Junior Hikers on this hike</p>
          <ul className="mt-2 space-y-2">
            {participants.map((p) => (
              <li key={p.sub} className="rounded-tile border border-line px-3 py-2 text-[12px] leading-relaxed">
                <p className="font-medium text-fg">
                  {p.name} <span className="font-normal text-muted">· {p.status}</span>
                </p>
                <p className="text-muted">
                  Parent/guardian: {p.parentName ?? 'on the consent form'} · Registered on this hike:{' '}
                  <span className="font-medium text-fg">{p.parentRegistered ? 'yes' : 'no'}</span>
                </p>
                <p className="text-muted">
                  Supervision:{' '}
                  <span className="font-medium text-fg">
                    {p.route === 'parent_accompanying'
                      ? 'Confirmed — parent/guardian accompanying'
                      : p.route === 'alternative'
                        ? 'Confirmed — approved alternative for this hike'
                        : 'Not confirmed'}
                  </span>
                </p>
                {p.blockReason && <p className="mt-0.5 text-warning">{p.blockReason}</p>}
                {supervision.mode === 'alternative_supervision' && p.route === 'blocked' && (
                  <Button size="sm" variant="secondary" className="mt-1.5" loading={props.sending} onClick={() => props.onSendLink(p.sub)}>
                    Send consent link to parent/guardian
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            Medical details, date of birth and parent contact details are never shown here.
          </p>
        </div>
      )}

      {props.error && <p className="mt-2 text-[12px] text-danger">{props.error}</p>}
    </div>
  )
}


/**
 * The leader's closing checklist. It opens once the hike has started, and a
 * note is required wherever the answer needs one, so the record explains the
 * day rather than only ticking a box.
 */
function ClosingChecklist({ tripId, closing }: { tripId: string; closing: HikeClosing | null }) {
  const [allAccounted, setAllAccounted] = useState(closing?.allAccounted ?? false)
  const [accountedNote, setAccountedNote] = useState(closing?.accountedNote ?? '')
  const [outcome, setOutcome] = useState<HikeOutcome>(closing?.outcome ?? 'completed')
  const [incidents, setIncidents] = useState(closing?.incidents ?? false)
  const [incidentNotes, setIncidentNotes] = useState(closing?.incidentNotes ?? '')
  const [followUp, setFollowUp] = useState(closing?.followUp ?? false)
  const [followUpNotes, setFollowUpNotes] = useState(closing?.followUpNotes ?? '')

  const save = useApiMutation(
    () =>
      saveHikeClosing(tripId, {
        allAccounted,
        accountedNote,
        outcome,
        incidents,
        incidentNotes,
        followUp,
        followUpNotes,
      }),
    ['trip'],
  )

  return (
    <div className={closing ? 'rounded-tile border border-accent/40 p-3' : ''}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14px] font-semibold">Closing checklist</h3>
        {closing && (
          <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-pine">
            <Check className="size-3" aria-hidden /> Saved
          </span>
        )}
      </div>
      <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
        Confirm how the day ended. The record stays with the hike for safety review.
      </p>

      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <label className="flex items-start gap-2 text-[12.5px] leading-relaxed">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={allAccounted}
            onChange={(e) => setAllAccounted(e.target.checked)}
          />
          <span>All participants accounted for</span>
        </label>
        {!allAccounted && (
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Who is not accounted for, and what did you do?</span>
            <textarea
              className={inputClass + ' min-h-[56px] w-full'}
              value={accountedNote}
              onChange={(e) => setAccountedNote(e.target.value)}
              placeholder="Required when someone is not accounted for"
            />
          </label>
        )}

        <div>
          <span className="mb-1 block text-[11.5px] font-medium text-muted">How did the hike end?</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(['completed', 'stopped_early'] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={outcome === key}
                onClick={() => setOutcome(key)}
                className={
                  'h-9 rounded-[7px] border px-2 text-[11.5px] font-medium transition-colors ' +
                  (outcome === key
                    ? 'border-pine bg-pine text-white'
                    : 'border-line bg-surface text-muted hover:border-accent/40 hover:text-fg')
                }
              >
                {HIKE_OUTCOME_LABEL[key]}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-start gap-2 text-[12.5px] leading-relaxed">
          <input type="checkbox" className="mt-0.5" checked={incidents} onChange={(e) => setIncidents(e.target.checked)} />
          <span>Incidents or injuries recorded</span>
        </label>
        {incidents && (
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">What happened, and what did you do?</span>
            <textarea
              className={inputClass + ' min-h-[56px] w-full'}
              value={incidentNotes}
              onChange={(e) => setIncidentNotes(e.target.value)}
              placeholder="Required when an incident or injury happened"
            />
          </label>
        )}

        <label className="flex items-start gap-2 text-[12.5px] leading-relaxed">
          <input type="checkbox" className="mt-0.5" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} />
          <span>Follow-up action required</span>
        </label>
        {followUp && (
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">What follow-up is needed, and by whom?</span>
            <textarea
              className={inputClass + ' min-h-[56px] w-full'}
              value={followUpNotes}
              onChange={(e) => setFollowUpNotes(e.target.value)}
              placeholder="Required when follow-up action is needed"
            />
          </label>
        )}

        {closing && (
          <p className="text-[11.5px] text-faint">
            {HIKE_OUTCOME_LABEL[closing.outcome]} · Saved{' '}
            {new Date(closing.updatedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          </p>
        )}
        {save.error && <p className="text-[12px] text-danger">{save.error.message}</p>}
        <Button type="submit" size="sm" loading={save.isPending}>
          {closing ? 'Update closing checklist' : 'Save closing checklist'}
        </Button>
      </form>
    </div>
  )
}

