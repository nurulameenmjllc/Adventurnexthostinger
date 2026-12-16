import { ArrowRight, Camera, Medal, Star } from 'lucide-react'
import { Link } from 'react-router'

import { Card, EmptyState, PageHeader, Skeleton } from '../components/ui'
import { useGallery, useHiker, useMe } from '../lib/api'

/** Badges come from the logbook rules, so every card here is one the hiker earned. */
export function Trailblazers() {
  const { data: me } = useMe()
  const { data: profile, isLoading } = useHiker(me?.hiker.sub)
  const { data: gallery, isLoading: galleryLoading } = useGallery()

  const badges = profile?.badges ?? []
  const next = profile?.nextBadge ?? null
  const photos = (gallery?.items ?? []).slice(0, 8)

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="Your Trailblazer Journey"
        subtitle="The badges your logbook has earned, and photos from the community's hikes."
        actions={
          me?.hiker.sub ? (
            <Link
              to={`/hikers/${encodeURIComponent(me.hiker.sub)}`}
              className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent"
            >
              Open profile <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ) : undefined
        }
      />

      <section className="mt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[14px] font-semibold">Your badges</h2>
          {!isLoading && (
            <span className="text-[11.5px] text-muted">
              {badges.length} earned
            </span>
          )}
        </div>

        {isLoading ? (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-[116px] rounded-card" />
            ))}
          </div>
        ) : badges.length === 0 ? (
          <EmptyState
            icon={<Medal className="size-6" />}
            title="No badges yet"
            description="Badges are awarded from your logbook. Log your first hike and First steps lands here."
            action={
              <Link to="/logbook" className="text-[12.5px] font-semibold text-accent">
                Add a logbook entry
              </Link>
            }
          />
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {badges.map((badge) => (
              <Card key={badge.key} className="p-4">
                <span className="grid size-9 place-items-center rounded-full bg-pine/[0.1] text-pine">
                  <Medal className="size-4" aria-hidden />
                </span>
                <h3 className="mt-2 text-[13.5px] font-semibold text-fg">{badge.label}</h3>
                <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{badge.detail}</p>
                <p className="mt-2 inline-flex items-center gap-1 rounded-[6px] bg-accent-soft px-2 py-1 text-[11px] font-semibold text-pine">
                  <Star className="size-3 fill-pine" aria-hidden /> Earned
                </p>
              </Card>
            ))}
          </div>
        )}

        {next && (
          <Card className="mt-2.5 p-4">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-faint">Next badge</p>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[13.5px] font-semibold text-fg">{next.label}</h3>
              <span className="text-[11.5px] text-muted">{next.remainingLabel}</span>
            </div>
            <p className="mt-0.5 text-[12px] text-muted">{next.detail}</p>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: `${Math.max(4, Math.round(next.progress * 100))}%` }}
              />
            </div>
            <p className="mt-1 text-[11px] tabular-nums text-faint">
              {next.have} of {next.need} {next.unit}
            </p>
          </Card>
        )}
      </section>

      <section className="mt-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[14px] font-semibold">Gallery highlights</h2>
          <Link to="/gallery" className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent">
            View all photos <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>

        {galleryLoading ? (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="aspect-[4/3] rounded-tile" />
            ))}
          </div>
        ) : photos.length === 0 ? (
          <EmptyState
            icon={<Camera className="size-6" />}
            title="No photos yet"
            description="Photos uploaded to the gallery and to hikes appear here."
            action={
              <Link to="/gallery" className="text-[12.5px] font-semibold text-accent">
                Open the gallery
              </Link>
            }
          />
        ) : (
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {photos.map((photo) => (
              <li key={photo.id}>
                <Link
                  to="/gallery"
                  className="group relative block aspect-[4/3] overflow-hidden rounded-tile bg-raised"
                >
                  <img
                    src={photo.src}
                    alt={photo.caption || photo.tripTitle || 'Community hike photo'}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
                  />
                  {(photo.caption || photo.tripTitle) && (
                    <span className="absolute inset-x-0 bottom-0 bg-black/60 p-2 text-[10.5px] font-medium text-white">
                      {photo.caption || photo.tripTitle}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
