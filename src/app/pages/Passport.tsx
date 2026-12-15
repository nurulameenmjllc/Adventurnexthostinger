import {
  Award,
  CalendarDays,
  Compass,
  Copy,
  Footprints,
  Lock,
  MapPin,
  Mountain,
  RotateCcw,
  Share2,
  Timer,
  TrendingUp,
  X,
  Leaf,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'

import type { PassportHike, PassportPlace } from '../../shared/types'
import { Avatar, Button, Card, Dialog, PageHeader, Skeleton, inputClass, useToast } from '../components/ui'
import {
  rebuildPassport,
  savePassportRules,
  savePassportShare,
  useMe,
  usePassport,
  usePassportAdminOverview,
  usePassportRules,
} from '../lib/api'

const TAGLINE = 'LIVE • LOVE • HIKE'

const DATE = (value: string | number | null) => {
  if (value === null || value === '') return '—'
  const date = typeof value === 'number' ? new Date(value) : new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

const KM = (value: number | null) => (value === null ? 'Not recorded' : `${value.toLocaleString('en-GB', { maximumFractionDigits: 2 })} km`)
const METRES = (value: number | null) => (value === null ? 'Not recorded' : `${Math.round(value).toLocaleString('en-GB')} m`)
const HOURS = (minutes: number | null) => {
  if (minutes === null) return 'Not recorded'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours ? `${hours} h ${rest} min` : `${rest} min`
}

function Stat({ label, value, hint, icon }: { label: string; value: string; hint?: string; icon: React.ReactNode }) {
  return (
    <div className="rounded-card border border-[#1d3a2c]/60 bg-[#0f2a1e]/70 p-3.5 backdrop-blur-sm">
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#c9b273]">
        {icon}
        {label}
      </div>
      <p className="mt-1.5 text-[19px] font-semibold leading-tight text-[#f6f1e4]">{value}</p>
      {hint && <p className="mt-0.5 text-[11.5px] text-[#a8bdb0]">{hint}</p>}
    </div>
  )
}

function Stamp({ hike }: { hike: PassportHike }) {
  const inner = (
    <div className="group relative h-full overflow-hidden rounded-[14px] border border-[#d9c68d]/45 bg-[linear-gradient(160deg,#14352a,#0d2419)] p-3 text-left shadow-[0_10px_24px_-18px_rgba(0,0,0,0.9)] transition-transform duration-200 group-hover:-translate-y-0.5">
      <div className="absolute inset-0 opacity-[0.16] [background-image:repeating-linear-gradient(45deg,#d9c68d_0_1px,transparent_1px_9px)]" />
      <div className="relative flex h-16 items-center justify-center overflow-hidden rounded-[9px] bg-[#0a1d15]">
        {hike.photoUrl ? (
          <img src={hike.photoUrl} alt="" loading="lazy" className="size-full object-cover opacity-90" />
        ) : (
          <Mountain className="size-7 text-[#c9b273]/70" />
        )}
      </div>
      <p className="relative mt-2 line-clamp-2 text-[12.5px] font-semibold leading-snug text-[#f6f1e4]">{hike.title}</p>
      <p className="relative mt-1 flex items-center gap-1 text-[10.5px] uppercase tracking-[0.08em] text-[#a8bdb0]">
        <CalendarDays className="size-3" /> {DATE(hike.date)}
      </p>
      <p className="relative mt-1 text-[11px] text-[#c9b273]">
        {hike.distanceKm === null ? 'Distance not recorded' : `${hike.distanceKm} km`}
        {hike.elevationM !== null ? ` · ${Math.round(hike.elevationM)} m up` : ''}
      </p>
      <p className="relative mt-2 text-[8.5px] font-semibold uppercase tracking-[0.18em] text-[#78907f]">ADVENTUR NEXT</p>
    </div>
  )
  return hike.tripId ? (
    <Link to={`/schedule/${hike.tripId}`} className="block h-full">
      {inner}
    </Link>
  ) : hike.trailId ? (
    <Link to={`/hikes/${hike.trailId}`} className="block h-full">
      {inner}
    </Link>
  ) : (
    inner
  )
}

const PLACE_GROUP: { kind: PassportPlace['kind']; title: string }[] = [
  { kind: 'mountain', title: 'Mountains and summits' },
  { kind: 'wadi', title: 'Wadis' },
  { kind: 'trail', title: 'Hiking trails' },
  { kind: 'region', title: 'Regions' },
]

function Bars({ rows, field, unit }: { rows: { year: number; value: number }[]; field: string; unit: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value))
  return (
    <div className="space-y-1.5" aria-label={field}>
      {rows.map((row) => (
        <div key={row.year} className="flex items-center gap-2 text-[11.5px]">
          <span className="w-10 shrink-0 tabular-nums text-muted">{row.year}</span>
          <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-2">
            <span
              className="block h-full rounded-full bg-pine"
              style={{ width: `${Math.max(row.value ? 3 : 0, (row.value / max) * 100)}%` }}
            />
          </span>
          <span className="w-20 shrink-0 text-right tabular-nums text-fg">
            {row.value.toLocaleString('en-GB', { maximumFractionDigits: 1 })} {unit}
          </span>
        </div>
      ))}
    </div>
  )
}

export function Passport() {
  const me = useMe()
  const { passport, isLoading } = usePassport()
  const toast = useToast()
  const [shareOpen, setShareOpen] = useState(false)
  const [enabled, setEnabled] = useState<boolean | null>(null)
  // The token the last save returned, so the new link shows without a refetch.
  const [savedToken, setSavedToken] = useState<string | null | undefined>(undefined)
  const [showPhoto, setShowPhoto] = useState<boolean | null>(null)
  const [showNumber, setShowNumber] = useState<boolean | null>(null)
  const [showHistory, setShowHistory] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [year, setYear] = useState('all')
  const [region, setRegion] = useState('all')

  const isAdmin = Boolean(me.data?.user?.isAdmin)
  const { members, needingReview } = usePassportAdminOverview(isAdmin)
  const { rules } = usePassportRules(Boolean(me.data?.user?.isMasterAdmin))
  const [ruleDraft, setRuleDraft] = useState<Record<string, number>>({})
  const [busyMember, setBusyMember] = useState<string | null>(null)

  const share = passport?.share
  const shareOn = enabled ?? Boolean(share?.token)
  const photoOn = showPhoto ?? share?.showPhoto ?? true
  const numberOn = showNumber ?? share?.showMembershipNumber ?? false
  const historyOn = showHistory ?? share?.showHistory ?? true

  const years = useMemo(
    () => [...new Set((passport?.hikes ?? []).map((hike) => hike.date.slice(0, 4)))].filter(Boolean).sort().reverse(),
    [passport],
  )
  const regions = useMemo(
    () => [...new Set((passport?.places ?? []).filter((place) => place.kind === 'region').map((place) => place.name))].sort(),
    [passport],
  )

  const journey = useMemo(() => {
    const hikes = [...(passport?.hikes ?? [])].reverse()
    return hikes.filter(
      (hike) => (year === 'all' || hike.date.startsWith(year)) && (region === 'all' || hike.region === region),
    )
  }, [passport, year, region])

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-52 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }
  if (!passport) {
    return <PageHeader title="My Adventure Passport" subtitle="We could not load your passport. Reload the page to try again." />
  }

  const { identity, stats, badges, places, byYear, milestones, issues = [] } = passport

  const saveShare = async (next: { enabled: boolean }) => {
    setSaving(true)
    try {
      const result = await savePassportShare({
        enabled: next.enabled,
        showPhoto: photoOn,
        showMembershipNumber: numberOn,
        showHistory: historyOn,
      })
      setEnabled(Boolean(result.token))
      setSavedToken(result.token ?? null)
      setShowPhoto(result.showPhoto)
      setShowNumber(result.showMembershipNumber)
      setShowHistory(result.showHistory)
      toast(result.token ? 'Sharing is on. Copy your link below.' : 'Sharing is off. The old link no longer works.')
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const activeToken = savedToken !== undefined ? savedToken : (share?.token ?? null)
  const shareUrl = shareOn && activeToken ? `${window.location.origin}/api/passport/public/${activeToken}` : ''

  const summary = [
    `${identity.name} — ADVENTUR NEXT Adventure Passport`,
    `${stats.hikes} completed hikes`,
    stats.distanceKm === null ? null : `${stats.distanceKm} km walked`,
    stats.elevationM === null ? null : `${stats.elevationM} m climbed`,
    `${stats.places} places explored`,
    `${badges.length} achievements`,
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Adventure Passport"
        subtitle="Your personal record of every hike, mountain and milestone with ADVENTUR NEXT."
        actions={
          <Button variant="primary" onClick={() => setShareOpen(true)}>
            <Share2 /> Share My Adventure Passport
          </Button>
        }
      />

      {/* The passport cover: the part worth showing off. */}
      <section className="relative overflow-hidden rounded-[22px] border border-[#1d3a2c] bg-[radial-gradient(120%_120%_at_10%_-10%,#1b4a35_0%,#0f2a1e_45%,#081a13_100%)] p-5 text-[#f6f1e4] shadow-[0_24px_60px_-32px_rgba(8,26,19,0.9)] sm:p-7">
        <div className="pointer-events-none absolute -right-10 -top-10 size-56 rounded-full border border-[#d9c68d]/25" />
        <div className="pointer-events-none absolute -right-4 top-10 size-36 rounded-full border border-[#d9c68d]/15" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-[linear-gradient(0deg,rgba(8,26,19,0.9),transparent)]" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.32em] text-[#c9b273]">ADVENTUR NEXT</p>
            <h1 className="mt-1 font-serif text-[26px] leading-tight sm:text-[32px]">Adventure Passport</h1>
            <p className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.34em] text-[#a8bdb0]">{TAGLINE}</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#c9b273]/40 px-3 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#c9b273]">
            <Lock className="size-3" /> Private
          </span>
        </div>

        <div className="relative mt-5 flex flex-wrap items-center gap-4">
          <div className="rounded-full border-2 border-[#c9b273]/60 p-0.5">
            <Avatar name={identity.name} hue={140} src={identity.picture} size={72} />
          </div>
          <div className="min-w-0">
            <p className="text-[20px] font-semibold leading-tight sm:text-[23px]">{identity.name}</p>
            <p className="mt-0.5 text-[12.5px] text-[#a8bdb0]">
              {identity.membershipNumber ? `AN Member ${identity.membershipNumber}` : 'AN member number not set yet'}
            </p>
          </div>
        </div>

        <dl className="relative mt-5 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
          {[
            ['Member since', DATE(identity.joinedAt)],
            ['Passport issued', DATE(identity.issuedAt)],
            ['Hikes completed', String(stats.hikes)],
            ['Places explored', String(stats.places)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-[10px] border border-[#d9c68d]/20 bg-[#0b2118]/60 px-3 py-2">
              <dt className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#c9b273]">{label}</dt>
              <dd className="mt-0.5 font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Statistics */}
      <section className="rounded-[18px] border border-[#1d3a2c] bg-[linear-gradient(150deg,#12372a,#0b2118_60%,#081a13)] p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.16em] text-[#c9b273]">
          <TrendingUp className="size-4" /> Your hike record
        </h2>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          <Stat label="Completed hikes" value={String(stats.hikes)} icon={<Footprints className="size-3" />} />
          <Stat label="Distance" value={KM(stats.distanceKm)} icon={<Compass className="size-3" />} />
          <Stat label="Elevation gain" value={METRES(stats.elevationM)} icon={<Mountain className="size-3" />} />
          <Stat label="Time on trail" value={HOURS(stats.durationMin)} icon={<Timer className="size-3" />} />
          <Stat label="Unique trails" value={String(stats.trails)} icon={<MapPin className="size-3" />} />
          <Stat label="Places explored" value={String(stats.places)} icon={<Mountain className="size-3" />} />
          <Stat label="Regions" value={String(stats.regions)} icon={<Compass className="size-3" />} />
          <Stat label="First hike" value={stats.firstHike ? DATE(stats.firstHike) : 'Not recorded'} icon={<CalendarDays className="size-3" />} />
          <Stat label="Most recent hike" value={stats.lastHike ? DATE(stats.lastHike) : 'Not recorded'} icon={<CalendarDays className="size-3" />} />
          <Stat
            label="Longest hike"
            value={stats.longestHike ? `${stats.longestHike.distanceKm} km` : 'Not recorded'}
            hint={stats.longestHike?.title}
            icon={<TrendingUp className="size-3" />}
          />
          <Stat
            label="Highest climb"
            value={stats.highestClimb ? `${stats.highestClimb.elevationM} m` : 'Not recorded'}
            hint={stats.highestClimb?.title}
            icon={<Mountain className="size-3" />}
          />
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-[#8ea697]">
          Distance, elevation and time come from your own hike logs, or from the trail record when a hike was marked and the
          organiser completed it. A number the club never recorded shows as “Not recorded” — it is never filled in with a guess.
        </p>
      </section>

      {/* Stamps */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Award className="size-4 text-pine" /> Passport stamps
          </h2>
          <p className="text-[12px] text-muted">{passport.hikes.length} collected · newest last</p>
        </div>
        {passport.hikes.length === 0 ? (
          <p className="mt-3 text-[13px] text-muted">
            No stamps yet. Log a hike, or use “Mark I was there” on a hike the organiser has completed, and your first stamp appears
            here.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {passport.hikes.map((hike) => (
              <Stamp key={hike.id} hike={hike} />
            ))}
          </div>
        )}
      </Card>

      {/* Places */}
      <Card className="p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          <MapPin className="size-4 text-pine" /> Places I've explored
        </h2>
        {places.length === 0 ? (
          <p className="mt-3 text-[13px] text-muted">Places appear as soon as a completed hike has a trail.</p>
        ) : (
          <div className="mt-3 space-y-4">
            {PLACE_GROUP.map((group) => {
              const items = places.filter((place) => place.kind === group.kind)
              if (!items.length) return null
              return (
                <div key={group.kind}>
                  <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">{group.title}</h3>
                  <ul className="mt-1.5 flex flex-wrap gap-1.5">
                    {items.map((place) => (
                      <li
                        key={place.key}
                        className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[12px]"
                        title={`First explored ${DATE(place.firstOn)}`}
                      >
                        {place.name}
                        {place.visits > 1 && <span className="ml-1 text-[10.5px] text-muted">×{place.visits}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* Achievements */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Award className="size-4 text-pine" /> Achievements
          </h2>
          <Link to="/badges" className="text-[12.5px] font-medium text-pine hover:underline">
            MY ACHIEVEMENTS &amp; BADGES →
          </Link>
        </div>
        <p className="mt-1 text-[12.5px] text-muted">
          {badges.length} badge{badges.length === 1 ? '' : 's'} earned
          {(() => {
            const next = (passport.collection ?? []).filter((b) => b.stat === 'hikes' && !b.earnedOn).sort((a, b) => a.threshold - b.threshold)[0]
            return next ? ` · Next milestone: ${next.label} (${next.progress ?? 0} of ${next.threshold} hikes)` : ''
          })()}
        </p>
        {badges.length === 0 ? (
          <p className="mt-3 text-[13px] text-muted">Your first achievement unlocks with your first completed hike.</p>
        ) : (
          <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {badges.map((badge) => (
              <li
                key={badge.key}
                className="relative overflow-hidden rounded-[14px] border border-[#d9c68d]/50 bg-[linear-gradient(160deg,#14352a,#0b2118)] p-3 text-[#f6f1e4]"
              >
                <div className="absolute -right-4 -top-4 size-14 rounded-full border border-[#d9c68d]/25" />
                <Award className="size-5 text-[#c9b273]" />
                <p className="mt-1.5 text-[12.5px] font-semibold leading-snug">{badge.label}</p>
                <p className="mt-0.5 text-[10.5px] leading-snug text-[#a8bdb0]">{badge.detail}</p>
                <p className="mt-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#c9b273]">
                  {badge.earnedOn ? `Earned ${DATE(badge.earnedOn)}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

            {/* RAMBLER completions: verified editions only, with their dates. */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Mountain className="size-4 text-[#8a6d2f]" /> RAMBLER – The Annual Mountain Expedition
          </h2>
          <span className="text-[12.5px] font-medium text-pine">RAMBLER hall of fame</span>
        </div>
        <p className="mt-1 text-[12.5px] text-muted">
          {(passport.ramblerCompletions ?? stats.ramblerEditions ?? []).length} verified completion{(passport.ramblerCompletions ?? stats.ramblerEditions ?? []).length === 1 ? '' : 's'} · Train for it. Prepare for it. Earn it.
        </p>
        {(passport.ramblerCompletions ?? stats.ramblerEditions ?? []).length === 0 ? (
          <p className="mt-3 text-[13px] text-muted">No verified RAMBLER completion yet. Attendance or registration alone does not count — an organiser-verified finish records the edition and date here and earns RAMBLER badges.</p>
        ) : (
          <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {(passport.ramblerCompletions ?? stats.ramblerEditions ?? []).map((c) => (
              <li key={`${c.year}-${c.completedOn}`}>
                <div className="block relative overflow-hidden rounded-[14px] border border-[#d9c68d]/50 bg-[linear-gradient(160deg,#14352a,#0b2118)] p-3 text-[#f6f1e4]">
                  <Award className="size-5 text-[#c9b273]" />
                  <p className="mt-1.5 text-[12.5px] font-semibold leading-snug">{c.name}</p>
                  <p className="mt-0.5 text-[10.5px] leading-snug text-[#a8bdb0]">Verified completion · {DATE(c.completedOn)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Nature Guardians */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Leaf className="size-4 text-pine" /> Nature Guardian stamps
          </h2>
          <span className="text-[12.5px] font-medium text-pine">Environmental Impact Dashboard</span>
        </div>
        <p className="mt-1 text-[12.5px] text-muted">
          {(stats.envTotal ?? 0)} verified environmental contribution{(stats.envTotal ?? 0) === 1 ? '' : 's'} · Our Mountains. Our Responsibility.
          Registration alone never earns a stamp — an organiser must verify your participation.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            ['Clean-up activities', stats.envCleanup ?? 0],
            ['Wadi activities', stats.envWadi ?? 0],
            ['Mountain conservation', stats.envMountain ?? 0],
            ['Awareness activities', stats.envAwareness ?? 0],
          ].map(([label, value]) => (
            <div key={label as string} className="rounded-[10px] border border-line bg-surface-2/60 px-3 py-2.5 text-center">
              <p className="display text-xl font-semibold">{value}</p>
              <p className="mt-0.5 text-[11px] text-muted">{label}</p>
            </div>
          ))}
        </div>
        {(stats.envTotal ?? 0) === 0 ? (
          <p className="mt-3 text-[13px] text-muted">No Nature Guardian stamp yet. Join a clean-up or conservation activity and your verified contribution will appear here, together with its badge.</p>
        ) : (
          <p className="mt-3 text-[12.5px] text-muted">
            Your environmental badges are in your <Link to="/badges" className="font-semibold text-pine underline">badge collection</Link>{' '}
            and your verified history is on the Leave No Trace programme.
          </p>
        )}
      </Card>

      {/* Journey */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Compass className="size-4 text-pine" /> My hiking journey
          </h2>
          <div className="flex gap-2">
            <select className={inputClass + ' h-8 w-auto text-[12.5px]'} value={year} onChange={(event) => setYear(event.target.value)} aria-label="Filter by year">
              <option value="all">All years</option>
              {years.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <select className={inputClass + ' h-8 w-auto text-[12.5px]'} value={region} onChange={(event) => setRegion(event.target.value)} aria-label="Filter by region">
              <option value="all">All regions</option>
              {regions.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </div>
        </div>
        {journey.length === 0 ? (
          <p className="mt-3 text-[13px] text-muted">No completed hikes match this filter.</p>
        ) : (
          <ol className="mt-3 space-y-3 border-l border-line pl-4">
            {journey.map((hike) => (
              <li key={hike.id} className="relative">
                <span className="absolute -left-[21px] top-2 size-2.5 rounded-full border-2 border-surface bg-pine" />
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  {hike.tripId ? (
                    <Link to={`/schedule/${hike.tripId}`} className="text-[13.5px] font-medium hover:underline">
                      {hike.title}
                    </Link>
                  ) : hike.trailId ? (
                    <Link to={`/hikes/${hike.trailId}`} className="text-[13.5px] font-medium hover:underline">
                      {hike.title}
                    </Link>
                  ) : (
                    <span className="text-[13.5px] font-medium">{hike.title}</span>
                  )}
                  <span className="text-[11.5px] text-muted">{DATE(hike.date)}</span>
                </div>
                <p className="mt-0.5 text-[11.5px] text-faint">
                  {hike.region ?? 'Region not recorded'} · {hike.distanceKm === null ? 'distance not recorded' : `${hike.distanceKm} km`}
                  {hike.elevationM !== null ? ` · ${hike.elevationM} m up` : ''}
                  {hike.source === 'attendance' ? ' · marked on a completed hike' : ''}
                </p>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {/* Membership */}
      <Card className="p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          <CalendarDays className="size-4 text-pine" /> Membership milestones
        </h2>
        <p className="mt-2 text-[12.5px] text-muted">
          Member since {DATE(identity.joinedAt)} · {milestones.length} membership year{milestones.length === 1 ? '' : 's'} with
          ADVENTUR NEXT. Membership years are counted from your joining date; hikes are counted from the day you were on the trail.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {milestones.map((milestone) => (
            <li key={milestone.yearNumber} className="rounded-[10px] border border-line bg-surface-2/60 px-3 py-2 text-[12.5px]">
              <span className="font-medium">Year {milestone.yearNumber}</span>
              <span className="text-muted"> · {DATE(milestone.from)} to {DATE(milestone.to)}</span>
              <span className="ml-1 text-muted">· {milestone.hikes} hike{milestone.hikes === 1 ? '' : 's'}</span>
            </li>
          ))}
        </ul>
      </Card>

      {/* Progress */}
      <Card className="p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          <TrendingUp className="size-4 text-pine" /> Progress by year
        </h2>
        {byYear.length === 0 ? (
          <p className="mt-3 text-[13px] text-muted">Your progress appears after your first completed hike.</p>
        ) : (
          <div className="mt-3 grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Completed hikes</h3>
              <Bars rows={byYear.map((row) => ({ year: row.year, value: row.hikes }))} field="hikes by year" unit="hikes" />
            </div>
            <div>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Distance covered</h3>
              <Bars rows={byYear.map((row) => ({ year: row.year, value: row.distanceKm }))} field="distance by year" unit="km" />
            </div>
            <div>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Elevation gained</h3>
              <Bars rows={byYear.map((row) => ({ year: row.year, value: row.elevationM }))} field="elevation by year" unit="m" />
            </div>
            <div>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">New trails explored</h3>
              <Bars rows={byYear.map((row) => ({ year: row.year, value: row.newTrails }))} field="new trails by year" unit="trails" />
            </div>
          </div>
        )}
      </Card>

      {/* Admin: members, review report, thresholds */}
      {isAdmin && (
        <Card className="p-4 sm:p-5">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Lock className="size-4 text-pine" /> Passport admin
          </h2>
          <p className="mt-1 text-[12.5px] text-muted">
            {members.length} member passports · {needingReview} with logs that have no distance and need review.
          </p>
          {issues.length > 0 && (
            <div className="mt-3 rounded-[10px] border border-warning/40 bg-warning-soft/60 p-3">
              <p className="text-[12px] font-semibold text-warning-ink">Your records needing review</p>
              <ul className="mt-1 space-y-0.5 text-[11.5px] text-warning-ink">
                {issues.slice(0, 8).map((issue, index) => (
                  <li key={`${issue.date}-${index}`}>
                    {DATE(issue.date)} · {issue.hikeTitle} · {issue.issue}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-[0.1em] text-faint">
                <tr>
                  <th className="py-1.5">Member</th>
                  <th className="py-1.5">AN number</th>
                  <th className="py-1.5">Logs</th>
                  <th className="py-1.5">Marks</th>
                  <th className="py-1.5">Needs review</th>
                  <th className="py-1.5" />
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.sub} className="border-t border-line">
                    <td className="py-1.5">
                      <Link to={`/hikers/${member.sub}`} className="hover:underline">
                        {member.name}
                      </Link>
                    </td>
                    <td className="py-1.5 text-muted">{member.membershipNumber ?? '—'}</td>
                    <td className="py-1.5 tabular-nums">{member.logs}</td>
                    <td className="py-1.5 tabular-nums">{member.marks}</td>
                    <td className="py-1.5 tabular-nums">{member.logsWithoutDistance || '—'}</td>
                    <td className="py-1.5 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={busyMember === member.sub}
                        onClick={async () => {
                          setBusyMember(member.sub)
                          try {
                            await rebuildPassport(member.sub)
                            toast(`Passport rebuilt for ${member.name}`)
                          } catch (error) {
                            toast((error as Error).message)
                          } finally {
                            setBusyMember(null)
                          }
                        }}
                      >
                        <RotateCcw className="size-3" /> Rebuild
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {me.data?.user?.isMasterAdmin && rules.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <h3 className="text-[12.5px] font-semibold">Achievement thresholds</h3>
              <p className="text-[11.5px] text-muted">Changing a number is recorded in the audit log.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {rules.map((rule) => (
                  <label key={rule.key} className="flex items-center justify-between gap-2 text-[12.5px]">
                    <span className="min-w-0 truncate">{rule.label}</span>
                    <input
                      type="number"
                      min={1}
                      className={inputClass + ' h-8 w-24 text-[12.5px]'}
                      value={ruleDraft[rule.key] ?? rule.threshold}
                      onChange={(event) => setRuleDraft({ ...ruleDraft, [rule.key]: Number(event.target.value) })}
                    />
                  </label>
                ))}
              </div>
              <Button
                className="mt-2"
                size="sm"
                variant="primary"
                disabled={Object.keys(ruleDraft).length === 0}
                onClick={async () => {
                  try {
                    await savePassportRules(Object.entries(ruleDraft).map(([key, threshold]) => ({ key, threshold })))
                    setRuleDraft({})
                    toast('Achievement rules saved')
                  } catch (error) {
                    toast((error as Error).message)
                  }
                }}
              >
                Save thresholds
              </Button>
            </div>
          )}
        </Card>
      )}

      <Dialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title="Share My Adventure Passport"
        description="Sharing is your choice. Nothing is public until you switch it on."
        width={520}
      >
        <div className="space-y-3 px-6 pb-6 pt-3 text-[13px]">
          <label className="flex items-center justify-between gap-3 rounded-[10px] border border-line px-3 py-2">
            <span>Share my passport</span>
            <input type="checkbox" checked={shareOn} onChange={(event) => void saveShare({ enabled: event.target.checked })} disabled={saving} />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-[10px] border border-line px-3 py-2">
            <span>Show my photo</span>
            <input
              type="checkbox"
              checked={photoOn}
              onChange={(event) => {
                setShowPhoto(event.target.checked)
                void saveShare({ enabled: shareOn })
              }}
              disabled={!shareOn || saving}
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-[10px] border border-line px-3 py-2">
            <span>Show my AN membership number</span>
            <input
              type="checkbox"
              checked={numberOn}
              onChange={(event) => {
                setShowNumber(event.target.checked)
                void saveShare({ enabled: shareOn })
              }}
              disabled={!shareOn || saving}
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-[10px] border border-line px-3 py-2">
            <span>Show my hike list</span>
            <input
              type="checkbox"
              checked={historyOn}
              onChange={(event) => {
                setShowHistory(event.target.checked)
                void saveShare({ enabled: shareOn })
              }}
              disabled={!shareOn || saving}
            />
          </label>
          <p className="text-[11.5px] leading-relaxed text-muted">
            The shared version never shows your email, phone, home address, date of birth, emergency contact, parent details or
            medical notes. Switching sharing off cancels the link.
          </p>

          <div className="rounded-[12px] border border-[#d9c68d]/50 bg-[linear-gradient(160deg,#14352a,#0b2118)] p-4 text-[#f6f1e4]">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.28em] text-[#c9b273]">ADVENTUR NEXT</p>
            <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.24em] text-[#a8bdb0]">{TAGLINE}</p>
            <div className="mt-2 flex items-center gap-2">
              {photoOn && <Avatar name={identity.name} hue={140} src={identity.picture} size={40} />}
              <div>
                <p className="text-[15px] font-semibold leading-tight">{identity.name}</p>
                {numberOn && identity.membershipNumber && (
                  <p className="text-[11.5px] text-[#a8bdb0]">AN member {identity.membershipNumber}</p>
                )}
              </div>
            </div>
            <p className="mt-2 text-[12px] text-[#f6f1e4]">
              {stats.hikes} hikes · {stats.distanceKm === null ? 'distance not recorded' : `${stats.distanceKm} km`} ·{' '}
              {stats.elevationM === null ? 'elevation not recorded' : `${stats.elevationM} m`}
            </p>
            {badges.length > 0 && (
              <p className="mt-1 text-[11px] text-[#c9b273]">{badges.map((badge) => badge.label).join(' · ')}</p>
            )}
          </div>

          {shareUrl && (
            <div className="flex gap-2">
              <input readOnly value={shareUrl} className={inputClass} aria-label="Share link" onFocus={(event) => event.currentTarget.select()} />
              <Button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(shareUrl)
                    toast('Share link copied')
                  } catch {
                    toast('Copy the link from the box above.')
                  }
                }}
              >
                <Copy className="size-3.5" /> Copy
              </Button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(summary)
                  toast('Passport summary copied for WhatsApp')
                } catch {
                  toast('Your browser did not allow the copy.')
                }
              }}
            >
              <Copy className="size-3.5" /> Copy summary text
            </Button>
            <Button variant="ghost" onClick={() => setShareOpen(false)}>
              <X className="size-3.5" /> Close
            </Button>
          </div>
        </div>
      </Dialog>

    </div>
  )
}