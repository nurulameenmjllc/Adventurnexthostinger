import { BarChart3, TrendingUp, Users, Mountain, Calendar, Activity } from 'lucide-react'

import { PageHeader, Skeleton } from '../components/ui'
import { useMe, useAnalyticsOverview, useAnalyticsTrails, useAnalyticsHikers, useAnalyticsHomepage } from '../lib/api'

export function AnalyticsDashboard({ embedded = false }: { embedded?: boolean } = {}) {
  const { data: me } = useMe()
  const master = Boolean(me?.user.isMasterAdmin)

  const overview = useAnalyticsOverview(master)
  const trails = useAnalyticsTrails(master)
  const hikers = useAnalyticsHikers(master)
  const homepage = useAnalyticsHomepage(master)

  if (me && !master) {
    return (
      <div className="mx-auto max-w-[640px] px-5 py-10 sm:px-8">
        <PageHeader title="Analytics" subtitle="Only the master admin can open this dashboard." />
      </div>
    )
  }

  return (
    <div className={embedded ? '' : 'mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8'}>
      {!embedded && (
        <PageHeader
          title="Analytics Dashboard"
          subtitle="Platform-wide metrics and engagement insights."
        />
      )}

      {/* Overview stats */}
      <section className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <StatCard
          label="Total Hikers"
          value={overview.data?.hikers}
          icon={<Users className="size-4" aria-hidden />}
          loading={overview.isLoading}
        />
        <StatCard
          label="Open Trips"
          value={overview.data?.trips}
          icon={<Mountain className="size-4" aria-hidden />}
          loading={overview.isLoading}
        />
        <StatCard
          label="Total RSVPs"
          value={overview.data?.rsvps}
          icon={<Activity className="size-4" aria-hidden />}
          loading={overview.isLoading}
        />
        <StatCard
          label="Recent Trips (30d)"
          value={overview.data?.recentTrips}
          icon={<Calendar className="size-4" aria-hidden />}
          loading={overview.isLoading}
        />
      </section>

      {/* Trail popularity */}
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold mb-3 flex items-center gap-2">
          <BarChart3 className="size-4" aria-hidden /> Trail Popularity
        </h2>
        {trails.isLoading ? (
          <Skeleton className="h-32 rounded-card" />
        ) : trails.error ? (
          <p className="text-[12.5px] text-danger">Could not load trail data.</p>
        ) : (trails.data?.items.length ?? 0) === 0 ? (
          <p className="text-[12.5px] text-muted">No trail data available.</p>
        ) : (
          <div className="grid gap-2">
            {(trails.data?.items ?? []).slice(0, 10).map((trail: any) => (
              <div key={trail.trail_id} className="flex items-center gap-3 rounded-card border border-line bg-surface px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium truncate">{trail.trail_name}</p>
                  <p className="text-[11.5px] text-muted">
                    {trail.trip_count} trips · {trail.unique_hikers} unique hikers · {trail.total_rsvps} RSVPs
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Hiker engagement */}
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold mb-3 flex items-center gap-2">
          <TrendingUp className="size-4" aria-hidden /> Top Hikers by Engagement
        </h2>
        {hikers.isLoading ? (
          <Skeleton className="h-32 rounded-card" />
        ) : hikers.error ? (
          <p className="text-[12.5px] text-danger">Could not load hiker data.</p>
        ) : (hikers.data?.items.length ?? 0) === 0 ? (
          <p className="text-[12.5px] text-muted">No hiker data available.</p>
        ) : (
          <div className="grid gap-2">
            {(hikers.data?.items ?? []).slice(0, 10).map((hiker: any) => (
              <div key={hiker.sub} className="flex items-center gap-3 rounded-card border border-line bg-surface px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium truncate">{hiker.name}</p>
                  <p className="text-[11.5px] text-muted">
                    {hiker.logs_count} hikes · {hiker.rsvps_count} RSVPs · {hiker.level}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Homepage measurement */}
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold mb-3 flex items-center gap-2">
          <BarChart3 className="size-4" aria-hidden /> Homepage Measurement (30 days)
        </h2>
        {homepage.isLoading ? (
          <Skeleton className="h-32 rounded-card" />
        ) : homepage.error ? (
          <p className="text-[12.5px] text-danger">Could not load homepage data.</p>
        ) : (homepage.data?.items.length ?? 0) === 0 ? (
          <p className="text-[12.5px] text-muted">No homepage data available.</p>
        ) : (
          <div className="overflow-x-auto rounded-card border border-line">
            <table className="w-full text-[12.5px]">
              <thead className="bg-surface-2 text-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Day</th>
                  <th className="px-3 py-2 text-right font-semibold">Views</th>
                  <th className="px-3 py-2 text-right font-semibold">View trips</th>
                  <th className="px-3 py-2 text-right font-semibold">Signups</th>
                </tr>
              </thead>
              <tbody>
                {(homepage.data?.items ?? []).map((row: any) => (
                  <tr key={row.day} className="border-t border-line">
                    <td className="px-3 py-2">{row.day}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.homepage_view}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.view_trips_click}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.trip_signup}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function StatCard({ label, value, icon, loading }: { label: string; value?: number; icon: React.ReactNode; loading: boolean }) {
  return (
    <div className="rounded-card border border-line bg-surface p-3.5 shadow-card">
      <span className="grid size-8 place-items-center rounded-tile bg-surface-2 text-muted">{icon}</span>
      <p className="display mt-2 text-[20px] font-semibold leading-none tabular-nums">
        {loading ? '—' : String(value ?? 0)}
      </p>
      <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-faint">{label}</p>
    </div>
  )
}
