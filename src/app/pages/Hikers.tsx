import { Search, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { Avatar, Badge, EmptyState, Input, PageHeader, Skeleton } from '../components/ui'
import { useHikers, useMe } from '../lib/api'
import { usePublicView } from '../lib/publicView'
import { avatarUrl, count, km, metres } from '../lib/format'
import { hikingYearsLabelForStored } from '../../shared/hiking-years'

function yearsTone(label: string | null): 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info' {
  switch (label) {
    case 'More than 20 years': return 'success'
    case '16–20 years': return 'success'
    case '11–15 years': return 'accent'
    case '6–10 years': return 'info'
    case '3–5 years': return 'warning'
    default: return 'neutral'
  }
}

export function Hikers() {
  const [q, setQ] = useState('')
  const publicView = usePublicView()
  const { data, isLoading } = useHikers(q.trim(), publicView)
  const { data: me } = useMe()

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader title="Hikers" subtitle="The people you might end up sharing a summit with." />

      <div className="relative mt-5 max-w-[380px]">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or home base…" className="pl-9" aria-label="Search hikers" />
      </div>

      {isLoading ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-[168px] rounded-card" />
          ))}
        </div>
      ) : data && data.items.length > 0 ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.items.map((hiker) => (
            <Link
              key={hiker.sub}
              to={`/hikers/${encodeURIComponent(hiker.sub)}`}
              className="group rounded-card bg-surface p-4 shadow-card transition duration-200 hover:-translate-y-0.5 hover:shadow-pop"
            >
              <div className="flex items-center gap-3">
                <Avatar name={hiker.name} hue={hiker.hue} src={avatarUrl(hiker) ?? hiker.picture} size={56} />
                <div className="min-w-0 flex-1">
                  <p className="display truncate text-[15.5px] font-semibold leading-tight group-hover:underline">
                    {hiker.name}
                    {hiker.dateOfBirth && (() => { const dob = new Date(hiker.dateOfBirth); const today = new Date(); let age = today.getFullYear() - dob.getFullYear(); const m = today.getMonth() - dob.getMonth(); if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--; return age >= 10 && age <= 17; })() ? (
                      <span className="rounded-full bg-amber-100 text-amber-700 text-[7.5px] font-bold uppercase tracking-wider px-1.5">Junior Hiker</span>
                    ) : null}
                    <span className="ml-1.5 text-[11px] font-medium text-muted">· {count(hiker.stats.hikes)}</span>
                    {me?.hiker.sub === hiker.sub && <span className="ml-1.5 text-[11px] font-medium text-accent">you</span>}
                  </p>
                  {hikingYearsLabelForStored(hiker.hikingYears) && (
                    <div className="mt-1">
                      <Badge tone={yearsTone(hikingYearsLabelForStored(hiker.hikingYears))} className="text-[10.5px]">{hikingYearsLabelForStored(hiker.hikingYears)}</Badge>
                    </div>
                  )}
                  <p className="truncate text-[12px] text-muted">{hiker.homeBase ?? 'Somewhere outdoors'}</p>
                </div>
              </div>
              {hikingYearsLabelForStored(hiker.hikingYears) && (<p className="mt-2.5 truncate text-[10.5px] font-semibold uppercase tracking-[0.1em] text-faint">{hikingYearsLabelForStored(hiker.hikingYears)}</p>)}
              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
                <div>
                  <p className="display text-[16px] font-semibold leading-none tabular-nums">{count(hiker.stats.hikes)}</p>
                  <p className="mt-1 text-[10px] uppercase tracking-wider text-faint">hikes</p>
                </div>
                <div>
                  <p className="display text-[16px] font-semibold leading-none tabular-nums">{km(hiker.stats.distanceKm)}</p>
                  <p className="mt-1 text-[10px] uppercase tracking-wider text-faint">distance</p>
                </div>
                <div>
                  <p className="display text-[16px] font-semibold leading-none tabular-nums">{metres(hiker.stats.elevationM)}</p>
                  <p className="mt-1 text-[10px] uppercase tracking-wider text-faint">climbed</p>
                </div>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <EmptyState icon={<Users />} title="No hikers match that" description="Try a different name, or invite someone you hike with." />
      )}
    </div>
  )
}
