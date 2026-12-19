import { ArrowLeft, CalendarDays, Clock, MapPin, Mountain, Pencil, Plus, Route, Trash2, TrendingDown, TrendingUp, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import { LogForm, TripForm, TrailForm } from '../components/forms'
import { LogRow } from '../components/logs'
import { DateBlock, DifficultyChip, ElevationProfile, MountainScene, Stars, ascentLabel, distanceLabel, hasRoute } from '../components/trail'
import { TrailConditions } from '../components/TrailConditions'
import { Avatar, Button, Card, ConfirmDialog, EmptyState, Menu, Skeleton } from '../components/ui'
import { FOUR_BY_FOUR_LABEL, MONTHS, TRAIL_MARKING_LABEL, TRAIL_TYPE_LABEL } from '../../shared/types'
import { wikilocEmbedUrl } from '../../shared/wikiloc'
import { api, useApiMutation, useMe, useTrail } from '../lib/api'
import { openWikilocMapByDefault, rememberWikilocMap } from '../lib/prefs'
import { avatarUrl, count, duration, km, metres, timeOfDay, untilLabel } from '../lib/format'

export function TrailDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { data, isLoading } = useTrail(id)
  const { data: me } = useMe()
  const [logOpen, setLogOpen] = useState(false)
  const [tripOpen, setTripOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const remove = useApiMutation(() => api(`/trails/${id}`, { method: 'DELETE' }), ['trails', 'home', 'hiker'], {
    onSuccess: () => navigate('/hikes'),
  })

  // A shared Wikiloc recording gets a GPS section on the trail page. The embed
  // map is drawn straight away, and the panel underneath always carries the
  // Wikiloc button: a browser that refuses to frame Wikiloc paints an empty box
  // with no error we can read, and a working embed can arrive fast enough to look
  // the same, so there is no reliable signal to auto-swap on. The fallback is an
  // explicit one the visitor chooses, which can never fire on a healthy embed.
  // These hooks stay above the early returns below so the hook order never
  // changes between renders.
  const wikilocMap = useMemo(() => (data?.trail.wikilocUrl ? wikilocEmbedUrl(data.trail.wikilocUrl) : null), [data])
  // Once a visitor asks for the map, every trail page after this one opens with
  // it already showing; "Hide the map" puts the lighter panel back.
  const [showMap, setShowMap] = useState(openWikilocMapByDefault)
  const chooseMap = (show: boolean) => {
    setShowMap(show)
    rememberWikilocMap(show)
  }

  if (isLoading) {
    return (
      <div className="mx-auto max-w-[1120px] space-y-4 p-5 sm:p-8">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-[260px] rounded-card" />
        <Skeleton className="h-[180px] rounded-card" />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-[1120px] p-5 sm:p-8">
        <EmptyState icon={<Mountain />} title="Trail not found" description="It may have been removed from the library." action={<Link to="/hikes"><Button>Back to trails</Button></Link>} />
      </div>
    )
  }

  const { trail, creator, trips, ascents } = data
  const isAdmin = Boolean(me?.user.isAdmin)
  const mine = trail.createdBy === me?.hiker.sub
  // Admins can keep imported trails up to date even though nobody owns them.
  const canManage = mine || isAdmin
  const hasMetrics = hasRoute(trail) && trail.elevationM > 0
  // The imported dinners, bowling nights and cruises were filed as trails, but
  // they have no route at all: no distance, climb or walk time to report.
  const isCommunityEvent = !hasRoute(trail)

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <Link to="/hikes" className="inline-flex items-center gap-1.5 text-[12.5px] text-muted transition-colors hover:text-fg">
        <ArrowLeft className="size-3.5" /> All trails
      </Link>

      <section className="relative mt-3 overflow-hidden rounded-card bg-pine text-white">
        {trail.photoUrl ? (
          <img src={trail.photoUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div className="absolute inset-0 opacity-55">
            <MountainScene hue={trail.hue} seed={trail.name} muted />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-pine via-pine/80 to-pine/25" />
        <div className="relative z-10 px-6 py-7 sm:px-8 sm:py-9">
          <div className="flex flex-wrap items-center gap-2">
            <DifficultyChip difficulty={trail.difficulty} className="bg-white/90" />
            {trail.trailType && (
              <span className="inline-flex h-6 items-center rounded-full border border-white/25 px-2.5 text-[11px] font-medium text-white/85">
                {TRAIL_TYPE_LABEL[trail.trailType]}
              </span>
            )}
            {trail.trailMarking && (
              <span className="inline-flex h-6 items-center rounded-full border border-white/25 px-2.5 text-[11px] font-medium text-white/85">
                {TRAIL_MARKING_LABEL[trail.trailMarking]}
              </span>
            )}
            {trail.emirate && (
              <span className="inline-flex h-6 items-center rounded-full border border-white/25 px-2.5 text-[11px] font-medium text-white/85">
                {trail.emirate}
              </span>
            )}
            {trail.fourByFour && (
              <span className="inline-flex h-6 items-center rounded-full border border-white/25 px-2.5 text-[11px] font-medium text-white/85">
                {FOUR_BY_FOUR_LABEL[trail.fourByFour]}
              </span>
            )}
            {trail.bestSeason && (
              <span className="inline-flex h-6 items-center rounded-full border border-white/25 px-2.5 text-[11px] font-medium text-white/85">{trail.bestSeason}</span>
            )}
            {trail.familyFriendly && (
              <span className="inline-flex h-6 items-center gap-1 rounded-full border border-white/25 px-2.5 text-[11px] font-medium text-white/85">
                <Users className="size-3" /> Family friendly
              </span>
            )}
            {trail.upcoming > 0 && (
              <span className="inline-flex h-6 items-center gap-1 rounded-full bg-white/15 px-2.5 text-[11px] font-medium text-white">
                <CalendarDays className="size-3" /> {trail.upcoming} scheduled
              </span>
            )}
          </div>
          <h1 className="display mt-3 max-w-[680px] text-[30px] leading-[1.06] sm:text-[38px]">{trail.name}</h1>
          <p className="mt-2 flex items-center gap-1.5 text-[13px] text-white/65">
            <MapPin className="size-4" />
            {trail.region}
            {trail.country ? `, ${trail.country}` : ''}
          </p>
          {trail.summary && <p className="mt-3 max-w-[560px] text-[13.5px] leading-relaxed text-white/75">{trail.summary}</p>}
        </div>
        <div className={isCommunityEvent ? 'relative z-10 border-t border-white/10' : 'relative z-10 grid grid-cols-2 border-t border-white/10 sm:grid-cols-4'}>
          {isCommunityEvent && (
            <div className="flex items-center gap-2.5 px-5 py-3.5">
              <span className="text-white/50"><CalendarDays className="size-4" /></span>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-[0.13em] text-white/45">Community event</span>
                <span className="text-[13px] text-white/80">A get-together, not a hike. There is no route, distance, climb or walk time for this one.</span>
              </div>
            </div>
          )}
          {!isCommunityEvent && [
            { icon: <Route className="size-4" />, label: 'Distance', value: distanceLabel(trail.distanceKm) },
            { icon: <TrendingUp className="size-4" />, label: 'Elevation gain', value: ascentLabel(trail.elevationM) },
            { icon: <TrendingDown className="size-4" />, label: 'Elevation loss', value: ascentLabel(trail.elevationLossM) },
            { icon: <Clock className="size-4" />, label: 'Typical time', value: duration(trail.durationMin) },
          ].map((stat) => (
            <div key={stat.label} className="flex items-center gap-1.5 border-r border-white/10 px-2.5 py-3 last:border-r-0 sm:gap-2.5 sm:px-5 sm:py-3.5">
              <span className="hidden shrink-0 text-white/50 sm:block">{stat.icon}</span>
              <span className="min-w-0">
                <span className="block text-[9px] font-semibold uppercase tracking-[0.08em] text-white/45 sm:text-[10px] sm:tracking-[0.13em]">{stat.label}</span>
                <span className="metric block text-[15px] font-semibold leading-tight">{stat.value}</span>
              </span>
            </div>
          ))}
        </div>
        {(trail.parkingName || trail.parkingAddress || trail.parkingUrl || trail.parkingLat != null) && (
          <div className="relative z-10 border-t border-white/10 px-5 py-3 space-y-1">
            {trail.parkingName && <div className="text-[12.5px] font-medium text-white/85">Parking: {trail.parkingName}</div>}
            {trail.parkingAddress && <div className="text-[12px] text-white/65">{trail.parkingAddress}</div>}
            <a
              href={trail.parkingLat != null && trail.parkingLng != null ? `https://www.google.com/maps?q=${trail.parkingLat},${trail.parkingLng}` : (trail.parkingUrl ?? '#')}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-white/85 transition-colors hover:text-white"
            >
              <MapPin className="size-3.5" /> View Parking Location on Google Maps <span aria-hidden>↗</span>
            </a>
          </div>
        )}
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_310px]">
        <div className="space-y-4">
          {trail.wikilocUrl && wikilocMap && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                <h2 className="text-[14px] font-semibold">GPS track</h2>
                <span className="flex items-center gap-3">
                  {showMap && (
                    <button type="button" onClick={() => chooseMap(false)} className="text-[12.5px] font-medium text-muted hover:text-fg hover:underline">
                      Hide the map
                    </button>
                  )}
                  <a href={trail.wikilocUrl} target="_blank" rel="noreferrer" className="text-[12.5px] font-medium text-accent hover:underline">
                    Open in Wikiloc
                  </a>
                </span>
              </div>
              {!showMap ? (
                <div className="flex flex-col items-center gap-3 border-t border-line bg-surface-2 px-5 py-9 text-center">
                  <span className="grid size-11 place-items-center rounded-full bg-surface text-muted">
                    <Route className="size-5" />
                  </span>
                  <div>
                    <p className="text-[13.5px] font-semibold">See this route on the map</p>
                    <p className="mx-auto mt-1 max-w-[380px] text-[12.5px] leading-relaxed text-muted">
                      Hikers recorded this route and shared the GPS track on Wikiloc. Open it there for the full map, elevation profile and GPX download — or show the map inside this page.
                    </p>
                  </div>
                  <a
                    href={trail.wikilocUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-10 items-center gap-1.5 rounded-control bg-pine px-4 text-[13px] font-semibold text-white"
                  >
                    Open GPS track on Wikiloc
                  </a>
                  <button type="button" onClick={() => chooseMap(true)} className="text-[12.5px] font-medium text-accent hover:underline">
                    Show the map here
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2 px-5 py-3">
                    <p className="max-w-[430px] text-[12px] leading-relaxed text-muted">
                      If this map stays blank, your browser is blocking Wikiloc's embed — the track, elevation profile and GPX download are all on Wikiloc.
                    </p>
                    <a
                      href={trail.wikilocUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center rounded-control bg-pine px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-pine-2"
                    >
                      Open GPS track on Wikiloc
                    </a>
                  </div>
                  <iframe
                    title={`Wikiloc GPS track for ${trail.name}`}
                    src={wikilocMap}
                    allowFullScreen
                    referrerPolicy="no-referrer-when-downgrade"
                    className="block h-[340px] w-full border-0 border-t border-line sm:h-[400px]"
                  />
                </>
              )}
            </Card>
          )}
          {trail.description && (
            <Card className="p-5">
              <h2 className="text-[14px] font-semibold">The route</h2>
              <p className="mt-2.5 whitespace-pre-line text-[13.5px] leading-relaxed text-muted">{trail.description}</p>
              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-3.5 text-[12.5px] sm:grid-cols-3">
                <div>
                  <dt className="text-faint">Terrain</dt>
                  <dd className="mt-0.5 font-medium">{(trail.terrainTypes && trail.terrainTypes.length ? trail.terrainTypes.join(' · ') : trail.terrain) ?? 'Mixed'}</dd>
                </div>
                <div>
                  <dt className="text-faint">Best season</dt>
                  <dd className="mt-0.5 font-medium">{trail.bestSeasonFromMonth && trail.bestSeasonToMonth ? `${MONTHS[trail.bestSeasonFromMonth - 1]} – ${MONTHS[trail.bestSeasonToMonth - 1]}` : (trail.bestSeason ?? 'Year-round')}</dd>
                </div>
                <div>
                  <dt className="text-faint">Added by</dt>
                  <dd className="mt-0.5 font-medium">
                    {creator ? (
                      <Link to={`/hikers/${encodeURIComponent(creator.sub)}`} className="hover:underline">
                        {creator.name}
                      </Link>
                    ) : (
                      'The community'
                    )}
                  </dd>
                </div>
              </dl>
            </Card>
          )}

          {/* A dinner has nothing to profile: the card would only say so. */}
          {!isCommunityEvent && (
            <Card className="p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold">Elevation profile</h2>
                <span className="text-[12px] text-faint">
                  {hasMetrics ? `${metres(trail.elevationM)} over ${km(trail.distanceKm)}` : 'Not measured yet'}
                </span>
              </div>
              {hasMetrics ? (
                <div className="mt-3">
                  <ElevationProfile name={trail.name} height={140} />
                  <div className="mt-1 flex justify-between text-[11.5px] text-faint">
                    <span>0 km</span>
                    <span>{km(trail.distanceKm)}</span>
                  </div>
                </div>
              ) : (
                <p className="mt-2 rounded-tile bg-surface-2 px-3 py-4 text-[12.5px] text-muted">
                  This route has no distance or elevation gain recorded yet, so there is no profile to draw. Add the numbers with
                  “Edit trail” and the profile appears here.
                </p>
              )}
            </Card>
          )}

          {!isCommunityEvent && <TrailConditions trailId={trail.id} reports={data.reports ?? []} isAdmin={isAdmin} />}

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">Scheduled hikes</h2>
              {isAdmin && (
                <button type="button" onClick={() => setTripOpen(true)} className="inline-flex items-center gap-1 text-[12.5px] text-muted transition-colors hover:text-fg">
                  <Plus className="size-3.5" /> Schedule one
                </button>
              )}
            </div>
            {trips.length > 0 ? (
              <ul className="mt-2 divide-y divide-line">
                {trips.map((trip) => (
                  <li key={trip.id}>
                    <Link to={`/schedule/${trip.id}`} className="group -mx-2 flex items-center gap-3 rounded-tile px-2 py-3 transition-colors hover:bg-surface-2">
                      <DateBlock ts={trip.meetAt} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-medium group-hover:underline">{trip.title}</p>
                        <p className="mt-0.5 text-[12px] text-muted">
                          {timeOfDay(trip.meetAt)} · {trip.organizer.name} · {trip.going} going
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-faint">{untilLabel(trip.meetAt)}</p>
                      </div>
                      {trip.isGoing && <span className="rounded-[7px] bg-accent-soft px-2 py-1 text-[11px] font-medium text-accent">Going</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 rounded-tile bg-surface-2 px-3 py-4 text-[12.5px] text-muted">
                Nothing on the calendar for this trail yet.{isAdmin ? ' Pick a date and see who joins.' : ' Check the schedule for other group hikes.'}
              </p>
            )}
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">Recent ascents</h2>
              <span className="inline-flex items-center gap-1 text-[12px] text-faint">
                <Users className="size-3.5" /> {count(trail.hikers)} {trail.hikers === 1 ? 'hiker' : 'hikers'}
              </span>
            </div>
            {ascents.length > 0 ? (
              <ul className="mt-1 divide-y divide-line">
                {ascents.map((entry) => (
                  <LogRow key={entry.id} entry={entry} />
                ))}
              </ul>
            ) : (
              <p className="mt-2 rounded-tile bg-surface-2 px-3 py-4 text-[12.5px] text-muted">No one has logged this one yet. Be the first.</p>
            )}
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className="sticky top-4 p-5">
            <Button variant="primary" className="w-full" onClick={() => setLogOpen(true)}>
              <Plus /> Log this hike
            </Button>
            {isAdmin && (
              <Button className="mt-2 w-full" onClick={() => setTripOpen(true)}>
                <CalendarDays /> Schedule a group hike
              </Button>
            )}

            <dl className="mt-5 space-y-2.5 border-t border-line pt-4 text-[12.5px]">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">Community ascents</dt>
                <dd className="metric font-medium">{count(trail.ascents)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">Average rating</dt>
                <dd className="inline-flex items-center gap-1.5 font-medium">
                  {trail.avgRating ? (
                    <>
                      <Stars value={Math.round(trail.avgRating)} size={12} /> {trail.avgRating.toFixed(1)}
                    </>
                  ) : (
                    'Not rated'
                  )}
                </dd>
              </div>
              {isCommunityEvent ? (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Route</dt>
                  <dd className="font-medium">No route to measure</dd>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">Distance</dt>
                    <dd className="metric font-medium">{distanceLabel(trail.distanceKm)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">Elevation gain</dt>
                    <dd className="metric font-medium">{ascentLabel(trail.elevationM)}</dd>
                  </div>
                </>
              )}
            </dl>

            {canManage && (
              <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                <span className="text-[11.5px] text-faint">{mine ? 'You added this trail' : 'Admin tools'}</span>
                <Menu
                  trigger={<Button variant="ghost" size="icon-sm" aria-label="Trail actions"><Pencil /></Button>}
                  items={[
                    { label: 'Edit trail', icon: <Pencil />, onSelect: () => setEditOpen(true) },
                    { label: 'Remove trail', icon: <Trash2 />, danger: true, onSelect: () => setConfirmDelete(true) },
                  ]}
                />
              </div>
            )}
          </Card>
        </aside>
      </div>

      <LogForm open={logOpen} onClose={() => setLogOpen(false)} defaultTrail={trail} />
      <TripForm open={tripOpen} onClose={() => setTripOpen(false)} defaultTrailId={trail.id} />
      {canManage && <TrailForm open={editOpen} onClose={() => setEditOpen(false)} initial={trail} />}
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => remove.mutate(undefined)}
        loading={remove.isPending}
        title={`Remove ${trail.name}?`}
        description="The trail and any scheduled hikes for it are deleted. Logbook entries keep their trail name."
        confirmLabel="Remove trail"
      />

      {creator && (
        <div className="mt-4 flex items-center gap-2 text-[12px] text-faint">
          <Avatar name={creator.name} hue={creator.hue} src={avatarUrl(creator) ?? creator.picture} size={20} />
          Added to the library by {creator.name}
        </div>
      )}
    </div>
  )
}
