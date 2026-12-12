import { ArrowLeft, ArrowRight, CalendarDays, Clock, MapPin, Route, TrendingUp, Users } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useParams } from 'react-router'

import { AddToCalendarLink } from '../components/add-to-calendar'
import { CategoryTabs } from '../components/CategoryTabs'
import { PublicChrome, REGISTER, signInHref } from '../components/PublicChrome'
import { useAuthMode } from '../lib/local-auth'
import { DateBlock, DifficultyChip, MountainScene, TrailCard, Under18Chip } from '../components/trail'
import { Avatar, Badge, Card, Spinner } from '../components/ui'
import { usePublicSchedule, usePublicTrail, usePublicTrails, usePublicTrip } from '../lib/api'
import { TripHeatBadge } from '../components/trip-heat-badge'
import { duration, fullDateIn, km, metres, monthDayIn, timeOfDayIn, zoneLabel } from '../lib/format'
import {
  PACES,
  TRIP_CATEGORY_LABEL,
  TRIP_CATEGORY_LIST_NOUN,
  TRIP_CATEGORY_TABS,
  type Trip,
  type TripCategory,
} from '../../shared/types'

/**
 * The public window: the upcoming hikes and the trail library, readable without
 * an account. It is the same data members browse, minus anything personal — no
 * attendee names, notes, logbook or photos — and every action ends in a sign-in
 * prompt. Mounted only from the signed-out side of the gate.
 */

/**
 * The public window answers on two addresses: /discover, where a visitor used to
 * land, and /schedule, the club's own name for the same list. Links stay on
 * whichever one the reader arrived at.
 */
function usePublicLinks() {
  const onSchedule = useLocation().pathname.startsWith('/schedule')
  return {
    home: onSchedule ? '/schedule' : '/discover',
    hike: (id: string) => (onSchedule ? `/schedule/${id}` : `/discover/hikes/${id}`),
  }
}

function Loading() {
  return (
    <div className="grid min-h-[40vh] place-items-center">
      <Spinner />
    </div>
  )
}

/** The same words for a dead trail in both windows: signed-in and public. */
const TRAIL_GONE = 'It may have been removed from the trail library.'

function NotFound({
  what,
  description = 'It may have been cancelled or taken off the schedule.',
}: {
  what: string
  description?: string
}) {
  const links = usePublicLinks()
  return (
    <Card className="p-8 text-center">
      <p className="text-[15px] font-semibold">{what} not found</p>
      <p className="mt-1 text-[13px] text-muted">{description}</p>
      <Link to={links.home} className="mt-4 inline-flex text-[13px] font-medium text-accent">
        Back to the schedule
      </Link>
    </Card>
  )
}

function JoinPrompt() {
  const location = useLocation()
  const { data: authMode } = useAuthMode()
  return (
    <Card className="p-5">
      <h2 className="text-[14px] font-semibold">Want to come along?</h2>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
        Joining a hike needs a member sign-in and a completed registration, so a hike leader has your emergency contact and
        medical notes on the day.
      </p>
      <div className="mt-4 grid gap-2">
        <a
          href={REGISTER}
          className="inline-flex h-9 items-center justify-center rounded-control bg-pine px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-pine-2"
        >
          Register as a member
        </a>
        <a
          href={signInHref(`${location.pathname}${location.search}`, authMode)}
          className="inline-flex h-9 items-center justify-center rounded-control border border-line-strong bg-surface px-3.5 text-[13px] font-medium transition-colors hover:bg-surface-2"
        >
          Member log in
        </a>
      </div>
    </Card>
  )
}

/** One row on the schedule, shared by the list and a trail's upcoming hikes. */
function HikeRow({ trip, to }: { trip: Trip; to: string }) {
  const pace = PACES.find((p) => p.key === trip.pace)?.label ?? 'Steady'
  const zone = trip.timezone ? ` ${zoneLabel(trip.timezone, trip.meetAt)}` : ''
  return (
    <Link
      to={to}
      className="group flex items-start gap-3 rounded-card border border-line bg-surface p-3.5 shadow-card transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:border-line-strong hover:shadow-pop"
    >
      <DateBlock ts={trip.meetAt} timeZone={trip.timezone} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="display text-[15px] font-semibold leading-snug tracking-[-0.02em] transition-colors group-hover:text-accent">
            {trip.title}
          </h3>
          {trip.category !== 'hike' && <Badge tone="neutral">{TRIP_CATEGORY_LABEL[trip.category]}</Badge>}
        </div>
        <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">
          {trip.trail.name}
          {trip.trail.region ? ` · ${trip.trail.region}` : ''}
        </p>
        <p className="metric mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5 text-faint" /> {timeOfDayIn(trip.meetAt, trip.timezone)}
            {zone}
          </span>
          <span>{pace} pace</span>
          <span className="inline-flex items-center gap-1">
            <Users className="size-3.5 text-faint" /> {trip.going}
            {trip.capacity ? ` of ${trip.capacity}` : ''} going
          </span>
          <Under18Chip policy={trip.under18} />
        </p>
      </div>
      <ArrowRight className="mt-1 size-4 shrink-0 text-faint transition-colors group-hover:text-accent" />
    </Link>
  )
}

export function Discover() {
  const links = usePublicLinks()
  const location = useLocation()
  const { data: authMode } = useAuthMode()
  // A link names the list it wants — the sitemap points at
  // ?scope=past&year=2021&page=2 — so the first render reads those three back
  // instead of starting on the upcoming hikes.
  const [searchQuery, setSearchQuery] = useState('')
  const [initial] = useState(() => {
    const search = new URLSearchParams(window.location.search)
    const year = Number(search.get('year'))
    const page = Number(search.get('page'))
    const namedCategory = search.get('category') ?? ''
    return {
      scope: search.get('scope') === 'past' ? ('past' as const) : ('upcoming' as const),
      year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined,
      page: Number.isInteger(page) && page > 0 ? page : 1,
      category: TRIP_CATEGORY_TABS.includes(namedCategory as TripCategory)
        ? (namedCategory as TripCategory)
        : ('hike' as const),
    }
  })
  {/* Search form for public visitors */}
  <form
    className="mb-4"
    onSubmit={e => {
      e.preventDefault()
      const input = e.target.elements.namedItem('search') as HTMLInputElement | null
      const q = input?.value.trim()
      if (q) window.location.href = '/discover?q=' + encodeURIComponent(q)
    }}
  >
    <input
      type="text"
      placeholder="Search trails, hikes & logs..."
      className="px-3 py-2 border rounded text-sm"
      defaultValue={searchQuery}
      onChange={(e) => setSearchQuery(e.target.value)}
    />
    <button type="submit" className="ml-2 px-4 py-2 border rounded bg-pine text-white text-sm">Search</button>
  </form>
  const [category, setCategory] = useState<TripCategory>(initial.category)
  const [scope, setScope] = useState<'upcoming' | 'going' | 'past'>(initial.scope)
  const [year, setYear] = useState<number | undefined>(initial.year)
  const [page, setPage] = useState(initial.page)
  // "I'm going" needs a session, so a visitor sees an invitation there instead
  // of a list; the two readable lists are the ones we ask the server for.
  const readable = scope === 'past' ? 'past' : 'upcoming'
  const { data: schedule, isLoading: scheduleLoading } = usePublicSchedule({ scope: readable, category, year, page })
  const { data: trails, isLoading: trailsLoading } = usePublicTrails()

  const total = schedule?.total ?? 0
  const pageSize = schedule?.pageSize ?? 50
  const firstShown = total ? (page - 1) * pageSize + 1 : 0
  const lastShown = Math.min(page * pageSize, total)
  const setTab = (next: 'upcoming' | 'going' | 'past') => {
    setScope(next)
    setPage(1)
  }
  // Sync scope to search params
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    if (scope === 'past') search.set('scope', 'past')
    else search.delete('scope')
    const newSearch = search.toString() ? '?' + search.toString() : ''
    if (window.location.search !== newSearch) {
      const href = window.location.pathname + newSearch
      history.replaceState ? history.replaceState(null, '', href) : (window.location.href = href)
    }
  }, [scope])
  // The list belongs in the link as well: ?category=urban opens the urban hikes
  // for a visitor just as it does for a member.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    if (category !== 'hike') search.set('category', category)
    else search.delete('category')
    const newSearch = search.toString() ? '?' + search.toString() : ''
    if (window.location.search !== newSearch) {
      const href = window.location.pathname + newSearch
      history.replaceState ? history.replaceState(null, '', href) : (window.location.href = href)
    }
  }, [category])
  // Sync year
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    if (year !== undefined) search.set('year', String(year))
    else search.delete('year')
    const newSearch = search.toString() ? '?' + search.toString() : ''
    if (window.location.search !== newSearch) {
      const href = window.location.pathname + newSearch
      history.replaceState ? history.replaceState(null, '', href) : (window.location.href = href)
    }
  }, [year])
  // Sync page
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    search.set('page', String(page))
    const newSearch = search.toString() ? '?' + search.toString() : ''
    if (window.location.search !== newSearch) {
      const href = window.location.pathname + newSearch
      history.replaceState ? history.replaceState(null, '', href) : (window.location.href = href)
    }
  }, [page])
  const setList = (next: TripCategory) => {
    setCategory(next)
    setPage(1)
  }
  const listLabel = TRIP_CATEGORY_LIST_NOUN[category].many
  const tripsById = new Map((schedule?.items ?? []).map((trip) => [trip.id, trip] as const))
  // One page in reading order. Every stored row is a hike — the copied records
  // included — so the order is simply the hikes the server listed.
  const rows = (schedule?.order ?? []).map((entry) => ({ key: entry.key, trip: tripsById.get(entry.key) }))
  const pickYear = (next: number | undefined) => {
    setYear(next)
    setPage(1)
  }

  return (
    <PublicChrome home={links.home}>
      <div className="max-w-2xl">
        <h1 className="display text-balance text-[30px] leading-[1.1] tracking-[-0.03em] sm:text-[34px]">
          The hike schedule.
        </h1>
        <p className="mt-2.5 text-[14px] leading-relaxed text-muted">
          A UAE hiking community. Every hike we have run and everything coming up is open to read; joining a hike takes a member
          sign-in.
        </p>
      </div>

      <section className="mt-8">
        {/* The three lists: hikes, urban hikes, other social events. */}
        <CategoryTabs value={category} onChange={setList} />

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {([
            { key: 'upcoming', label: 'Upcoming', count: schedule?.counts.upcoming },
            { key: 'going', label: "I'm going", count: undefined },
            { key: 'past', label: 'Past', count: schedule?.counts.past },
          ] as const).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setTab(tab.key)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-[12.5px] font-medium transition-colors ${
                scope === tab.key ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg'
              }`}
            >
              {tab.label}
              {tab.count !== undefined && (
                <span
                  className={`metric rounded-full px-1.5 text-[10.5px] ${
                    scope === tab.key ? 'bg-white/20 text-white' : 'bg-surface text-faint'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          ))}
          {scope === 'past' && schedule?.years.length ? (
            <select
              value={year ? String(year) : ''}
              onChange={(event) => pickYear(event.target.value ? Number(event.target.value) : undefined)}
              aria-label="Filter past hikes by year"
              className="ml-auto h-8 rounded-control border border-line bg-surface px-2.5 text-[12.5px]"
            >
              <option value="">All years</option>
              {schedule.years.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {scope === 'going' ? (
          <Card className="mt-3 p-6 text-center">
            <p className="text-[14px] font-semibold">“I'm going” is for members</p>
            <p className="mx-auto mt-1 max-w-md text-[13px] leading-relaxed text-muted">
              Sign in to see the {listLabel} you have joined, and to reserve your place on the next one.
            </p>
            <a
              href={signInHref(`${location.pathname}${location.search}`, authMode)}
              className="mt-4 inline-flex h-9 items-center rounded-control bg-pine px-3.5 text-[13px] font-medium text-white"
            >
              Member log in
            </a>
          </Card>
        ) : (
          <>
            <div className="mt-3 grid grid-cols-1 gap-2.5">
              {scheduleLoading ? (
                <div className="grid place-items-center py-10">
                  <Spinner />
                </div>
              ) : rows.length ? (
                rows.map((row) => (row.trip ? <HikeRow key={row.key} trip={row.trip} to={links.hike(row.key)} /> : null))
              ) : (
                <Card className="p-6 text-center text-[13px] text-muted">
                  {scope === 'past'
                    ? year
                      ? `No past ${listLabel} in ${year}.`
                      : `No past ${listLabel} yet.`
                    : `No ${listLabel} are on the schedule right now.`}
                </Card>
              )}
            </div>

            {total > pageSize && (
              <div className="metric mt-4 flex items-center justify-between gap-3 text-[12px] text-muted">
                <span>
                  Showing {firstShown}–{lastShown} of {total}{' '}
                  {scope === 'past' ? `past ${listLabel}${year ? ` in ${year}` : ''}` : `upcoming ${listLabel}`}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                    className="inline-flex h-8 items-center rounded-control border border-line bg-surface px-3 font-medium disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={!schedule?.hasMore}
                    onClick={() => setPage((current) => current + 1)}
                    className="inline-flex h-8 items-center rounded-control border border-line bg-surface px-3 font-medium disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <section className="mt-10">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.1em] text-faint">Trail library</h2>
          {trails?.items.length ? <span className="text-[12px] text-faint">{trails.items.length} routes</span> : null}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {trailsLoading ? (
            <div className="col-span-full grid place-items-center py-10">
              <Spinner />
            </div>
          ) : trails?.items.length ? (
            trails.items.map((trail) => <TrailCard key={trail.id} trail={trail} to={`/discover/trails/${trail.id}`} />)
          ) : (
            <Card className="col-span-full p-6 text-center text-[13px] text-muted">The trail library is empty right now.</Card>
          )}
        </div>
      </section>
    </PublicChrome>
  )
}

function BackLink({ to, children }: { to?: string; children: ReactNode }) {
  const links = usePublicLinks()
  return (
    <Link to={to ?? links.home} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted hover:text-fg">
      <ArrowLeft className="size-3.5" /> {children}
    </Link>
  )
}

function TrailStats({ trip }: { trip: Trip }) {
  return (
    <div className="metric flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-muted">
      <span className="inline-flex items-center gap-1">
        <Route className="size-3.5 text-faint" /> {km(trip.trail.distanceKm)}
      </span>
      <span className="inline-flex items-center gap-1">
        <TrendingUp className="size-3.5 text-faint" /> {metres(trip.trail.elevationM)}
      </span>
      <span className="inline-flex items-center gap-1">
        <Clock className="size-3.5 text-faint" /> {duration(trip.trail.durationMin)}
      </span>
      <DifficultyChip difficulty={trip.trail.difficulty} />
    </div>
  )
}

export function PreviewHike() {
  const { id } = useParams()
  const links = usePublicLinks()
  const location = useLocation()
  const { data: authMode } = useAuthMode()
  // An offer link carries ?claim=waitlist. Signed out, the visitor lands here
  // instead of on the member page, so say what the link is for and send them
  // through sign-in with this exact URL, marker included.
  const claiming = new URLSearchParams(location.search).get('claim') === 'waitlist'
  const { data, isLoading, error } = usePublicTrip(id)

  if (isLoading)
    return (
      <PublicChrome home={links.home}>
        <Loading />
      </PublicChrome>
    )
  if (error || !data)
    return (
      <PublicChrome home={links.home}>
        <NotFound what="This hike" />
      </PublicChrome>
    )

  const trip = data.trip
  const pace = PACES.find((p) => p.key === trip.pace)?.label ?? 'Steady'
  const when = `${timeOfDayIn(trip.meetAt, trip.timezone)}${trip.timezone ? ` ${zoneLabel(trip.timezone, trip.meetAt)}` : ''}`
  const zone = trip.timezone ? ` (${trip.timezone.replace(/_/g, ' ')})` : ''

  return (
    <PublicChrome home={links.home}>
      <BackLink>All hikes</BackLink>

      {claiming && (
        <Card className="mt-3 border-accent/40 bg-accent-soft p-4">
          <p className="text-[13px] font-semibold">A place is being held for you</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            Sign in and the place is claimed automatically. If the offer has expired, it has gone to the next hiker on the
            waitlist.
          </p>
          <a
            href={signInHref(`${location.pathname}${location.search}`, authMode)}
            className="mt-3 inline-flex h-9 items-center rounded-control bg-pine px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-pine-2"
          >
            Sign in and claim
          </a>
        </Card>
      )}

      <div className="mt-4 grid gap-5 lg:grid-cols-[1.65fr_1fr]">
        <div className="grid gap-4">
          <Card className="overflow-hidden">
            <div className="relative h-[150px] sm:h-[180px]">
              <MountainScene hue={trip.trail.hue} seed={trip.trail.name} />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral" className="bg-white/90 text-fg">
                    {TRIP_CATEGORY_LABEL[trip.category]}
                  </Badge>
                  {trip.spotsLeft === 0 && <Badge tone="warning" className="bg-white/90">Full — waitlist</Badge>}
                </div>
                <h1 className="display mt-2 text-balance text-[24px] font-bold leading-tight tracking-[-0.02em] text-white sm:text-[27px]">
                  {trip.title}
                </h1>
              </div>
            </div>
                          <div className="grid gap-3 p-5">
              <TrailStats trip={trip} />
              <div className="flex items-center gap-2">
                <Under18Chip policy={trip.under18} />
              </div>
              <TripHeatBadge
                meetingPoint={trip.meetingPoint}
                region={trip.trail.region}
                meetAt={trip.meetAt}
                timezone={trip.timezone}
              />
              <div className="grid gap-2 text-[13px]">
                <p className="flex items-start gap-2">
                  <CalendarDays className="mt-0.5 size-4 shrink-0 text-faint" />
                  <span>
                    <span className="font-medium">{fullDateIn(trip.meetAt, trip.timezone)}</span>
                    <span className="text-muted">
                      {' · '}
                      {when}
                      {zone}
                    </span>
                  </span>
                </p>
                {/* Saving the meet time is the one thing a visitor can do here
                    without an account, so it sits under the date. */}
                <AddToCalendarLink tripId={trip.id} />
                <p className="flex items-start gap-2">
                  <MapPin className="mt-0.5 size-4 shrink-0 text-faint" />
                  <span>{trip.meetingPoint ?? 'The meeting point is shared with members who join.'}</span>
                </p>
                <p className="flex items-start gap-2">
                  <Users className="mt-0.5 size-4 shrink-0 text-faint" />
                  <span>
                    {trip.going} going
                    {trip.capacity ? ` · ${trip.capacity} places` : ' · no limit on places'} · {pace} pace
                  </span>
                </p>
              </div>
            </div>
          </Card>

          <Card className="p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">The route</p>
            <h2 className="display mt-1 text-[16px] font-semibold">{trip.trail.name}</h2>
            {trip.trail.region && <p className="mt-0.5 text-[12.5px] text-muted">{trip.trail.region}</p>}
            <Link to={`/discover/trails/${trip.trail.id}`} className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-accent">
              See the trail <ArrowRight className="size-3.5" />
            </Link>
          </Card>
        </div>

        <div className="grid content-start gap-4">
          <Card className="p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Hike leader</p>
            <div className="mt-2.5 flex items-center gap-2.5">
              <Avatar name={trip.organizer.name} hue={trip.organizer.hue} />
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-medium">{trip.organizer.name}</p>
                <p className="text-[12px] text-muted">Organises this hike</p>
              </div>
            </div>
          </Card>
          <JoinPrompt />
        </div>
      </div>
    </PublicChrome>
  )
}

/**
 * Signed in, a shared /discover/trails link belongs on the schedule. A dead one
 * must not dump a member there silently: it says the trail is gone, in the
 * member chrome, instead of redirecting.
 */
export function DiscoverTrailLink() {
  const { id } = useParams()
  const { data, isLoading, error } = usePublicTrail(id)

  if (isLoading) return <Loading />
  if (error || !data) return <NotFound what="This trail" description={TRAIL_GONE} />
  return <Navigate to="/schedule" replace />
}

export function PreviewTrail() {
  const { id } = useParams()
  const links = usePublicLinks()
  const { data, isLoading, error } = usePublicTrail(id)

  if (isLoading)
    return (
      <PublicChrome home={links.home}>
        <Loading />
      </PublicChrome>
    )
  if (error || !data)
    return (
      <PublicChrome home={links.home}>
        <NotFound what="This trail" description={TRAIL_GONE} />
      </PublicChrome>
    )

  const trail = data.trail
  return (
    <PublicChrome>
      <BackLink>All trails</BackLink>

      <div className="mt-4 grid gap-5 lg:grid-cols-[1.65fr_1fr]">
        <div className="grid gap-4">
          <Card className="overflow-hidden">
            <div className="relative h-[150px] sm:h-[180px]">
              <MountainScene hue={trail.hue} seed={trail.name} />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent p-4">
                <h1 className="display text-balance text-[24px] font-bold leading-tight tracking-[-0.02em] text-white sm:text-[27px]">
                  {trail.name}
                </h1>
                {trail.region && <p className="mt-0.5 text-[12.5px] text-white/80">{trail.region}</p>}
              </div>
            </div>
            <div className="grid gap-3 p-5">
              <div className="metric flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-muted">
                <span className="inline-flex items-center gap-1">
                  <Route className="size-3.5 text-faint" /> {km(trail.distanceKm)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <TrendingUp className="size-3.5 text-faint" /> {metres(trail.elevationM)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="size-3.5 text-faint" /> {duration(trail.durationMin)}
                </span>
                <DifficultyChip difficulty={trail.difficulty} />
              </div>
              {trail.summary && <p className="text-[13.5px] leading-relaxed text-muted">{trail.summary}</p>}
              {trail.description && (
                <p className="whitespace-pre-line text-[13px] leading-relaxed text-muted">{trail.description}</p>
              )}
              {trail.bestSeason && (
                <p className="text-[12.5px] text-faint">
                  Best season: <span className="text-muted">{trail.bestSeason}</span>
                </p>
              )}
            </div>
          </Card>
        </div>

        <div className="grid content-start gap-4">
          <Card className="p-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Upcoming hikes here</p>
            {data.trips.length ? (
              <div className="mt-3 grid gap-1.5">
                {data.trips.map((trip) => (
                  <Link
                    key={trip.id}
                    to={`/discover/hikes/${trip.id}`}
                    className="flex items-center justify-between gap-3 rounded-control px-1 py-1.5 text-[13px] hover:bg-surface-2"
                  >
                    <span className="min-w-0 truncate">{trip.title}</span>
                    <span className="shrink-0 text-[12px] text-faint">
                      {monthDayIn(trip.meetAt, trip.timezone)}
                    </span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[12.5px] text-muted">Nothing scheduled on this route yet.</p>
            )}
          </Card>
          <JoinPrompt />
        </div>
      </div>
    </PublicChrome>
  )
}
