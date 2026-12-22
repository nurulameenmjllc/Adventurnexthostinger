import { Car, Users, MapPin, TrendingUp } from 'lucide-react'

import { PageHeader, Skeleton } from '../components/ui'
import { useCarpoolUtilization } from '../lib/api'

export function CarpoolUtilization({ embedded = false }: { embedded?: boolean } = {}) {
  const util = useCarpoolUtilization()

  return (
    <div className={embedded ? '' : 'mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8'}>
      {!embedded && (
        <PageHeader
          title="Carpool Utilization"
          subtitle="Seats offered, confirmed and needed across the hikes you operate."
        />
      )}

      {util.isLoading ? (
        <Skeleton className="h-32 rounded-card" />
      ) : util.isError ? (
        <p className="text-[12.5px] text-danger">Could not load carpool data.</p>
      ) : !util.data ? (
        <p className="text-[12.5px] text-muted">No carpool data available.</p>
      ) : (
        <>
          <section className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <StatCard label="Seats offered" value={util.data.totals.seatsOffered} icon={<Car className="size-4" aria-hidden />} />
            <StatCard label="Seats confirmed" value={util.data.totals.seatsConfirmed} icon={<Users className="size-4" aria-hidden />} />
            <StatCard label="Seats needed" value={util.data.totals.seatsNeeded} icon={<TrendingUp className="size-4" aria-hidden />} />
            <StatCard label="Driver / passenger" value={util.data.totals.driverToPassengerRatio} icon={<Users className="size-4" aria-hidden />} />
          </section>

          <section className="mt-7">
            <h2 className="text-[14px] font-semibold mb-3 flex items-center gap-2">
              <MapPin className="size-4" aria-hidden /> Pickup zones most used
            </h2>
            {(util.data.pickups.length ?? 0) === 0 ? (
              <p className="text-[12.5px] text-muted">No pickup data yet.</p>
            ) : (
              <div className="grid gap-2">
                {util.data.pickups.map((entry) => (
                  <div key={entry.place} className="flex items-center justify-between rounded-card border border-line bg-surface px-3 py-2">
                    <span className="text-[13px] font-medium">{entry.place}</span>
                    <span className="text-[11.5px] text-muted">{entry.requests} request{entry.requests === 1 ? '' : 's'}</span>
                    <span className="text-[11.5px] text-muted">{entry.drivers} driver{entry.drivers === 1 ? '' : 's'}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="mt-7">
            <h2 className="text-[14px] font-semibold mb-3 flex items-center gap-2">
              <MapPin className="size-4" aria-hidden /> Uncovered demand
            </h2>
            {(util.data.uncoveredHikes?.length ?? 0) === 0 ? (
              <p className="text-[12.5px] text-muted">No uncovered demand.</p>
            ) : (
              <div className="grid gap-2">
                {util.data.uncoveredHikes.map((hike) => (
                  <div key={hike.tripId} className="flex items-center justify-between rounded-card border border-line bg-surface px-3 py-2">
                    <span className="text-[13px] font-medium">{hike.tripTitle}</span>
                    <span className="text-[11.5px] text-muted">{hike.seatsNeeded} needed · {hike.seatsOffered} offered</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="mt-7">
            <h2 className="text-[14px] font-semibold mb-3 flex items-center gap-2">
              <Car className="size-4" aria-hidden /> By hike
            </h2>
            {(util.data.hikes.length ?? 0) === 0 ? (
              <p className="text-[12.5px] text-muted">No hikes with carpool data.</p>
            ) : (
              <div className="grid gap-2">
                {util.data.hikes.map((hike) => (
                  <div key={hike.tripId} className="rounded-card border border-line bg-surface px-3 py-2">
                    <p className="text-[13px] font-medium">{hike.tripTitle}</p>
                    <p className="text-[11.5px] text-muted">
                      {hike.drivers} driver{hike.drivers === 1 ? '' : 's'} · {hike.seatsOffered} offered · {hike.seatsConfirmed} confirmed · {hike.seatsNeeded} needed · {hike.passengers} passenger{hike.passengers === 1 ? '' : 's'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function StatCard({ label, value, icon }: { label: string; value?: number; icon: React.ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-surface p-3.5 shadow-card">
      <span className="grid size-8 place-items-center rounded-tile bg-surface-2 text-muted">{icon}</span>
      <p className="display mt-2 text-[20px] font-semibold leading-none tabular-nums">
        {String(value ?? 0)}
      </p>
      <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-faint">{label}</p>
    </div>
  )
}
