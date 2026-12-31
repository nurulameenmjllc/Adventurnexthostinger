import { ArrowRight, Sparkles } from 'lucide-react'
import { Link } from 'react-router'

import { MOMENT_TAGLINE } from '../../shared/moments'
import { useMomentsFeed } from '../lib/moments-api'
import { MomentCategoryPill, MomentCountdown, MomentCover, MomentDateLabel } from './MomentVisuals'

/**
 * THE ADVENTUR NEXT MOMENTS — homepage editorial section.
 * Shows published, in-window posts only. Hides itself when none are eligible.
 */
export function HomeMoments() {
  const { data } = useMomentsFeed()
  const items = data?.items ?? []
  if (items.length === 0) return null
  const featured = data?.featured ?? null
  if (!featured) return null

  const used = new Set([featured.id])
  const secondary = [...(data?.upcoming ?? []), ...(data?.recent ?? [])]
    .filter((moment) => {
      if (used.has(moment.id)) return false
      used.add(moment.id)
      return true
    })
    .slice(0, 3)

  const nextUpcoming = data?.upcoming?.[0] ?? null
  const featuredUpcoming = featured.momentDate && featured.momentDate >= Date.now() ? featured.momentDate : null

  return (
    <section className="mt-12" aria-labelledby="home-moments-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-accent">
            <Sparkles className="size-3.5" aria-hidden /> The Adventur Next Moments
          </p>
          <h2 id="home-moments-heading" className="display mt-1.5 max-w-[22ch] text-[26px] font-semibold leading-[1.05] tracking-[-0.03em] text-fg sm:text-[34px]">
            Every moment has a story.
          </h2>
          <p className="mt-1.5 max-w-[60ch] text-[13px] leading-relaxed text-muted">{MOMENT_TAGLINE}</p>
        </div>
        <Link
          to="/moments"
          className="inline-flex items-center gap-1.5 rounded-control border border-line-strong bg-surface px-3.5 py-2 text-[12.5px] font-semibold text-fg transition-colors hover:border-pine/35 hover:text-accent"
        >
          Explore All Moments <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1.45fr_1fr]">
        {/* Featured Moment */}
        <Link
          to={`/moments/${encodeURIComponent(featured.id)}`}
          className="group relative isolate flex min-h-[340px] flex-col justify-end overflow-hidden rounded-card border border-line bg-[#071f2b] text-white shadow-card sm:min-h-[420px]"
        >
          <MomentCover
            src={featured.coverUrl}
            alt={featured.title}
            className="absolute inset-0 -z-10 transition-transform duration-700 group-hover:scale-[1.03]"
            sizes="(max-width: 1024px) 100vw, 720px"
          />
          <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,rgba(7,31,43,0.95)_0%,rgba(7,31,43,0.72)_38%,rgba(7,31,43,0.12)_75%)]" />
          <div className="relative p-5 sm:p-7">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-white/95 px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.14em] text-pine">
                Featured Moment
              </span>
              {featured.momentOfMonth && (
                <span className="rounded-full border border-white/30 bg-white/10 px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.14em] text-white backdrop-blur-sm">
                  Moment of the Month
                </span>
              )}
              <span className="rounded-full border border-white/25 bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-white/85 backdrop-blur-sm">
                {featured.category === 'family'
                  ? 'Our Family'
                  : featured.category === 'uae'
                    ? 'UAE & Around Us'
                    : featured.category === 'world'
                      ? 'World Celebrations'
                      : featured.category === 'nature'
                        ? 'Nature & Adventure'
                        : featured.category === 'happenings'
                          ? 'World Happenings'
                          : 'Memories & Throwbacks'}
              </span>
            </div>
            <h3 className="display mt-3 max-w-[24ch] text-[25px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[34px]">
              {featured.title}
            </h3>
            <p className="mt-2 max-w-[56ch] text-[13px] leading-relaxed text-white/78 line-clamp-3">{featured.summary}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-white/80">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium">
                {featured.momentDate ? new Date(featured.momentDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : null}
              </span>
              {featuredUpcoming && <MomentCountdown target={featuredUpcoming} className="text-white" />}
              <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-white">
                Read the story <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </div>
        </Link>

        {/* Secondary moments */}
        <div className="grid gap-3">
          {secondary.length > 0 ? (
            secondary.map((moment) => (
              <Link
                key={moment.id}
                to={`/moments/${encodeURIComponent(moment.id)}`}
                className="group grid grid-cols-[112px_1fr] overflow-hidden rounded-card border border-line bg-surface shadow-card transition-shadow hover:shadow-pop sm:grid-cols-[150px_1fr]"
              >
                <div className="relative min-h-[104px] overflow-hidden bg-surface-2">
                  <MomentCover src={moment.coverUrl} alt={moment.title} className="absolute inset-0 transition-transform duration-500 group-hover:scale-[1.05]" sizes="180px" />
                </div>
                <div className="flex min-w-0 flex-col justify-center gap-1 p-3 sm:p-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <MomentCategoryPill category={moment.category} />
                    {moment.momentOfMonth && (
                      <span className="rounded-full bg-pine/10 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.08em] text-pine">
                        Moment of the Month
                      </span>
                    )}
                  </div>
                  <p className="display line-clamp-2 text-[15px] font-semibold leading-tight tracking-[-0.02em] text-fg group-hover:text-accent">
                    {moment.title}
                  </p>
                  <MomentDateLabel momentDate={moment.momentDate} publishedAt={moment.publishedAt ?? moment.publishAt} />
                </div>
              </Link>
            ))
          ) : (
            <Link
              to="/moments"
              className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface p-5 shadow-card transition-colors hover:border-pine/30"
            >
              <span>
                <span className="block text-[13.5px] font-semibold text-fg">Open the Moments collection</span>
                <span className="mt-0.5 block text-[12px] text-muted">Upcoming celebrations, recent stories and the annual archive.</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-accent" aria-hidden />
            </Link>
          )}
          {nextUpcoming && nextUpcoming.id !== featured.id && nextUpcoming.momentDate && (
            <div className="rounded-card border border-line bg-surface px-4 py-3 shadow-card">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">Next celebration</p>
              <p className="mt-1 truncate text-[13px] font-semibold text-fg">{nextUpcoming.title}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <MomentDateLabel momentDate={nextUpcoming.momentDate} />
                <MomentCountdown target={nextUpcoming.momentDate} />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
