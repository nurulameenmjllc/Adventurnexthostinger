import { ArrowRight, CalendarDays, Check, ChevronDown, Clock, MapPin, Plus, ShieldAlert, Trash2, Users, MessageCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { CategoryTabs } from '../components/CategoryTabs'
import { TripForm } from '../components/forms'
import { DateBlock, DifficultyChip, Under18Chip } from '../components/trail'
import { GearConfirmDialog } from '../components/gear'
import { TripForecast } from '../components/trip-forecast'
import { Avatar, Button, Card, EmptyState, PageHeader, Skeleton, useToast } from '../components/ui'
import { api, cancelAttendance, markAttendance, useApiMutation, useDeleteTrip, useMe, useSiteContent, useTrips } from '../lib/api'
import { useQueryClient } from '@tanstack/react-query'

import { connectRealtime } from '../lib/freebuff-realtime-browser'
import { LiveStatus, useLiveNotice } from '../components/LiveConnectionStatus'

import { DEFAULT_SITE_CONTENT } from '../../shared/site-content'
import { cx } from '../lib/cx'
import { avatarUrl, monthDayIn, monthYearIn, timeOfDayIn, untilLabel, zoneLabel, duration } from '../lib/format'
import {
  PACES,
  RECURRENCE_LABEL,
  TRIP_CATEGORY_LABEL,
  TRIP_CATEGORY_LIST_NOUN,
  TRIP_CATEGORY_TABS,
  type Trip,
  type TripCategory,
  type TripScope,
} from '../../shared/types'
import { mapsLabel } from '../../shared/maps'
import { isConfirmedParticipation, normalizeWhatsAppInvite } from '../../shared/whatsapp'

/** Same window the overdue sweep alerts within: a past hike is only overdue for 7 days. */
const OVERDUE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

const tabs: { key: TripScope; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'going', label: "I'm going" },
  { key: 'past', label: 'Past' },
]

function paceLabel(trip: Trip) {
  return PACES.find((p) => p.key === trip.pace)?.label ?? 'Steady'
}

/** "5:00 AM GMT+4" — every date on the schedule shows its time the same way. */
function timeLabel(trip: Pick<Trip, 'meetAt' | 'timezone'>) {
  return `${timeOfDayIn(trip.meetAt, trip.timezone)}${trip.timezone ? ` ${zoneLabel(trip.timezone, trip.meetAt)}` : ''}`
}

export function Schedule() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  // Every filter on this list is read from the URL and written back to it, so a
  // reload, a bookmark and a link pasted into the group chat all open the same
  // list: the category, the level, the search, the tab, the year and the page.
  const requestedCategory = searchParams.get('category') ?? ''
  const category: TripCategory = TRIP_CATEGORY_TABS.includes(requestedCategory as TripCategory)
    ? (requestedCategory as TripCategory)
    : 'hike'
  // The list a link names — the sitemap points at ?scope=past&year=2021&page=2 —
  // opens as named instead of snapping back to page 1 of the upcoming hikes.
  const [scope, setScope] = useState<TripScope>(() => {
    const named = searchParams.get('scope')
    return named === 'past' || named === 'going' ? named : 'upcoming'
  })
  const [planCategory, setPlanCategory] = useState<TripCategory | null>(null)
  const [page, setPage] = useState(() => {
    const named = Number(searchParams.get('page'))
    return Number.isInteger(named) && named > 0 ? named : 1
  })
  const yearParam = Number(searchParams.get('year'))
  const year = Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= 2100 ? yearParam : undefined
  // The box shows exactly what was typed; the request gets it trimmed.
  const qText = searchParams.get('q') ?? ''
  const q = qText.trim() || undefined
  const { data: me } = useMe()
  const isMasterAdminUser = Boolean(me?.user?.isMasterAdmin)
  const { data, isLoading } = useTrips({ scope, category, year, q, page })
  const years = data?.years ?? []
  // Sync scope to search params when it changes (past/upcoming/going)
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    if (scope === 'past') search.set('scope', 'past')
    else if (scope === 'upcoming') search.delete('scope')
    else search.delete('scope')
    const newSearch = search.toString() ? '?' + search.toString() : ''
    if (window.location.search !== newSearch) {
      const href = window.location.pathname + newSearch
      history.replaceState ? history.replaceState(null, '', href) : (window.location.href = href)
    }
  }, [scope])

  // Also sync page
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    search.set('page', String(page))
    const newSearch = search.toString() ? '?' + search.toString() : ''
    if (window.location.search !== newSearch) {
      const href = window.location.pathname + newSearch
      history.replaceState ? history.replaceState(null, '', href) : (window.location.href = href)
    }
  }, [page])

  const total = data?.total ?? 0; const pageSize = data?.pageSize ?? 50
  const firstShown = total ? (page - 1) * pageSize + 1 : 0
  const lastShown = Math.min(page * pageSize, total)
  const { data: site } = useSiteContent()
  const c = site ?? DEFAULT_SITE_CONTENT
  // The empty state names the list it is empty for — "No past urban hikes yet",
  // not "No past hikes yet" under the Urban hikes tab. Hikes keep the club's
  // editable copy; the other two lists describe themselves.
  const noun = TRIP_CATEGORY_LIST_NOUN[category]
  // The empty state offers to plan what the reader is looking at: an urban hike
  // under Urban hikes, an event under Other social events. Hikes keep the
  // wording they have always had.
  const planLabel = category === 'social' ? 'Plan a social event' : category === 'urban' ? 'Plan an urban hike' : 'Plan a hike'
  const empty =
    category === 'hike'
      ? {
          pastTitle: c.scheduleEmptyPastTitle,
          pastBody: c.scheduleEmptyPastBody,
          upcomingTitle: c.scheduleEmptyUpcomingTitle,
          upcomingBody: c.scheduleEmptyUpcomingBody,
        }
      : {
          pastTitle: `No past ${noun.many} yet`,
          pastBody: 'Once one has happened it moves here for the record.',
          upcomingTitle: `No ${noun.many} scheduled`,
          upcomingBody: 'Pick a date and invite the community along.',
        }
  const toast = useToast()
  const canPlan = Boolean(me?.user.isAdmin)
  // A hiker must finish member registration (safety details) before joining.
  const registered = Boolean(me?.hiker.registrationComplete)

  // Compute which safety details are missing from hiker profile
  const hiker = me?.hiker
  const missingSafety: string[] = []
  if (!(hiker?.mobileNumber ?? hiker?.phone)) missingSafety.push('your mobile number')
  if (!(hiker?.whatsappNumber ?? hiker?.phone)) missingSafety.push('your WhatsApp number')
  if (!hiker?.emergencyName) missingSafety.push('an emergency contact name')
  if (!hiker?.emergencyPhone) missingSafety.push('an emergency contact phone number')
  if (!hiker?.emergencyRelation) missingSafety.push('your relationship to the emergency contact')
  if (missingSafety.length === 0 && !hiker?.medicalNotes) missingSafety.push('medical notes')
  if (missingSafety.length === 0 && !hiker?.allergies) missingSafety.push('allergies information')
  if (missingSafety.length === 0 && !hiker?.medications) missingSafety.push('current medications')

  const hasMissingSafety = !registered && missingSafety.length > 0
  const safetyDetails = missingSafety.join(', ')

  const safetyWarning = hasMissingSafety ? (
    <div className="sticky top-0 z-20 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-warning/25 bg-warning-soft px-4 py-2 sm:px-6">
      <ShieldAlert className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-fg">
        <span className="font-semibold">Your member registration is incomplete.</span>{' '}
        <span className="text-muted">Add {safetyDetails} so hike leaders can reach someone if needed.</span>
      </p>
      {registered ? null : (
        <Link
          to="/register"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[8px] bg-warning px-2.5 text-[12px] font-semibold text-warning-ink transition-opacity hover:opacity-90"
        >
          Complete registration <ArrowRight className="size-3.5" />
        </Link>
      )}
    </div>
  ) : null

  useEffect(() => {
    if (searchParams.get('plan') === '1') {
      if (canPlan) setPlanCategory(category)
      const next = new URLSearchParams(searchParams)
      next.delete('plan')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams, canPlan, category])

  // A new tab or year is a new list; never keep the reader on page 7 of it. The
  // first render is the one that honours the page a link asked for, so it is
  // skipped instead of being reset.
  const firstList = useRef(true)
  useEffect(() => {
    if (firstList.current) {
      firstList.current = false
      return
    }
    setPage(1)
  }, [category, scope, year, q])

  /**
   * One filter write. The URL is the source of truth, so the page re-reads the
   * list from it instead of holding a second copy that a reload would lose.
   * Page 1 comes back on its own: the effect below resets the page on a filter.
   */
  const changeFilter = (key: 'category' | 'q', value: string) => {
    // The tab and the page are written to the address bar directly rather than
    // through the router, so this reads the live URL: seeding from the router's
    // copy would silently drop a "Past" the reader had just clicked.
    const next = new URLSearchParams(window.location.search)
    if (value) next.set(key, value)
    else next.delete(key)
    next.delete('page')
    setSearchParams(next, { replace: true })
  }

  const changeYear = (value: string) => {
    const next = new URLSearchParams(window.location.search)
    if (value) next.set('year', value)
        else next.delete('year')
    setSearchParams(next, { replace: true })
  }

  // Live RSVP updates for the schedule: one shared room, so an open schedule
  // holds one long poll instead of one per hike row. The server publishes the
  // same rsvp_update event here and to the hike's own room.
  const [liveStatus, setLiveStatus] = useState('connecting')
  const liveNotice = useLiveNotice(liveStatus)
  useEffect(() => {
    const connection = connectRealtime({
      room: 'schedule',
      onMessage(message) {
        if (message.type === 'rsvp_update') {
          // Refresh the trips query cache so the Schedule page picks up the new going_count / is_going
          queryClient.invalidateQueries({ queryKey: ['trips'] })
        }
      },
      onStatus(status) {
        setLiveStatus(status)
      },
    })
    return () => connection.close()
  }, [queryClient])

  const [gearTrip, setGearTrip] = useState<Trip | null>(null)

  const join = useApiMutation(
    (input: { tripId: string; gearConfirmed?: boolean }) =>
      api(`/trips/${input.tripId}/join`, { method: 'POST', json: { gearConfirmed: input.gearConfirmed === true } }),
    ['trips', 'trip', 'home', 'trail', 'hiker'],
    {
      onSuccess: (result) => {
        const pending = (result as { trip?: { myRsvpStatus?: string | null } }).trip?.myRsvpStatus === 'pending'
        toast(pending ? 'Request sent — the organiser will approve or decline it.' : "You're on the list")
      },
    },
  )

  /** A hike with mandatory gear asks first; everything else joins directly. */
  const startJoin = (trip: Trip) => {
    if (trip.requiredGear.length > 0) setGearTrip(trip)
    else join.mutate({ tripId: trip.id })
  }

  const remove = useDeleteTrip({
    onSuccess: () => toast('Hike deleted'),
  })

  // Every signed-in member can confirm their own place on any past hike from
  // the Past list. One mark per member and hike; the server keeps the first.
  const markOnHike = useApiMutation(
    (tripId: string) => markAttendance(tripId),
    ['trips', 'trip', 'home', 'hiker', 'passport'],
    { onSuccess: () => toast('You confirmed you were on this hike') },
  )

  // A member can cancel only their own confirmation. Ask first so a stray tap
  // cannot remove it; after success the button to confirm again comes back.
  const cancelOnHike = useApiMutation(
    (tripId: string) => cancelAttendance(tripId),
    ['trips', 'trip', 'home', 'hiker', 'passport'],
    {
      onSuccess: () => toast('Your attendance confirmation was cancelled'),
      onError: (error) => toast(error.message || 'Could not cancel your attendance confirmation.', 'danger'),
    },
  )
  const cancelAttendanceOnHike = (trip: Trip) => {
    if (!window.confirm('Cancel your attendance confirmation for this hike? You can confirm again later.')) return
    cancelOnHike.mutate(trip.id)
  }

  // A repeating plan puts one row on the calendar per date. Collect those dates
  // into a single collapsed entry so a weekly plan cannot flood the month list;
  // each date keeps its own join button once the entry is opened.
  type SeriesEntry = { key: string; kind: 'series'; trips: Trip[] }
  type TripEntry = { key: string; kind: 'trip'; trip: Trip }
  // One pass over the payload, keyed by plan: the Map keeps insertion order, so
  // each entry stays where its first date appeared.
  const entries = new Map<string, SeriesEntry | TripEntry>()
  for (const trip of data?.items ?? []) {
    if (!trip.seriesId) {
      entries.set(trip.id, { key: trip.id, kind: 'trip', trip })
      continue
    }
    const key = `series-${trip.seriesId}`
    const existing = entries.get(key)
    if (existing?.kind === 'series') existing.trips.push(trip)
    else entries.set(key, { key, kind: 'series', trips: [trip] })
  }
  // The page arrives in reading order, one entry per row the server sent. Every
  // stored row is a hike now — the copied records included — so there is
  // nothing to collapse and nothing to file under an archive heading.
  const rowKeyByTrip = new Map<string, string>()
  for (const trip of data?.items ?? []) rowKeyByTrip.set(trip.id, trip.seriesId ? `series-${trip.seriesId}` : trip.id)
  const rows: (SeriesEntry | TripEntry)[] = []
  const taken = new Set<string>()
  for (const item of data?.order ?? []) {
    const rowKey = rowKeyByTrip.get(item.key) ?? item.key
    if (taken.has(rowKey)) continue
    const entry = entries.get(rowKey)
    if (!entry) continue
    taken.add(rowKey)
    // A plan with a single date in this scope is just a hike.
    rows.push(entry.kind === 'series' && entry.trips.length < 2 ? { key: entry.trips[0].id, kind: 'trip', trip: entry.trips[0] } : entry)
  }

  // Month headings belong to the hikes.
  type Block = { kind: 'month'; key: string; month: string; rows: (SeriesEntry | TripEntry)[] }
  const blocks: Block[] = []
  let openMonth: Block | null = null
  for (const row of rows) {
    // The heading belongs to the trip's own zone: a Dec 1 Dubai hike stays under
    // December even for a viewer whose device is still on Nov 30.
    const first = row.kind === 'trip' ? row.trip : row.trips[0]
    const heading = monthYearIn(first.meetAt, first.timezone)
    if (!openMonth || openMonth.month !== heading) {
      openMonth = { kind: 'month', key: `month-${heading}-${blocks.length}`, month: heading, rows: [] }
      blocks.push(openMonth)
    }
    openMonth.rows.push(row)
  }

  const renderSeriesGroup = (entry: SeriesEntry) => {
    const trips = entry.trips
    const first = trips[0]
    // Past scope lists the newest date first, so take the ends by time, not order.
    const earliest = trips.reduce((a, b) => (b.meetAt < a.meetAt ? b : a))
    const latest = trips.reduce((a, b) => (b.meetAt > a.meetAt ? b : a))
    const isPast = first.meetAt < Date.now()
    // The entry sits under the month its first date falls in, so a plan that runs
    // into another month says which months it covers.
    const spansMonths = monthYearIn(earliest.meetAt, earliest.timezone) !== monthYearIn(latest.meetAt, latest.timezone)
    const range = `${monthDayIn(earliest.meetAt, earliest.timezone)} – ${monthDayIn(latest.meetAt, latest.timezone)}`
    return (
      <li key={entry.key}>
        <details className="group/series">
          <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3.5 py-3 sm:gap-3 sm:px-4 sm:py-3.5 [&::-webkit-details-marker]:hidden">
            <DateBlock ts={first.meetAt} past={isPast} timeZone={first.timezone} weekday />
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-medium">
                <span className="line-clamp-2">{first.title}</span>
              </p>
              <p className="mt-0.5 text-[12.5px] text-muted">
                {RECURRENCE_LABEL[first.recurrence]} · {trips.length} {isPast ? 'past dates' : 'dates'}
                {spansMonths ? ` · ${range}` : ''} · {isPast ? 'last ' : 'next '}
                {timeLabel(first)}
              </p>
            </div>
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-faint transition-transform group-open/series:rotate-180"
            />
          </summary>
          <ul className="divide-y divide-line border-t border-line bg-surface-2/50">
            {trips.map((trip) => {
              const full = trip.spotsLeft !== null && trip.spotsLeft === 0
              const canJoin = !trip.isGoing && trip.myRsvpStatus !== 'pending' && !trip.isOrganizer && trip.status === 'open' && !full
              const past = trip.meetAt < Date.now()
              return (
                <li key={trip.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-2 px-3.5 py-2.5 sm:flex-nowrap sm:gap-x-3 sm:px-4">
                  <DateBlock ts={trip.meetAt} past={past} timeZone={trip.timezone} weekday />
                  <Link to={`/schedule/${trip.id}`} className="group min-w-0 flex-1">
                    <p className="text-[13px] font-medium group-hover:underline">{timeLabel(trip)}</p>
                    <p className="mt-0.5 text-[11.5px] text-faint">
                      {trip.going}
                      {trip.capacity ? `/${trip.capacity}` : ''} going · {past ? 'past' : untilLabel(trip.meetAt)}
                      {trip.host && trip.host.sub !== trip.organizer.sub && (
                        <span className="inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[10px] font-medium text-muted" title={`Hosted by: ${trip.host.name}`}>
                          <Avatar name={trip.host.name} hue={trip.host.hue} src={avatarUrl(trip.host) ?? trip.host.picture} size={12} /> {trip.host.name}
                        </span>
                      )}
                      {trip.lead && trip.lead.sub !== trip.organizer.sub && (
                        <span className="inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[10px] font-medium text-muted" title={`Led by: ${trip.lead.name}`}>
                          <Avatar name={trip.lead.name} hue={trip.lead.hue} src={avatarUrl(trip.lead) ?? trip.lead.picture} size={12} /> {trip.lead.name}
                        </span>
                      )}
                  </p>
                </Link>
                <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 sm:basis-auto">
                  {!past &&
                    (trip.under18 === 'allowed' || trip.under18 === 'not_allowed' || trip.under18 === 'parent_accompanying' || trip.under18 === 'supervised' ? (
                      <Under18Chip policy={trip.under18} className="h-5 px-2 text-[10px]" />
                    ) : null)}
                  {!past &&
                    (trip.isGoing ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-accent-soft px-2 py-1 text-[11px] font-medium text-accent">
                        <Check className="size-3" /> Going
                      </span>
                    ) : trip.isOrganizer ? (
                      <span className="shrink-0 rounded-[8px] bg-surface-2 px-2 py-1 text-[11px] font-medium text-muted">Organising</span>
                    ) : trip.myRsvpStatus === 'pending' ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-warning-soft px-2 py-1 text-[11px] font-medium text-warning">
                        <Clock className="size-3" /> Approval pending
                      </span>
                    ) : !registered ? (
                      <Link to="/register" className="shrink-0 text-[11.5px] font-semibold text-accent hover:underline">
                        Register to join
                      </Link>
                    ) : (
                      <Button
                        size="sm"
                        variant={canJoin ? 'primary' : 'secondary'}
                        disabled={!canJoin}
                        loading={join.isPending && join.variables?.tripId === trip.id}
                        onClick={() => startJoin(trip)}
                      >
                        {full ? 'Full' : trip.approvalRequired ? 'Request' : 'Join this Hike'}
                      </Button>
                    ))}
                  {past && me &&
                    (trip.myAttendance ? (
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="inline-flex min-w-0 max-w-full items-start gap-1 rounded-[8px] bg-accent-soft px-2.5 py-1.5 text-[11.5px] font-medium text-accent">
                          <Check className="mt-0.5 size-3.5 shrink-0" />
                          <span className="min-w-0 break-words text-left">Already confirmed your participation</span>
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={cancelOnHike.isPending && cancelOnHike.variables === trip.id}
                          onClick={() => cancelAttendanceOnHike(trip)}
                        >
                          Cancel Confirmation
                        </Button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="primary"
                        loading={markOnHike.isPending && markOnHike.variables === trip.id}
                        onClick={() => markOnHike.mutate(trip.id)}
                      >
                        I Was on This Hike
                      </Button>
                    ))}
                  </div>
                </li>
              )
            })}
          </ul>
        </details>
      </li>
    )
  }

  return (
    <div className="mx-auto max-w-[1120px] px-4 py-5 sm:px-8 sm:py-8">
      <PageHeader
        title={c.schedulePageTitle}
        subtitle={c.schedulePageSubtitle}
        actions={
          canPlan ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={() => setPlanCategory('hike')}>
                <Plus /> Plan a hike
              </Button>
              <Button variant="secondary" onClick={() => setPlanCategory('urban')}>
                <Plus /> Plan an urban hike
              </Button>
              <Button variant="secondary" onClick={() => setPlanCategory('social')}>
                <Plus /> Plan a social event
              </Button>
            </div>
          ) : undefined
        }
      />

      <LiveStatus notice={liveNotice} className="mt-2" />

      {safetyWarning}

      <div className="mb-4">
        <form
          className="flex flex-col sm:flex-row gap-2"
          onSubmit={e => e.preventDefault()}
        >
          <input
            type="text"
            placeholder="Search hikes..."
            className="flex-1"
            value={qText}
            onChange={(e) => changeFilter('q', e.target.value)}
          />
        </form>
      </div>

      <div className="mt-5">
        <CategoryTabs value={category} onChange={(next) => changeFilter('category', next)} />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {tabs.map((tab) => {
          const count = data?.counts?.[tab.key]
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setScope(tab.key)}
              className={cx(
                'inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-[12.5px] font-medium transition-colors',
                scope === tab.key ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg',
              )}
            >
              {tab.label}
              {typeof count === 'number' && (
                <span
                  className={cx(
                    'rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums',
                    scope === tab.key ? 'bg-white/20 text-white' : 'bg-surface text-faint',
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {scope === 'past' && years.length > 0 && (
        <label className="mt-3 inline-flex items-center gap-2 text-[12px] text-muted">
          <span>Year</span>
          <select
            value={year ? String(year) : ''}
            onChange={(event) => changeYear(event.target.value)}
            aria-label="Filter past hikes by year"
            className="h-8 rounded-[8px] border border-line bg-surface px-2.5 text-[12.5px] text-fg"
          >
            <option value="">All years</option>
            {years.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      )}

      {isLoading ? (
        <div className="mt-4 space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 rounded-card" />
          ))}
        </div>
      ) : blocks.length === 0 ? (
        <EmptyState
          icon={<CalendarDays />}
          title={
            scope === 'past'
              ? empty.pastTitle
              : scope === 'going'
                ? `You haven't joined ${noun.article} yet`
                : empty.upcomingTitle
          }
          description={
            scope === 'past' ? empty.pastBody : empty.upcomingBody
          }
          action={
            canPlan ? (
              <Button variant="primary" onClick={() => setPlanCategory(category)}>
                <Plus /> {planLabel}
              </Button>
            ) : (
              <span className="text-muted">—</span>
            )
          }
        />
      ) : (
        <div className="mt-4 space-y-5">
          {blocks.map((block) => (
              <section key={block.key}>
                <h2 className="px-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-faint">{block.month}</h2>
                <Card className="mt-2 overflow-hidden">
                  <ul className="divide-y divide-line">
                    {block.rows.map((entry) => {
                      if (entry.kind === 'series') return renderSeriesGroup(entry)
                      const trip = entry.trip
                      const full = trip.spotsLeft !== null && trip.spotsLeft === 0
                      const canJoin = !trip.isGoing && trip.myRsvpStatus !== 'pending' && !trip.isOrganizer && trip.status === 'open' && !full
                      const nowMs = Date.now()
                      const isPast = trip.meetAt < nowMs
                      // The overdue sweep uses the finish time, or the trail duration
                      // when the plan has none, and only alerts for the last 7 days.
                      const trailDuration = trip.trail?.durationMin ?? 0
                      const tripEnd =
                        trip.endsAt ?? trip.meetAt + (trailDuration > 0 ? trailDuration : 120) * 60_000
                      // Imported past hikes are titled after their trail, so only
                      // show the trail when it adds something.
                      const repeatsTrailName = trip.trail ? trip.trail.name.trim().toLowerCase() === trip.title.trim().toLowerCase() : false
                      return (
                        <li key={trip.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-2 px-3.5 py-3 sm:flex-nowrap sm:gap-x-3 sm:px-4 sm:py-3.5">
                          <DateBlock ts={trip.meetAt} past={isPast} timeZone={trip.timezone} weekday className="self-start sm:self-center" />
                          <Link to={`/schedule/${trip.id}`} className="group min-w-0 flex-1">
                            <p className="flex min-w-0 items-start gap-2 text-[14px] font-medium group-hover:underline">
                              <span className="min-w-0 line-clamp-2">{trip.title}</span>
                              {trip.category !== 'hike' && (
                                <span className="hidden shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent sm:inline-flex">{TRIP_CATEGORY_LABEL[trip.category]}</span>
                              )}
                              {trip.recurrence !== 'none' && (
                                <span className="hidden shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold text-muted sm:inline-flex">{RECURRENCE_LABEL[trip.recurrence]}</span>
                              )}
                              {trip.provenance === 'generated' && (
                                <span
                                  title="Archive placeholder, not a recorded event"
                                  className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold text-faint"
                                >
                                  Generated
                                </span>
                              )}
                            </p>
                            <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">
                              {trip.trail?.name && !repeatsTrailName ? `${trip.trail.name} · ` : null}
                              {timeLabel(trip)} · {trip.category === 'social' ? TRIP_CATEGORY_LABEL.social : <span className="inline-flex items-center gap-1.5 rounded-[6px] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-fg">{paceLabel(trip)} pace</span>}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-faint">
                              {trip.meetingPoint && (
                                // Meeting points are long ("Hatta Region or RAK — confirmed
                                // closer to the date"); give them their own line on a phone
                                // and two lines of room, instead of an ellipsis mid-place.
                                <span className="inline-flex w-full min-w-0 items-start gap-1 sm:w-auto sm:items-center">
                                  <MapPin className="mt-0.5 size-3 shrink-0 sm:mt-0" />{' '}
                                  <span className="line-clamp-2 sm:truncate">{mapsLabel(trip.meetingPoint)}</span>
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1">
                                <Users className="size-3" /> {trip.going}
                                {trip.capacity ? `/${trip.capacity}` : ''} going
                              </span>
                              <Under18Chip policy={trip.under18} className="h-5 px-2 text-[10px]" />
                              <TripForecast
                                variant="compact"
                                meetingPoint={trip.meetingPoint}
                                region={trip.trail?.region}
                                meetAt={trip.meetAt}
                                timezone={trip.timezone}
                              />
                              {trip.endsAt && trip.endsAt !== trip.meetAt && (
                                <span className="text-[11.5px] text-faint">
                                  · ends {timeOfDayIn(trip.endsAt, trip.timezone)}
                                </span>
                              )}
                              {trip.category !== 'social' && trip.trail?.durationMin ? (
                                <span className="text-[11.5px] text-faint">
                                  · {duration(trip.trail.durationMin)} on trail
                                </span>
                              ) : null}
                              {!isPast && <span>· {untilLabel(trip.meetAt)}</span>}
                            </p>
                          </Link>
                          <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 sm:basis-auto">
                          <div className="shrink-0 items-center gap-2 sm:flex">
                            <Avatar name={trip.organizer.name} hue={trip.organizer.hue} src={avatarUrl(trip.organizer) ?? trip.organizer.picture} size={24} />
                            {trip.host && trip.host.sub !== trip.organizer.sub && (
                              <span className="inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[10px] font-medium text-muted" title={`Hosted by: ${trip.host.name}`}>
                                <Avatar name={trip.host.name} hue={trip.host.hue} src={avatarUrl(trip.host) ?? trip.host.picture} size={16} />
                                {trip.host.name}
                              </span>
                            )}
                            {trip.lead && trip.lead.sub !== trip.organizer.sub && (
                              <span className="inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[10px] font-medium text-muted" title={`Led by: ${trip.lead.name}`}>
                                <Avatar name={trip.lead.name} hue={trip.lead.hue} src={avatarUrl(trip.lead) ?? trip.lead.picture} size={16} />
                                {trip.lead.name}
                              </span>
                            )}
                            {trip.category !== 'social' && trip.trail && <DifficultyChip difficulty={trip.trail.difficulty} />}
                            {isConfirmedParticipation(trip.myRsvpStatus) && normalizeWhatsAppInvite(trip.whatsappUrl) && (
                                <a
                                  href={normalizeWhatsAppInvite(trip.whatsappUrl) ?? undefined}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-fg"
                                >
                                  <MessageCircle className="size-3" /> Join WhatsApp Group
                                </a>
                              )}
                          </div>
                          {isMasterAdminUser && (
                            <Button
                              size="sm"
                              variant="ghost"
                              loading={remove.isPending && remove.variables === trip.id}
                              onClick={() => {
                                if (window.confirm('Delete this hike? This cannot be undone.')) remove.mutate(trip.id)
                              }}
                              aria-label="Delete hike"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                          {isPast &&
                            trip.status === 'open' &&
                            !trip.safeAt &&
                            (me?.user.isAdmin || trip.isOrganizer) &&
                            tripEnd < nowMs &&
                            tripEnd >= nowMs - OVERDUE_WINDOW_MS && (
                            <span
                              title="The hike end time has passed and the group is not marked safe. Open this hike to mark the group safe and stop the overdue alert."
                              className="inline-flex min-w-0 max-w-full items-start gap-1 rounded-[8px] bg-warning-soft px-2.5 py-1.5 text-[11.5px] font-medium text-warning"
                            >
                              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                              <span className="min-w-0 break-words text-left">Safety check overdue — group not marked safe</span>
                            </span>
                          )}
                          {isPast ? (
                            <>
                              {me &&
                                (trip.myAttendance ? (
                                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                    <span className="inline-flex min-w-0 max-w-full items-start gap-1 rounded-[8px] bg-accent-soft px-2.5 py-1.5 text-[11.5px] font-medium text-accent">
                                      <Check className="mt-0.5 size-3.5 shrink-0" />
                                      <span className="min-w-0 break-words text-left">Already confirmed your participation</span>
                                    </span>
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      loading={cancelOnHike.isPending && cancelOnHike.variables === trip.id}
                                      onClick={() => cancelAttendanceOnHike(trip)}
                                    >
                                      Cancel Confirmation
                                    </Button>
                                  </div>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    loading={markOnHike.isPending && markOnHike.variables === trip.id}
                                    onClick={() => markOnHike.mutate(trip.id)}
                                  >
                                    I Was on This Hike
                                  </Button>
                                ))}
                              {trip.isOrganizer ? (
                                <>
                                  <span className="shrink-0 rounded-[8px] bg-surface-2 px-2.5 py-1.5 text-[11.5px] font-medium text-muted">Organising</span>
                                  {trip.isGoing && (
                                    <span className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-accent-soft px-2.5 py-1.5 text-[11.5px] font-medium text-accent">
                                      <Check className="size-3.5" /> Going
                                    </span>
                                  )}
                                </>
                              ) : trip.isGoing ? (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-accent-soft px-2.5 py-1.5 text-[11.5px] font-medium text-accent">
                                  <Check className="size-3.5" /> Going
                                </span>
                              ) : null}
                            </>
                          ) : (
                            trip.isOrganizer ? (
                              <>
                                <span className="shrink-0 rounded-[8px] bg-surface-2 px-2.5 py-1.5 text-[11.5px] font-medium text-muted">Organising</span>
                                {trip.isGoing && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-accent-soft px-2.5 py-1.5 text-[11.5px] font-medium text-accent">
                                    <Check className="size-3.5" /> Going
                                  </span>
                                )}
                              </>
                            ) : trip.isGoing ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-accent-soft px-2.5 py-1.5 text-[11.5px] font-medium text-accent">
                                <Check className="size-3.5" /> Going
                              </span>
                            ) : trip.myRsvpStatus === 'pending' ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-warning-soft px-2.5 py-1.5 text-[11.5px] font-medium text-warning">
                                <Clock className="size-3.5" /> Approval pending
                              </span>
                            ) : !registered ? (
                              <Link to="/register" className="shrink-0">
                                <Button size="sm" variant="secondary">
                                  Register to join
                                </Button>
                              </Link>
                            ) : (
                              <Button
                                size="sm"
                                variant={canJoin ? 'primary' : 'secondary'}
                                disabled={!canJoin}
                                loading={join.isPending && join.variables?.tripId === trip.id}
                                onClick={() => startJoin(trip)}
                              >
                                {full ? 'Full' : trip.approvalRequired ? 'Request' : 'Join this Hike'}
                              </Button>
                            )
                          )}
                          </div>
                        </li>

                      )
                    })}
                  </ul>
                </Card>
              </section>
          ))}
        </div>
      )}

      {scope === 'past' && total > pageSize && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface px-4 py-3">
          <p className="text-[12px] text-muted">
            Showing <span className="font-medium text-fg tabular-nums">{firstShown}–{lastShown}</span> of{' '}
            <span className="font-medium text-fg tabular-nums">{total}</span> entries{year ? ` in ${year}` : ''}
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>
              Previous
            </Button>
            <Button size="sm" variant="secondary" disabled={!data?.hasMore} onClick={() => setPage((current) => current + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}

      <p className="mt-5 text-center text-[11.5px] text-faint">
        Times are shown in each event's time zone, or your device zone when none is set{me ? ` · signed in as ${me.hiker.name}` : ''}
      </p>

      <TripForm open={planCategory === 'hike'} onClose={() => setPlanCategory(null)} defaultCategory="hike" />
      <TripForm open={planCategory === 'urban'} onClose={() => setPlanCategory(null)} defaultCategory="urban" />
      <TripForm open={planCategory === 'social'} onClose={() => setPlanCategory(null)} defaultCategory="social" />
      {gearTrip && (
        <GearConfirmDialog
          open={Boolean(gearTrip)}
          gear={gearTrip.requiredGear}
          loading={join.isPending && join.variables?.tripId === gearTrip.id}
          onClose={() => setGearTrip(null)}
          onConfirm={() => {
            join.mutate({ tripId: gearTrip.id, gearConfirmed: true })
            setGearTrip(null)
          }}
        />
      )}
    </div>
  )
}
