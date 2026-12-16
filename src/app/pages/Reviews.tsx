import { ArrowRight, ExternalLink, Images, LoaderCircle, PenLine, Quote, Star } from 'lucide-react'
import { Link } from 'react-router'

import { useReviews, useSiteContent } from '../lib/api'
import { DEFAULT_SITE_CONTENT } from '../../shared/site-content'
import { initials, relativeTime } from '../lib/format'
import { GOOGLE_REVIEWS } from '../../shared/community'
import type { ReviewsData } from '../../shared/types'

const thumb = (n: number, width: 480 | 960 = 480) => `/gallery/thumbs/adventur-next-${String(n).padStart(2, '0')}-${width}.webp`

/** Themes that come up again and again in the reviews below. */
const HIGHLIGHTS = [
  { emoji: '🎉', label: 'Free, every weekend' },
  { emoji: '🧑‍🤝‍🧑', label: 'Patient, friendly guides' },
  { emoji: '🌱', label: 'Beginners looked after' },
  { emoji: '🏔️', label: 'Routes worth the climb' },
  { emoji: '🫶', label: 'Feels like family' },
]

const GALLERY_STRIP = [thumb(26), thumb(7), thumb(44)]

function fallbackData(): ReviewsData {
  return {
    live: false,
    rating: GOOGLE_REVIEWS.rating,
    total: GOOGLE_REVIEWS.total,
    listingUrl: GOOGLE_REVIEWS.listingUrl,
    writeReviewUrl: GOOGLE_REVIEWS.writeReviewUrl,
    reviews: [],
  }
}

function Stars({ value, className = 'size-3.5' }: { value?: number; className?: string }) {
  const rating = Math.max(0, Math.min(5, Math.round(value ?? 5)))
  return (
    <span className="inline-flex items-center gap-0.5 text-[#d99a2b]" aria-label={`${value ?? 5} out of 5 stars`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <Star key={i} className={`${className} ${i < rating ? 'fill-current' : 'fill-transparent opacity-35'}`} aria-hidden />
      ))}
    </span>
  )
}

function Avatar({ name, photoUrl }: { name: string; photoUrl?: string }) {
  if (photoUrl) {
    return <img src={photoUrl} alt="" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded-full bg-raised object-cover" />
  }
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-pine/10 text-[12.5px] font-semibold text-pine">
      {initials(name)}
    </span>
  )
}

type Review = ReviewsData['reviews'][number]

function ReviewCard({ review, featured, live }: { review: Review; featured?: boolean; live: boolean }) {
  return (
    <figure
      className={`flex flex-col rounded-card border border-line bg-surface shadow-card ${
        featured ? 'p-5 sm:p-6' : 'p-4'
      }`}
    >
      <div className="flex items-start gap-3">
        <Avatar name={review.name} photoUrl={review.profilePhotoUrl} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold">{review.name}</p>
          <p className="text-[11px] text-faint">
            {review.createdAt ? relativeTime(review.createdAt * 1000) : review.timeDescription || 'Google review'}
          </p>
        </div>
        <Stars value={review.rating} className={featured ? 'size-4' : 'size-3.5'} />
      </div>

      <Quote className={`mt-3.5 size-4 text-pine/35 ${featured ? 'sm:mt-4' : ''}`} aria-hidden />

      <blockquote
        className={`mt-1.5 leading-relaxed text-fg/90 ${
          featured ? 'text-[14px] sm:text-[15px]' : 'text-[12.5px]'
        }`}
      >
        “{review.text || 'Rated on Google.'}”
      </blockquote>

      {featured && (
        <figcaption className="mt-auto flex items-center gap-1.5 pt-4 text-[11px] text-faint">
          <span className="inline-grid size-4 place-items-center rounded-full bg-white text-[9px] font-bold text-[#4285f4] shadow-[0_0_0_1px_rgb(0_0_0/0.06)]">
            G
          </span>
          {live ? 'Posted on Google' : 'Posted by a registered member'}
        </figcaption>
      )}
    </figure>
  )
}

export function Reviews() {
  const { data, isPending, isError } = useReviews()
  const { data: site } = useSiteContent()
  const c = site ?? DEFAULT_SITE_CONTENT
  const view = data ?? (!isPending && isError ? fallbackData() : null)
  const loading = isPending && !data

  if (loading || !view) {
    return (
      <div className="mx-auto max-w-[1120px] px-5 py-10 sm:px-8">
        <div className="flex items-center justify-center gap-2 text-[13.5px] text-muted">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading reviews…
        </div>
      </div>
    )
  }

  const [featured, ...rest] = view.reviews
  const stats = [
    { label: 'Average rating', value: view.rating.toFixed(1), suffix: '/ 5', emoji: '⭐' },
    { label: 'Google reviews', value: String(view.total), suffix: '', emoji: '💬' },
    {
      label: 'Last synced',
      value: view.syncedAt ? relativeTime(view.syncedAt) : '—',
      suffix: '',
      emoji: '🔄',
    },
    { label: 'Walking since', value: '2019', suffix: '', emoji: '🗓️' },
  ]

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-card bg-pine text-white shadow-card">
        <img src={thumb(33, 960)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-35" loading="eager" decoding="async" />
        <div className="absolute inset-0 bg-gradient-to-r from-pine via-pine/88 to-pine/35" />
        <div className="relative px-5 py-7 sm:px-8 sm:py-8">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] backdrop-blur-sm">
            <span className="grid size-3.5 place-items-center rounded-full bg-white text-[9px] font-bold text-[#4285f4]">G</span>
            {view.live ? 'Live from Google' : 'From registered members'}
          </span>

          <h1 className="display mt-3 text-[28px] font-semibold leading-[1.08] tracking-[-0.025em] sm:text-[36px]">{c.reviewsPageTitle}</h1>
          <p className="mt-2 max-w-[560px] text-[13.5px] leading-relaxed text-white/82 sm:text-[14.5px]">
            {c.reviewsPageIntro}
          </p>

          <div className="mt-4">
            <p className="flex items-baseline gap-1.5">
              <span className="display text-[40px] font-semibold leading-none tabular-nums">{view.rating.toFixed(1)}</span>
              <span className="text-[12px] text-white/60">/ 5</span>
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <Stars value={view.rating} className="size-4" />
              <span className="text-[11.5px] text-white/65">
                {view.total} reviews on Google Maps{view.syncedAt ? ` · synced ${relativeTime(view.syncedAt)}` : ''}
              </span>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <a
              href={view.writeReviewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center gap-1.5 rounded-control bg-white px-4 text-[12.5px] font-semibold text-pine transition-colors hover:bg-white/90"
            >
              <PenLine className="size-4" /> Write a review
            </a>
            <a
              href={view.listingUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center gap-1.5 rounded-control border border-white/25 bg-white/10 px-4 text-[12.5px] font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/15"
            >
              Read all on Google <ExternalLink className="size-3.5" />
            </a>
          </div>
        </div>
      </section>

      {/* By the numbers */}
      <section className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-tile border border-line bg-surface px-3 py-2.5 shadow-card">
            <p className="text-[10px] font-semibold uppercase tracking-[0.09em] text-faint">
              <span aria-hidden className="mr-1">
                {stat.emoji}
              </span>
              {stat.label}
            </p>
            <p className="display mt-0.5 text-[19px] font-semibold leading-none tabular-nums">
              {stat.value}
              {stat.suffix && <span className="ml-0.5 text-[11px] font-medium text-faint">{stat.suffix}</span>}
            </p>
          </div>
        ))}
      </section>

      {/* Themes */}
      <section className="mt-5 rounded-tile border border-line bg-surface-2/60 px-3.5 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-faint">What hikers mention most</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {HIGHLIGHTS.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] font-medium text-fg">
              <span aria-hidden>{item.emoji}</span>
              {item.label}
            </span>
          ))}
          <span key="engaged" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] font-medium text-fg">
            <span aria-hidden>👥</span>
            {view.reviews.length} engaged hikers
          </span>

        </div>
      </section>

      {/* Reviews */}
      <section className="mt-6">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="display text-[19px] font-semibold tracking-[-0.02em]">{view.live ? c.reviewsSectionTitleLive : c.reviewsSectionTitleFeatured}</h2>
            <p className="mt-0.5 text-[12px] text-muted">
              {view.live ? 'The latest words from the Google Maps listing.' : 'Written by registered members about their hikes.'}
            </p>
          </div>
          <span className="hidden text-[11.5px] text-faint sm:block">{view.reviews.length} reviews</span>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {featured && <div className="sm:col-span-2"><ReviewCard review={featured} featured live={view.live} /></div>}
          {rest.map((review, index) => (
            <ReviewCard key={`${review.name}-${index}`} review={review} live={view.live} />
          ))}
          {!featured && (
            <p className="rounded-card border border-dashed border-line bg-surface px-4 py-6 text-center text-[12.5px] text-muted sm:col-span-2">
              No member reviews yet. Join a hike and share yours after it.{' '}
              <a href={view.listingUrl} target="_blank" rel="noreferrer" className="font-medium text-pine underline">
                Read them on Google
              </a>
              .
            </p>
          )}
        </div>

        {view.live && (
          <p className="mt-2.5 text-[11px] text-faint">
            Google shares a handful of the newest reviews with other sites; the rest are on{' '}
            <a href={view.listingUrl} target="_blank" rel="noreferrer" className="font-medium text-pine underline">
              our Google Maps listing
            </a>
            .
          </p>
        )}
      </section>

      {/* Photos */}
      <section className="mt-6">
        <div className="flex items-end justify-between gap-3">
          <h2 className="display text-[19px] font-semibold tracking-[-0.02em]">From our hikes 📷</h2>
          <Link to="/gallery" className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-muted transition-colors hover:text-fg">
            Photo gallery <ArrowRight className="size-3.5" />
          </Link>
        </div>
        <div className="mt-2.5 grid grid-cols-3 gap-2">
          {GALLERY_STRIP.map((src) => (
            <img key={src} src={src} alt="Adventur Next hikers on a group hike" className="h-[92px] w-full rounded-tile object-cover sm:h-[130px]" loading="lazy" decoding="async" />
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="mt-6 rounded-card bg-pine px-5 py-6 text-white shadow-card sm:px-7">
        <h2 className="display text-[19px] font-semibold tracking-[-0.02em]">{c.reviewsCtaTitle}</h2>
        <p className="mt-1.5 max-w-[600px] text-[12.5px] leading-relaxed text-white/80">
          {c.reviewsCtaBody}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href={view.writeReviewUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-control bg-white px-4 text-[12.5px] font-semibold text-pine transition-colors hover:bg-white/90"
          >
            <PenLine className="size-4" /> Leave a Google review
          </a>
          <a
            href={view.listingUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-control border border-white/25 bg-white/10 px-4 text-[12.5px] font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/15"
          >
            <Images className="size-4" /> See the listing
          </a>
        </div>
      </section>

      <p className="mt-4 text-[11px] leading-relaxed text-faint">
        {view.live
          ? 'Rating and reviews load live from Google Places when the site’s Places API key is configured. The full list always opens on Google Maps.'
          : 'The rating and count on this page come from the group’s Google listing. The written reviews above are from registered members about their hikes. Google reviews also open on Google Maps.'}
      </p>
    </div>
  )
}
