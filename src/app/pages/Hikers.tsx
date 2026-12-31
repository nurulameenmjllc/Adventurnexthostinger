import { Search, Users, Filter } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { Avatar, Badge, EmptyState, Input, PageHeader, Skeleton } from '../components/ui'
import { useHikers, useMe } from '../lib/api'
import { LEVEL_LABEL, HikerLevel, LEVELS } from '../../shared/types'
import { avatarUrl } from '../lib/format'

export function Hikers() {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'name' | 'hikes' | 'distance' | 'recently-joined' | 'oldest-joined'>('name')
  const [filterLevel, setFilterLevel] = useState<HikerLevel | ''>('')
  const { data, isLoading, isError } = useHikers(q.trim())
  const { data: me } = useMe()

  const filteredHikers = (data?.items ?? [])
    .filter((hiker) => !filterLevel || hiker.level === filterLevel)
    .sort((a, b) => {
      if (sort === 'name') {
        return a.name.localeCompare(b.name)
      }
      if (sort === 'hikes') {
        return (b.stats?.hikes ?? 0) - (a.stats?.hikes ?? 0)
      }
      if (sort === 'distance') {
        return (b.stats?.distanceKm ?? 0) - (a.stats?.distanceKm ?? 0)
      }
      if (sort === 'recently-joined') {
        const aJoined = a.registeredAt ?? a.createdAt ?? 0
        const bJoined = b.registeredAt ?? b.createdAt ?? 0
        return bJoined - aJoined
      }
      if (sort === 'oldest-joined') {
        const aJoined = a.registeredAt ?? a.createdAt ?? 0
        const bJoined = b.registeredAt ?? b.createdAt ?? 0
        return aJoined - bJoined
      }
      return 0
    })

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="Our Hiking Community"
        subtitle="Meet the members of our hiking community. Browse profiles, check stats, and find hiking partners."
      />

      {/* Search bar */}
      <div className="relative mt-5 mb-4 max-w-xl">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by name or home base..."
          className="pl-9"
          aria-label="Search hikers"
        />
      </div>

      {/* Filters and sorting */}
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        {/* Level filter */}
        <div className="flex items-center gap-2">
          <Filter className="size-4 text-faint" aria-hidden />
          <select
            value={filterLevel}
            onChange={(e) => setFilterLevel(e.target.value as HikerLevel | '')}
            className="block w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-fg shadow-sm focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent sm:w-auto"
            aria-label="Filter by hiking level"
          >
            <option value="">All levels</option>
            {LEVELS.map((lvl) => (
              <option key={lvl.key} value={lvl.key}>
                {lvl.label}
              </option>
            ))}
          </select>
          {filterLevel && (
            <button
              type="button"
              onClick={() => setFilterLevel('')}
              className="text-[11px] text-muted hover:text-fg"
              aria-label="Clear level filter"
            >
              Clear
            </button>
          )}
        </div>

        {/* Sort selector */}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-[11px] text-muted">Sort:</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as 'name' | 'hikes' | 'distance' | 'recently-joined' | 'oldest-joined')}
            className="block w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-fg shadow-sm focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent sm:w-auto"
            aria-label="Sort hikers by"
          >
            <option value="name">Name (A-Z)</option>
            <option value="hikes">Hikes completed (most)</option>
            <option value="distance">Total distance (km)</option>
            <option value="recently-joined">Recently Joined</option>
            <option value="oldest-joined">Oldest Joined</option>
          </select>
        </div>
      </div>

      {/* Hikers grid */}
      {isLoading ? (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-[168px] rounded-card" />
          ))}
        </div>
      ) : isError ? (
        <EmptyState
          icon={<Users />}
          title="Something went wrong"
          description="Please try again later."
        />
      ) : !data?.items || data.items.length === 0 ? (
        <EmptyState
          icon={<Search />}
          title="No hikers match that"
          description="Try a different name, or invite someone you hike with."
        />
      ) : (
        <>
          <p className="mt-4 text-[11px] text-muted">
            {filteredHikers.length} hiker{filteredHikers.length !== 1 ? 's' : ''} found
          </p>
          <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredHikers.map((hiker) => (
              <Link
                key={hiker.sub}
                to={`/hikers/${encodeURIComponent(hiker.sub)}`}
                className="group rounded-card bg-surface p-4 shadow-card transition duration-200 hover:-translate-y-0.5 hover:shadow-pop"
              >
                <div className="flex items-center gap-3">
                  <Avatar
                    name={hiker.name}
                    hue={hiker.hue}
                    src={avatarUrl(hiker, 64) ?? hiker.picture}
                    size={56}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="display truncate text-[15px] font-semibold leading-tight group-hover:underline">
                      {hiker.name}
                      {hiker.dateOfBirth && (() => {
                        const dob = new Date(hiker.dateOfBirth)
                        const today = new Date()
                        let age = today.getFullYear() - dob.getFullYear()
                        const m = today.getMonth() - dob.getMonth()
                        if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--
                        return age >= 10 && age <= 17
                      })() ? (
                        <span className="rounded-full bg-warning-soft text-warning text-[7.5px] font-bold uppercase tracking-wider px-1.5 ml-1.5">
                          Junior Hiker
                        </span>
                      ) : null}
                      {me?.hiker.sub === hiker.sub && (
                        <span className="ml-1.5 text-[10px] font-medium text-accent">you</span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {LEVEL_LABEL[hiker.level]}
                    </p>
                    {hiker.homeBase && (
                      <p className="mt-0.5 text-[10px] text-muted">
                        {hiker.homeBase}
                      </p>
                    )}
                  </div>
                </div>

                {/* Badges section */}
                {hiker.badges && hiker.badges.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {hiker.badges.slice(0, 3).map((badge) => (
                      <Badge
                        key={badge.key}
                        tone="neutral"
                        className="text-[8.5px] px-1.5 py-0.5 rounded-full text-faint"
                      >
                        {badge.label}
                      </Badge>
                    ))}
                  </div>
                )}

                {/* Stats section */}
                <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
                  <div>
                    <p className="display text-[16px] font-semibold leading-none tabular-nums">
                      {hiker.stats?.hikes ?? 0}
                    </p>
                    <p className="mt-1 text-[9px] uppercase tracking-wider text-faint">
                      hikes
                    </p>
                  </div>
                  <div>
                    <p className="display text-[16px] font-semibold leading-none tabular-nums">
                      {hiker.stats?.distanceKm ?? 0}
                    </p>
                    <p className="mt-1 text-[9px] uppercase tracking-wider text-faint">
                      km
                    </p>
                  </div>
                  <div>
                    <p className="display text-[16px] font-semibold leading-none tabular-nums">
                      {hiker.stats?.elevationM ?? 0}
                    </p>
                    <p className="mt-1 text-[9px] uppercase tracking-wider text-faint">
                      m
                    </p>
                  </div>
                </div>
              </Link>
            ))
          }
        </div>
      </>
      )}
    </div>
  )
}