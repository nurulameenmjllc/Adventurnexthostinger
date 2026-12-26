import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'

import { api } from '../lib/api'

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

export function AdminCarpoolPanel() {
  const [activeView, setActiveView] = useState<'offers' | 'requests'>('offers')
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [tripFilter, setTripFilter] = useState('')

  const { data: offersData, isLoading: offersLoading } = useQuery({
    queryKey: ['carpool', 'admin', 'offers', statusFilter, tripFilter],
    queryFn: () => {
      const params = new URLSearchParams()
      if (statusFilter) params.set('status', statusFilter)
      if (tripFilter) params.set('tripId', tripFilter)
      return api<{ offers: any[] }>(`/carpool/admin/offers?${params.toString()}`)
    },
  })

  const { data: requestsData, isLoading: requestsLoading } = useQuery({
    queryKey: ['carpool', 'admin', 'requests', statusFilter, tripFilter],
    queryFn: () => {
      const params = new URLSearchParams()
      if (statusFilter) params.set('status', statusFilter)
      if (tripFilter) params.set('tripId', tripFilter)
      return api<{ requests: any[] }>(`/carpool/admin/requests?${params.toString()}`)
    },
  })

  const offers = offersData?.offers ?? []
  const requests = requestsData?.requests ?? []

  const filteredOffers = offers.filter((o: any) => {
    if (!searchQuery) return true
    const q = searchQuery.toLowerCase()
    return (
      (o.title ?? '').toLowerCase().includes(q) ||
      (o.driver_name ?? '').toLowerCase().includes(q) ||
      (o.driver_email ?? '').toLowerCase().includes(q) ||
      (o.start_location ?? '').toLowerCase().includes(q)
    )
  })

  const filteredRequests = requests.filter((r: any) => {
    if (!searchQuery) return true
    const q = searchQuery.toLowerCase()
    return (
      (r.title ?? '').toLowerCase().includes(q) ||
      (r.passenger_name ?? '').toLowerCase().includes(q) ||
      (r.passenger_email ?? '').toLowerCase().includes(q) ||
      (r.driver_sub ?? '').toLowerCase().includes(q) ||
      (r.start_location ?? '').toLowerCase().includes(q) ||
      (r.meeting_point ?? '').toLowerCase().includes(q)
    )
  })

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <header className="border-b border-line bg-surface px-4 py-3 sm:px-6">
        <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-fg">
          Carpooling Management
        </h1>
        <p className="mt-1 text-[12px] text-muted">
          Hike-wise management, complaints, history and search/filters
        </p>
      </header>

      <div className="mt-6 flex gap-2 border-b border-line">
        <button
          type="button"
          onClick={() => setActiveView('offers')}
          className={activeView === 'offers' ? 'px-4 py-2 text-[13px] font-medium border-b-2 border-pine text-pine' : 'px-4 py-2 text-[13px] font-medium border-b-2 border-transparent text-muted hover:text-fg'}
        >
          Ride Offers
        </button>
        <button
          type="button"
          onClick={() => setActiveView('requests')}
          className={activeView === 'requests' ? 'px-4 py-2 text-[13px] font-medium border-b-2 border-pine text-pine' : 'px-4 py-2 text-[13px] font-medium border-b-2 border-transparent text-muted hover:text-fg'}
        >
          Ride Requests
        </button>
      </div>

      <section className="mt-6 rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">
          Search &amp; Filters
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by hike, driver, passenger..."
            className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="cancelled">Cancelled</option>
            <option value="pending">Pending</option>
            <option value="accepted">Accepted</option>
            <option value="rejected">Rejected</option>
          </select>
          <input
            type="text"
            value={tripFilter}
            onChange={(e) => setTripFilter(e.target.value)}
            placeholder="Filter by hike ID"
            className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg"
          />
        </div>
      </section>

      <section className="mt-6 rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">
          Hike-Wise Management
        </h2>

        {activeView === 'offers' ? (
          offersLoading ? (
            <p className="text-[12px] text-muted">Loading ride offers...</p>
          ) : filteredOffers.length === 0 ? (
            <p className="text-[12px] text-muted">No ride offers found matching your criteria.</p>
          ) : (
            <div className="space-y-3">
              {filteredOffers.map((offer: any) => (
                <div key={offer.id} className="rounded-control border border-line bg-surface-2/60 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <p className="text-[13px] font-medium text-fg">
                        {offer.title ?? 'Hike'} - {offer.driver_name ?? 'Unknown Driver'}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        {'From: ' + (offer.start_location ?? 'N/A')}
                        {offer.pickup_location ? ' / Pickup: ' + offer.pickup_location : ''}
                        {offer.meeting_point ? ' / Meeting: ' + offer.meeting_point : ''}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        {'Seats: ' + offer.seats + ' total / Reserved: ' + (offer.reserved_seats ?? 0) + ' / Available: ' + Math.max(0, offer.seats - (offer.reserved_seats ?? 0)) + ' / Direction: ' + (DIRECTION_LABELS[offer.direction] ?? offer.direction)}
                      </p>
                      <p className="mt-1 text-[11px] text-faint">
                        {'Status: ' + (STATUS_LABELS[offer.status] ?? offer.status)}
                        {offer.driver_email ? ' / ' + offer.driver_email : ''}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          requestsLoading ? (
            <p className="text-[12px] text-muted">Loading ride requests...</p>
          ) : filteredRequests.length === 0 ? (
            <p className="text-[12px] text-muted">No ride requests found matching your criteria.</p>
          ) : (
            <div className="space-y-3">
              {filteredRequests.map((req: any) => (
                <div key={req.id} className="rounded-control border border-line bg-surface-2/60 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <p className="text-[13px] font-medium text-fg">
                        {req.title ?? 'Hike'} - {req.passenger_name ?? 'Unknown Passenger'}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        {req.start_location ? 'From: ' + req.start_location : ''}
                        {req.pickup ? ' / Pickup: ' + req.pickup : ''}
                        {req.meeting_point ? ' / Meeting: ' + req.meeting_point : ''}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        {'Seats: ' + req.seats + ' / Direction: ' + (DIRECTION_LABELS[req.direction] ?? req.direction)}
                        {req.fuel_contribution ? ' / Willing to contribute fuel' : ' / No fuel contribution'}
                      </p>
                      <p className="mt-1 text-[11px] text-faint">
                        {'Status: ' + (STATUS_LABELS[req.status] ?? req.status)}
                        {req.passenger_email ? ' / ' + req.passenger_email : ''}
                        {req.offer_id ? ' / Offer: ' + req.offer_id : ''}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </section>

      <section className="mt-6 rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">
          Complaints &amp; Reports
        </h2>
        <p className="text-[12px] text-muted mb-4">
          Private complaints are visible only to admins/master admins and the complainant
        </p>
        <p className="text-[11px] text-muted">
          No complaints system is currently implemented for Carpooling. This feature has not yet been built.
        </p>
      </section>

      <section className="mt-6 rounded-card border bg-surface p-5 sm:p-6">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">
          Summary
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-control border border-line bg-surface-2/60 p-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Total Offers</p>
            <p className="text-[14px] font-bold">{offers.length}</p>
          </div>
          <div className="rounded-control border border-line bg-surface-2/60 p-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Total Requests</p>
            <p className="text-[14px] font-bold">{requests.length}</p>
          </div>
          <div className="rounded-control border border-line bg-surface-2/60 p-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Active Offers</p>
            <p className="text-[14px] font-bold">{offers.filter((o: any) => o.status === 'active').length}</p>
          </div>
          <div className="rounded-control border border-line bg-surface-2/60 p-3 text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Pending Requests</p>
            <p className="text-[14px] font-bold">{requests.filter((r: any) => r.status === 'pending').length}</p>
          </div>
        </div>
      </section>
    </div>
  )
}
