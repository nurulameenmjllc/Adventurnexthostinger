import { ArrowRight,
  CalendarDays,
  Camera,
  ChevronRight,
  Compass,
  MapPin,
  Mountain,
  Plus,
  Quote,
  Route,
  Star,
  TrendingUp,
  Users,
  MessageCircle,
  Leaf,
} from 'lucide-react'
import { BrandLockup } from '../components/Brand'
import { Link } from 'react-router'
import type { ReactNode } from 'react'
import { initSeoMeta } from '../components/SeoMeta'
import { LogRow } from '../components/logs'
import { DateBlock, DifficultyChip, MountainScene, TrailCard, Under18Chip } from '../components/trail'
import { Card, EmptyState, Skeleton } from '../components/ui'
import { KitChecklist } from '../components/WeatherWidget'
import { HomeNewsSidebar } from '../components/HomeNewsSidebar'
import { useHallHome, useBrand, useHome, useMe, useGallery, usePhotoMonthHome, useSiteContent, useLeaveNoTrace } from '../lib/api'
import { cx } from '../lib/cx'
import { count, fullDateIn, km, timeOfDayIn, untilLabel } from '../lib/format'
import { galleryThumb } from '../lib/images'
import { mapsLabel } from '../../shared/maps'
import {
  ADVENTURES,
  DEFAULT_CATEGORY_TILES,
  DEFAULT_PHOTO_BAND,
  GALLERY,
  GOOGLE_REVIEWS,
} from '../../shared/community'
import { DEFAULT_SITE_CONTENT, isFeatureHidden } from '../../shared/site-content'
import { TRIP_CATEGORY_LABEL, type TripCategory } from '../../shared/types'

const photo = (n: number, width: 480 | 960 = 960) =>
  `/gallery/thumbs/adventur-next-${String(n).padStart(2, '0')}-${width}.webp`

/** One landscape photo per adventure type, so the featured card matches its label. */
const CATEGORY_PHOTO: Record<TripCategory, number> = { hike: 7, urban: 1, social: 26 }

function Eyebrow({ children, light }: { children: ReactNode; light?: boolean }) {
  return (
    <p
      className={cx(
        'flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.18em]',
        light ? 'text-white/60' : 'text-accent',
      )}
    >
      <span className={cx('h-px w-6', light ? 'bg-white/30' : 'bg-accent/40')} aria-hidden />
      {children}
    </p>
  )
}

/** Topographic contour lines, the outdoor-poster texture used behind dark panels. */
function Contours({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 1200 600"
      preserveAspectRatio="none"
      className={cx('pointer-events-none text-white', className)}
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
    >
      <path d="M-40 486 C 150 404 268 512 430 448 S 720 366 884 426 S 1100 508 1240 444" opacity="0.09" />
      <path d="M-40 516 C 170 438 280 540 448 476 S 736 398 900 456 S 1110 536 1240 474" opacity="0.08" />
      <path d="M-40 548 C 190 470 300 568 466 506 S 750 430 916 486 S 1120 564 1240 504" opacity="0.07" />
      <path d="M-40 380 C 140 318 250 412 408 356 S 690 286 856 338 S 1080 408 1240 352" opacity="0.06" />
      <path d="M-40 312 C 130 258 240 344 396 292 S 676 228 840 276 S 1070 340 1240 288" opacity="0.05" />
    </svg>
  )
}

function SectionHead({ title, sub, to, link }: { title: string; sub?: string; to?: string; link?: string }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="display text-[23px] font-semibold tracking-[-0.025em] text-fg sm:text-[26px]">{title}</h2>
        {sub && <p className="mt-1 max-w-[62ch] text-[13px] leading-relaxed text-muted">{sub}</p>}
      </div>
      {to && link && (
        <Link
          to={to}
          className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent transition-colors hover:text-pine"
        >
          {link} <ArrowRight className="size-3.5" />
        </Link>
      )}
    </div>
  )
}

/** The homepage Photo of the Month card. It renders only when an admin has made the month visible. */
function PhotoMonthCard({ hidden }: { hidden: boolean }) {
  const { data } = usePhotoMonthHome()
  const card = data?.card
  if (hidden || !card) return null
  const deadline = (ts: number) => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return (
    <section className="mt-12 overflow-hidden rounded-card border border-line bg-surface shadow-card" aria-label="Photo of the Month">
      <div className="grid gap-0 sm:grid-cols-[1.1fr_1fr]">
        {card.winner?.src ? (
          <Link to="/photo-of-month" className="block">
            <img src={card.winner.src} alt={card.winner.title} className="h-48 w-full object-cover sm:h-full" loading="lazy" />
          </Link>
        ) : (
          <div className="grid min-h-40 place-items-center bg-surface-2 text-muted">
            <Camera className="size-7" />
          </div>
        )}
        <div className="flex flex-col justify-center gap-2 p-5 sm:p-6">
          <Eyebrow>Photo of the Month</Eyebrow>
          <h2 className="text-[18px] font-semibold leading-tight text-fg">
            {card.winner ? card.winner.title : card.title}
          </h2>
          <p className="text-[13px] text-muted">
            {card.winner
              ? `Winner for ${card.monthLabel} · ${card.winner.photographerName}`
              : card.phase === 'voting'
                ? `Voting is open for ${card.monthLabel} · closes ${deadline(card.votingDeadline)}`
                : card.phase === 'submissions'
                  ? `Submissions close ${deadline(card.submissionDeadline)} · one vote per member`
                  : `${card.monthLabel} · opens soon`}
          </p>
          <Link to="/photo-of-month" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent">
            Open the gallery <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>
    </section>
  )
}


/** The homepage Hall of Fame card. It shows one verified, published recognition. */
function HallOfFameCard({ hidden }: { hidden: boolean }) {
  const { card, centuryHikers } = useHallHome()
  if (hidden || (!card && centuryHikers === 0)) return null
  return (
    <section className="mt-12 overflow-hidden rounded-card border border-[#d8b45a]/35 bg-[#0d2419] text-[#f4efe2] shadow-card" aria-label="Hall of Fame">
      <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0">
          <p className="text-[10.5px] font-semibold tracking-[0.3em] text-[#d8b45a]">HALL OF FAME</p>
          <h2 className="mt-1.5 text-[18px] font-semibold leading-tight">
            {card ? `${card.memberName} · ${card.title}` : 'Century Hikers — 100 Hikes Club'}
          </h2>
          <p className="mt-1 text-[12.5px] text-[#cfc8b8]">
            {card
              ? `${card.hikeCount != null ? `${card.hikeCount} verified hikes · ` : ''}${new Date(card.achievedAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`
              : `${centuryHikers} member${centuryHikers === 1 ? '' : 's'} with 100 or more verified hikes`}
          </p>
        </div>
        <Link to="/hall-of-fame" className="inline-flex shrink-0 items-center gap-1.5 rounded-control border border-[#d8b45a]/40 px-3 py-2 text-[12.5px] font-semibold text-[#d8b45a]">
          Open the Hall of Fame <ArrowRight className="size-3.5" />
        </Link>
      </div>
    </section>
  )
}

/** The homepage environmental impact highlight. Numbers come only from the Leave No Trace board; unrecorded figures read "Not recorded". */
function EnvImpactCard({ hidden }: { hidden: boolean }) {
  const { data } = useLeaveNoTrace()
  if (hidden || !data) return null
  const impact = data.impact
  const fmt = (n: number | null, unit = '') => (n === null ? 'Not recorded' : `${n.toLocaleString('en-GB')}${unit}`)
  const stats: [string, string][] = [
    ['Environmental activities', fmt(impact.activitiesCompleted)],
    ['Clean-up activities', fmt(impact.cleanupActivities)],
    ['Verified volunteers', fmt(impact.verifiedVolunteers)],
    ['Volunteer hours', fmt(impact.recordedHours)],
    ['Waste collected', impact.bagsCollected !== null ? `${impact.bagsCollected} bags` : impact.measuredWeightKg !== null ? `${impact.measuredWeightKg} kg measured` : 'Not recorded'],
    ['UAE locations protected', fmt(impact.locationsCovered)],
  ]
  return (
    <section className="mt-12 overflow-hidden rounded-card border border-[#2f6b4f]/40 bg-[#0d2419] text-[#f4efe2] shadow-card" aria-label="Environmental impact">
      <div className="p-5 sm:p-6">
        <p className="flex items-center gap-2 text-[10.5px] font-semibold tracking-[0.3em] text-[#9fc9ae]">
          <Leaf className="size-4" /> OUR IMPACT. OUR RESPONSIBILITY.
        </p>
        <h2 className="mt-1.5 font-serif text-[20px] leading-tight sm:text-[22px]">Explore Responsibly. Protect Nature. Leave No Trace.</h2>
        <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-[#cfc8b8]">
          Verified environmental contributions by the ADVENTUR NEXT community — clean-ups, conservation and responsible-hiking activities across the UAE.
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {stats.map(([label, value]) => (
            <div key={label} className="rounded-[10px] border border-[#9fc9ae]/20 bg-black/25 px-3 py-2.5">
              <dt className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#9fc9ae]">{label}</dt>
              <dd className="mt-0.5 text-[15px] font-semibold text-[#f4efe2]">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link to="/leave-no-trace" className="inline-flex items-center gap-1.5 rounded-control border border-[#9fc9ae]/50 px-3 py-2 text-[12.5px] font-semibold text-[#cfe8d8]">
            Open the Environmental Impact Dashboard <ArrowRight className="size-3.5" />
          </Link>
          <Link to="/hall-of-fame" className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#d8b45a]">
            Meet our Nature Guardians <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>
    </section>
  )
}

export function Home() {
  // Initialize SEO meta tags
  initSeoMeta({
    title: 'ADVENTUR NEXT | UAE Hiking Community, Guided Hikes & Outdoor Adventures',
    description:
      'Join ADVENTUR NEXT, a free UAE hiking community exploring mountains, wadis and nature trails across Sharjah, RAK, Hatta and the Northern Emirates. Discover upcoming hikes and outdoor adventures.',
    ogTitle: 'ADVENTUR NEXT | UAE Hiking Community',
    ogDescription:
      'Join ADVENTUR NEXT, a free UAE hiking community exploring mountains, wadis and nature trails across Sharjah, RAK, Hatta and the Northern Emirates.',
    images: ['/hero-image.webp'],
    type: 'website',
    twitterId: '@adventurnext',
  })

  const { data, isLoading } = useHome()
  const { data: me } = useMe()
  const { data: site } = useSiteContent()
  const { data: brand } = useBrand()
  // The band shows at most eight, so the page asks for eight instead of reading
  // every uploaded photo.
  const { data: gallery } = useGallery(8)
  // The band mixes the brand's chosen photos with the newest gallery ones, and a
  // photo chosen for the band can also be among those newest ones. The same src
  // twice was the same React key twice — the duplicate-key warning Home logged.
  const bandPhotos = Array.from(
    new Set([...(brand?.photoBand ?? DEFAULT_PHOTO_BAND), ...(gallery?.items ?? []).slice(0, 8).map((item) => item.src)]),
  )
  const c = site ?? DEFAULT_SITE_CONTENT
  const lockup = brand?.homeLockup ?? 'both'
  const wordmarkSize = brand?.homeWordmarkSize ?? 60
  const showTagline = brand?.homeShowTagline !== false
  const firstName = me?.hiker.name.split(' ')[0]
  const isAdmin = Boolean(me?.user.isAdmin)
  const featured = data?.upcoming?.[0]
  // Each section reads its own list from the API. Filtering the shared slice hid
  // a category whose trips fell outside its 12-item window while the count still
  // said there were some.
  // Tiles follow the admin's saved order and photos, falling back to the shipped ones.
  // Only hikes are on the site now, so the tiles show only the hike card.
  const homeTiles = (
    brand?.categoryTiles?.length
      ? brand.categoryTiles.flatMap((tile) => ADVENTURES.filter((adventure) => adventure.key === tile.key))
      : ADVENTURES
  ).filter((tile) => tile.key === 'hike')
  const tilePhoto = (key: string) =>
    brand?.categoryTiles?.find((tile) => tile.key === key)?.photo ??
    DEFAULT_CATEGORY_TILES.find((tile) => tile.key === key)?.photo ??
    photo(7)
  const quotes: Array<{ name: string; quote: string }> = []
  const stats = [
    { label: 'Hikers', value: data ? count(data.stats.members) : '—', icon: <Users /> },
    { label: 'Trails mapped', value: data ? count(data.stats.trails) : '—', icon: <Mountain /> },
    { label: 'Hikes ahead', value: data ? count(data.stats.upcomingTrips) : '—', icon: <CalendarDays /> },
    { label: 'Km logged', value: data ? count(data.stats.kmLogged) : '—', icon: <Route /> },
  ]

  return (
    <div className="pb-0">
      <BrandLockup
        hideMark={lockup !== 'both' && lockup !== 'logo'}
        hideWordmark={lockup === 'logo'}
        hideTagline={!showTagline}
        wordmarkSize={wordmarkSize}
        className="items-center text-center"
      />
      {/* Hero */}
      <section className="relative isolate overflow-hidden bg-[#071f2b]">
        <img
          src={brand?.heroUrl || brand?.heroPhoto || undefined}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-center"
          loading="eager"
          fetchPriority="high"
          decoding="async"
        />
        <div className="absolute inset-0 bg-[linear-gradient(to_top,#071f2b_0%,rgba(7,31,43,0.86)_32%,rgba(7,31,43,0.34)_65%,rgba(7,31,43,0.5)_100%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_85%_10%,rgba(242,227,189,0.16),transparent_60%)]" />
        <Contours className="absolute inset-0 h-full w-full" />

        <div className="relative mx-auto flex min-h-[420px] max-w-[1120px] flex-col justify-end px-5 pb-16 pt-12 sm:min-h-[480px] sm:px-8 sm:pb-20 sm:pt-16">
          <div className="animate-rise max-w-[640px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/85 backdrop-blur-sm">
                <Compass className="size-3.5" /> {c.heroBadge}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/65 backdrop-blur-sm">
                Since 2019
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/65 backdrop-blur-sm">
                Free to join
              </span>
            </div>

            <h1 className="display mt-4 whitespace-nowrap text-[27px] font-semibold leading-[1.02] tracking-[-0.035em] text-white sm:text-[44px] lg:text-[56px]">
              {c.heroTitle}
            </h1>
            <p className="display mt-2 text-[19px] font-medium leading-snug tracking-[-0.02em] text-white/85 sm:text-[25px]">
              {c.heroSubtitle}
            </p>
            <p className="mt-3 max-w-[54ch] text-[14px] leading-relaxed text-white/72 sm:text-[15px]">
              {c.welcomeGreeting.trim()
                ? firstName
                  ? `${c.welcomeGreeting.trim()}, ${firstName}. `
                  : `${c.welcomeGreeting.trim()}. `
                : ''}
              {c.heroIntro}
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Link
                to="/schedule"
                className="inline-flex h-11 items-center gap-2 rounded-control bg-cta px-5 text-[13.5px] font-semibold text-cta-ink shadow-[0_14px_34px_-16px_rgba(234,88,12,0.95)] transition-all hover:-translate-y-px hover:bg-cta-2"
              >
                <Compass className="size-4" /> {c.heroPrimaryLabel}
              </Link>
              <Link
                to="/hikes"
                className="inline-flex h-11 items-center gap-2 rounded-control border border-white/25 bg-white/10 px-4.5 text-[13.5px] font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/15"
              >
                {c.heroSecondaryLabel} <ArrowRight className="size-4" />
              </Link>
              {isAdmin && (
                <Link
                  to="/schedule?plan=1"
                  className="inline-flex h-11 items-center gap-1.5 px-2 text-[12.5px] font-medium text-white/75 transition-colors hover:text-white"
                >
                  <Plus className="size-4" /> Plan a hike
                </Link>
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-white/65">
              <span className="inline-flex items-center gap-1.5">
                <Star className="size-3.5 fill-[#da6f4d] text-[#da6f4d]" /> {GOOGLE_REVIEWS.rating.toFixed(1)} ·{' '}
                {GOOGLE_REVIEWS.total} Google reviews
              </span>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="size-3.5" /> {c.location}
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="mt-6 max-w-[1120px] mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((stat, i) => (
            <div
              key={i}
              className="flex flex-col items-center gap-2 px-2.5 py-2.5 rounded-card border border-line bg-surface shadow-sm sm:gap-3 sm:px-3.5"
            >
              <span
                className="grid size-9 shrink-0 place-items-center rounded-tile bg-pine/[0.07] text-pine [&_svg]:size-4"
              >
                {stat.icon}
              </span>
              <div>
                <p className="display text-[19px] font-semibold leading-none tabular-nums text-fg sm:text-[21px]">
                  {stat.value}
                </p>
                <p className="mt-1 truncate text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">
                  {stat.label}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
        {/* What we do */}
        <section className="mt-12">
          <Eyebrow>What we do</Eyebrow>
          <SectionHead
            title={c.adventuresTitle}
            sub={c.adventuresSub}
          />
          <div className="grid gap-3 sm:grid-cols-3 sm:gap-3">
            {homeTiles.map((item) => (
              <Link
                key={item.key}
                to={`/schedule?category=${item.key}`}
                className="group relative isolate flex h-[172px] flex-col justify-end overflow-hidden rounded-card p-4 text-white shadow-card sm:h-[230px]"
              >
                <img
                  src={tilePhoto(item.key)}
                  alt=""
                  className="absolute inset-0 -z-10 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]"
                  loading="lazy"
                  decoding="async"
                />
                <div className="absolute inset-0 -z-10 bg-gradient-to-t from-[#071f2b] via-[#071f2b]/55 to-[#071f2b]/10" />
                <span className="text-[18px]" aria-hidden>
                  {item.emoji}
                </span>
                <p className="display mt-0.5 text-[18px] font-semibold tracking-[-0.02em]">{item.title}</p>
                <p className="mt-0.5 max-w-[34ch] text-[12px] leading-snug text-white/72">{item.blurb}</p>
                <span className="mt-2 inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#f3c9b8]">
                  See dates
                  <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </Link>
            ))}
          </div>
        </section>

        {/* Next adventure */}
        <section className="mt-12">
          <Eyebrow>On the calendar</Eyebrow>
          <SectionHead
            title={c.upcomingTitle}
            sub={c.upcomingSub}
            to="/schedule"
            link="Full calendar"
          />
          {isLoading ? (
            <Skeleton className="mt-4 h-[260px] rounded-card" />
          ) : featured ? (
            <Link
              to={`/schedule/${featured.id}`}
              className="group grid grid-cols-1 overflow-hidden rounded-card border border-line bg-surface shadow-card transition-shadow hover:shadow-pop sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"
            >
              <div className="relative h-44 sm:h-full">
                <img
                  src={brand?.featuredPhoto ?? photo(CATEGORY_PHOTO[featured.category] ?? 7)}
                  alt=""
                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  loading="lazy"
                  decoding="async"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#071f2b]/75 via-[#071f2b]/15 to-transparent sm:bg-gradient-to-r sm:from-transparent sm:to-[#071f2b]/10" />
                <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-cta px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-cta-ink">
                    {TRIP_CATEGORY_LABEL[featured.category]}
                  </span>
                  <span className="rounded-full bg-white/15 px-2.5 py-1 text-[10.5px] font-semibold text-white backdrop-blur-sm">
                    {untilLabel(featured.meetAt)}
                  </span>
                </div>
                <span className="absolute bottom-3 left-3 text-[11px] font-medium text-white/80 sm:hidden">
                  {fullDateIn(featured.meetAt, featured.timezone)} · {timeOfDayIn(featured.meetAt, featured.timezone)}
                </span>
              </div>

              <div className="flex flex-col p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <span className="hidden sm:block">
                    <DateBlock ts={featured.meetAt} timeZone={featured.timezone} />
                  </span>
                  <div className="min-w-0">
                    <p className="display text-[20px] font-semibold leading-tight tracking-[-0.02em] group-hover:underline sm:text-[23px]">
                      {featured.title}
                    </p>
                    <p className="mt-1 flex items-center gap-1 text-[12.5px] text-muted">
                      <MapPin className="size-3.5 shrink-0" />
                      <span className="truncate">
                        {mapsLabel(featured.meetingPoint ?? '') || featured.trail.name}
                        {featured.trail.region ? ` · ${featured.trail.region}` : ''}
                      </span>
                    </p>
                    <p className="mt-0.5 hidden text-[12px] text-faint sm:block">
                      {fullDateIn(featured.meetAt, featured.timezone)} · {timeOfDayIn(featured.meetAt, featured.timezone)}
                    </p>
                  </div>
                </div>

                <KitChecklist
                  region={featured.trail.region}
                  meetAt={featured.meetAt}
                  category={featured.category}
                  className="mt-3"
                />

                <div className={`mt-4 grid ${featured.category === 'social' ? 'grid-cols-1' : 'grid-cols-3'} gap-2 border-y border-line py-2.5 text-center`}>
                  {[
                    ...(featured.category !== 'social'
                      ? [
                          { icon: <Route />, label: 'Distance', value: km(featured.trail.distanceKm) },
                          { icon: <TrendingUp />, label: 'Ascent', value: `${count(featured.trail.elevationM)} m` },
                        ]
                      : []),
                    { icon: <Users />, label: 'Going', value: String(featured.going) },
                  ].map((metric) => (
                    <div key={metric.label}>
                      <span className="inline-flex items-center gap-1 text-faint [&_svg]:size-3.5">{metric.icon}</span>
                      <p className="mt-0.5 text-[13px] font-semibold tabular-nums">{metric.value}</p>
                      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">{metric.label}</p>
                    </div>
                  ))}
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 pt-3.5">
                  {featured.category === 'social' ? (
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-muted">
                      {TRIP_CATEGORY_LABEL[featured.category]}
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <DifficultyChip difficulty={featured.trail.difficulty} />
                      <Under18Chip policy={featured.under18} />
                    </div>
                  )}
                  <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-pine">
                    {featured.category === 'social' ? 'Event details' : 'Hike details'}{' '}
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                  </span>
                  {featured.whatsappUrl && (featured.isGoing || featured.isOrganizer) && (
                    <a
                      href={featured.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-accent"
                    >
                      <MessageCircle className="size-3" /> WhatsApp
                    </a>
                  )}
                </div>
              </div>
            </Link>
          ) : (
            <Card className="mt-4 p-5">
              <EmptyState
                icon={<Mountain />}
                title="The calendar is quiet"
                description={isAdmin ? 'Be the first to put a hike on it.' : 'Check back soon for upcoming hikes and events.'}
                action={
                  isAdmin ? (
                    <Link
                      to="/schedule?plan=1"
                      className="inline-flex h-9 items-center gap-1.5 rounded-control bg-pine px-3.5 text-[13px] font-medium text-white"
                    >
                      <Plus className="size-4" /> Plan a hike
                    </Link>
                  ) : (
                    <Link
                      to="/hikes"
                      className="inline-flex h-9 items-center gap-1.5 rounded-control bg-pine px-3.5 text-[13px] font-medium text-white"
                    >
                      Browse trails <ArrowRight className="size-4" />
                    </Link>
                  )
                }
              />
            </Card>
          )}
        </section>

        <PhotoMonthCard hidden={isFeatureHidden('showPhotoOfMonth', site ?? DEFAULT_SITE_CONTENT)} />

        <HallOfFameCard hidden={isFeatureHidden('showHallHome', site ?? DEFAULT_SITE_CONTENT)} />
        <EnvImpactCard hidden={isFeatureHidden('showEnvImpactHome', site ?? DEFAULT_SITE_CONTENT)} />

        {/* Calendar + logbook */}
        <div className="mt-12 grid gap-6 lg:grid-cols-[1.12fr_1fr]">
          <Card className="min-w-0 p-5 sm:p-6">
            <SectionHead title="Coming up" sub="Group hikes and community events." to="/schedule" link="Full calendar" />
            {isLoading ? (
              <div className="mt-4 space-y-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : data && data.upcoming.length > 0 ? (
              <ul className="mt-3 divide-y divide-line">
                {data.upcoming.slice(0, 4).map((trip) => (
                  <li key={trip.id}>
                    <Link
                      to={`/schedule/${trip.id}`}
                      className="group -mx-2 flex items-center gap-3 rounded-tile px-2 py-3.5 transition-colors hover:bg-surface-2"
                    >
                      <DateBlock ts={trip.meetAt} timeZone={trip.timezone} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold text-fg group-hover:text-accent">{trip.title}</p>
                        <p className="mt-0.5 truncate text-[12px] text-muted">
                          {trip.trail.name.trim().toLowerCase() !== trip.title.trim().toLowerCase() && trip.trail.name
                            ? `${trip.trail.name} · `
                            : null}
                          {timeOfDayIn(trip.meetAt, trip.timezone)}
                          {trip.category !== 'hike' ? ` · ${TRIP_CATEGORY_LABEL[trip.category]}` : ''}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1 gap-y-1 text-[11.5px] text-faint">
                          <Users className="size-3" /> {trip.going} going · {untilLabel(trip.meetAt)}
                          <Under18Chip policy={trip.under18} className="h-5 px-2 text-[10px]" />
                        </p>
                      </div>
                      {trip.category !== 'social' && (
                        <DifficultyChip difficulty={trip.trail.difficulty} className="hidden shrink-0 sm:inline-flex" />
                      )}
                    </Link>
                    <KitChecklist
                      region={trip.trail.region}
                      meetAt={trip.meetAt}
                      category={trip.category}
                      className="mb-2 ml-1"
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={<Mountain />}
                title="Nothing on the calendar"
                description="New hikes are posted most weeks."
                action={
                  <Link
                    to="/schedule"
                    className="inline-flex h-9 items-center gap-1.5 rounded-control bg-pine px-3.5 text-[13px] font-medium text-white"
                  >
                    Open calendar <ArrowRight className="size-4" />
                  </Link>
                }
              />
            )}
          </Card>

          <div className="grid min-w-0 gap-4">
          <Card className="min-w-0 p-5 sm:p-6">
            <SectionHead
              title="From the logbook"
              sub="Recent walks from the community."
              to="/logbook"
              link="Your logbook"
            />
            {isLoading ? (
              <div className="mt-4 space-y-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : data && data.feed.length > 0 ? (
              <ul className="mt-2 divide-y divide-line">
                {data.feed.slice(0, 4).map((entry) => (
                  <LogRow key={entry.id} entry={entry} />
                ))}
              </ul>
            ) : (
              <EmptyState icon={<Mountain />} title="No hikes logged yet" description="Log a walk and start the record." />
            )}
          </Card>
          <HomeNewsSidebar />
          </div>
        </div>

        {/* Popular trails */}
        <section className="mt-12">
          <Eyebrow>Trail guide</Eyebrow>
          <SectionHead
            title={c.trailsTitle}
            sub={c.trailsSub}
            to="/hikes"
            link="All trails"
          />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {isLoading
              ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-[262px] rounded-card" />)
              : data?.popular?.map((trail) => <TrailCard key={trail.id} trail={trail} />)}
          </div>
          <Link
            to="/levels"
            className="group mt-3 flex items-center gap-3 rounded-card border border-line bg-surface px-4 py-3.5 shadow-card transition-colors hover:border-pine/25"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-tile bg-sand text-[19px]" aria-hidden>
              🥾
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold text-fg">Not sure which trail is right for you?</span>
              <span className="block text-[12px] leading-snug text-muted">
                Our 1–10 hiking levels explain the distance, climb and terrain behind every grade.
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" />
          </Link>
        </section>

        {/* Reviews */}
        <section className="mt-12">
          <Eyebrow>Trail talk</Eyebrow>
          <SectionHead
            title={c.reviewsTitle}
            sub={`${GOOGLE_REVIEWS.rating.toFixed(1)} rating from ${GOOGLE_REVIEWS.total} Google reviews.`}
            to="/reviews"
            link="All reviews"
          />
          <div className="grid gap-3 md:grid-cols-3">
            {quotes.map((q) => (
              <Card key={q.name} className="relative p-5">
                <div className="flex items-center justify-between">
                  <Quote className="size-5 text-accent/30" aria-hidden />
                  <span className="inline-flex gap-0.5 text-cta">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <Star key={i} className="size-3 fill-current" aria-hidden />
                    ))}
                  </span>
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-muted">“{q.quote}”</p>
                <p className="mt-3.5 text-[12.5px] font-semibold text-fg">{q.name}</p>
                <p className="text-[11px] text-faint">Google review</p>
              </Card>
            ))}
          </div>
        </section>
      </div>

      {/* Contour rule: a topographic band instead of a hard section divider. */}
      <div className="relative mx-auto mt-8 h-10 max-w-[1120px] overflow-hidden px-5 sm:px-8" aria-hidden>
        <div className="topo-lines h-full opacity-80 [mask-image:linear-gradient(to_right,transparent,black_18%,black_82%,transparent)]" />
      </div>

      {/* Photo band */}
      <section className="relative mt-4 isolate overflow-hidden">
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {bandPhotos.map((src) => (
                          <img
              key={src}
              src={galleryThumb(src)}
              alt=""
              className="h-28 w-full object-cover sm:h-40"
              loading="lazy"
              decoding="async"
            />
          ))}
        </div>
        <div className="absolute inset-0 bg-[linear-gradient(to_top,#071f2b_2%,rgba(7,31,43,0.72)_45%,rgba(7,31,43,0.25)_100%)]" />
        <Contours className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 px-5 pb-4 text-center">
          <Eyebrow light>From the trail</Eyebrow>
          <p className="display max-w-[20ch] text-[18px] font-semibold leading-tight tracking-[-0.02em] text-white sm:text-[22px]">
            {c.photoBandCaption}
          </p>
          <Link
            to="/gallery"
            className="inline-flex h-9 items-center gap-2 rounded-control bg-white/95 px-4 text-[12px] font-semibold text-pine backdrop-blur-sm transition-colors hover:bg-white"
          >
            <Camera className="size-3.5" /> {(gallery?.items?.length ?? GALLERY.length)}+ photos from our hikes
          </Link>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="relative isolate overflow-hidden bg-[#0b2a36] py-8 sm:py-12 text-white">
        <div className="absolute inset-x-0 bottom-0 h-24 opacity-25">
          <MountainScene hue={198} seed="adventur-next-home-cta" muted />
        </div>
        <Contours className="absolute inset-0 h-full w-full" />
        <div className="relative mx-auto max-w-[720px] px-5 text-center sm:px-8">
          <div className="flex justify-center">
            <Eyebrow light>OUR HIKES ARE FREE OF ALL THE CHARGES AS WE ARE FREE COMMUNITY</Eyebrow>
          </div>
          <h2 className="display mt-3 text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[38px]">
            {c.closingTitle}
          </h2>
          <p className="mx-auto mt-3 max-w-[52ch] text-[13.5px] leading-relaxed text-white/72 sm:text-[14.5px]">
            {c.closingBody}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            <Link
              to="/schedule"
              className="inline-flex h-11 items-center gap-2 rounded-control bg-cta px-5 text-[13.5px] font-semibold text-cta-ink shadow-[0_14px_34px_-18px_rgba(234,88,12,0.95)] transition-colors hover:bg-cta-2"
            >
              Join the next hike <ArrowRight className="size-4" />
            </Link>
            <Link
              to="/register"
              className="inline-flex h-11 items-center gap-2 rounded-control border border-white/25 bg-white/10 px-4.5 text-[13.5px] font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/15"
            >
              <Users className="size-4" /> Join the community
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}

      {/* Footer */}
      <footer className="bg-[#071f2b] py-12 sm:py-16 text-white">
        <div className="max-w-[1120px] mx-auto px-5 sm:px-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 mb-12">
            <div>
              <h3 className="text-[18px] font-semibold mb-4">About Us</h3>
              <p className="text-[13px] text-white/60 leading-relaxed">
                ADVENTUR NEXT is a free hiking community founded on 2 October 2019. What started as one man's passion has grown into one adventurous family, bringing people together to explore nature, discover new trails and create lasting memories.
              </p>
            </div>
            <div>
              <h3 className="text-[18px] font-semibold mb-4">Upcoming Hikes</h3>
              <ul className="space-y-2">
                <li className="text-[13px] text-white/60 hover:text-pine transition-colors">
                  <Link to="/schedule" className="underline">View calendar</Link>
                </li>
              </ul>
            </div>
            <div>
              <h3 className="text-[18px] font-semibold mb-4">Community</h3>
              <ul className="space-y-2">
                <li className="text-[13px] text-white/60 hover:text-pine transition-colors">
                  <Link to="/hall-of-fame" className="underline">Hall of Fame</Link>
                </li>
                <li className="text-[13px] text-white/60 hover:text-pine transition-colors">
                  <Link to="/rambler" className="underline">RAMBLER Expedition</Link>
                </li>
              </ul>
            </div>
          </div>
          <div className="border-t border-white/10 pt-8 flex flex-col sm:flex-row justify-between gap-4">
            <p className="text-[12px] text-white/50">2024 ADVENTUR NEXT. All rights reserved.</p>
            <div className="flex gap-4">
              <a href="mailto:info@adventurnext.com" className="text-[13px] text-white/60 hover:text-pine transition-colors">Email</a>
              <a href="tel:+971500000000" className="text-[13px] text-white/60 hover:text-pine transition-colors">Phone</a>
              <a href="/contact" className="text-[13px] text-white/60 hover:text-pine transition-colors">Contact</a>
              <a href="/terms" className="text-[13px] text-white/60 hover:text-pine transition-colors">Terms</a>
              <a href="/privacy" className="text-[13px] text-white/60 hover:text-pine transition-colors">Privacy</a>
            </div>
          </div>
        </div>
      </footer>
