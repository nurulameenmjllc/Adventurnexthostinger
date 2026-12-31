import { CalendarDays, Clock, MapPin, Route, Star, TrendingUp } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { Link } from 'react-router'

import { Avatar } from './ui'
import { cx } from '../lib/cx'
import { avatarUrl, count, dayNumberIn, duration, km, metres, monthShortIn, timeOfDay, weekdayShortIn } from '../lib/format'
import { DIFFICULTY_LABEL, FOUR_BY_FOUR_LABEL, TRAIL_MARKING_LABEL, TRAIL_TYPE_LABEL, type Difficulty, type Trail, type Under18Policy } from '../../shared/types'

// Imported trails often have a name and region but no measured distance or
// ascent yet. Show a dash rather than a misleading "0 km".
export const distanceLabel = (value: number) => (value > 0 ? km(value) : '—')
export const ascentLabel = (value: number) => (value > 0 ? metres(value) : '—')

// Some imported listings are dinners, bowling nights and cruises filed as trails.
// They have no route at all, so anything route-shaped is replaced by this line.
export const hasRoute = (trail: Pick<Trail, 'distanceKm'>) => trail.distanceKm > 0
export const NO_ROUTE_LABEL = 'Community event · no route'

// Difficulty runs on the same safety-orange as primary actions, one step hotter
// per grade so the scale reads at a glance on a map of cards.
export const difficultyStyle: Record<Difficulty, string> = {
  easy: 'bg-[#fff7ed] text-[#c2410c] ring-1 ring-inset ring-[#fdba74]/60',
  moderate: 'bg-[#ffedd5] text-[#9a3412] ring-1 ring-inset ring-[#fdba74]/70',
  hard: 'bg-[#fed7aa] text-[#7c2d12] ring-1 ring-inset ring-[#fb923c]/70',
  expert: 'bg-cta text-cta-ink ring-1 ring-inset ring-white/20',
}

export function DifficultyChip({ difficulty, className }: { difficulty: Difficulty; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[10.5px] font-bold uppercase tracking-[0.08em]',
        difficultyStyle[difficulty],
        className,
      )}
    >
      <span className="round size-1.5 bg-current" />
      {DIFFICULTY_LABEL[difficulty]}
    </span>
  )
}

/**
 * Whether a hike welcomes under-18s, on a list row or card. Plans that predate
 * the choice have no answer, so they carry no chip rather than claiming one.
 */
export function Under18Chip({ policy, className, minAge, maxAge }: { policy?: Under18Policy | null; className?: string; minAge?: number | null; maxAge?: number | null }) {
  const known = policy === 'allowed' || policy === 'not_allowed' || policy === 'parent_accompanying' || policy === 'supervised'
  const hasAges = minAge != null || maxAge != null
  if (!known && !hasAges) return null
  const label =
    policy === 'parent_accompanying'
      ? 'Junior Hikers with parent/guardian'
      : policy === 'supervised'
        ? 'Junior Hikers with approved supervision'
        : policy === 'allowed'
          ? 'Under 18s welcome'
          : policy === 'not_allowed'
            ? 'Adults only'
            : null
  const title =
    policy === 'parent_accompanying'
      ? 'Junior Hikers may join only with a parent or legal guardian on this hike'
      : policy === 'supervised'
        ? 'Junior Hikers may join with approved alternative supervision'
        : policy === 'allowed'
          ? 'Junior Hikers under 18 may join this hike with signed parental consent'
          : policy === 'not_allowed'
            ? 'This hike is for participants aged 18 and above'
            : 'Age limits apply to this hike'
  const ageLabel = hasAges
    ? `Ages ${minAge ?? '0'}${maxAge != null ? `–${maxAge}` : '+'}`
    : null
  return (
    <span
      className={cx(
        'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[10.5px] font-bold uppercase tracking-[0.08em] ring-1 ring-inset',
        label ? 'bg-pine/10 text-pine ring-pine/25' : 'bg-surface-2 text-muted ring-line',
        className,
      )}
      title={title}
    >
      <span className="round size-1.5 bg-current" />
      {label ?? ageLabel}
      {label && ageLabel ? <span className="normal-case tracking-normal">· {ageLabel}</span> : null}
    </span>
  )
}

function hashString(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** Deterministic layered ridge line art, tinted per trail. */
export function MountainScene({ hue, seed, className, muted }: { hue: number; seed?: string; className?: string; muted?: boolean }) {
  const uid = useId().replace(/[:]/g, '')
  const n = hashString(seed ?? String(hue))
  const a = (n % 9) - 4
  const b = ((n >> 4) % 11) - 5
  const c = ((n >> 8) % 13) - 6
  const far = `M0 130 L48 ${92 + a} L88 ${106 + a} L134 ${62 + a} L178 ${100 + a} L226 ${74 + a} L268 ${112 + a} L318 ${84 + a} L360 ${104 + a} L400 ${88 + a} L400 200 L0 200 Z`
  const mid = `M0 154 L52 ${120 + b} L96 ${140 + b} L146 ${104 + b} L196 ${132 + b} L246 ${112 + b} L300 ${146 + b} L352 ${122 + b} L400 ${140 + b} L400 200 L0 200 Z`
  const near = `M0 188 L64 ${160 + c} L112 ${178 + c} L170 ${150 + c} L224 ${174 + c} L286 ${156 + c} L340 ${180 + c} L400 ${166 + c} L400 200 L0 200 Z`
  return (
    <svg viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice" className={cx('h-full w-full', className)} aria-hidden>
      <defs>
        <linearGradient id={`sky-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={`hsl(${hue} 34% 93%)`} />
          <stop offset="0.7" stopColor={`hsl(${hue} 32% 85%)`} />
          <stop offset="1" stopColor={`hsl(${hue} 30% 78%)`} />
        </linearGradient>
      </defs>
      <rect width="400" height="200" fill={`url(#sky-${uid})`} />
      <circle cx="298" cy="54" r="21" fill="hsl(42 78% 86%)" opacity={muted ? 0.5 : 0.95} />
      <g fill="none" stroke={`hsl(${hue} 30% 42%)`} strokeOpacity={muted ? 0.1 : 0.14} strokeWidth="0.9">
        <path d="M0 44 C 60 28, 110 62, 168 46 S 280 24, 400 52" />
        <path d="M0 66 C 70 50, 120 82, 182 66 S 300 46, 400 74" />
        <path d="M0 88 C 64 74, 124 100, 190 86 S 306 66, 400 94" />
      </g>
      <path d={far} fill={`hsl(${hue} 26% 70%)`} opacity={muted ? 0.55 : 1} />
      <path d={mid} fill={`hsl(${hue} 28% 54%)`} opacity={muted ? 0.6 : 1} />
      <path d={near} fill={`hsl(${hue} 32% 34%)`} opacity={muted ? 0.7 : 1} />
    </svg>
  )
}

/** A seeded elevation curve: same trail always draws the same profile. */
function profilePoints(name: string, steps = 72) {
  const seed = hashString(name)
  let state = seed
  const rnd = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const p = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28]
  const shape: number[] = []
  for (let i = 0; i <= steps; i++) {
    const x = i / steps
    const envelope = Math.sin(Math.PI * Math.pow(x, 0.88))
    const swell = 1 + 0.1 * Math.sin(x * Math.PI * 2.4 + p[0])
    const ripple = 0.055 * Math.sin(x * Math.PI * 7.1 + p[1]) + 0.03 * Math.sin(x * Math.PI * 13.3 + p[2])
    shape.push(Math.max(0, envelope * swell + ripple))
  }
  return shape
}

export function ElevationProfile({
  name,
  className,
  height = 120,
  dark,
}: {
  name: string
  className?: string
  height?: number
  dark?: boolean
}) {
  const uid = useId().replace(/[:]/g, '')
  const W = 640
  const shape = profilePoints(name)
  const max = Math.max(...shape, 0.001)
  const coords = shape.map((value, i) => ({
    x: (i / (shape.length - 1)) * W,
    y: height - 8 - (value / max) * (height - 26),
  }))
  const line = coords.map((point, i) => `${i ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ')
  const area = `${line} L${W} ${height - 4} L0 ${height - 4} Z`
  const stroke = dark ? 'rgba(255,255,255,0.85)' : 'var(--color-accent)'
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className={cx('h-auto w-full', className)} preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={`profile-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={dark ? '#ffffff' : 'var(--color-accent)'} stopOpacity={dark ? 0.28 : 0.2} />
          <stop offset="1" stopColor={dark ? '#ffffff' : 'var(--color-accent)'} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((t) => (
        <line key={t} x1="0" x2={W} y1={(height - 10) * t} y2={(height - 10) * t} stroke={dark ? 'rgba(255,255,255,0.16)' : 'var(--color-line)'} strokeDasharray="2 6" />
      ))}
      <path d={area} fill={`url(#profile-${uid})`} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

export function DateBlock({ ts, past, className, timeZone, weekday }: { ts: number; past?: boolean; className?: string; timeZone?: string | null; weekday?: boolean }) {
  // The original two-row tag (month over day). Unchanged for every caller that
  // does not ask for the weekday row.
  if (!weekday) {
    return (
      <div className={cx('flex w-12 shrink-0 flex-col items-center overflow-hidden rounded-[12px] border border-line bg-surface', className)}>
        <span className={cx('metric w-full py-[3px] text-center text-[9px] font-bold tracking-[0.12em] text-white', past ? 'bg-faint' : 'bg-pine')}>
          {monthShortIn(ts, timeZone)}
        </span>
        <span className="metric py-1 text-[18px] font-semibold leading-none">{dayNumberIn(ts, timeZone)}</span>
      </div>
    )
  }
  // Same 48 × 47.5 box, border, colours and fonts; the weekday sits above the
  // month inside the existing coloured header strip.
  return (
    <div className={cx('flex h-[47.5px] w-12 shrink-0 flex-col items-center overflow-hidden rounded-[12px] border border-line bg-surface', className)}>
      <span className={cx('flex h-[23px] w-full flex-col items-center justify-center text-white', past ? 'bg-faint' : 'bg-pine')}>
        <span className="metric text-[9px] font-bold leading-[10px] tracking-[0.12em]">{weekdayShortIn(ts, timeZone)}</span>
        <span className="metric text-[9px] font-bold leading-[10px] tracking-[0.12em]">{monthShortIn(ts, timeZone)}</span>
      </span>
      <span className="metric flex h-[22.5px] items-center bg-surface text-[18px] font-semibold leading-none">{dayNumberIn(ts, timeZone)}</span>
    </div>
  )
}

export function Stars({ value, size = 13 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-[1px]" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={size} className={i <= value ? 'fill-[#da6f4d] text-[#da6f4d]' : 'text-line-strong'} strokeWidth={1.6} />
      ))}
    </span>
  )
}

export function StatTile({ label, value, hint, className }: { label: string; value: ReactNode; hint?: string; className?: string }) {
  return (
    <div className={cx('rounded-tile bg-surface-2 px-3.5 py-3', className)}>
      <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">{label}</p>
      <p className="metric mt-1.5 text-[19px] font-semibold leading-none">{value}</p>
      {hint && <p className="mt-1.5 text-[11.5px] text-muted">{hint}</p>}
    </div>
  )
}

export function TrailCard({ trail, to }: { trail: Trail; to?: string }) {
  return (
    <Link
      to={to ?? `/hikes/${trail.id}`}
      className="group flex flex-col overflow-hidden rounded-card border border-line/80 bg-surface shadow-card transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-1 hover:border-line-strong hover:shadow-pop"
    >
      <div className="relative h-[124px] overflow-hidden">
        {trail.photoUrl ? (
          <img src={trail.photoUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
        ) : (
          <MountainScene hue={trail.hue} seed={trail.name} />
        )}
        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <DifficultyChip difficulty={trail.difficulty} className="bg-white/85 backdrop-blur-sm" />
            {/* Trails with a shared recording are worth opening: the route, climb
                and GPX are already there. */}
            {trail.wikilocUrl && (
              <span
                title="GPS track on Wikiloc"
                className="inline-flex h-6 items-center gap-1 rounded-full bg-white/85 px-2.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-pine backdrop-blur-sm"
              >
                <Route className="size-3" aria-hidden /> GPS
              </span>
            )}
          </div>
          {trail.upcoming > 0 && (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-cta px-2.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-cta-ink shadow-sm">
              {trail.upcoming} scheduled
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="display text-[16.5px] font-bold leading-snug tracking-[-0.025em] transition-colors group-hover:text-accent">{trail.name}</h3>
        <p className="mt-0.5 flex items-center gap-1 text-[12.5px] text-muted">
          <MapPin className="size-3.5 shrink-0" />
          <span className="truncate">{trail.region}</span>
        </p>
        {(trail.familyFriendly || trail.fourByFour || trail.trailType || trail.trailMarking || trail.emirate) && (
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {trail.trailType && (
              <span className="inline-flex h-5 items-center rounded-full bg-surface-2 px-2 text-[10.5px] font-medium text-muted">
                {TRAIL_TYPE_LABEL[trail.trailType]}
              </span>
            )}
            {trail.trailMarking && (
              <span className="inline-flex h-5 items-center rounded-full bg-surface-2 px-2 text-[10.5px] font-medium text-muted">
                {TRAIL_MARKING_LABEL[trail.trailMarking]}
              </span>
            )}
            {trail.emirate && (
              <span className="inline-flex h-5 items-center rounded-full bg-surface-2 px-2 text-[10.5px] font-medium text-muted">
                {trail.emirate}
              </span>
            )}
            {trail.fourByFour && (
              <span className="inline-flex h-5 items-center rounded-full bg-surface-2 px-2 text-[10.5px] font-medium text-muted">
                {FOUR_BY_FOUR_LABEL[trail.fourByFour]}
              </span>
            )}
            {trail.familyFriendly && (
              <span className="inline-flex h-5 items-center rounded-full bg-accent-soft px-2 text-[10.5px] font-medium text-accent">
                Family friendly
              </span>
            )}
          </div>
        )}
        {hasRoute(trail) ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
            <span className="metric inline-flex items-center gap-1">
              <Route className="size-3.5 text-faint" /> {distanceLabel(trail.distanceKm)}
            </span>
            <span className="metric inline-flex items-center gap-1">
              <TrendingUp className="size-3.5 text-faint" /> {ascentLabel(trail.elevationM)}
            </span>
            <span className="metric inline-flex items-center gap-1">
              <Clock className="size-3.5 text-faint" /> {duration(trail.durationMin)}
            </span>
          </div>
        ) : (
          <p className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-muted">
            <CalendarDays className="size-3.5" /> {NO_ROUTE_LABEL}
          </p>
        )}
        {trail.creator && (
          <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-muted">
            <Avatar name={trail.creator.name} hue={trail.creator.hue} src={avatarUrl(trail.creator, 32) ?? trail.creator.picture} size={16} />
            <span className="truncate">{trail.creator.name}</span>
          </div>
        )}
        <div className="metric mt-auto flex items-center justify-between border-t border-line pt-2.5 text-[10.5px] uppercase tracking-[0.06em] text-faint">
          <span>
            {count(trail.ascents)} {trail.ascents === 1 ? 'ascent' : 'ascents'}
          </span>
          <span className="inline-flex items-center gap-1">
            <Star className="size-3 fill-[#da6f4d] text-[#da6f4d]" /> {trail.avgRating ? trail.avgRating.toFixed(1) : '—'}
          </span>
        </div>
      </div>
    </Link>
  )
}

export function TripTime({ ts }: { ts: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted">
      <Clock className="size-3.5" /> {timeOfDay(ts)}
    </span>
  )
}
