import { Award, CalendarDays, Clock, Compass, Flag, MapPin, Mountain, Route, ShieldAlert, Trophy, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { useMe, useRambler, useRamblerEdition, type RamblerEdition } from '../lib/api'
import { formatDateDMY } from '../lib/format'
import { Avatar, Badge, Button, Card, EmptyState, Skeleton } from '../components/ui'
import { AdminRamblerPanel } from '../components/AdminRamblerPanel'

export const REGISTRATION_LABELS: Record<string, string> = {
  not_announced: 'Not yet announced',
  coming_soon: 'Coming soon',
  open: 'Registration open',
  closed: 'Registration closed',
  full: 'Full',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

const notAnnounced = 'Not yet announced'
const notRecorded = 'Not recorded'

function daysUntil(ts: number | null): number | null {
  if (!ts) return null
  const ms = ts - Date.now()
  if (ms <= 0) return 0
  return Math.ceil(ms / 86_400_000)
}

function formatWhen(ts: number | null, timezone?: string | null): string {
  if (!ts) return notAnnounced
  return formatDateDMY(ts, timezone ?? undefined)
}

function durationText(e: RamblerEdition): string {
  if (e.expectedDurationText) return e.expectedDurationText
  if (e.durationMin) {
    const h = Math.floor(e.durationMin / 60)
    const m = e.durationMin % 60
    return m ? `${h} h ${m} min` : `${h} h`
  }
  return notRecorded
}

function Emblem({ size = 56 }: { size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full border-2 text-[#c9b273] shadow-[0_0_0_4px_rgba(201,178,115,0.15)]"
      style={{ width: size, height: size, borderColor: '#c9b273', background: 'radial-gradient(circle at 50% 35%, #1d3a2c, #0f2a1e 70%)' }}
      aria-hidden
    >
      <Mountain style={{ width: size * 0.52, height: size * 0.52 }} />
    </span>
  )
}

function Fact({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-card border border-white/10 bg-white/[0.04] px-3.5 py-3 backdrop-blur-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#c9b273]">{icon}{label}</div>
      <p className="mt-1 text-[14px] font-semibold leading-snug text-[#f6f1e4]">{value}</p>
    </div>
  )
}

function useCountdown(ts: number | null) {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!ts) return
    const t = setInterval(() => setTick((v) => v + 1), 60_000)
    return () => clearInterval(t)
  }, [ts])
  return daysUntil(ts)
}

function Hero({ upcoming, editionCount }: { upcoming: RamblerEdition | null; editionCount: number }) {
  const days = useCountdown(upcoming?.editionAt ?? null)
  const banner = upcoming?.bannerUrl ?? null
  return (
    <section className="relative -mx-4 overflow-hidden rounded-b-[28px] sm:-mx-6 lg:-mx-8">
      <div className="absolute inset-0 bg-[#0f2a1e]" aria-hidden>
        {banner ? (
          <img src={banner} alt="" className="size-full object-cover opacity-50" />
        ) : (
          <div className="size-full bg-[radial-gradient(ellipse_at_top,#1d3a2c_0%,#0f2a1e_55%,#0a1f16_100%)]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-[#0f2a1e]/70 via-[#0f2a1e]/40 to-[#0f2a1e]" />
      </div>
      <div className="relative px-4 pb-10 pt-10 text-center sm:px-6 sm:pt-14 lg:px-8">
        <div className="flex justify-center"><Emblem size={64} /></div>
        <p className="mt-5 text-[11px] font-bold uppercase tracking-[0.34em] text-[#c9b273]">ADVENTUR NEXT · Flagship annual expedition</p>
        <h1 className="display mt-3 text-[52px] font-black leading-[0.95] tracking-tight text-[#f6f1e4] sm:text-[72px]">RAMBLER</h1>
        <p className="mt-2 text-[12px] font-semibold uppercase tracking-[0.28em] text-[#e9d9a8] sm:text-[13px]">The Annual Mountain Expedition</p>
        <p className="mx-auto mt-5 max-w-xl text-[15px] leading-relaxed text-[#d8e2d5] sm:text-[16px]">
          One expedition. One community. One achievement to remember.
        </p>
        <p className="mx-auto mt-2 max-w-xl text-[13.5px] text-[#a8bdb0]">
          You don’t simply join RAMBLER. You prepare for it. You earn it. You remember it.
        </p>
        <p className="mt-5 text-[12px] font-bold uppercase tracking-[0.22em] text-[#c9b273]">Train for it. Prepare for it. Earn it.</p>
        <p className="mt-1.5 text-[11px] uppercase tracking-[0.2em] text-[#a8bdb0]">ADVENTUR NEXT – LIVE • LOVE • HIKE</p>
        {upcoming && (
          <div className="mx-auto mt-8 max-w-2xl rounded-card border border-[#c9b273]/35 bg-[#0a1f16]/80 p-5 text-left shadow-2xl backdrop-blur">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#c9b273]">Next edition</p>
                <p className="display mt-1 text-[22px] font-bold text-[#f6f1e4]">{upcoming.name}</p>
                <p className="mt-1 flex items-center gap-1.5 text-[13px] text-[#d8e2d5]"><CalendarDays className="size-4 text-[#c9b273]" />{formatWhen(upcoming.editionAt, upcoming.timezone)}{upcoming.location ? ` · ${upcoming.location}` : ''}</p>
              </div>
              <div className="text-right">
                <Badge tone={upcoming.registrationStatus === 'open' ? 'success' : 'neutral'}>{REGISTRATION_LABELS[upcoming.registrationStatus] ?? upcoming.registrationStatus}</Badge>
                {days !== null && upcoming.editionAt && upcoming.editionAt > Date.now() && (
                  <p className="mt-2 text-[12px] text-[#a8bdb0]"><span className="text-[20px] font-bold text-[#f6f1e4]">{days}</span> {days === 1 ? 'day' : 'days'} to go</p>
                )}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Fact icon={<Route className="size-3.5" />} label="Distance" value={upcoming.distanceKm != null ? `${upcoming.distanceKm} km` : notRecorded} />
              <Fact icon={<Mountain className="size-3.5" />} label="Elevation gain" value={upcoming.elevationM != null ? `${upcoming.elevationM.toLocaleString('en-GB')} m` : notRecorded} />
              <Fact icon={<Clock className="size-3.5" />} label="Duration" value={durationText(upcoming)} />
              <Fact icon={<Flag className="size-3.5" />} label="Difficulty" value={upcoming.difficulty ?? notAnnounced} />
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Link to={`/rambler/${upcoming.id}`} className="inline-flex h-10 items-center gap-2 rounded-control bg-[#c9b273] px-4 text-[13.5px] font-bold text-[#0f2a1e] transition hover:bg-[#d8c08a]">
                Full expedition details <Compass className="size-4" />
              </Link>
              {upcoming.registrationStatus === 'open' && upcoming.registrationUrl && (
                <a href={upcoming.registrationUrl} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center rounded-control border border-white/25 bg-white/5 px-4 text-[13.5px] font-semibold text-[#f6f1e4] hover:bg-white/10">Register</a>
              )}
              <span className="text-[11.5px] text-[#a8bdb0]">{editionCount} {editionCount === 1 ? 'edition' : 'editions'} in the archive below</span>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

function EditionCard({ edition }: { edition: RamblerEdition }) {
  return (
    <Link to={`/rambler/${edition.id}`} className="group overflow-hidden rounded-card border border-line bg-surface shadow-card transition hover:shadow-lg">
      <div className="relative aspect-[16/9] overflow-hidden bg-[#0f2a1e]">
        {edition.bannerUrl ? (
          <img src={edition.bannerUrl} alt="" className="size-full object-cover transition duration-500 group-hover:scale-105" loading="lazy" />
        ) : (
          <div className="flex size-full items-center justify-center bg-[radial-gradient(ellipse_at_top,#1d3a2c,#0f2a1e)]"><Mountain className="size-12 text-[#c9b273]/60" /></div>
        )}
        <span className="absolute left-3 top-3 rounded-full bg-[#0f2a1e]/85 px-2.5 py-1 text-[11px] font-bold text-[#e9d9a8]">{edition.year}</span>
        {edition.archived && <span className="absolute right-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/90">Archive</span>}
      </div>
      <div className="p-4">
        <p className="text-[15px] font-bold text-fg">{edition.name}</p>
        <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-muted"><MapPin className="size-3.5" />{edition.location ?? notAnnounced}</p>
        <div className="mt-3 flex flex-wrap gap-1.5 text-[11.5px] font-medium">
          <span className="rounded-full bg-raised px-2 py-1 text-fg">{edition.distanceKm != null ? `${edition.distanceKm} km` : notRecorded}</span>
          <span className="rounded-full bg-raised px-2 py-1 text-fg">{edition.elevationM != null ? `${edition.elevationM.toLocaleString('en-GB')} m gain` : notRecorded}</span>
          <span className="rounded-full bg-raised px-2 py-1 text-fg">{edition.finisherCount} verified {edition.finisherCount === 1 ? 'finisher' : 'finishers'}</span>
        </div>
        <p className="mt-3 text-[12.5px] font-semibold text-accent group-hover:underline">View edition history →</p>
      </div>
    </Link>
  )
}

function Landing() {
  const { data, isPending, isError } = useRambler()
  const { data: me } = useMe()
  if (isPending) return <div className="space-y-3"><Skeleton className="h-64" /><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[1, 2, 3].map((n) => <Skeleton key={n} className="h-44" />)}</div></div>
  const editions = data?.editions ?? []
  const upcoming = data?.upcoming ?? null
  const fame = data?.hallOfFame ?? []
  const canManage = Boolean(data?.canManage || me?.user.isMasterAdmin)
  return (
    <div>
      <Hero upcoming={upcoming} editionCount={editions.length} />

      {isError && <p className="mt-4 text-[13px] text-red-600">RAMBLER could not be loaded. Please try again.</p>}

      <section className="mt-10">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="display text-[20px] font-bold text-fg">Edition archive</h2>
            <p className="mt-1 text-[13px] text-muted">Every year has its own permanent record. Details are shown only where an organiser has entered and verified them.</p>
          </div>
        </div>
        {editions.length === 0 ? (
          <EmptyState icon={<Flag className="size-5" />} title="No editions published yet" description="When the Master Admin publishes a RAMBLER edition, it will appear here as a permanent record." />
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {editions.map((e) => <EditionCard key={e.id} edition={e} />)}
          </div>
        )}
      </section>

      <section className="mt-12 overflow-hidden rounded-[24px] border border-[#1d3a2c]/70 bg-[#0f2a1e] p-6 text-[#f6f1e4] sm:p-8" id="hall-of-fame">
        <div className="flex items-center gap-3">
          <Trophy className="size-6 text-[#c9b273]" />
          <div>
            <h2 className="display text-[20px] font-bold">RAMBLER Hall of Fame</h2>
            <p className="text-[12.5px] text-[#a8bdb0]">Only officially verified completions belong here. Registered participants are not finishers; confirmed participants are not automatically finishers.</p>
          </div>
        </div>
        {fame.length === 0 ? (
          <p className="mt-5 max-w-2xl text-[13.5px] leading-relaxed text-[#d8e2d5]">
            No verified finishers have been recorded yet. When an organiser verifies a completion, the member joins the Hall of Fame, earns the RAMBLER Finisher badge in their Adventure Passport, and sees the edition in their RAMBLER history.
          </p>
        ) : (
          <ul className="mt-5 grid gap-2.5 sm:grid-cols-2">
            {fame.map((f, i) => (
              <li key={`${f.sub}-${f.year}`} className="flex items-center gap-3 rounded-control border border-white/10 bg-white/[0.04] px-3.5 py-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#c9b273]/15 text-[12px] font-bold text-[#c9b273]">{i + 1}</span>
                <Avatar name={f.name} hue={140} size={34} />
                <div className="min-w-0">
                  <Link to={`/hikers/${encodeURIComponent(f.sub)}`} className="block truncate text-[14px] font-semibold hover:underline">{f.name}</Link>
                  <p className="text-[12px] text-[#a8bdb0]">RAMBLER {f.year} · verified {formatDateDMY(Date.parse(f.completedOn))}</p>
                </div>
                <Award className="ml-auto size-4 shrink-0 text-[#c9b273]" />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-6 flex flex-wrap gap-2.5">
          <Link to="/badges" className="inline-flex h-9 items-center rounded-control border border-white/20 px-3.5 text-[13px] font-semibold hover:bg-white/10">RAMBLER badges</Link>
          <Link to="/passport" className="inline-flex h-9 items-center rounded-control border border-white/20 px-3.5 text-[13px] font-semibold hover:bg-white/10">My Adventure Passport</Link>
          <Link to="/achievements" className="inline-flex h-9 items-center rounded-control border border-white/20 px-3.5 text-[13px] font-semibold hover:bg-white/10">Adventure Stories</Link>
        </div>
      </section>

      <section className="mt-8 grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[14px] font-semibold"><Mountain className="size-4 text-[#8a6d2f]" /> Train for it</h3>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">RAMBLER is a full-day mountain challenge. Build your season with verified ADVENTUR NEXT hikes on your profile and Adventure Passport — every recorded kilometre counts towards readiness.</p>
        </Card>
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[14px] font-semibold"><ShieldAlert className="size-4 text-[#8a6d2f]" /> Prepare for it</h3>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">Each edition page carries its own verified distance, elevation, difficulty, required equipment, eligibility and safety instructions — entered by organisers, never assumed from another year.</p>
        </Card>
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[14px] font-semibold"><Award className="size-4 text-[#8a6d2f]" /> Earn it</h3>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">Finishers are verified by authorised organisers and recorded with an audit trail. Verified completion appears in your Passport, earns RAMBLER badges, and takes its place in the Hall of Fame.</p>
        </Card>
      </section>

      {canManage && <div className="mt-10"><AdminRamblerPanel /></div>}

      <p className="mt-10 text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">RAMBLER – Train for it. Prepare for it. Earn it. · ADVENTUR NEXT – LIVE • LOVE • HIKE</p>
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3 border-b border-line/70 py-2.5 last:border-0">
      <span className="w-36 shrink-0 text-[12px] font-semibold uppercase tracking-wider text-faint">{label}</span>
      <span className="text-[13.5px] text-fg">{value}</span>
    </div>
  )
}

function EditionPage({ editionId }: { editionId: string }) {
  const { data, isPending } = useRamblerEdition(editionId)
  const { data: me } = useMe()
  const canManage = Boolean(data?.canManage || me?.user.isMasterAdmin)
  if (isPending) return <div className="space-y-3"><Skeleton className="h-52" /><Skeleton className="h-64" /></div>
  const edition = data?.edition
  if (!edition) return <EmptyState icon={<Flag className="size-5" />} title="Edition not found" description="This RAMBLER edition has not been published yet." action={<Link to="/rambler"><Button>Back to RAMBLER</Button></Link>} />
  const days = edition.editionAt && edition.editionAt > Date.now() ? daysUntil(edition.editionAt) : null
  const registrationOpen = edition.registrationStatus === 'open' && Boolean(edition.registrationUrl)
  return (
    <div>
      <Link to="/rambler" className="text-[12.5px] font-medium text-accent hover:underline">← All RAMBLER editions</Link>
      <section className="relative mt-3 overflow-hidden rounded-[24px] bg-[#0f2a1e] text-[#f6f1e4]">
        {edition.bannerUrl && <img src={edition.bannerUrl} alt="" className="absolute inset-0 size-full object-cover opacity-45" />}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0f2a1e] via-[#0f2a1e]/55 to-transparent" />
        <div className="relative p-6 sm:p-8">
          <div className="flex items-center gap-3"><Emblem size={48} /><span className="text-[10px] font-bold uppercase tracking-[0.28em] text-[#c9b273]">The Annual Mountain Expedition</span></div>
          <h1 className="display mt-4 text-[36px] font-black leading-none sm:text-[48px]">{edition.name}</h1>
          <p className="mt-2 text-[14px] text-[#d8e2d5]">{formatWhen(edition.editionAt, edition.timezone)}{edition.location ? ` · ${edition.location}` : ''}{days !== null ? ` · ${days} days to go` : ''}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge tone={edition.registrationStatus === 'open' ? 'success' : 'neutral'}>{REGISTRATION_LABELS[edition.registrationStatus] ?? edition.registrationStatus}</Badge>
            {edition.archived && <Badge tone="neutral">Archived edition</Badge>}
            {registrationOpen && <a href={edition.registrationUrl!} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-control bg-[#c9b273] px-3 text-[12.5px] font-bold text-[#0f2a1e] hover:bg-[#d8c08a]">Register for this edition</a>}
          </div>
          {edition.description && <p className="mt-4 max-w-2xl whitespace-pre-wrap text-[14px] leading-relaxed text-[#e6ede3]">{edition.description}</p>}
        </div>
      </section>

      <div className="mt-6 grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-bold"><Compass className="size-4 text-[#8a6d2f]" /> Expedition details</h2>
            <div className="mt-3">
              <DetailRow label="Date" value={formatWhen(edition.editionAt, edition.timezone)} />
              <DetailRow label="Location" value={edition.location ?? notAnnounced} />
              <DetailRow label="Meeting point" value={edition.meetingPoint ?? notAnnounced} />
              <DetailRow label="Official route" value={edition.routeName ?? notAnnounced} />
              <DetailRow label="Distance" value={edition.distanceKm != null ? `${edition.distanceKm} km` : notRecorded} />
              <DetailRow label="Elevation gain" value={edition.elevationM != null ? `${edition.elevationM.toLocaleString('en-GB')} m` : notRecorded} />
              <DetailRow label="Expected duration" value={durationText(edition)} />
              <DetailRow label="Difficulty" value={edition.difficulty ?? notAnnounced} />
              <DetailRow label="Eligibility" value={edition.eligibility ?? notAnnounced} />
            </div>
            {edition.routeUrl && (
              <a href={edition.routeUrl} target="_blank" rel="noreferrer" className="mt-4 inline-flex h-9 items-center gap-2 rounded-control border border-line px-3.5 text-[13px] font-semibold text-fg hover:bg-raised"><Route className="size-4" /> Official route map</a>
            )}
            {edition.tripId && <Link to={`/schedule/${encodeURIComponent(edition.tripId)}`} className="ml-2 mt-4 inline-flex h-9 items-center rounded-control border border-line px-3.5 text-[13px] font-semibold text-fg hover:bg-raised">Linked hike</Link>}
          </Card>

          {edition.requiredEquipment && (
            <Card className="p-5">
              <h2 className="text-[15px] font-bold">Required equipment</h2>
              <p className="mt-2 whitespace-pre-wrap text-[13.5px] leading-relaxed text-muted">{edition.requiredEquipment}</p>
            </Card>
          )}
          {edition.safetyInstructions && (
            <Card className="p-5">
              <h2 className="flex items-center gap-2 text-[15px] font-bold"><ShieldAlert className="size-4 text-[#8a6d2f]" /> Safety instructions</h2>
              <p className="mt-2 whitespace-pre-wrap text-[13.5px] leading-relaxed text-muted">{edition.safetyInstructions}</p>
            </Card>
          )}
          {edition.reportText && (
            <Card className="p-5">
              <h2 className="text-[15px] font-bold">Post-event report &amp; memories</h2>
              <p className="mt-2 whitespace-pre-wrap text-[13.5px] leading-relaxed text-muted">{edition.reportText}</p>
            </Card>
          )}

          {edition.photos.length > 0 && (
            <section>
              <h2 className="text-[15px] font-bold text-fg">Expedition photographs</h2>
              <p className="mt-1 text-[12.5px] text-muted">Official photographs only. Member photographs are shared through Adventure Stories with permission — never published automatically.</p>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {edition.photos.map((p) => (
                  <figure key={p.id} className="overflow-hidden rounded-card border border-line bg-surface">
                    <img src={p.src} alt={p.caption ?? 'RAMBLER expedition photograph'} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                    {p.caption && <figcaption className="px-2.5 py-2 text-[11.5px] text-muted">{p.caption}</figcaption>}
                  </figure>
                ))}
              </div>
            </section>
          )}

          {edition.tripId && (
            <Card className="p-5">
              <h2 className="text-[15px] font-bold">Share your RAMBLER story</h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">Took photographs or memories from this expedition? Share them in Adventure Stories only when you are happy for them to be public — nothing is published for you automatically.</p>
              <Link to={`/achievements?tripId=${encodeURIComponent(edition.tripId)}`} className="mt-3 inline-flex h-9 items-center rounded-control bg-[#17352a] px-3.5 text-[13px] font-semibold text-[#e9d9a8] hover:bg-[#1d3a2c]">Open linked stories</Link>
            </Card>
          )}
        </div>

        <aside className="space-y-5">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-bold"><Users className="size-4 text-[#8a6d2f]" /> Organisers &amp; support team</h2>
            {edition.organisers.length === 0 ? (
              <p className="mt-2 text-[13px] text-muted">{notAnnounced}</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {edition.organisers.map((o) => (
                  <li key={o.id} className="flex items-center gap-2.5">
                    {o.hikerSub ? <Avatar name={o.displayName} hue={140} size={30} /> : <span className="flex size-[30px] items-center justify-center rounded-full bg-raised text-[11px] font-bold text-fg">{o.displayName.slice(0, 1)}</span>}
                    <div className="min-w-0">
                      {o.hikerSub ? <Link to={`/hikers/${encodeURIComponent(o.hikerSub)}`} className="block truncate text-[13.5px] font-semibold hover:underline">{o.displayName}</Link> : <span className="text-[13.5px] font-semibold">{o.displayName}</span>}
                      <p className="text-[11.5px] text-muted">{o.role}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="text-[15px] font-bold">Announcements</h2>
            {edition.announcements.length === 0 ? (
              <p className="mt-2 text-[13px] text-muted">No announcements yet.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {edition.announcements.map((a) => (
                  <li key={a.id} className="border-l-2 border-[#c9b273] pl-3">
                    <p className="text-[13.5px] font-semibold text-fg">{a.title}</p>
                    <p className="text-[11.5px] text-faint">{formatDateDMY(a.publishedAt)}</p>
                    <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-muted">{a.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-bold"><Trophy className="size-4 text-[#8a6d2f]" /> Verified finishers <span className="rounded-full bg-[#17352a] px-2 py-0.5 text-[11px] font-bold text-[#e9d9a8]">{data?.finishers.length ?? 0}</span></h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">Officially verified completions only. Appearing on a start list, or being marked present, does not make anyone a finisher.</p>
            {(data?.finishers.length ?? 0) === 0 ? (
              <p className="mt-3 text-[13px] text-muted">No verified finishers recorded for this edition yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {(data?.finishers ?? []).map((f) => (
                  <li key={f.sub} className="flex items-center gap-2.5">
                    <Avatar name={f.name} hue={140} size={28} />
                    <div className="min-w-0">
                      <Link to={`/hikers/${encodeURIComponent(f.sub)}`} className="block truncate text-[13px] font-semibold hover:underline">{f.name}</Link>
                      <p className="text-[11px] text-muted">Verified {formatDateDMY(Date.parse(f.completedOn))}</p>
                    </div>
                    <Award className="ml-auto size-4 shrink-0 text-[#c9b273]" />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
      </div>

      {canManage && <div className="mt-8"><AdminRamblerPanel edition={edition} /></div>}
      <p className="mt-8 text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">RAMBLER – Train for it. Prepare for it. Earn it. · ADVENTUR NEXT – LIVE • LOVE • HIKE</p>
    </div>
  )
}

export function Rambler() {
  return <Landing />
}

export function RamblerEditionPage() {
  const { editionId } = useParams()
  return <EditionPage editionId={editionId ?? ''} />
}
