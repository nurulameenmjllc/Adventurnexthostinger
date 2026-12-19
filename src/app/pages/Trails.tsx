import { Mountain, Plus, Route, Search } from 'lucide-react'
import { useState } from 'react'

import { TrailCard } from '../components/trail'
import { TrailForm } from '../components/forms'
import { Button, EmptyState, Input, PageHeader, Select, Skeleton } from '../components/ui'
import { useMe, useSiteContent, useTrails } from '../lib/api'
import { initSeoMeta } from '../components/SeoMeta'
import { DEFAULT_SITE_CONTENT } from '../../shared/site-content'
import { cx } from '../lib/cx'
import {
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  FOUR_BY_FOUR_OPTIONS,
  TRAIL_MARKINGS,
  TRAIL_TYPES,
  UAE_EMIRATES,
  type Difficulty,
  type FourByFour,
  type TrailMarking,
  type TrailType,
  type UaeEmirate,
} from '../../shared/types'

export function Trails() {
  // Initialize SEO meta tags
  initSeoMeta({
    title: 'ADVENTUR NEXT | Hiking Trails in UAE - Find Your Next Trail',
    description:
      'Explore hiking trails across the UAE including Sharjah, Ras Al Khaimah, Hatta and the Northern Emirates. Filter by difficulty, distance and region. Find your next adventure with ADVENTUR NEXT.',
    ogTitle: 'ADVENTUR NEXT | Hiking Trails',
    ogDescription:
      'Explore hiking trails across the UAE including Sharjah, Ras Al Khaimah, Hatta and the Northern Emirates. Filter by difficulty, distance and region.',
    images: ['/trails-image.webp'],
    type: 'website',
  })

  const [q, setQ] = useState('')
  const [difficulty, setDifficulty] = useState<Difficulty | ''>('')
  const [region, setRegion] = useState('')
  const [sort, setSort] = useState<'popular' | 'name' | 'distance'>('popular')
  const [gpsOnly, setGpsOnly] = useState(false)
  const [familyOnly, setFamilyOnly] = useState(false)
  const [fourByFour, setFourByFour] = useState<FourByFour | ''>('')
  const [trailType, setTrailType] = useState<TrailType | ''>('')
  const [marking, setMarking] = useState<TrailMarking | ''>('')
  const [emirate, setEmirate] = useState<UaeEmirate | ''>('')
  const [formOpen, setFormOpen] = useState(false)

  const { data, isLoading } = useTrails({
    q: q.trim(),
    difficulty: difficulty || undefined,
    region: region || undefined,
    sort,
    gps: gpsOnly || undefined,
    familyFriendly: familyOnly || undefined,
    fourByFour: fourByFour || undefined,
    trailType: trailType || undefined,
    marking: marking || undefined,
    emirate: emirate || undefined,
  })
  const { data: site } = useSiteContent()
  const c = site ?? DEFAULT_SITE_CONTENT
  const { data: me } = useMe()
  const isAdmin = Boolean(me?.user.isAdmin)

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title={c.trailsPageTitle}
        subtitle={c.trailsPageSubtitle}
        actions={
          isAdmin ? (
            <Button variant="primary" onClick={() => setFormOpen(true)}>
              <Plus /> Add a trail
            </Button>
          ) : undefined
        }
      />

      <div className="mt-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search trails, regions, notes…" className="pl-9" aria-label="Search trails" />
          </div>
          <Select value={region} onChange={(e) => setRegion(e.target.value)} className="w-auto min-w-[172px]" aria-label="Filter by region">
            <option value="">All regions</option>
            {data?.regions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="w-auto min-w-[150px]" aria-label="Sort trails">
            <option value="popular">Most walked</option>
            <option value="name">A to Z</option>
            <option value="distance">Longest first</option>
          </Select>
          <button
            type="button"
            onClick={() => setGpsOnly(!gpsOnly)}
            aria-pressed={gpsOnly}
            className={cx(
              'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-semibold transition-colors',
              gpsOnly ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong bg-surface text-muted hover:border-line-strong hover:text-fg',
            )}
          >
            <Route className="size-4" aria-hidden /> Has GPS track
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDifficulty('')}
            className={cx(
              'h-7 rounded-full px-3 text-[12px] font-semibold transition-colors',
              difficulty === '' ? 'bg-fg text-surface' : 'bg-surface-2 text-muted hover:text-fg',
            )}
          >
            All
          </button>
          {DIFFICULTIES.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDifficulty(difficulty === d ? '' : d)}
              className={cx(
                'h-7 rounded-full px-3 text-[12px] font-semibold transition-colors',
                difficulty === d ? 'bg-cta text-cta-ink' : 'bg-surface-2 text-muted hover:text-fg',
              )}
            >
              {DIFFICULTY_LABEL[d]}
            </button>
          ))}
          <span className="ml-auto text-[12px] text-faint">
            {data ? `${data.items.length} ${data.items.length === 1 ? 'trail' : 'trails'}` : ' '}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Trail details</span>
          <Select
            value={trailType}
            onChange={(e) => setTrailType(e.target.value as TrailType | '')}
            className="w-auto min-w-[132px]"
            aria-label="Filter by trail type"
          >
            <option value="">All types</option>
            {TRAIL_TYPES.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
          </Select>
          <Select
            value={marking}
            onChange={(e) => setMarking(e.target.value as TrailMarking | '')}
            className="w-auto min-w-[132px]"
            aria-label="Filter by marking"
          >
            <option value="">Any marking</option>
            {TRAIL_MARKINGS.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
          </Select>
          <Select
            value={emirate}
            onChange={(e) => setEmirate(e.target.value as UaeEmirate | '')}
            className="w-auto min-w-[150px]"
            aria-label="Filter by emirate"
          >
            <option value="">All emirates</option>
            {UAE_EMIRATES.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <Select
            value={fourByFour}
            onChange={(e) => setFourByFour(e.target.value as FourByFour | '')}
            className="w-auto min-w-[160px]"
            aria-label="Filter by 4x4 access"
          >
            <option value="">Any 4x4 access</option>
            {FOUR_BY_FOUR_OPTIONS.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
          </Select>
          <button
            type="button"
            onClick={() => setFamilyOnly(!familyOnly)}
            aria-pressed={familyOnly}
            className={cx(
              'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-semibold transition-colors',
              familyOnly ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong bg-surface text-muted hover:text-fg',
            )}
          >
            Family friendly
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-[262px] rounded-card" />
          ))}
        </div>
      ) : data && data.items.length > 0 ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.items.map((trail) => (
            <TrailCard key={trail.id} trail={trail} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Mountain />}
          title={c.trailsEmptyTitle}
          description={c.trailsEmptyBody}
          action={
            isAdmin ? (
              <Button variant="primary" onClick={() => setFormOpen(true)}>
                <Plus /> Add a trail
              </Button>
            ) : undefined
          }
        />
      )}

      {isAdmin && <TrailForm open={formOpen} onClose={() => setFormOpen(false)} />}
    </div>
  )
}
