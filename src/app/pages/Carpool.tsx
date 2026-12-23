import { ArrowRight, CalendarDays, Mail, MapPin } from 'lucide-react'

import { useCarpoolUtilization } from '../lib/api'
import { useSiteContent } from '../lib/api'
import { DEFAULT_SITE_CONTENT } from '../../shared/site-content'

export function Carpool() {
  const { data: site } = useSiteContent()
  const util = useCarpoolUtilization()
  const c = site ?? DEFAULT_SITE_CONTENT

  if (util.isLoading || util.isError) {
    return (
      <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
        <p className="text-[12.5px] text-muted">Loading carpool data...</p>
      </div>
    )
  }

  if (!util.data) {
    return (
      <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
        <p className="text-[12.5px] text-muted">No carpool data available.</p>
      </div>
    )
  }

  const hikes = util.data.hikes ?? []
  const uncovered = util.data.uncoveredHikes ?? []
  const totals = util.data.totals ?? {}

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <header className="border-b border-line bg-surface px-4 py-3 sm:px-6">
        <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-fg">Carpool</h1>
        <p className="mt-1 text-[12px] text-muted">Arrange shared transportation for Adventur Next hikes</p>
      </header>

      <section className="mt-6 grid gap-4 sm:grid-cols-2">
        {/* Find a Ride section */}
        <div className="rounded-card border bg-surface p-5 sm:p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">Find a Ride</h2>
          <p className="text-[12px] text-muted mb-4">
            Browse upcoming hikes where you can join an offered ride.
          </p>
          {hikes.length === 0 ? (
            <p className="text-[12px] text-muted">No hikes with ride offers found.</p>
          ) : (
            <ul className="space-y-2">
              {hikes.map((hike) => (
                <li key={hike.tripId} className="group hover:text-fg transition-colors">
                  <div className="flex items-start gap-3">
                    <MapPin className="size-4 shrink-0 text-faint mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <h3 className="font-medium truncate">{hike.tripTitle}</h3>
                      <p className="text-[11px] text-muted">
                        {new Date(hike.meetAt).toLocaleDateString('en-GB', {
                          weekday: 'short',
                          month: 'short',
                          day: 'numeric',
                        })}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Offer a Ride section */}
        <div className="rounded-card border bg-surface p-5 sm:p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">Offer a Ride</h2>
          <p className="text-[12px] text-muted mb-4">
            Publish a ride offer for an upcoming hike you're participating in.
          </p>
          {c?.contactEmail ? (
            <a
              href={`mailto:${c.contactEmail}`}
              className="inline-flex items-center gap-2 text-[12px] text-accent hover:text-fg"
            >
              <Mail className="size-3.5" /> Contact organizer
            </a>
          ) : null}
          <p className="mt-2 text-[11px] text-muted">
            Select a hike below to offer seats.
          </p>
        </div>

        {/* My Carpool Activities section */}
        <div className="rounded-card border bg-surface p-5 sm:p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">My Carpool Activities</h2>
          <p className="text-[12px] text-muted mb-4">
            View and manage your ride offers and requests.
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-card border border-line bg-surface-2/60 p-3 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Rides I Offer</p>
              <p className="text-[14px] font-bold">{totals.seatsOffered ?? 0}</p>
            </div>
            <div className="rounded-card border border-line bg-surface-2/60 p-3 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Requests Sent</p>
              <p className="text-[14px] font-bold">{totals.seatsOffered && totals.seatsConfirmed ? totals.seatsOffered - totals.seatsConfirmed : 0}</p>
            </div>
            <div className="rounded-card border border-line bg-surface-2/60 p-3 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Confirmed Rides</p>
              <p className="text-[14px] font-bold">{totals.seatsConfirmed ?? 0}</p>
            </div>
            <div className="rounded-card border border-line bg-surface-2/60 p-3 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Pending</p>
              <p className="text-[14px] font-bold">{totals.seatsNeeded ?? 0}</p>
            </div>
          </div>
        </div>

        {/* Guidelines section */}
        <div className="rounded-card border bg-surface p-5 sm:p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">Carpool Guidelines</h2>
          <ul className="space-y-3 text-[12px] text-muted">
            <li>Only registered Adventur NEXT members can offer or request rides.</li>
            <li>You must be a confirmed hiker for the relevant hike to participate.</li>
            <li>Pickup points should be public meeting areas — never shared home addresses.</li>
            <li>Any contribution to the driver is voluntary and agreed between participants.</li>
            <li>Outbound and return journeys are independent arrangements.</li>
            <li>Drivers must confirm available legal passenger capacity.</li>
            <li>Members can cancel their own requests; drivers can cancel offers.</li>
            <li>Report any safety concerns to the hike organizers.</li>
          </ul>
        </div>
      </section>

      {/* Footer with hike-specific carpool */}
      <section className="mt-8">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted mb-3">
          Carpool for Your Hikes
        </h2>
        <p className="text-[12px] text-muted mb-4">
          Select a hike below to arrange shared transportation.
        </p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {uncovered.map((hike) => (
            <div
              key={hike.tripId}
              className="rounded-card border border-line bg-surface-2/60 p-3 text-center cursor-pointer hover:bg-surface transition-colors"
            >
              <div className="h-12 w-12 mx-auto rounded-full bg-pine/10 flex items-center justify-center mb-2">
                <CalendarDays className="size-5" />
              </div>
              <h3 className="text-[11px] font-medium line-clamp-1">{hike.tripTitle}</h3>
              <p className="text-[10px] text-muted sm:text-[12px]">
                {hike.tripId}
              </p>
              <a
                href={`/hikes/${hike.tripId}`}
                className="mt-2 inline-flex items-center gap-1 text-[11px] text-accent hover:text-fg"
              >
                <ArrowRight className="size-3.5" /> View details
              </a>
            </div>
          ))}
          {totals.drivers > 0 && (
            <div className="rounded-card border border-line bg-surface-2/60 p-3 text-center">
              <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-faint">Active drivers</p>
              <p className="text-[14px] font-bold">{totals.drivers}</p>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}