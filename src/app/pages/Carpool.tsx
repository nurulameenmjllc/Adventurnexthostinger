import { useState } from 'react'
import { Navigate } from 'react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'

import { useSiteContent, useMe, api } from '../lib/api'
import { DEFAULT_SITE_CONTENT } from '../../shared/site-content'
import { useTrips } from '../lib/api'
import { directionsCompatible, locationsCompatible } from '../lib/carpool-match'

interface CarpoolOffer {
  id: string
  tripId: string
  tripTitle: string | null
  tripMeetAt: number | null
  startLocation: string | null
  pickupLocation: string | null
  meetingPoint: string | null
  seats: number
  reservedSeats: number
  note: string | null
  status: string
  direction: string
  fuelContribution: boolean
  suggestedFuelAmount: number | null
  cancelReason: string | null
  cancelledAt: number | null
  createdAt: number
  updatedAt: number
}

interface CarpoolRequest {
  id: string
  tripId: string
  tripTitle: string | null
  tripMeetAt: number | null
  seats: number
  pickup: string | null
  note: string | null
  status: string
  direction: string
  startLocation: string | null
  meetingPoint: string | null
  fuelContribution: boolean
  proposedFuelAmount: number | null
  offerId: string | null
  decidedBy: string | null
  decidedAt: number | null
  createdAt: number
  updatedAt: number
}

const DIRECTION_LABELS: Record<string, string> = {
  going: 'Going',
  return: 'Return',
  both: 'Both',
}

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  cancelled: 'Cancelled',
  pending: 'Pending',
  accepted: 'Accepted',
  rejected: 'Rejected',
}

function formatDateTime(ms: number | null): string {
  if (!ms) return ''
  return new Date(ms).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function Carpool() {
  const { data: site } = useSiteContent()
  const c = site ?? DEFAULT_SITE_CONTENT
  const { data: me } = useMe()
  const isMasterAdmin = Boolean(me?.user?.isMasterAdmin)
  const isAdmin = Boolean(me?.user?.isAdmin)

  // Block ordinary members when the page is unpublished
  const unpublished = c?.showCarpool === '0'
  if (unpublished && !isAdmin && !isMasterAdmin) {
    return <Navigate to="/schedule" replace />
  }

  // Member-facing interface (admin management is now in the Admin Panel)
  return <MemberCarpool />
}

function MemberCarpool() {
  const [activeTab, setActiveTab] = useState<'offer' | 'find' | 'request' | 'activities' | 'incoming' | 'automatch'>('find')

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <header className="border-b border-line bg-surface px-4 py-3 sm:px-6">
        <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-fg">
          Carpooling
        </h1>
        <p className="mt-1 text-[12px] text-muted">
          Arrange shared transportation for Adventur Next hikes
        </p>
      </header>

      {/* Tab navigation */}
      <div className="mt-6 flex gap-2 border-b border-line">
        <button
          type="button"
          onClick={() => setActiveTab('find')}
          className={`px-4 py-2 text-[13px] font-medium border-b-2 transition-colors ${
            activeTab === 'find'
              ? 'border-pine text-pine'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          Find a Ride
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('offer')}
          className={`px-4 py-2 text-[13px] font-medium border-b-2 transition-colors ${
            activeTab === 'offer'
              ? 'border-pine text-pine'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          Offer a Ride
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('request')}
          className={`px-4 py-2 text-[13px] font-medium border-b-2 transition-colors ${
            activeTab === 'request'
              ? 'border-pine text-pine'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          Request a Ride
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('activities')}
          className={`px-4 py-2 text-[13px] font-medium border-b-2 transition-colors ${
            activeTab === 'activities'
              ? 'border-pine text-pine'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          My Activities
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('incoming')}
          className={`px-4 py-2 text-[13px] font-medium border-b-2 transition-colors ${
            activeTab === 'incoming'
              ? 'border-pine text-pine'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          Incoming Requests
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('automatch')}
          className={`px-4 py-2 text-[13px] font-medium border-b-2 transition-colors ${
            activeTab === 'automatch'
              ? 'border-pine text-pine'
              : 'border-transparent text-muted hover:text-fg'
          }`}
        >
          Auto-Matching
        </button>
      </div>

      <div className="mt-6">
        {activeTab === 'find' && <FindRide />}
        {activeTab === 'offer' && <OfferRideForm />}
        {activeTab === 'request' && <RequestRideForm />}
        {activeTab === 'activities' && <MyActivities />}
        {activeTab === 'incoming' && <DriverInbox />}
        {activeTab === 'automatch' && <AutoMatch />}
      </div>

      {/* Guidelines */}
      <section className="mt-8 rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">
          Carpool Guidelines
        </h2>
        <ul className="space-y-2 text-[12px] text-muted">
          <li>Only registered Adventur NEXT members can offer or request rides.</li>
          <li>You must be a confirmed hiker for the relevant hike to participate.</li>
          <li>Pickup points should be public meeting areas — never shared home addresses.</li>
          <li>Any contribution to the driver is voluntary and agreed between participants.</li>
          <li>Outbound and return journeys are independent arrangements.</li>
          <li>Drivers must confirm available legal passenger capacity.</li>
          <li>Members can cancel their own requests; drivers can cancel offers.</li>
          <li>Report any safety concerns to the hike organizers.</li>
        </ul>
      </section>
    </div>
  )
}

function FindRide() {
  const queryClient = useQueryClient()
  const { data: tripsData } = useTrips({ scope: 'upcoming' } as any)
  const trips = (tripsData as any)?.items ?? []

  const [tripFilter, setTripFilter] = useState('')
  const [locationFilter, setLocationFilter] = useState('')
  const [requestingOffer, setRequestingOffer] = useState<any>(null)
  const [seats, setSeats] = useState(1)
  const [note, setNote] = useState('')
  const [fuelContribution, setFuelContribution] = useState(false)
  const [proposedAmount, setProposedAmount] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const params = new URLSearchParams()
  if (tripFilter) params.set('tripId', tripFilter)
  if (locationFilter) params.set('location', locationFilter)

  const { data: offersData, isLoading } = useQuery({
    queryKey: ['carpool', 'offers', tripFilter, locationFilter],
    queryFn: () => api<{ offers: any[] }>('/carpool/offers?' + params.toString()),
  })

  const offers = offersData?.offers ?? []

  const requestMutation = useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      api<{ ok: boolean; id: string }>('/carpool/requests', { method: 'POST', json: data }),
    onSuccess: () => {
      setSuccess('Your seat request has been submitted successfully.')
      setError('')
      setRequestingOffer(null)
      setSeats(1)
      setNote('')
      setFuelContribution(false)
      setProposedAmount('')
      queryClient.invalidateQueries({ queryKey: ['carpool', 'requests', 'mine'] })
      queryClient.invalidateQueries({ queryKey: ['carpool', 'offers'] })
      setTimeout(() => setSuccess(''), 4000)
    },
    onError: (err: Error) => {
      setError(err.message)
      setSuccess('')
    },
  })

  const handleRequest = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!requestingOffer) return
    const available = (requestingOffer.seats ?? 0) - (requestingOffer.reserved_seats ?? 0)
    if (seats < 1) { setError('At least one seat is required.'); return }
    if (seats > available) { setError('Only ' + available + ' seat(s) are available.'); return }

    requestMutation.mutate({
      tripId: requestingOffer.trip_id,
      offerId: requestingOffer.id,
      seats,
      direction: requestingOffer.direction ?? 'both',
      fuelContribution,
      proposedFuelAmount: fuelContribution && proposedAmount ? Number(proposedAmount) : undefined,
      note: note.trim() || undefined,
    })
  }

  return (
    <div className="space-y-6">
      <section className="rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[15px] font-semibold text-fg">Find a Ride</h2>
        <p className="mt-1 text-[12px] text-muted">
          Browse available ride offers from other hikers for upcoming hikes.
        </p>

        {error && (
          <div className="mt-3 rounded-control border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">
            {error}
          </div>
        )}
        {success && (
          <div className="mt-3 rounded-control border border-green-500/30 bg-green-500/10 px-3 py-2 text-[12px] text-green-400">
            {success}
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <select
            value={tripFilter}
            onChange={(e) => setTripFilter(e.target.value)}
            className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          >
            <option value="">All hikes</option>
            {trips.map((t: any) => (
              <option key={t.id} value={t.id}>
                {t.title} - {formatDateTime(t.meetAt)}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            placeholder="Filter by location..."
            className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          />
        </div>
      </section>

      <section className="rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">
          Available Offers
        </h2>

        {isLoading ? (
          <p className="text-[12px] text-muted">Loading offers...</p>
        ) : offers.length === 0 ? (
          <p className="text-[12px] text-muted">No available ride offers found. Try adjusting your filters.</p>
        ) : (
          <div className="space-y-3">
            {offers.map((offer: any) => {
              const available = (offer.seats ?? 0) - (offer.reserved_seats ?? 0)
              return (
                <div key={offer.id} className="rounded-control border border-line bg-surface-2/60 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <p className="text-[13px] font-medium text-fg">
                        {offer.title ?? 'Hike'} - {formatDateTime(offer.meet_at)}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        Driver: {offer.driver_name ?? 'Unknown'}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        From: {offer.start_location ?? 'N/A'}
                        {offer.pickup_location ? ' / Pickup: ' + offer.pickup_location : ''}
                        {offer.meeting_point ? ' / Meeting: ' + offer.meeting_point : ''}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        Available seats: {available} of {offer.seats}
                        {' / Direction: ' + (DIRECTION_LABELS[offer.direction] ?? offer.direction)}
                      </p>
                      {offer.fuel_contribution === 1 && (
                        <p className="mt-1 text-[11px] text-muted">
                          Fuel contribution offered
                          {offer.suggested_fuel_amount ? ' (suggested AED ' + offer.suggested_fuel_amount + ')' : ''}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRequestingOffer(offer)
                        setSeats(1)
                        setError('')
                      }}
                      disabled={available < 1}
                      className="shrink-0 rounded-control bg-pine px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                    >
                      Request a Seat
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>


      {requestingOffer && (
        <section className="rounded-card border bg-surface p-5 sm:p-6 space-y-4">
          <h2 className="text-[15px] font-semibold text-fg">Request a Seat</h2>
          <p className="text-[12px] text-muted">
            {requestingOffer.title} - Driver: {requestingOffer.driver_name ?? 'Unknown'}
          </p>
          <p className="text-[11px] text-muted">
            From: {requestingOffer.start_location}
            {requestingOffer.pickup_location ? ' / Pickup: ' + requestingOffer.pickup_location : ''}
            {requestingOffer.meeting_point ? ' / Meeting: ' + requestingOffer.meeting_point : ''}
          </p>
          <p className="text-[11px] text-muted">
            Available seats: {(requestingOffer.seats ?? 0) - (requestingOffer.reserved_seats ?? 0)}
            {' / Direction: ' + (DIRECTION_LABELS[requestingOffer.direction] ?? requestingOffer.direction)}
          </p>
          {requestingOffer.fuel_contribution === 1 && (
            <p className="text-[11px] text-muted">
              Fuel contribution offered
              {requestingOffer.suggested_fuel_amount ? ' (suggested AED ' + requestingOffer.suggested_fuel_amount + ')' : ''}
            </p>
          )}

          {error && (
            <div className="rounded-control border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">
              {error}
            </div>
          )}

          <form onSubmit={handleRequest} className="space-y-4">
            <div>
              <label className="block text-[12px] font-medium text-fg mb-1">Seats required</label>
              <input
                type="number"
                min={1}
                max={Math.max(1, (requestingOffer.seats ?? 1) - (requestingOffer.reserved_seats ?? 0))}
                value={seats}
                onChange={(e) => setSeats(Number(e.target.value))}
                className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
                required
              />
              <p className="mt-1 text-[11px] text-muted">
                {(requestingOffer.seats ?? 0) - (requestingOffer.reserved_seats ?? 0)} seat(s) available.
              </p>
            </div>

            <div>
              <label className="flex items-center gap-2 text-[12px] font-medium text-fg mb-1">
                <input
                  type="checkbox"
                  checked={fuelContribution}
                  onChange={(e) => setFuelContribution(e.target.checked)}
                  className="rounded"
                />
                Willing to contribute fuel
              </label>
              {fuelContribution && (
                <div className="mt-2">
                  <label className="block text-[11px] text-muted mb-1">
                    Proposed amount (AED) - voluntary, not mandatory
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={0.01}
                    value={proposedAmount}
                    onChange={(e) => setProposedAmount(e.target.value)}
                    placeholder="e.g. 20"
                    className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-[12px] font-medium text-fg mb-1">Note (optional)</label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Any additional details..."
                rows={3}
                className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={requestMutation.isPending}
                className="inline-flex h-9 items-center rounded-control bg-pine px-4 text-[13px] font-medium text-white disabled:opacity-50"
              >
                {requestMutation.isPending ? 'Submitting...' : 'Request Seat'}
              </button>
              <button
                type="button"
                onClick={() => setRequestingOffer(null)}
                className="inline-flex h-9 items-center rounded-control border border-line px-4 text-[13px] font-medium text-muted hover:text-fg"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  )
}


function OfferRideForm() {
  const queryClient = useQueryClient()
  const { data: tripsData } = useTrips({ scope: 'upcoming' } as any)
  const trips = (tripsData as any)?.items ?? []

  const [tripId, setTripId] = useState('')
  const [startLocation, setStartLocation] = useState('')
  const [pickupLocation, setPickupLocation] = useState('')
  const [meetingPoint, setMeetingPoint] = useState('')
  const [seats, setSeats] = useState(1)
  const [direction, setDirection] = useState('both')
  const [fuelContribution, setFuelContribution] = useState(false)
  const [suggestedAmount, setSuggestedAmount] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  const mutation = useMutation({
    mutationFn: (data: Record<string, unknown>) => api<{ ok: boolean; id: string }>('/carpool/offers', { method: 'POST', json: data }),
    onSuccess: () => {
      setSuccess(true)
      setError('')
      queryClient.invalidateQueries({ queryKey: ['carpool', 'offers', 'mine'] })
      // Reset form
      setTripId('')
      setStartLocation('')
      setPickupLocation('')
      setMeetingPoint('')
      setSeats(1)
      setDirection('both')
      setFuelContribution(false)
      setSuggestedAmount('')
      setNote('')
      setTimeout(() => setSuccess(false), 3000)
    },
    onError: (err: Error) => {
      setError(err.message)
      setSuccess(false)
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!tripId) { setError('Please select a hike.'); return }
    if (!startLocation.trim()) { setError('Starting location is required.'); return }
    if (seats < 1) { setError('At least one seat is required.'); return }

    mutation.mutate({
      tripId,
      startLocation: startLocation.trim(),
      pickupLocation: pickupLocation.trim() || undefined,
      meetingPoint: meetingPoint.trim() || undefined,
      seats,
      direction,
      fuelContribution,
      suggestedFuelAmount: fuelContribution && suggestedAmount ? Number(suggestedAmount) : undefined,
      note: note.trim() || undefined,
    })
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-card border bg-surface p-5 sm:p-6 space-y-4">
      <h2 className="text-[15px] font-semibold text-fg">Offer a Ride</h2>
      <p className="text-[12px] text-muted">
        Publish a ride offer for an upcoming hike you are participating in.
      </p>

      {error && (
        <div className="rounded-control border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-control border border-green-500/30 bg-green-500/10 px-3 py-2 text-[12px] text-green-400">
          Ride offer created successfully.
        </div>
      )}

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Hike</label>
        <select
          value={tripId}
          onChange={(e) => setTripId(e.target.value)}
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          required
        >
          <option value="">Select a hike</option>
          {trips.map((t: any) => (
            <option key={t.id} value={t.id}>
              {t.title} — {formatDateTime(t.meetAt)}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Starting location</label>
        <input
          type="text"
          value={startLocation}
          onChange={(e) => setStartLocation(e.target.value)}
          placeholder="e.g. Downtown Dubai"
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          required
        />
      </div>

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Pickup location (optional)</label>
        <input
          type="text"
          value={pickupLocation}
          onChange={(e) => setPickupLocation(e.target.value)}
          placeholder="e.g. Metro station, mall entrance"
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
        />
      </div>

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Destination / meeting point (optional)</label>
        <input
          type="text"
          value={meetingPoint}
          onChange={(e) => setMeetingPoint(e.target.value)}
          placeholder="Official hike meeting point"
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-[12px] font-medium text-fg mb-1">Available seats</label>
          <input
            type="number"
            min={1}
            max={8}
            value={seats}
            onChange={(e) => setSeats(Number(e.target.value))}
            className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
            required
          />
        </div>
        <div>
          <label className="block text-[12px] font-medium text-fg mb-1">Travel direction</label>
          <select
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          >
            <option value="going">Going</option>
            <option value="return">Return</option>
            <option value="both">Both</option>
          </select>
        </div>
      </div>

      <div>
        <label className="flex items-center gap-2 text-[12px] font-medium text-fg mb-1">
          <input
            type="checkbox"
            checked={fuelContribution}
            onChange={(e) => setFuelContribution(e.target.checked)}
            className="rounded"
          />
          Request fuel contribution
        </label>
        {fuelContribution && (
          <div className="mt-2">
            <label className="block text-[11px] text-muted mb-1">
              Suggested amount (AED) — voluntary, not mandatory
            </label>
            <input
              type="number"
              min={0}
              step={0.01}
              value={suggestedAmount}
              onChange={(e) => setSuggestedAmount(e.target.value)}
              placeholder="e.g. 20"
              className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
            />
          </div>
        )}
      </div>

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Note (optional)</label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Any additional details..."
          rows={3}
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
        />
      </div>

      <button
        type="submit"
        disabled={mutation.isPending}
        className="inline-flex h-9 items-center rounded-control bg-pine px-4 text-[13px] font-medium text-white disabled:opacity-50"
      >
        {mutation.isPending ? 'Creating...' : 'Offer Ride'}
      </button>
    </form>
  )
}

function RequestRideForm() {
  const queryClient = useQueryClient()
  const { data: tripsData } = useTrips({ scope: 'upcoming' } as any)
  const trips = (tripsData as any)?.items ?? []

  const [tripId, setTripId] = useState('')
  const [startLocation, setStartLocation] = useState('')
  const [pickupLocation, setPickupLocation] = useState('')
  const [meetingPoint, setMeetingPoint] = useState('')
  const [seats, setSeats] = useState(1)
  const [direction, setDirection] = useState('both')
  const [fuelContribution, setFuelContribution] = useState(false)
  const [proposedAmount, setProposedAmount] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  const mutation = useMutation({
    mutationFn: (data: Record<string, unknown>) => api<{ ok: boolean; id: string }>('/carpool/requests', { method: 'POST', json: data }),
    onSuccess: () => {
      setSuccess(true)
      setError('')
      queryClient.invalidateQueries({ queryKey: ['carpool', 'requests', 'mine'] })
      setTripId('')
      setStartLocation('')
      setPickupLocation('')
      setMeetingPoint('')
      setSeats(1)
      setDirection('both')
      setFuelContribution(false)
      setProposedAmount('')
      setNote('')
      setTimeout(() => setSuccess(false), 3000)
    },
    onError: (err: Error) => {
      setError('Your ride request was not submitted. ' + err.message)
      setSuccess(false)
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!tripId) { setError('Please select a hike.'); return }
    if (seats < 1) { setError('At least one seat is required.'); return }

    mutation.mutate({
      tripId,
      startLocation: startLocation.trim() || undefined,
      pickupLocation: pickupLocation.trim() || undefined,
      meetingPoint: meetingPoint.trim() || undefined,
      seats,
      direction,
      fuelContribution,
      proposedFuelAmount: fuelContribution && proposedAmount ? Number(proposedAmount) : undefined,
      note: note.trim() || undefined,
    })
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-card border bg-surface p-5 sm:p-6 space-y-4">
      <h2 className="text-[15px] font-semibold text-fg">Request a Ride</h2>
      <p className="text-[12px] text-muted">
        Request a ride for an upcoming hike.
      </p>

      {error && (
        <div className="rounded-control border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-control border border-green-500/30 bg-green-500/10 px-3 py-2 text-[12px] text-green-400">
          Your ride request has been submitted successfully.
        </div>
      )}

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Hike</label>
        <select
          value={tripId}
          onChange={(e) => setTripId(e.target.value)}
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          required
        >
          <option value="">Select a hike</option>
          {trips.map((t: any) => (
            <option key={t.id} value={t.id}>
              {t.title} — {formatDateTime(t.meetAt)}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Starting location (optional)</label>
        <input
          type="text"
          value={startLocation}
          onChange={(e) => setStartLocation(e.target.value)}
          placeholder="e.g. Deira"
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
        />
      </div>

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Preferred pickup location (optional)</label>
        <input
          type="text"
          value={pickupLocation}
          onChange={(e) => setPickupLocation(e.target.value)}
          placeholder="e.g. Metro station, mall entrance"
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
        />
      </div>

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Destination / meeting point (optional)</label>
        <input
          type="text"
          value={meetingPoint}
          onChange={(e) => setMeetingPoint(e.target.value)}
          placeholder="Official hike meeting point"
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-[12px] font-medium text-fg mb-1">Seats required</label>
          <input
            type="number"
            min={1}
            max={8}
            value={seats}
            onChange={(e) => setSeats(Number(e.target.value))}
            className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
            required
          />
        </div>
        <div>
          <label className="block text-[12px] font-medium text-fg mb-1">Travel direction</label>
          <select
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          >
            <option value="going">Going</option>
            <option value="return">Return</option>
            <option value="both">Both</option>
          </select>
        </div>
      </div>

      <div>
        <label className="flex items-center gap-2 text-[12px] font-medium text-fg mb-1">
          <input
            type="checkbox"
            checked={fuelContribution}
            onChange={(e) => setFuelContribution(e.target.checked)}
            className="rounded"
          />
          Willing to contribute fuel
        </label>
        {fuelContribution && (
          <div className="mt-2">
            <label className="block text-[11px] text-muted mb-1">
              Proposed amount (AED) — voluntary, not mandatory
            </label>
            <input
              type="number"
              min={0}
              step={0.01}
              value={proposedAmount}
              onChange={(e) => setProposedAmount(e.target.value)}
              placeholder="e.g. 20"
              className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
            />
          </div>
        )}
      </div>

      <div>
        <label className="block text-[12px] font-medium text-fg mb-1">Note (optional)</label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Any additional details..."
          rows={3}
          className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
        />
      </div>

      <button
        type="submit"
        disabled={mutation.isPending}
        className="inline-flex h-9 items-center rounded-control bg-pine px-4 text-[13px] font-medium text-white disabled:opacity-50"
      >
        {mutation.isPending ? 'Creating...' : 'Request Ride'}
      </button>
    </form>
  )
}

function MyActivities() {
  const queryClient = useQueryClient()

  const { data: offersData, isLoading: offersLoading } = useQuery({
    queryKey: ['carpool', 'offers', 'mine'],
    queryFn: () => api<{ offers: CarpoolOffer[] }>('/carpool/offers/mine'),
  })

  const { data: requestsData, isLoading: requestsLoading } = useQuery({
    queryKey: ['carpool', 'requests', 'mine'],
    queryFn: () => api<{ requests: CarpoolRequest[] }>('/carpool/requests/mine'),
  })

  const cancelOfferMutation = useMutation({
    mutationFn: (id: string) => api<{ ok: boolean }>(`/carpool/offers/${id}/cancel`, { method: 'PATCH', json: {} }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['carpool', 'offers', 'mine'] })
    },
  })

  const cancelRequestMutation = useMutation({
    mutationFn: (id: string) => api<{ ok: boolean }>(`/carpool/requests/${id}/cancel`, { method: 'PATCH', json: {} }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['carpool', 'requests', 'mine'] })
    },
  })

  const offers = offersData?.offers ?? []
  const requests = requestsData?.requests ?? []

  const activeOffers = offers.filter((o) => o.status === 'active')
  const cancelledOffers = offers.filter((o) => o.status === 'cancelled')
  const activeRequests = requests.filter((r) => r.status === 'pending')
  const cancelledRequests = requests.filter((r) => r.status === 'cancelled')
  const completedRequests = requests.filter((r) => r.status === 'accepted' || r.status === 'rejected')

  return (
    <div className="space-y-6">
      {/* Ride Offers */}
      <section className="rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[15px] font-semibold text-fg mb-4">My Ride Offers</h2>

        {offersLoading ? (
          <p className="text-[12px] text-muted">Loading...</p>
        ) : offers.length === 0 ? (
          <p className="text-[12px] text-muted">You have not offered any rides yet.</p>
        ) : (
          <div className="space-y-3">
            {offers.map((offer) => (
              <div key={offer.id} className="rounded-control border border-line bg-surface-2/60 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <p className="text-[13px] font-medium text-fg">
                      {offer.tripTitle ?? 'Hike'}
                      {offer.tripMeetAt ? ` — ${formatDateTime(offer.tripMeetAt)}` : ''}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      From: {offer.startLocation ?? 'N/A'}
                      {offer.pickupLocation ? ` · Pickup: ${offer.pickupLocation}` : ''}
                      {offer.meetingPoint ? ` · Meeting: ${offer.meetingPoint}` : ''}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      Seats: {offer.seats} total · Reserved: {offer.reservedSeats} · Available: {Math.max(0, offer.seats - offer.reservedSeats)} · Direction: {DIRECTION_LABELS[offer.direction] ?? offer.direction}
                      {offer.fuelContribution ? ` · Fuel contribution requested${offer.suggestedFuelAmount ? ` (suggested AED ${offer.suggestedFuelAmount})` : ''}` : ' · No fuel contribution requested'}
                    </p>
                    {offer.note && (
                      <p className="mt-1 text-[11px] text-muted italic">{offer.note}</p>
                    )}
                    <p className="mt-1 text-[11px] text-faint">
                      Status: {STATUS_LABELS[offer.status] ?? offer.status}
                      {offer.cancelledAt ? ` · Cancelled ${formatDateTime(offer.cancelledAt)}` : ''}
                    </p>
                  </div>
                  {offer.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => cancelOfferMutation.mutate(offer.id)}
                      disabled={cancelOfferMutation.isPending}
                      className="shrink-0 rounded-control border border-red-500/30 px-3 py-1.5 text-[11px] font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Ride Requests */}
      <section className="rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[15px] font-semibold text-fg mb-4">My Ride Requests</h2>

        {requestsLoading ? (
          <p className="text-[12px] text-muted">Loading...</p>
        ) : requests.length === 0 ? (
          <p className="text-[12px] text-muted">You have not requested any rides yet.</p>
        ) : (
          <div className="space-y-3">
            {requests.map((req) => (
              <div key={req.id} className="rounded-control border border-line bg-surface-2/60 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <p className="text-[13px] font-medium text-fg">
                      {req.tripTitle ?? 'Hike'}
                      {req.tripMeetAt ? ` — ${formatDateTime(req.tripMeetAt)}` : ''}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      {req.startLocation ? `From: ${req.startLocation}` : ''}
                      {req.pickup ? ` · Pickup: ${req.pickup}` : ''}
                      {req.meetingPoint ? ` · Meeting: ${req.meetingPoint}` : ''}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      Seats: {req.seats} · Direction: {DIRECTION_LABELS[req.direction] ?? req.direction}
                      {req.fuelContribution ? ` · Willing to contribute fuel${req.proposedFuelAmount ? ` (proposed AED ${req.proposedFuelAmount})` : ''}` : ' · No fuel contribution'}
                    </p>
                    {req.note && (
                      <p className="mt-1 text-[11px] text-muted italic">{req.note}</p>
                    )}
                    <p className="mt-1 text-[11px] text-faint">
                      Status: {STATUS_LABELS[req.status] ?? req.status}
                      {req.offerId ? ` · Offer: ${req.offerId}` : ''}
                    </p>
                  </div>
                  {req.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => cancelRequestMutation.mutate(req.id)}
                      disabled={cancelRequestMutation.isPending}
                      className="shrink-0 rounded-control border border-red-500/30 px-3 py-1.5 text-[11px] font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Summary */}
      <section className="rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">
          Summary
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-control border border-line bg-surface-2/60 p-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Active Offers</p>
            <p className="text-[14px] font-bold">{activeOffers.length}</p>
          </div>
          <div className="rounded-control border border-line bg-surface-2/60 p-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Pending Requests</p>
            <p className="text-[14px] font-bold">{activeRequests.length}</p>
          </div>
          <div className="rounded-control border border-line bg-surface-2/60 p-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Cancelled</p>
            <p className="text-[14px] font-bold">{cancelledOffers.length + cancelledRequests.length}</p>
          </div>
          <div className="rounded-control border border-line bg-surface-2/60 p-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Completed</p>
            <p className="text-[14px] font-bold">{completedRequests.length}</p>
          </div>
        </div>
      </section>
    </div>
  )
}

function AutoMatch() {
  const queryClient = useQueryClient()
  const { data: me } = useMe()
  const mySub = me?.user?.sub

  const { data: offersData, isLoading: offersLoading } = useQuery({
    queryKey: ['carpool', 'offers'],
    queryFn: () => api<{ offers: any[] }>('/carpool/offers'),
  })
  const { data: myRequestsData, isLoading: requestsLoading } = useQuery({
    queryKey: ['carpool', 'requests', 'mine'],
    queryFn: () => api<{ requests: CarpoolRequest[] }>('/carpool/requests/mine'),
  })
  const { data: incomingData, isLoading: incomingLoading } = useQuery({
    queryKey: ['carpool', 'requests', 'incoming'],
    queryFn: () => api<{ requests: any[] }>('/carpool/requests/incoming'),
  })
  const { data: tripsData } = useTrips({ scope: 'upcoming' } as any)
  const upcomingTrips = ((tripsData as any)?.items ?? []).filter((t: any) => t.meetAt > Date.now() && t.myAttendance)

  const offers = offersData?.offers ?? []
  const myRequests = myRequestsData?.requests ?? []
  const incomingRequests = incomingData?.requests ?? []

  // Proactive suggestions: active offers for hikes the member is confirmed to attend
  const proactiveMatches: { trip: any; offers: any[] }[] = []
  for (const trip of upcomingTrips) {
    const tripOffers = offers.filter((o: any) => (o.trip_id ?? o.tripId) === trip.id && (o.seats ?? 0) - (o.reserved_seats ?? o.reservedSeats ?? 0) > 0)
    if (tripOffers.length > 0) {
      proactiveMatches.push({ trip, offers: tripOffers })
    }
  }

  const [requestingOffer, setRequestingOffer] = useState<any>(null)
  const [seats, setSeats] = useState(1)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const requestMutation = useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      api<{ ok: boolean; id: string }>('/carpool/requests', { method: 'POST', json: data }),
    onSuccess: () => {
      setSuccess('Your seat request has been submitted successfully.')
      setError('')
      setRequestingOffer(null)
      setSeats(1)
      setNote('')
      queryClient.invalidateQueries({ queryKey: ['carpool', 'requests', 'mine'] })
      queryClient.invalidateQueries({ queryKey: ['carpool', 'offers'] })
      setTimeout(() => setSuccess(''), 4000)
    },
    onError: (err: Error) => {
      setError(err.message)
      setSuccess('')
    },
  })

  const acceptMutation = useMutation({
    mutationFn: ({ id, offerId }: { id: string; offerId: string }) =>
      api<{ ok: boolean }>(`/carpool/requests/${id}/accept`, { method: 'PATCH', json: { offerId } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['carpool', 'requests', 'incoming'] })
      queryClient.invalidateQueries({ queryKey: ['carpool', 'offers', 'mine'] })
    },
  })

  const declineMutation = useMutation({
    mutationFn: (id: string) => api<{ ok: boolean }>(`/carpool/requests/${id}/decline`, { method: 'PATCH', json: {} }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['carpool', 'requests', 'incoming'] })
    },
  })

  // Matching helpers
  function matchesOfferAndRequest(offer: any, req: any): boolean {
    if (offer.trip_id !== req.trip_id && offer.tripId !== req.tripId) return false
    const tripIdOffer = offer.trip_id ?? offer.tripId
    const tripIdReq = req.trip_id ?? req.tripId
    if (tripIdOffer !== tripIdReq) return false
    if (offer.driver_sub === req.passenger_sub || offer.driverSub === req.passengerSub) return false
    if (offer.driver_sub === mySub || offer.driverSub === mySub) {
      // This is the user's own offer - skip for rider matching
    }
    const offerDir = offer.direction ?? 'both'
    const reqDir = req.direction ?? 'both'
    if (!directionsCompatible(offerDir, reqDir)) return false
    const available = (offer.seats ?? 0) - (offer.reserved_seats ?? offer.reservedSeats ?? 0)
    const reqSeats = req.seats ?? 1
    if (available < reqSeats) return false
    if (!locationsCompatible(offer, req)) return false
    return true
  }

  // Rider matches: user's pending requests matched with available offers
  const riderMatches: { request: any; offers: any[] }[] = []
  for (const req of myRequests) {
    if (req.status !== 'pending') continue
    const matchingOffers = offers.filter((offer: any) => matchesOfferAndRequest(offer, req))
    if (matchingOffers.length > 0) {
      riderMatches.push({ request: req, offers: matchingOffers })
    }
  }

  // Driver matches: incoming requests matched with user's active offers
  const driverMatches: { request: any; offer: any }[] = []
  for (const req of incomingRequests) {
    if (req.status !== 'pending') continue
    // If not in offers list (because offers excludes user's own), check incoming request's offer data
    const available = req.offerSeats - req.offerReserved
    if (available >= req.seats) {
      driverMatches.push({ request: req, offer: null })
    }
  }

  const isLoading = offersLoading || requestsLoading || incomingLoading

  if (isLoading) return <p className="text-[12px] text-muted">Loading matches...</p>

  const hasRiderMatches = riderMatches.length > 0
  const hasDriverMatches = incomingRequests.length > 0
  const hasProactiveMatches = proactiveMatches.length > 0

  if (!hasRiderMatches && !hasDriverMatches && !hasProactiveMatches) {
    return (
      <section className="rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[15px] font-semibold text-fg">Auto-Matching</h2>
        <p className="mt-1 text-[12px] text-muted">
          Suggested driver and rider combinations based on your trips, locations, and preferences.
        </p>
        <div className="mt-6 rounded-control border border-dashed border-line bg-surface-2/40 p-6 text-center">
          <p className="text-[13px] text-muted">No suitable matches found at this time.</p>
          <p className="mt-1 text-[11px] text-faint">
            Matches appear when there are compatible ride offers and requests for the same hike. Browse existing rides in Find a Ride or offer a seat in Offer a Ride.
          </p>
        </div>
      </section>
    )
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-control border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-control border border-green-500/30 bg-green-500/10 px-3 py-2 text-[12px] text-green-400">
          {success}
        </div>
      )}

      {/* Proactive suggestions */}
      {hasProactiveMatches && (
        <section className="rounded-card border bg-surface p-5 sm:p-6">
          <h2 className="text-[15px] font-semibold text-fg">Available Rides for Your Upcoming Hikes</h2>
          <p className="mt-1 text-[12px] text-muted">
            Ride offers available for hikes you are confirmed to attend.
          </p>
          <div className="mt-4 space-y-4">
            {proactiveMatches.map(({ trip, offers: matchOffers }) => (
              <div key={trip.id} className="rounded-control border border-line bg-surface-2/60 p-4">
                <p className="text-[13px] font-medium text-fg">
                  {trip.title ?? 'Hike'} — {formatDateTime(trip.meetAt)}
                </p>
                <div className="mt-3 space-y-2">
                  {matchOffers.map((offer: any) => {
                    const available = (offer.seats ?? 0) - (offer.reserved_seats ?? offer.reservedSeats ?? 0)
                    return (
                      <div key={offer.id} className="rounded-control border border-line bg-surface p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1">
                            <p className="text-[12px] font-medium text-fg">
                              Driver: {offer.driver_name ?? offer.driverName ?? 'Unknown'}
                            </p>
                            <p className="mt-1 text-[11px] text-muted">
                              From: {offer.start_location ?? offer.startLocation ?? 'N/A'}
                              {offer.pickup_location || offer.pickupLocation ? ' / Pickup: ' + (offer.pickup_location ?? offer.pickupLocation) : ''}
                              {offer.meeting_point || offer.meetingPoint ? ' / Meeting: ' + (offer.meeting_point ?? offer.meetingPoint) : ''}
                            </p>
                            <p className="mt-1 text-[11px] text-muted">
                              Available: {available} of {offer.seats} seats
                              {' / Direction: ' + (DIRECTION_LABELS[offer.direction] ?? offer.direction)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setRequestingOffer(offer)
                              setSeats(1)
                              setError('')
                            }}
                            disabled={available < 1}
                            className="shrink-0 rounded-control bg-pine px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                          >
                            Request a Seat
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Rider matches */}
      {hasRiderMatches && (
        <section className="rounded-card border bg-surface p-5 sm:p-6">
          <h2 className="text-[15px] font-semibold text-fg">Suggested Rides for Your Requests</h2>
          <p className="mt-1 text-[12px] text-muted">
            Available ride offers that match your pending requests.
          </p>
          <div className="mt-4 space-y-4">
            {riderMatches.map(({ request, offers: matchOffers }) => (
              <div key={request.id} className="rounded-control border border-line bg-surface-2/60 p-4">
                <p className="text-[13px] font-medium text-fg">
                  {request.tripTitle ?? 'Hike'} — {formatDateTime(request.tripMeetAt)}
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  Your request: {request.seats} seat(s) · {DIRECTION_LABELS[request.direction] ?? request.direction}
                  {request.pickup ? ` · Pickup: ${request.pickup}` : ''}
                </p>
                <div className="mt-3 space-y-2">
                  {matchOffers.map((offer: any) => {
                    const available = (offer.seats ?? 0) - (offer.reserved_seats ?? offer.reservedSeats ?? 0)
                    return (
                      <div key={offer.id} className="rounded-control border border-line bg-surface p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1">
                            <p className="text-[12px] font-medium text-fg">
                              Driver: {offer.driver_name ?? offer.driverName ?? 'Unknown'}
                            </p>
                            <p className="mt-1 text-[11px] text-muted">
                              From: {offer.start_location ?? offer.startLocation ?? 'N/A'}
                              {offer.pickup_location || offer.pickupLocation ? ' / Pickup: ' + (offer.pickup_location ?? offer.pickupLocation) : ''}
                              {offer.meeting_point || offer.meetingPoint ? ' / Meeting: ' + (offer.meeting_point ?? offer.meetingPoint) : ''}
                            </p>
                            <p className="mt-1 text-[11px] text-muted">
                              Available: {available} of {offer.seats} seats
                              {' / Direction: ' + (DIRECTION_LABELS[offer.direction] ?? offer.direction)}
                            </p>
                            {offer.fuel_contribution === 1 || offer.fuelContribution === true ? (
                              <p className="mt-1 text-[11px] text-muted">
                                Fuel contribution offered
                                {offer.suggested_fuel_amount || offer.suggestedFuelAmount ? ' (suggested AED ' + (offer.suggested_fuel_amount ?? offer.suggestedFuelAmount) + ')' : ''}
                              </p>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setRequestingOffer(offer)
                              setSeats(request.seats)
                              setError('')
                            }}
                            disabled={available < request.seats}
                            className="shrink-0 rounded-control bg-pine px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                          >
                            Request Seat
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Driver matches (incoming requests) */}
      {hasDriverMatches && (
        <section className="rounded-card border bg-surface p-5 sm:p-6">
          <h2 className="text-[15px] font-semibold text-fg">Suggested Riders for Your Offers</h2>
          <p className="mt-1 text-[12px] text-muted">
            Pending ride requests that match your active offers.
          </p>
          <div className="mt-4 space-y-3">
            {incomingRequests.map((r: any) => (
              <div key={r.id} className="rounded-control border border-line bg-surface-2/60 p-4">
                <p className="text-[13px] font-medium text-fg">
                  {r.passengerName ?? 'Member'} · {r.seats} seat(s) · {r.tripTitle ?? 'Hike'}
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  {r.startLocation ? `From: ${r.startLocation}` : ''}
                  {r.pickup ? ` · Pickup: ${r.pickup}` : ''}
                  {r.meetingPoint ? ` · Meeting: ${r.meetingPoint}` : ''}
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  Direction: {DIRECTION_LABELS[r.direction] ?? r.direction}
                  {r.fuelContribution ? ` · Willing to contribute fuel${r.proposedFuelAmount ? ` (AED ${r.proposedFuelAmount})` : ''}` : ' · No fuel contribution'}
                </p>
                {r.note && <p className="mt-1 text-[11px] text-muted italic">{r.note}</p>}
                <p className="mt-1 text-[11px] text-faint">
                  Available seats on your offer: {Math.max(0, r.offerSeats - r.offerReserved)}
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => acceptMutation.mutate({ id: r.id, offerId: r.offerId })}
                    disabled={acceptMutation.isPending || r.offerSeats - r.offerReserved < r.seats}
                    className="rounded-control bg-pine px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => declineMutation.mutate(r.id)}
                    disabled={declineMutation.isPending}
                    className="rounded-control border border-red-500/30 px-3 py-1.5 text-[11px] font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                  >
                    Decline
                  </button>
                </div>
                {acceptMutation.isError && <p className="mt-2 text-[11px] text-red-400">{acceptMutation.error?.message}</p>}
                {declineMutation.isError && <p className="mt-2 text-[11px] text-red-400">{declineMutation.error?.message}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Request seat dialog */}
      {requestingOffer && (
        <section className="rounded-card border bg-surface p-5 sm:p-6 space-y-4">
          <h2 className="text-[15px] font-semibold text-fg">Request a Seat</h2>
          <p className="text-[12px] text-muted">
            {requestingOffer.title ?? requestingOffer.tripTitle} - Driver: {requestingOffer.driver_name ?? requestingOffer.driverName ?? 'Unknown'}
          </p>
          <p className="text-[11px] text-muted">
            From: {requestingOffer.start_location ?? requestingOffer.startLocation}
            {requestingOffer.pickup_location || requestingOffer.pickupLocation ? ' / Pickup: ' + (requestingOffer.pickup_location ?? requestingOffer.pickupLocation) : ''}
            {requestingOffer.meeting_point || requestingOffer.meetingPoint ? ' / Meeting: ' + (requestingOffer.meeting_point ?? requestingOffer.meetingPoint) : ''}
          </p>
          <p className="text-[11px] text-muted">
            Available seats: {(requestingOffer.seats ?? 0) - (requestingOffer.reserved_seats ?? requestingOffer.reservedSeats ?? 0)}
            {' / Direction: ' + (DIRECTION_LABELS[requestingOffer.direction] ?? requestingOffer.direction)}
          </p>
          {requestingOffer.fuel_contribution === 1 || requestingOffer.fuelContribution === true ? (
            <p className="text-[11px] text-muted">
              Fuel contribution offered
              {requestingOffer.suggested_fuel_amount || requestingOffer.suggestedFuelAmount ? ' (suggested AED ' + (requestingOffer.suggested_fuel_amount ?? requestingOffer.suggestedFuelAmount) + ')' : ''}
            </p>
          ) : null}

          {error && (
            <div className="rounded-control border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">
              {error}
            </div>
          )}

          <form onSubmit={(e) => {
            e.preventDefault()
            setError('')
            const available = (requestingOffer.seats ?? 0) - (requestingOffer.reserved_seats ?? requestingOffer.reservedSeats ?? 0)
            if (seats < 1) { setError('At least one seat is required.'); return }
            if (seats > available) { setError('Only ' + available + ' seat(s) are available.'); return }
            requestMutation.mutate({
              tripId: requestingOffer.trip_id ?? requestingOffer.tripId,
              offerId: requestingOffer.id,
              seats,
              direction: requestingOffer.direction ?? 'both',
              note: note.trim() || undefined,
            })
          }} className="space-y-4">
            <div>
              <label className="block text-[12px] font-medium text-fg mb-1">Seats required</label>
              <input
                type="number"
                min={1}
                max={Math.max(1, (requestingOffer.seats ?? 1) - (requestingOffer.reserved_seats ?? requestingOffer.reservedSeats ?? 0))}
                value={seats}
                onChange={(e) => setSeats(Number(e.target.value))}
                className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
                required
              />
              <p className="mt-1 text-[11px] text-muted">
                {(requestingOffer.seats ?? 0) - (requestingOffer.reserved_seats ?? requestingOffer.reservedSeats ?? 0)} seat(s) available.
              </p>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-fg mb-1">Note (optional)</label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Any additional details..."
                rows={3}
                className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={requestMutation.isPending}
                className="inline-flex h-9 items-center rounded-control bg-pine px-4 text-[13px] font-medium text-white disabled:opacity-50"
              >
                {requestMutation.isPending ? 'Submitting...' : 'Request Seat'}
              </button>
              <button
                type="button"
                onClick={() => setRequestingOffer(null)}
                className="inline-flex h-9 items-center rounded-control border border-line px-4 text-[13px] font-medium text-muted hover:text-fg"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  )
}

function DriverInbox() {
  const queryClient = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: ['carpool', 'requests', 'incoming'],
    queryFn: () => api<{ requests: any[] }>('/carpool/requests/incoming'),
  })

  const acceptMutation = useMutation({
    mutationFn: ({ id, offerId }: { id: string; offerId: string }) =>
      api<{ ok: boolean }>(`/carpool/requests/${id}/accept`, { method: 'PATCH', json: { offerId } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['carpool', 'requests', 'incoming'] })
      queryClient.invalidateQueries({ queryKey: ['carpool', 'offers', 'mine'] })
    },
  })

  const declineMutation = useMutation({
    mutationFn: (id: string) => api<{ ok: boolean }>(`/carpool/requests/${id}/decline`, { method: 'PATCH', json: {} }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['carpool', 'requests', 'incoming'] })
    },
  })

  const requests = data?.requests ?? []

  if (isLoading) return <p className="text-[12px] text-muted">Loading...</p>
  if (requests.length === 0) return <p className="text-[12px] text-muted">No incoming requests.</p>

  return (
    <div className="space-y-3">
      {requests.map((r: any) => (
        <div key={r.id} className="rounded-control border border-line bg-surface-2/60 p-4">
          <p className="text-[13px] font-medium text-fg">
            {r.passengerName ?? 'Member'} · {r.seats} seat(s) · {r.tripTitle ?? 'Hike'}
          </p>
          <p className="mt-1 text-[11px] text-muted">
            {r.startLocation ? `From: ${r.startLocation}` : ''}
            {r.pickup ? ` · Pickup: ${r.pickup}` : ''}
            {r.meetingPoint ? ` · Meeting: ${r.meetingPoint}` : ''}
          </p>
          <p className="mt-1 text-[11px] text-muted">
            Direction: {DIRECTION_LABELS[r.direction] ?? r.direction}
            {r.fuelContribution ? ` · Willing to contribute fuel${r.proposedFuelAmount ? ` (AED ${r.proposedFuelAmount})` : ''}` : ' · No fuel contribution'}
          </p>
          {r.note && <p className="mt-1 text-[11px] text-muted italic">{r.note}</p>}
          <p className="mt-1 text-[11px] text-faint">
            Available seats on your offer: {Math.max(0, r.offerSeats - r.offerReserved)}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => acceptMutation.mutate({ id: r.id, offerId: r.offerId })}
              disabled={acceptMutation.isPending || r.offerSeats - r.offerReserved < r.seats}
              className="rounded-control bg-pine px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={() => declineMutation.mutate(r.id)}
              disabled={declineMutation.isPending}
              className="rounded-control border border-red-500/30 px-3 py-1.5 text-[11px] font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
            >
              Decline
            </button>
          </div>
          {acceptMutation.isError && <p className="mt-2 text-[11px] text-red-400">{acceptMutation.error?.message}</p>}
          {declineMutation.isError && <p className="mt-2 text-[11px] text-red-400">{declineMutation.error?.message}</p>}
        </div>
      ))}
    </div>
  )
}
