import { ArrowLeft, ArrowRight, ExternalLink, Mountain } from 'lucide-react'
import { Link, useParams } from 'react-router'

import { MOMENT_CATEGORY_LABEL, MOMENT_TAGLINE } from '../../shared/moments'
import { MomentCategoryPill, MomentCountdown, MomentCover, MomentDateLabel, MomentStory } from '../components/MomentVisuals'
import { initSeoMeta } from '../components/SeoMeta'
import { Button, Skeleton } from '../components/ui'
import { useMoment } from '../lib/moments-api'

export function MomentDetail() {
  const { id } = useParams()
  const { data, isLoading, isError } = useMoment(id)
  const moment = data?.moment

  initSeoMeta({
    title: moment ? `${moment.title} · Adventur Next Moments` : 'A moment · Adventur Next',
    description: moment?.summary || MOMENT_TAGLINE,
    type: 'article',
    images: moment?.coverUrl ? [moment.coverUrl] : undefined,
  })

  if (isLoading) {
    return (
      <div className="mx-auto max-w-[900px] space-y-4 px-5 py-8 sm:px-8">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-[360px] rounded-card" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-40" />
      </div>
    )
  }

  if (isError || !moment) {
    return (
      <div className="mx-auto max-w-[680px] px-5 py-14 text-center sm:px-8">
        <Mountain className="mx-auto size-8 text-faint" aria-hidden />
        <h1 className="display mt-3 text-[24px] font-semibold tracking-[-0.02em] text-fg">This moment is not available</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          It may not be published yet, or the link may be old. Explore the collection for every published story.
        </p>
        <Link to="/moments" className="mt-4 inline-flex">
          <Button variant="secondary">
            <ArrowLeft className="size-4" /> All Moments
          </Button>
        </Link>
      </div>
    )
  }

  const isUpcoming = Boolean(moment.momentDate && moment.momentDate >= Date.now())

  return (
    <article className="mx-auto max-w-[980px] px-5 pb-16 pt-6 sm:px-8 sm:pt-8">
      <Link to="/moments" className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent hover:underline">
        <ArrowLeft className="size-3.5" aria-hidden /> Back to all Moments
      </Link>

      <header className="mt-4">
        <div className="flex flex-wrap items-center gap-2">
          <MomentCategoryPill category={moment.category} />
          {(moment.isFeatured || moment.homepageFeatured) && (
            <span className="rounded-full bg-pine/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-pine">
              Featured Moment
            </span>
          )}
          {moment.momentOfMonth && (
            <span className="rounded-full bg-cta/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-cta">
              Moment of the Month
            </span>
          )}
        </div>
        <h1 className="display mt-3 max-w-[26ch] text-[30px] font-semibold leading-[1.04] tracking-[-0.035em] text-fg sm:text-[44px]">
          {moment.title}
        </h1>
        <p className="mt-3 max-w-[64ch] text-[14px] leading-relaxed text-muted sm:text-[15px]">{moment.summary}</p>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-y border-line py-3">
          <MomentDateLabel momentDate={moment.momentDate} publishedAt={moment.publishedAt ?? moment.publishAt} />
          <span className="text-[11.5px] text-faint">
            {MOMENT_CATEGORY_LABEL[moment.category] ?? 'Moment'}
            {moment.publishedAt ? ` · Published ${new Date(moment.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}
          </span>
          {isUpcoming && moment.momentDate && <MomentCountdown target={moment.momentDate} />}
        </div>
      </header>

      <div className="mt-5 overflow-hidden rounded-card border border-line bg-surface-2 shadow-card">
        <div className="relative aspect-[16/9] max-h-[520px] w-full">
          <MomentCover src={moment.coverUrl} alt={moment.title} className="absolute inset-0" sizes="(max-width: 980px) 100vw, 980px" />
        </div>
        {!moment.coverUrl && (
          <p className="border-t border-line px-4 py-2 text-[11px] text-faint">
            Illustrative editorial image. Community photographs appear when an administrator uploads one.
          </p>
        )}
      </div>

      <div className="mt-7 grid gap-7 lg:grid-cols-[1fr_260px]">
        <div className="min-w-0">
          <MomentStory body={moment.body} />
        </div>
        <aside className="h-fit space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-faint">Moment details</p>
          <dl className="space-y-2 text-[12.5px]">
            <div>
              <dt className="text-faint">Category</dt>
              <dd className="font-medium text-fg">{MOMENT_CATEGORY_LABEL[moment.category] ?? 'Moment'}</dd>
            </div>
            {moment.momentDate && (
              <div>
                <dt className="text-faint">Date of moment</dt>
                <dd className="font-medium text-fg">{new Date(moment.momentDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</dd>
              </div>
            )}
            {moment.externalUrl && (
              <div>
                <dt className="text-faint">Reference</dt>
                <dd>
                  <a
                    href={moment.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
                  >
                    Open reference <ExternalLink className="size-3.5" aria-hidden />
                  </a>
                </dd>
              </div>
            )}
            {moment.tripUrl && moment.tripTitle && (
              <div>
                <dt className="text-faint">Related hike or event</dt>
                <dd>
                  <Link to={moment.tripUrl} className="inline-flex items-center gap-1 font-semibold text-pine hover:underline">
                    {moment.tripTitle} <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                </dd>
              </div>
            )}
          </dl>
          {!moment.externalUrl && !moment.tripUrl && (
            <p className="text-[11.5px] leading-relaxed text-faint">No link is attached to this moment.</p>
          )}
        </aside>
      </div>

      {moment.photoUrls.length > 0 && (
        <section className="mt-10">
          <h2 className="display text-[20px] font-semibold tracking-[-0.02em] text-fg">More photographs</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {moment.photoUrls.map((url, index) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="block overflow-hidden rounded-card border border-line bg-surface-2 shadow-card"
              >
                <img
                  src={url}
                  alt={`${moment.title} photograph ${index + 1}`}
                  loading="lazy"
                  decoding="async"
                  className="aspect-[4/3] w-full object-cover transition-transform duration-500 hover:scale-[1.03]"
                />
              </a>
            ))}
          </div>
        </section>
      )}

      <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
        <p className="text-[12px] italic text-muted">{MOMENT_TAGLINE}</p>
        <Link to="/moments" className="inline-flex">
          <Button variant="secondary">
            <ArrowLeft className="size-4" /> Back to all Moments
          </Button>
        </Link>
      </div>
    </article>
  )
}
