import { ArrowRight, CalendarDays, Search, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'

import {
  MOMENT_CATEGORIES,
  MOMENT_TAGLINE,
  momentYear,
  type Moment,
} from '../../shared/moments'
import { MomentCategoryPill, MomentCountdown, MomentCover, MomentDateLabel, MomentEmpty } from '../components/MomentVisuals'
import { initSeoMeta } from '../components/SeoMeta'
import { Button, Input, Select, Skeleton } from '../components/ui'
import { cx } from '../lib/cx'
import { useMomentsFeed } from '../lib/moments-api'

const sortNewest = (a: Moment, b: Moment) =>
  (b.publishedAt ?? b.publishAt ?? b.createdAt) - (a.publishedAt ?? a.publishAt ?? a.createdAt)

function MomentCard({ moment, large = false }: { moment: Moment; large?: boolean }) {
  return (
    <Link
      to={`/moments/${encodeURIComponent(moment.id)}`}
      className={cx(
        'group flex flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card transition-all hover:-translate-y-0.5 hover:shadow-pop',
        large && 'sm:col-span-2 sm:grid sm:grid-cols-[1.2fr_1fr]',
      )}
    >
      <div className={cx('relative overflow-hidden bg-surface-2', large ? 'min-h-[220px] sm:min-h-[300px]' : 'h-44')}>
        <MomentCover
          src={moment.coverUrl}
          alt={moment.title}
          className="absolute inset-0 transition-transform duration-500 group-hover:scale-[1.04]"
          sizes={large ? '(max-width: 640px) 100vw, 640px' : '(max-width: 640px) 100vw, 380px'}
        />
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          <MomentCategoryPill category={moment.category} className="bg-white/95 text-pine" />
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <MomentDateLabel momentDate={moment.momentDate} publishedAt={moment.publishedAt ?? moment.publishAt} />
          {moment.momentOfMonth && (
            <span className="rounded-full bg-pine/10 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.08em] text-pine">
              Moment of the Month
            </span>
          )}
        </div>
        <p className={cx('display font-semibold leading-tight tracking-[-0.025em] text-fg group-hover:text-accent', large ? 'text-[22px] sm:text-[27px]' : 'text-[17px]')}>
          {moment.title}
        </p>
        <p className="line-clamp-3 text-[12.5px] leading-relaxed text-muted">{moment.summary}</p>
        <span className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-accent">
          Read the story <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </Link>
  )
}

export function Moments() {
  initSeoMeta({
    title: 'Moments · Adventur Next',
    description: `The Adventur Next Moments — ${MOMENT_TAGLINE}`,
    type: 'website',
  })
  const { data, isLoading } = useMomentsFeed()
  const [category, setCategory] = useState<string>('all')
  const [year, setYear] = useState<string>('all')
  const [query, setQuery] = useState('')

  const items = data?.items ?? []
  const years = data?.years ?? []
  const featured = data?.featured ?? null
  const momentOfMonth = data?.momentOfMonth ?? null
  const onThisDay = data?.onThisDay ?? []

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((moment) => {
      if (category !== 'all' && moment.category !== category) return false
      if (year !== 'all') {
        const y = momentYear(moment)
        if (y !== null && String(y) !== year) return false
        if (y === null && year !== 'all') return false
      }
      if (!q) return true
      const haystack = `${moment.title} ${moment.summary} ${moment.body}`.toLowerCase()
      return haystack.includes(q)
    })
  }, [items, category, year, query])

  const upcoming = (data?.upcoming ?? []).filter(
    (moment) => (category === 'all' || moment.category === category) && moment.id !== featured?.id,
  )

  const byYear = useMemo(() => {
    const groups = new Map<number, Moment[]>()
    for (const moment of [...filtered].sort(sortNewest)) {
      const y = momentYear(moment) ?? 0
      const list = groups.get(y) ?? []
      list.push(moment)
      groups.set(y, list)
    }
    return Array.from(groups.entries()).sort((a, b) => b[0] - a[0])
  }, [filtered])

  const featuredIsLiveWindow = featured
    ? (!featured.featuredFrom || featured.featuredFrom <= Date.now()) &&
      (!featured.featuredUntil || featured.featuredUntil > Date.now())
    : true

  return (
    <div className="mx-auto max-w-[1120px] px-5 pb-16 pt-6 sm:px-8 sm:pt-8">
      {/* Editorial masthead */}
      <header className="relative overflow-hidden rounded-card border border-line bg-[#071f2b] px-5 py-8 text-white shadow-card sm:px-10 sm:py-12">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_70%_at_85%_10%,rgba(218,111,77,0.35),transparent_65%)]" />
        <div className="relative max-w-[720px]">
          <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-[#f2e3bd]">
            <Sparkles className="size-3.5" aria-hidden /> The Adventur Next Moments
          </p>
          <h1 className="display mt-2 text-[32px] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-[46px]">
            Every moment has a story.
            <br />
            <span className="text-white/70">Every story becomes a memory.</span>
          </h1>
          <p className="mt-3 max-w-[58ch] text-[13px] leading-relaxed text-white/72 sm:text-[14px]">
            Our community, the UAE and celebrations around the world — kept in one place for every member and visitor to enjoy.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              to="/"
              className="inline-flex h-9 items-center gap-1.5 rounded-control border border-white/25 bg-white/10 px-3.5 text-[12.5px] font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/15"
            >
              Back to home
            </Link>
          </div>
        </div>
      </header>

      {isLoading ? (
        <div className="mt-6 space-y-3">
          <Skeleton className="h-[320px] rounded-card" />
          <div className="grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[240px] rounded-card" />
            ))}
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="mt-8">
          <MomentEmpty>
            <p className="display text-[18px] font-semibold text-fg">The first stories are on their way</p>
            <p className="mt-1">Published moments will appear here as soon as an administrator shares them.</p>
          </MomentEmpty>
        </div>
      ) : (
        <>
          {/* Featured story */}
          {featured && featuredIsLiveWindow && (
            <section className="mt-8" aria-labelledby="moments-featured-heading">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-accent">Featured story</p>
                  <h2 id="moments-featured-heading" className="display mt-1 text-[22px] font-semibold tracking-[-0.025em] text-fg sm:text-[26px]">
                    This season’s highlight
                  </h2>
                </div>
                {momentOfMonth && momentOfMonth.id !== featured.id && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-pine/25 bg-pine/10 px-3 py-1 text-[11px] font-semibold text-pine">
                    <Sparkles className="size-3.5" aria-hidden /> Moment of the Month: {momentOfMonth.title}
                  </span>
                )}
              </div>
              <Link
                to={`/moments/${encodeURIComponent(featured.id)}`}
                className="group relative isolate mt-4 flex min-h-[360px] flex-col justify-end overflow-hidden rounded-card border border-line bg-[#071f2b] text-white shadow-card sm:min-h-[440px]"
              >
                <MomentCover
                  src={featured.coverUrl}
                  alt={featured.title}
                  className="absolute inset-0 -z-10 transition-transform duration-700 group-hover:scale-[1.03]"
                  sizes="(max-width: 1120px) 100vw, 1120px"
                />
                <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,rgba(7,31,43,0.95)_0%,rgba(7,31,43,0.7)_40%,rgba(7,31,43,0.1)_78%)]" />
                <div className="relative max-w-[760px] p-5 sm:p-8">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white/95 px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.14em] text-pine">
                      Featured Moment
                    </span>
                    {featured.momentOfMonth && (
                      <span className="rounded-full border border-white/30 bg-white/10 px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.14em] text-white backdrop-blur-sm">
                        Moment of the Month
                      </span>
                    )}
                    <MomentCategoryPill category={featured.category} className="border-white/25 bg-white/10 text-white" />
                  </div>
                  <h3 className="display mt-3 text-[28px] font-semibold leading-[1.03] tracking-[-0.03em] sm:text-[38px]">{featured.title}</h3>
                  <p className="mt-2 max-w-[60ch] text-[13px] leading-relaxed text-white/80 line-clamp-3 sm:text-[14px]">{featured.summary}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <MomentDateLabel momentDate={featured.momentDate} publishedAt={featured.publishedAt ?? featured.publishAt} className="text-white/80" />
                    {featured.momentDate && featured.momentDate >= Date.now() && <MomentCountdown target={featured.momentDate} />}
                    <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-white">
                      Read the story <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </div>
              </Link>
            </section>
          )}

          {/* On This Day */}
          {onThisDay.length > 0 && (
            <section className="mt-10" aria-labelledby="moments-on-this-day">
              <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-accent">
                <CalendarDays className="size-3.5" aria-hidden /> On this day
              </p>
              <h2 id="moments-on-this-day" className="display mt-1 text-[20px] font-semibold tracking-[-0.02em] text-fg">
                A memory from an earlier year
              </h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {onThisDay.map((moment) => (
                  <MomentCard key={moment.id} moment={moment} />
                ))}
              </div>
            </section>
          )}

          {/* Upcoming */}
          {upcoming.length > 0 && (
            <section className="mt-10" aria-labelledby="moments-upcoming">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-accent">On the horizon</p>
              <h2 id="moments-upcoming" className="display mt-1 text-[20px] font-semibold tracking-[-0.02em] text-fg">
                Upcoming moments
              </h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {upcoming.slice(0, 6).map((moment) => (
                  <article key={moment.id} className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4 shadow-card">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <MomentCategoryPill category={moment.category} />
                      {moment.momentOfMonth && (
                        <span className="rounded-full bg-pine/10 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.08em] text-pine">
                          Moment of the Month
                        </span>
                      )}
                    </div>
                    <Link to={`/moments/${encodeURIComponent(moment.id)}`} className="display text-[16px] font-semibold leading-tight tracking-[-0.02em] text-fg hover:text-accent">
                      {moment.title}
                    </Link>
                    <MomentDateLabel momentDate={moment.momentDate} />
                    {moment.momentDate && <MomentCountdown target={moment.momentDate} />}
                    <p className="line-clamp-2 text-[12.5px] leading-relaxed text-muted">{moment.summary}</p>
                    {moment.tripUrl && (
                      <Link to={moment.tripUrl} className="inline-flex w-fit items-center gap-1 text-[12px] font-semibold text-pine hover:underline">
                        Related hike: {moment.tripTitle} <ArrowRight className="size-3.5" aria-hidden />
                      </Link>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* Browse and filter */}
          <section className="mt-12" aria-labelledby="moments-collection">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-accent">The collection</p>
            <h2 id="moments-collection" className="display mt-1 text-[24px] font-semibold tracking-[-0.025em] text-fg sm:text-[28px]">
              Recently published stories &amp; the archive
            </h2>

            <div className="mt-4 grid gap-3 rounded-card border border-line bg-surface p-4 shadow-card sm:grid-cols-[1fr_170px]">
              <label className="relative block">
                <span className="sr-only">Search moments</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by title or keyword"
                  className="pl-9"
                />
              </label>
              <label className="block">
                <span className="sr-only">Filter by year</span>
                <Select value={year} onChange={(e) => setYear(e.target.value)}>
                  <option value="all">All years</option>
                  {years.map((y) => (
                    <option key={y} value={String(y)}>
                      {y}
                    </option>
                  ))}
                </Select>
              </label>
              <div className="flex flex-wrap gap-1.5 sm:col-span-2">
                <button
                  type="button"
                  onClick={() => setCategory('all')}
                  className={cx(
                    'h-8 rounded-control px-3 text-[12px] font-medium transition-colors',
                    category === 'all' ? 'bg-pine text-white' : 'border border-line-strong bg-surface text-muted hover:text-fg',
                  )}
                >
                  All moments
                </button>
                {MOMENT_CATEGORIES.map((cat) => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setCategory(cat.key)}
                    className={cx(
                      'h-8 rounded-control px-3 text-[12px] font-medium transition-colors',
                      category === cat.key ? 'bg-pine text-white' : 'border border-line-strong bg-surface text-muted hover:text-fg',
                    )}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {filtered.length === 0 ? (
              <div className="mt-5">
                <MomentEmpty>
                  <p className="text-[13.5px] font-semibold text-fg">No moments match those filters</p>
                  <p className="mt-1">Try another keyword, category or year.</p>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                    onClick={() => {
                      setQuery('')
                      setCategory('all')
                      setYear('all')
                    }}
                  >
                    Clear filters
                  </Button>
                </MomentEmpty>
              </div>
            ) : (
              <div className="mt-5 space-y-10">
                {byYear.map(([y, list]) => (
                  <div key={y}>
                    <div className="flex items-baseline gap-3 border-b border-line pb-2">
                      <h3 className="display text-[22px] font-semibold tracking-[-0.02em] text-fg">{y === 0 ? 'Undated' : y}</h3>
                      <span className="text-[12px] text-muted">{list.length} {list.length === 1 ? 'memory' : 'memories'}</span>
                    </div>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {list.map((moment, index) => (
                        <MomentCard key={moment.id} moment={moment} large={index === 0 && list.length > 2} />
                      ))}
                    </div>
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
