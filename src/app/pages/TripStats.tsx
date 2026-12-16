// @ts-ignore
import React from 'react'
import { type ReactNode } from 'react'
import { useHome } from '../lib/api'
import { useMe } from '../lib/api'
import { Card, EmptyState } from '../components/ui'
import { Link } from 'react-router'

// Local component definitions (same pattern as Home.tsx)
function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p
      className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.18em]"
    >
      <span className="h-px w-6 bg-white/30 aria-hidden" />
      {children}
    </p>
  )
}

function SectionHead({ title, subtitle, to, link }: {
  title: string
  subtitle?: string
  to?: string
  link?: string
}) {
  return (
    <div className="mt-1.5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="display text-[23px] font-semibold tracking-[-0.025em] text-fg sm:text-[26px]">
          {title}</h2>
        {subtitle && <p className="mt-1 max-w-[62ch] text-[13px] leading-relaxed text-muted">{subtitle}</p>}
      </div>
      {to && link && (
        <Link
          to={to}
          className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent transition-colors hover:text-pine"
        >
          {link} <svg viewBox="0 0 24 24" width="1" height="1" aria-hidden>
            <path fill="currentColor" d="M7 10l5 5 5-5M7 14l5-5 5 5"/>
          </svg>
        </Link>
      )}
    </div>
  )
}

export function TripStats() {
  const { data, isLoading } = useHome()
  const { data: me } = useMe()

  if (!data || isLoading) {
    return (
      <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
        <EmptyState
          icon={<svg viewBox="0 0 24 24" width="24" height="24" className="text-muted" aria-hidden>
            <path d="M19 13h-6v6h-2v-6H5v6H3v-6H1l8-8 8 8z" />
          </svg>}
          title="Trip statistics loading"
          description="Statistics are being fetched from the community data."
        />
      </div>
    )
  }

  const stats = data?.stats ?? {
    members: 0,
    trails: 0,
    upcomingTrips: 0,
    kmLogged: 0,
    elevationM: 0,
    urban: 0,
    social: 0,
  }

  const upcoming = data?.upcoming ?? []

  // Generate last 6 months of data for history
  const now = new Date()
  const history = []

  for (let i = 5; i >= 0; i--) {
    const date = new Date()
    date.setMonth(now.getMonth() - i)
    const monthLabel = date.toLocaleString('en-US', { month: 'short' })

    const monthTrips = upcoming.filter((trip) => {
      const tripDate = new Date(trip.meetAt)
      return (
        tripDate.getMonth() === date.getMonth() &&
        tripDate.getFullYear() === date.getFullYear()
      )
    })

    const urbanCount = monthTrips.filter((trip) => trip.category === 'urban').length
    const socialCount = monthTrips.filter((trip) => trip.category === 'social').length
    const hikeCount = monthTrips.filter((trip) => trip.category === 'hike').length
    const monthKm = Math.round((stats.kmLogged ?? 0) / 6)

    history.push({
      month: monthLabel,
      urban: urbanCount,
      social: socialCount,
      hikes: hikeCount,
      km: monthKm,
    })
  }

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <Eyebrow>Trip Statistics</Eyebrow>

      <SectionHead
        title="Community Activity"
        subtitle="Trends in hikes, urban walks, and social events over the past 6 months"
        to="/"
        link="Back home"
      />

      {/* Key stats summary grid */}
      <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
        <Card className="p-4">
          <h3 className="text-[12px] font-medium uppercase tracking-[0.08em] text-faint mb-2">Total Members</h3>
          <p className="text-[32px] font-semibold text-fg">{stats.members}</p>
        </Card>

        <Card className="p-4">
          <h3 className="text-[12px] font-medium uppercase tracking-[0.08em] text-faint mb-2">Trails Mapped</h3>
          <p className="text-[32px] font-semibold text-fg">{stats.trails}</p>
        </Card>

        <Card className="p-4">
          <h3 className="text-[12px] font-medium uppercase tracking-[0.08em] text-faint mb-2">Total Km Logged</h3>
          <p className="text-[32px] font-semibold text-fg">
            {stats.kmLogged > 0 ? stats.kmLogged + ' km' : '—'}
          </p>
        </Card>

        <Card className="p-4">
          <h3 className="text-[12px] font-medium uppercase tracking-[0.08em] text-faint mb-2">Urban Walks</h3>
          <p className="text-[32px] font-semibold text-accent">{stats.urban}</p>
        </Card>
      </div>

      <Card className="mt-5 p-4">
        <h3 className="text-[12px] font-medium uppercase tracking-[0.08em] text-faint mb-2">Social Events</h3>
        <p className="text-[24px] font-semibold text-pine">{stats.social}</p>
        <p className="text-[12px] text-muted">
          {stats.social} social events on the calendar
        </p>
      </Card>

      {/* 6-month history table */}
      <Card className="mt-5 p-4">
        <h3 className="text-[12px] font-medium uppercase tracking-[0.08em] text-faint mb-3">6-Month History</h3>
        <table className="w-full rounded-card border border-line bg-surface p-3 text-[11px]">
          <thead>
            <tr className="border-b border-line bg-surface-2/50">
              <th className="text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">Month</th>
              <th className="text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">Urban</th>
              <th className="text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">Social</th>
              <th className="text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">Hikes</th>
              <th className="text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">Km</th>
            </tr>
          </thead>
          <tbody>
            {history.map((row) => (
              <tr key={row.month} className="border-b border-line bg-surface-2/50 hover:bg-surface-2/80">
                <td className="font-medium">{row.month}</td>
                <td>{row.urban}</td>
                <td>{row.social}</td>
                <td>{row.hikes}</td>
                <td>{row.km} km</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {/* Member profile link if signed in */}
      {me?.hiker.sub && (
        <div className="mt-5 pt-4 border-t border-line text-center">
          <Link
            to={`/hikers/${encodeURIComponent(me.hiker.sub)}`}
            className="inline-block text-[13px] font-medium text-accent underline"
          >
            View your profile to see your personal hike stats and distance logged
          </Link>
        </div>
      )}
    </div>
  )
}
