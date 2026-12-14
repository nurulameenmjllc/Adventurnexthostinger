import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import {
  AlertTriangle,
  ArrowLeft,
  Car,
  Check,
  ChevronDown,
  ClipboardCheck,
  Download,
  FileText,
  Flag,
  Phone,
  Search,
  ShieldAlert,
  Users,
  WifiOff,
} from 'lucide-react'

import type {
  EquipmentStatus,
  LeaderHikeSummary,
  LeaderAttendanceStatus,
  LeaderCounts,
  LeaderDashboard as LeaderDashboardData,
  LeaderEquipmentRow,
  LeaderIncident,
  LeaderNote,
  LeaderParticipant,
  LeaderReadinessRow,
} from '../../shared/leader'
import {
  ATTENDANCE_LABELS,
  BRIEFING_ITEMS,
  EQUIPMENT_LABELS,
  INCIDENT_CATEGORIES,
  NOTE_KINDS,
  OPERATION_KINDS,
} from '../../shared/leader'
import { formatDmyDateTime } from '../../shared/date'
import {
  addLeaderNote,
  addTripOperation,
  checkInByCode,
  confirmJuniorSupervision,
  grantLeaderAccess,
  leaderSummaryUrl,
  reportLeaderIncident,
  revokeLeaderAccess,
  saveLeaderReport,
  searchStoryMembers,
  setBriefingItem,
  setEquipmentCheck,
  setLeaderAttendance,
  setTripCompleted,
  useApiMutation,
  useLeaderGrants,
  useLeaderHike,
  useLeaderHikes,
  useMe,
} from '../lib/api'
import { Avatar, Badge, Button, Card, Checkbox, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea, useToast } from '../components/ui'

const TABS = [
  'Overview',
  'Participants',
  'Attendance',
  'Emergency',
  'Carpooling',
  'Juniors',
  'Equipment',
  'Briefing',
  'Incidents',
  'Notes',
  'Report',
] as const
type Tab = (typeof TABS)[number]

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'accepted' || status === 'checked_in') return 'success'
  if (status === 'pending' || status === 'waiting') return 'warning'
  if (status === 'cancelled' || status === 'rejected' || status === 'no_show') return 'danger'
  return 'neutral'
}

function statusLabel(status: string): string {
  return (
    {
      accepted: 'Confirmed',
      checked_in: 'Present',
      pending: 'Pending',
      waiting: 'Waitlist',
      cancelled: 'Cancelled',
      rejected: 'Not accepted',
      no_show: 'Absent',
    }[status] ?? status
  )
}

/** The list of hikes this member may operate. */
export function LeaderDashboard() {
  const { data, isLoading, isError } = useLeaderHikes()

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <PageHeader
        title="HIKE LEADER CONTROL CENTRE"
        subtitle="ONE HIKE. ONE TEAM. ONE CLEAR VIEW."
      />
      <p className="-mt-2 text-[11.5px] uppercase tracking-[0.18em] text-muted">ADVENTUR NEXT — LIVE • LOVE • HIKE</p>
      <ConnectionBanner />
      {isLoading && <Spinner className="mt-10" />}
      {isError && (
        <Card className="mt-6 p-5">
          <p className="text-[13.5px] text-danger">Could not load your hikes. Check your connection and try again.</p>
        </Card>
      )}
      {data && data.hikes.length === 0 && (
        <Card className="mt-6">
          <EmptyState
            icon={<Flag />}
            title="No hikes assigned yet"
            description="You see a hike here when you organise it, or when the master admin assigns you as its leader."
          />
        </Card>
      )}
      <div className="mt-5 grid gap-5">
        {groupHikes(data?.hikes ?? []).map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">
              {group.label} ({group.hikes.length})
            </h2>
            <div className="grid gap-3">
              {group.hikes.map((hike) => (
          <Link key={hike.id} to={`/leader/${hike.id}`} className="block">
            <Card className="p-4 transition-colors hover:bg-surface-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-[15px] font-semibold">{hike.title}</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    {formatDmyDateTime(hike.meetAt, hike.timezone ?? 'Asia/Dubai')}
                    {hike.meetingPoint ? ` · ${hike.meetingPoint}` : ''}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    {[hike.trailName, hike.distanceKm != null ? `${hike.distanceKm} km` : null, hike.elevationM != null ? `${hike.elevationM} m` : null, hike.difficulty]
                      .filter(Boolean)
                      .join(' · ') || 'Trail details not recorded'}
                  </p>
                </div>
                <Badge tone={hike.role === 'leader' ? 'info' : 'accent'}>{hike.role === 'leader' ? 'Assigned leader' : hike.role === 'organiser' ? 'Organiser' : 'Admin'}</Badge>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11.5px]">
                <span className="rounded-full bg-surface-2 px-2.5 py-1 text-muted">{hike.counts.registered} registered</span>
                <span className="rounded-full bg-success-soft px-2.5 py-1 text-success">{hike.counts.confirmed} confirmed</span>
                {hike.counts.pending > 0 && <span className="rounded-full bg-warning-soft px-2.5 py-1 text-warning">{hike.counts.pending} pending</span>}
                <span className="rounded-full bg-surface-2 px-2.5 py-1 text-muted">{hike.counts.attended} attended</span>
                {hike.completedAt != null && <span className="rounded-full bg-accent-soft px-2.5 py-1 text-accent">Completed</span>}
              </div>
            </Card>
          </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

/** Upcoming, ongoing and finished, so the next hike is always at the top. */
function groupHikes(hikes: LeaderHikeSummary[]) {
  const now = Date.now()
  const upcoming: LeaderHikeSummary[] = []
  const ongoing: LeaderHikeSummary[] = []
  const completed: LeaderHikeSummary[] = []
  for (const hike of hikes) {
    if (hike.completedAt != null) completed.push(hike)
    else if (hike.meetAt <= now) ongoing.push(hike)
    else upcoming.push(hike)
  }
  upcoming.sort((a, b) => a.meetAt - b.meetAt)
  ongoing.sort((a, b) => b.meetAt - a.meetAt)
  completed.sort((a, b) => b.meetAt - a.meetAt)
  return [
    { label: 'Ongoing', hikes: ongoing },
    { label: 'Upcoming', hikes: upcoming },
    { label: 'Recently completed', hikes: completed },
  ].filter((group) => group.hikes.length > 0)
}

/** A clear connection status, so nobody believes an offline change was saved. */
function ConnectionBanner() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  if (online) return null
  return (
    <div className="mt-3 flex items-start gap-2 rounded-tile bg-warning-soft px-3 py-2 text-[12.5px] text-warning" role="status">
      <WifiOff className="mt-0.5 size-4 shrink-0" />
      You are offline. Nothing you change now is saved. Wait for the connection to return, then try again.
    </div>
  )
}

/** One hike, in nine tabs. */
export function LeaderHikeDashboard() {
  const { id } = useParams()
  const { data, isLoading, error } = useLeaderHike(id)
  const [tab, setTab] = useState<Tab>('Overview')

  if (isLoading) return <div className="mx-auto w-full max-w-5xl px-4 py-10"><Spinner /></div>
  if (error || !data) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-6">
        <Card className="p-5">
          <h1 className="text-[15px] font-semibold">This dashboard is not open to you</h1>
          <p className="mt-1 text-[13px] text-muted">
            Only an assigned leader, the organiser or the master admin can open it. Ask the master admin for access.
          </p>
          <Link to="/leader" className="mt-4 inline-block text-[13px] font-medium text-accent">Back to your hikes</Link>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6">
      <Link to="/leader" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> All my hikes
      </Link>
      <HikeHeader data={data} />
      <ConnectionBanner />
      <div className="-mx-4 mt-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="flex min-w-max gap-1 border-b border-line pb-1" role="tablist">
          {TABS.map((entry) => (
            <button
              key={entry}
              type="button"
              role="tab"
              aria-selected={tab === entry}
              onClick={() => setTab(entry)}
              className={`h-8 whitespace-nowrap rounded-tile px-3 text-[12.5px] font-medium ${tab === entry ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg'}`}
            >
              {entry}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-4">
        {tab === 'Overview' && <Overview data={data} />}
        {tab === 'Participants' && <Participants data={data} />}
        {tab === 'Attendance' && <Attendance data={data} />}
        {tab === 'Emergency' && <Emergency data={data} />}
        {tab === 'Carpooling' && <Carpooling data={data} />}
        {tab === 'Juniors' && <Juniors data={data} />}
        {tab === 'Equipment' && <Equipment data={data} />}
        {tab === 'Briefing' && <Briefing data={data} />}
        {tab === 'Incidents' && <Incidents data={data} />}
        {tab === 'Notes' && <Notes data={data} />}
        {tab === 'Report' && <Report data={data} />}
      </div>
    </div>
  )
}

function HikeHeader({ data }: { data: LeaderDashboardData }) {
  const hike = data.hike
  return (
    <header className="mt-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h1 className="text-[20px] font-semibold leading-tight">{hike.title}</h1>
        <div className="flex flex-wrap gap-1.5">
          {hike.completedAt != null && <Badge tone="success" dot>Completed</Badge>}
          {hike.safeAt != null && <Badge tone="success">Group back safe</Badge>}
          {hike.status !== 'open' && <Badge tone="danger">{hike.status}</Badge>}
        </div>
      </div>
      <p className="mt-1 text-[13px] text-muted">{formatDmyDateTime(hike.meetAt, hike.timezone ?? 'Asia/Dubai')}</p>
      <p className="text-[13px] text-muted">
        {[hike.trailName, hike.trailRegion, hike.distanceKm != null ? `${hike.distanceKm} km` : 'Distance not recorded', hike.elevationM != null ? `${hike.elevationM} m climb` : 'Elevation not recorded', hike.difficulty]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="text-[13px] text-muted">
        Meeting point: {hike.meetingPoint ?? 'not recorded'}
      </p>
      <p className="mt-1 text-[12.5px] text-muted">
        {data.leaders.map((leader) => `${leader.name}${leader.role === 'organiser' ? ' (organiser)' : ' (leader)'}`).join(' · ') || 'No leader named'}
      </p>
    </header>
  )
}

function CountTile({ label, value, tone = 'neutral' }: { label: string; value: number | string; tone?: 'neutral' | 'danger' | 'warning' | 'success' }) {
  const text = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : tone === 'success' ? 'text-success' : 'text-fg'
  return (
    <div className="rounded-tile bg-surface-2 px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-muted">{label}</p>
      <p className={`text-[16px] font-semibold ${text}`}>{value}</p>
    </div>
  )
}

function Overview({ data }: { data: LeaderDashboardData }) {
  const counts: LeaderCounts = data.counts
  return (
    <div className="grid gap-4">
      <Card className="p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <CountTile label="Registered" value={counts.registered} />
          <CountTile label="Confirmed" value={counts.confirmed} tone="success" />
          <CountTile label="Present" value={data.attendanceSummary.present + data.attendanceSummary.late} tone="success" />
          <CountTile label="Not arrived" value={counts.notArrived} tone={counts.notArrived > 0 ? 'danger' : 'neutral'} />
          <CountTile label="Withdrawn" value={counts.withdrawn} />
          <CountTile label="Attendance pending" value={counts.attendancePending} tone={counts.attendancePending > 0 ? 'warning' : 'neutral'} />
          <CountTile label="Pending requests" value={counts.pending} tone={counts.pending > 0 ? 'warning' : 'neutral'} />
          <CountTile label="Junior Hikers" value={counts.juniors} />
          <CountTile label="Junior problems" value={counts.juniorProblems} tone={counts.juniorProblems > 0 ? 'danger' : 'neutral'} />
          <CountTile label="Gear missing" value={counts.equipmentMissing} tone={counts.equipmentMissing > 0 ? 'danger' : 'neutral'} />
          <CountTile label="Gear checked" value={counts.equipmentChecked} tone="success" />
          <CountTile label="Gear unchecked" value={counts.equipmentUnchecked} tone={counts.equipmentUnchecked > 0 ? 'warning' : 'neutral'} />
          <CountTile label="Carpool requests" value={counts.carpoolRequests} />
          <CountTile label="No ride yet" value={counts.carpoolUnassigned} tone={counts.carpoolUnassigned > 0 ? 'warning' : 'neutral'} />
        </div>
      </Card>

      <Card className="p-4">
        <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold">
          <ShieldAlert className="size-4 text-danger" /> Outstanding safety actions
        </h2>
        {data.outstanding.length === 0 ? (
          <p className="mt-2 text-[13px] text-success">Nothing outstanding. Every check on this hike is complete.</p>
        ) : (
          <ul className="mt-2 grid gap-1.5">
            {data.outstanding.map((item) => (
              <li key={item} className="flex items-start gap-2 text-[12.5px] text-muted">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-danger" />
                {item}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold">
          <ClipboardCheck className="size-4" /> Readiness
        </h2>
        <p className="mt-1 text-[12px] text-muted">
          Each row names what is missing. There is no overall safety score, and nothing here is inferred.
        </p>
        {data.readiness.length === 0 ? (
          <p className="mt-2 text-[12.5px] text-muted">Nobody is on this hike yet.</p>
        ) : (
          <ul className="mt-2 grid gap-2">
            {data.readiness.map((row) => (
              <ReadinessRow key={row.sub} row={row} />
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Mandatory equipment for this hike</h2>
        {data.requiredGear.length === 0 ? (
          <p className="mt-1 text-[12.5px] text-muted">The organiser has not set mandatory equipment for this hike.</p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {data.requiredGear.map((item) => (
              <Badge key={item.key} tone="neutral">{item.label}</Badge>
            ))}
          </div>
        )}
        <p className="mt-2 text-[11.5px] text-muted">
          Equipment is never marked as verified automatically, and this list is never copied from another hike.
        </p>
      </Card>

      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Operational updates</h2>
        <Operations data={data} />
      </Card>

      <Leaders data={data} />
    </div>
  )
}

function Operations({ data }: { data: LeaderDashboardData }) {
  const toast = useToast()
  const [kind, setKind] = useState<string>('departed')
  const [note, setNote] = useState('')
  const [subjectSub, setSubjectSub] = useState('')
  const add = useApiMutation(
    () => addTripOperation(data.hike.id, { kind, note: note.trim() || null, subjectSub: subjectSub || null }),
    ['leader-hike'],
    {
      onSuccess: () => {
        setNote('')
        toast('Update recorded')
      },
      onError: (error) => toast(error.message, 'danger'),
    },
  )
  const needsNote = OPERATION_KINDS.find((entry) => entry.kind === kind)?.needsNote ?? false
  return (
    <div className="mt-2">
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Select value={kind} onChange={(event) => setKind(event.target.value)} aria-label="Update type">
          {OPERATION_KINDS.map((entry) => (
            <option key={entry.kind} value={entry.kind}>{entry.label}</option>
          ))}
        </Select>
        <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder={needsNote ? 'Short note (required)' : 'Short note (optional)'} maxLength={500} />
        <Button onClick={() => add.mutate(undefined)} loading={add.isPending}>Record</Button>
      </div>
      {(kind === 'separated' || kind === 'left_early' || kind === 'assistance') && (
        <Select className="mt-2" value={subjectSub} onChange={(event) => setSubjectSub(event.target.value)} aria-label="Participant">
          <option value="">Which participant? (optional)</option>
          {data.participants.map((participant) => (
            <option key={participant.sub} value={participant.sub}>{participant.name}</option>
          ))}
        </Select>
      )}
      <p className="mt-1.5 text-[11.5px] text-muted">
        You type each update yourself. The dashboard never tracks or shares anyone’s location.
      </p>
      {data.operations.length > 0 && (
        <ul className="mt-3 grid gap-1.5">
          {data.operations.map((operation) => (
            <li key={operation.id} className="flex flex-wrap items-baseline gap-x-2 text-[12.5px]">
              <span className="font-medium">{OPERATION_KINDS.find((entry) => entry.kind === operation.kind)?.label ?? operation.kind}</span>
              <span className="text-muted">
                {new Date(operation.createdAt).toLocaleString('en-GB', { timeZone: data.hike.timezone ?? 'Asia/Dubai' })}
              </span>
              {operation.note && <span className="text-muted">— {operation.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Leaders({ data }: { data: LeaderDashboardData }) {
  const { data: me } = useMe()
  const master = Boolean(me?.user?.isMasterAdmin)
  const grants = useLeaderGrants(data.hike.id, master)
  const toast = useToast()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ sub: string; name: string }[]>([])
  const [searching, setSearching] = useState(false)

  const refreshGrants = (message: string) => {
    void grants.refetch()
    toast(message)
  }

  if (!master) return null

  const search = async () => {
    if (!query.trim()) return
    setSearching(true)
    try {
      const found = await searchStoryMembers(query.trim())
      setResults(found.members)
    } catch {
      toast('Could not search members', 'danger')
    } finally {
      setSearching(false)
    }
  }

  return (
    <Card className="p-4">
      <h2 className="text-[13.5px] font-semibold">Assign a hike leader (master admin)</h2>
      <p className="mt-1 text-[12px] text-muted">An assigned leader can operate this hike only. Revoking it closes the dashboard for them at once.</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {grants.data?.leaders.length === 0 && <p className="text-[12.5px] text-muted">No extra leader assigned.</p>}
        {grants.data?.leaders.map((leader) => (
          <span key={leader.sub} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[12px]">
            {leader.name}
            <button
              type="button"
              className="text-muted hover:text-danger"
              aria-label={`Revoke access for ${leader.name}`}
              onClick={async () => {
                await revokeLeaderAccess(data.hike.id, leader.sub)
                refreshGrants('Access revoked')
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Member name" className="max-w-xs" />
        <Button onClick={search} loading={searching}>Search</Button>
      </div>
      {results.length > 0 && (
        <ul className="mt-2 grid gap-1">
          {results.map((member) => (
            <li key={member.sub} className="flex items-center justify-between gap-2 rounded-tile bg-surface-2 px-2.5 py-1.5 text-[12.5px]">
              {member.name}
              <Button
                size="sm"
                onClick={async () => {
                  await grantLeaderAccess(data.hike.id, member.sub)
                  setResults([])
                  setQuery('')
                  refreshGrants('Leader assigned')
                }}
              >
                Assign
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Participants({ data }: { data: LeaderDashboardData }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<
    'all' | 'confirmed' | 'not_confirmed' | 'checked_in' | 'not_arrived' | 'withdrawn' | 'juniors' | 'gear_pending' | 'carpool'
  >('all')
  const gearPending = useMemo(() => new Set(data.equipment.rows.filter((row) => row.unchecked > 0 || row.missing.length > 0).map((row) => row.sub)), [data.equipment.rows])
  const list = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return data.participants.filter((participant) => {
      if (needle && !participant.name.toLowerCase().includes(needle) && !(participant.membershipNumber ?? '').toLowerCase().includes(needle)) return false
      if (filter === 'confirmed') return participant.status === 'accepted' || participant.status === 'checked_in'
      if (filter === 'not_confirmed') return participant.status === 'pending' || participant.status === 'waiting'
      if (filter === 'checked_in') return participant.attendance.status === 'present' || participant.attendance.status === 'late' || participant.status === 'checked_in'
      if (filter === 'not_arrived') return participant.attendance.status === 'not_arrived'
      if (filter === 'withdrawn') return participant.attendance.status === 'withdrawn' || participant.status === 'cancelled' || participant.status === 'no_show'
      if (filter === 'juniors') return participant.isJunior
      if (filter === 'gear_pending') return gearPending.has(participant.sub)
      if (filter === 'carpool') return participant.carpool.needsRide > 0 || participant.carpool.isDriver
      return true
    })
  }, [data.participants, filter, gearPending, query])

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or membership number" className="pl-9" />
        </div>
        <Select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)} aria-label="Filter participants" className="max-w-[180px]">
          <option value="all">All ({data.participants.length})</option>
          <option value="confirmed">Confirmed</option>
          <option value="not_confirmed">Not confirmed</option>
          <option value="checked_in">Checked in</option>
          <option value="not_arrived">Not arrived</option>
          <option value="withdrawn">Withdrawn</option>
          <option value="juniors">Junior Hikers</option>
          <option value="gear_pending">Equipment check pending</option>
          <option value="carpool">Carpooling</option>
        </Select>
      </div>
      <p className="text-[12px] text-muted">{list.length} shown · {data.counts.registered} registered · {data.counts.confirmed} confirmed</p>
      {list.length === 0 ? (
        <Card><EmptyState icon={<Users />} title="No participant matches" description="Change the search or the filter." /></Card>
      ) : (
        <div className="grid gap-2">
          {list.map((participant) => (
            <ParticipantRow key={participant.sub} participant={participant} />
          ))}
        </div>
      )}
    </div>
  )
}

function ParticipantRow({ participant }: { participant: LeaderParticipant }) {
  const [open, setOpen] = useState(false)
  return (
    <Card className="p-3">
      <button type="button" className="flex w-full items-center gap-3 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Avatar name={participant.name} hue={participant.hue} src={participant.picture} size={34} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-medium">
            {participant.name}
            {participant.isJunior && <span className="ml-1.5 rounded-full bg-info-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-info">Junior</span>}
            {participant.duplicated && <span className="ml-1.5 rounded-full bg-danger-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-danger">Duplicate</span>}
          </p>
          <p className="truncate text-[11.5px] text-muted">
            {participant.membershipNumber ?? 'No membership number'} · {participant.mobileNumber ?? 'No mobile'}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={statusTone(participant.status)} dot>{statusLabel(participant.status)}</Badge>
          {participant.attendance.status && (
            <Badge tone={participant.attendance.status === 'not_arrived' ? 'danger' : participant.attendance.status === 'withdrawn' ? 'neutral' : 'success'}>
              {ATTENDANCE_LABELS[participant.attendance.status]}
            </Badge>
          )}
        </div>
        <ChevronDown className={`size-4 shrink-0 text-faint transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <dl className="mt-3 grid gap-1.5 border-t border-line pt-3 text-[12.5px] sm:grid-cols-2">
          <Detail label="WhatsApp" value={participant.whatsappNumber ?? 'Not recorded'} />
          <Detail
            label="Attendance"
            value={
              participant.attendance.status
                ? `${ATTENDANCE_LABELS[participant.attendance.status]}${participant.attendance.at ? ` · ${new Date(participant.attendance.at).toLocaleString('en-GB')}` : ''}${participant.attendance.by ? ` · by ${participant.attendance.by}` : ''}`
                : participant.attendanceMarkedAt
                  ? `Self-marked ${new Date(participant.attendanceMarkedAt).toLocaleDateString('en-GB')}`
                  : participant.status === 'checked_in'
                    ? 'Checked in by a leader'
                    : 'Not recorded'
            }
          />
          <Detail label="Carpooling" value={participant.carpool.isDriver ? `Driver · ${participant.carpool.seats} seat(s) from ${participant.carpool.offer ?? 'pickup not recorded'}` : participant.carpool.needsRide > 0 ? `${participant.carpool.needsRide} seat(s) needed${participant.carpool.driverName ? ` · with ${participant.carpool.driverName}` : ' · not assigned'}` : 'Not taking part'} />
          <Detail label="Equipment ticked at registration" value={participant.gear.length ? participant.gear.join(', ') : 'None recorded'} />
          {participant.note && <Detail label="Note on the booking" value={participant.note} />}
        </dl>
      )}
    </Card>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-muted">{label}</dt>
      <dd className="text-[12.5px]">{value}</dd>
    </div>
  )
}

function Attendance({ data }: { data: LeaderDashboardData }) {
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [code, setCode] = useState('')
  const [checking, setChecking] = useState(false)
  const [completeBusy, setCompleteBusy] = useState(false)
  const summary = data.attendanceSummary
  const going = data.participants.filter(
    (participant) =>
      ['accepted', 'checked_in', 'pending', 'waiting'].includes(participant.status) ||
      participant.attendance.status != null,
  )
  const needle = query.trim().toLowerCase()
  const list = going.filter(
    (participant) =>
      !needle ||
      participant.name.toLowerCase().includes(needle) ||
      (participant.membershipNumber ?? '').toLowerCase().includes(needle),
  )

  const mark = async (participant: LeaderParticipant, status: LeaderAttendanceStatus) => {
    const previous = participant.attendance.status
    let reason: string | null = null
    if (previous && previous !== status) {
      reason = window.prompt(`Reason for changing ${participant.name} from ${ATTENDANCE_LABELS[previous]} to ${ATTENDANCE_LABELS[status]}`)
      if (!reason) return
    }
    setBusy(participant.sub)
    try {
      await setLeaderAttendance(data.hike.id, { hikerSub: participant.sub, status, reason })
      toast(`${participant.name}: ${ATTENDANCE_LABELS[status]}`)
      window.location.reload()
    } catch (error) {
      toast((error as Error).message, 'danger')
    } finally {
      setBusy(null)
    }
  }

  const checkIn = async () => {
    if (code.trim().length < 6) return toast('Enter the code shown on the participant’s phone.', 'danger')
    setChecking(true)
    try {
      const result = await checkInByCode(data.hike.id, code)
      toast(`${result.name} checked in`)
      setCode('')
      window.location.reload()
    } catch (error) {
      toast((error as Error).message, 'danger')
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Attendance at a glance</h2>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <CountTile label="Present" value={summary.present} tone="success" />
          <CountTile label="Late" value={summary.late} tone={summary.late > 0 ? 'warning' : 'neutral'} />
          <CountTile label="Not arrived" value={summary.notArrived} tone={summary.notArrived > 0 ? 'danger' : 'neutral'} />
          <CountTile label="Withdrawn" value={summary.withdrawn} />
          <CountTile label="Not recorded" value={summary.pending} tone={summary.pending > 0 ? 'warning' : 'neutral'} />
          <CountTile label="Self-marked" value={summary.selfMarked} />
        </div>
        <p className="mt-2 text-[11.5px] text-muted">
          Present writes the existing attendance record. A check-in never completes the hike: only the organiser marks a hike completed.
        </p>
      </Card>

      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Check in with a code</h2>
        <p className="mt-1 text-[12px] text-muted">
          The participant shows a short code from their own phone. The code works once, for this hike only, and expires after 12 hours.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Input
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="Check-in code"
            className="max-w-[220px] font-mono tracking-widest"
            maxLength={12}
            aria-label="Check-in code"
          />
          <Button onClick={() => void checkIn()} loading={checking}>Check in</Button>
        </div>
      </Card>

      {data.permissions.canVerifyCompletion && (
        <Card className="p-4">
          <h2 className="text-[13.5px] font-semibold">Official hike status</h2>
          <p className="mt-1 text-[12px] text-muted">Only the organiser or the master admin changes this. Time passing never does.</p>
          <Button
            className="mt-2"
            size="sm"
            loading={completeBusy}
            onClick={async () => {
              setCompleteBusy(true)
              try {
                const done = data.hike.completedAt == null
                await setTripCompleted(data.hike.id, done)
                toast(done ? 'Hike marked completed' : 'Hike reopened')
                window.location.reload()
              } catch (error) {
                toast((error as Error).message, 'danger')
              } finally {
                setCompleteBusy(false)
              }
            }}
          >
            {data.hike.completedAt == null ? 'Mark hike completed' : 'Reopen hike'}
          </Button>
        </Card>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or membership number" className="pl-9" />
      </div>

      <div className="grid gap-2">
        {list.map((participant) => (
          <Card key={participant.sub} className="p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-medium">
                  {participant.name}
                  {participant.isJunior && <span className="ml-1.5 rounded-full bg-info-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-info">Junior</span>}
                </p>
                <p className="text-[11.5px] text-muted">
                  {participant.membershipNumber ?? 'No membership number'} · {statusLabel(participant.status)}
                  {participant.attendance.status ? ` · ${ATTENDANCE_LABELS[participant.attendance.status]}` : ''}
                </p>
                {participant.attendance.at && (
                  <p className="text-[11px] text-faint">
                    Recorded {new Date(participant.attendance.at).toLocaleString('en-GB')}
                    {participant.attendance.by ? ` by ${participant.attendance.by}` : ''}
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                <Button size="sm" variant={participant.attendance.status === 'present' ? 'primary' : 'secondary'} loading={busy === participant.sub} onClick={() => void mark(participant, 'present')}>
                  <Check className="size-3.5" /> Present
                </Button>
                <Button size="sm" variant={participant.attendance.status === 'late' ? 'primary' : 'secondary'} onClick={() => void mark(participant, 'late')}>
                  Late
                </Button>
                <Button size="sm" variant={participant.attendance.status === 'not_arrived' ? 'primary' : 'secondary'} onClick={() => void mark(participant, 'not_arrived')}>
                  Not arrived
                </Button>
                <Button size="sm" variant={participant.attendance.status === 'withdrawn' ? 'primary' : 'ghost'} onClick={() => void mark(participant, 'withdrawn')}>
                  Withdrawn
                </Button>
              </div>
            </div>
          </Card>
        ))}
        {list.length === 0 && <Card><EmptyState icon={<Users />} title="Nobody matches" description="Change the search, or wait for participants to join." /></Card>}
      </div>
      <p className="text-[11.5px] text-muted">
        A correction asks for a reason and is kept in the change history. Cancelling a place stays on the hike roster, so the waitlist keeps its rule.
      </p>
    </div>
  )
}

/** One participant's readiness, with the exact reasons. */
function ReadinessRow({ row }: { row: LeaderReadinessRow }) {
  const tone = row.tone === 'critical' ? 'danger' : row.tone === 'attention' ? 'warning' : row.tone === 'na' ? 'neutral' : 'success'
  const label = row.tone === 'critical' ? 'Attention required' : row.tone === 'attention' ? 'Pending' : row.tone === 'na' ? 'Not applicable' : 'Ready'
  return (
    <li className="rounded-tile bg-surface-2 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <p className="text-[12.5px] font-medium">{row.name}</p>
        <Badge tone={tone} dot>{label}</Badge>
      </div>
      {row.issues.length > 0 && (
        <ul className="mt-1 grid gap-0.5">
          {row.issues.map((issue) => (
            <li key={issue.label} className={`text-[11.5px] ${issue.tone === 'critical' ? 'text-danger' : issue.tone === 'attention' ? 'text-warning' : 'text-muted'}`}>
              {issue.label}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function Emergency({ data }: { data: LeaderDashboardData }) {
  const [shown, setShown] = useState(false)
  const people = data.emergency ?? []
  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold"><ShieldAlert className="size-4 text-danger" /> Restricted emergency information</h2>
        <p className="mt-1 text-[12px] text-muted">
          From each member’s registration record. Never shown to other members, never included in a public export, and not editable here.
        </p>
        {!shown ? (
          <Button className="mt-3" onClick={() => setShown(true)}>Show emergency contacts ({people.length})</Button>
        ) : (
          <div className="mt-3 grid gap-2">
            {people.map((person) => (
              <div key={person.sub} className="rounded-tile bg-surface-2 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <p className="text-[13px] font-medium">{person.name}</p>
                  {person.bloodType && <Badge tone="danger">Blood {person.bloodType}</Badge>}
                </div>
                <p className="mt-1 text-[12.5px]">
                  {person.emergencyName ?? 'No emergency contact recorded'}
                  {person.emergencyRelation ? ` (${person.emergencyRelation})` : ''}
                </p>
                {person.emergencyPhone && (
                  <a href={`tel:${person.emergencyPhone}`} className="mt-1 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent">
                    <Phone className="size-3.5" /> {person.emergencyPhone}
                  </a>
                )}
                {(person.medicalNotes || person.allergies || person.medications) && (
                  <p className="mt-1.5 text-[12px] text-muted">
                    {[person.medicalNotes, person.allergies ? `Allergies: ${person.allergies}` : null, person.medications ? `Medication: ${person.medications}` : null].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            ))}
            {people.length === 0 && <p className="text-[12.5px] text-muted">Nobody registered on this hike yet.</p>}
          </div>
        )}
      </Card>
      <p className="text-[11.5px] text-muted">Opening this section is written to the audit log, at most once an hour.</p>
    </div>
  )
}

function Carpooling({ data }: { data: LeaderDashboardData }) {
  const carpool = data.carpool
  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold"><Car className="size-4" /> Drivers</h2>
        <p className="mt-1 text-[12px] text-muted">
          {carpool.drivers.length} driver(s) · {carpool.seatsOffered} seats offered · {carpool.seatsTaken} taken · {carpool.seatsRemaining} free
        </p>
        <p className="text-[12px] text-muted">
          {carpool.unassigned.length} waiting for a seat · {data.counts.carpoolRequests} participant(s) asked for a ride
        </p>
        <p className="text-[12px] text-muted">
          {carpool.pendingRequests ?? 0} request(s) waiting for a decision · {carpool.waitlisted ?? 0} on the waitlist
          {(carpool.cancelledOffers ?? 0) > 0 ? ` · ${carpool.cancelledOffers} ride(s) cancelled` : ''}
        </p>
        {(carpool.pickups?.length ?? 0) > 0 && (
          <p className="text-[12px] text-muted">
            Pickups: {carpool.pickups!.map((entry) => `${entry.place} (${entry.count})`).join(' · ')}
          </p>
        )}
        <div className="mt-2 grid gap-2">
          {carpool.drivers.map((driver) => (
            <div key={driver.sub} className="rounded-tile bg-surface-2 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <p className="text-[13px] font-medium">{driver.name}</p>
                <Badge tone={driver.overbooked ? 'danger' : 'neutral'}>{driver.riders.length}/{driver.seats} seats</Badge>
              </div>
              {driver.offer && <p className="text-[12px] text-muted">From {driver.offer}</p>}
              {driver.overbooked && <p className="mt-1 text-[12px] text-danger">More riders than seats. Check this with the driver.</p>}
              {driver.riders.length > 0 && (
                <ul className="mt-1 grid gap-0.5 text-[12px] text-muted">
                  {driver.riders.map((rider) => (
                    <li key={rider.sub}>{rider.name}{rider.pickup ? ` · pickup ${rider.pickup}` : ''}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {carpool.drivers.length === 0 && <p className="text-[12.5px] text-muted">No driver has offered seats yet.</p>}
        </div>
      </Card>
      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Still need a ride</h2>
        {carpool.unassigned.length === 0 ? (
          <p className="mt-1 text-[12.5px] text-success">Everyone who asked for a ride is assigned.</p>
        ) : (
          <ul className="mt-2 grid gap-1">
            {carpool.unassigned.map((person) => (
              <li key={person.sub} className="flex flex-wrap items-baseline justify-between gap-1 rounded-tile bg-warning-soft px-2.5 py-1.5 text-[12.5px]">
                <span>{person.name}</span>
                <span className="text-warning">{person.needsRide} seat(s){person.pickup ? ` · ${person.pickup}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[11.5px] text-muted">
          These are the existing carpool records. A change made on the hike page appears here, and the reverse is also true.
        </p>
      </Card>
    </div>
  )
}

function Juniors({ data }: { data: LeaderDashboardData }) {
  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Supervision rule for this hike</h2>
        <p className="mt-1 text-[12.5px] text-muted">
          A parent or legal guardian must go with every Junior Hiker unless a specific alternative is approved for this one hike. This dashboard cannot override that rule.
        </p>
      </Card>
      {data.juniors.length === 0 && <Card><EmptyState icon={<Users />} title="No Junior Hiker on this hike" /></Card>}
      {data.juniors.map((junior) => (
        <Card key={junior.sub} className="p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h3 className="text-[13.5px] font-semibold">{junior.name}{junior.age != null ? ` · age ${junior.age}` : ''}</h3>
            <Badge tone={junior.tone === 'critical' ? 'danger' : 'success'} dot>
              {junior.tone === 'critical' ? 'Not cleared' : 'Cleared'}
            </Badge>
          </div>
          <dl className="mt-2 grid gap-1.5 text-[12.5px] sm:grid-cols-2">
            <Detail label="Parent or guardian" value={junior.guardianName ?? 'Not recorded'} />
            <Detail label="Relationship" value={junior.guardianRelationship ?? 'Not recorded'} />
            <Detail label="Guardian mobile" value={junior.guardianMobile ?? 'Not recorded'} />
            <Detail label="Guardian email" value={junior.guardianEmail ?? 'Not recorded'} />
            <Detail label="General consent" value={junior.consentSigned ? 'Signed' : junior.consentApproved ? 'Approved, consent record missing' : 'Not approved'} />
            <Detail label="Accompanying adult" value={junior.route === 'parent_accompanying' ? 'Parent or guardian holds a place' : junior.route === 'alternative' ? `Alternative: ${junior.alternativeSupervisor ?? 'supervisor named in the record'}` : 'None confirmed'} />
          </dl>
          {junior.blockReason && (
            <p className="mt-2 rounded-tile bg-danger-soft px-2.5 py-2 text-[12.5px] text-danger">{junior.blockReason}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={junior.supervisionConfirmed ? 'secondary' : 'primary'}
              disabled={junior.tone === 'critical'}
              onClick={async () => {
                try {
                  await confirmJuniorSupervision(data.hike.id, junior.sub, !junior.supervisionConfirmed)
                  window.location.reload()
                } catch (error) {
                  window.alert((error as Error).message)
                }
              }}
            >
              {junior.supervisionConfirmed ? 'Reopen supervision check' : 'Confirm supervision in place'}
            </Button>
            {junior.supervisionConfirmedAt && (
              <span className="text-[11.5px] text-muted">
                Confirmed {new Date(junior.supervisionConfirmedAt).toLocaleString('en-GB')}
              </span>
            )}
            {junior.tone === 'critical' && (
              <span className="text-[11.5px] text-danger">Consent and supervision must be cleared by the organiser first.</span>
            )}
          </div>
        </Card>
      ))}
    </div>
  )
}

function Equipment({ data }: { data: LeaderDashboardData }) {
  const toast = useToast()
  if (data.requiredGear.length === 0) {
    return <Card className="p-4"><p className="text-[13px] text-muted">The organiser has not set mandatory equipment for this hike, so there is nothing to check.</p></Card>
  }
  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Group overview</h2>
        <p className="mt-1 text-[12.5px] text-muted">
          {data.equipment.summary.checked} fully checked · {data.equipment.summary.missing} with missing gear · {data.equipment.summary.unchecked} not yet checked
        </p>
      </Card>
      {data.equipment.rows.map((row) => (
        <EquipmentRow key={row.sub} tripId={data.hike.id} row={row} canException={data.permissions.canApproveException} onSaved={() => toast('Equipment saved')} onError={(message) => toast(message, 'danger')} />
      ))}
      {data.equipment.rows.length === 0 && <Card><EmptyState icon={<ClipboardCheck />} title="No confirmed participant to check yet" /></Card>}
    </div>
  )
}

function EquipmentRow({ tripId, row, canException, onSaved, onError }: { tripId: string; row: LeaderEquipmentRow; canException: boolean; onSaved: () => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [remarks, setRemarks] = useState<Record<string, string>>({})
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="text-[13.5px] font-semibold">{row.name}</h3>
        <Badge tone={row.missing.length ? 'danger' : row.unchecked > 0 ? 'warning' : 'success'} dot>
          {row.missing.length ? `${row.missing.length} missing` : row.unchecked > 0 ? `${row.unchecked} unchecked` : 'Complete'}
        </Badge>
      </div>
      <div className="mt-2 grid gap-2">
        {row.items.map((item) => (
          <div key={item.item} className="grid gap-1.5 sm:grid-cols-[1fr_170px] sm:items-center">
            <p className="text-[12.5px]">
              {item.label}
              {item.status === 'missing' && <span className="ml-1.5 text-danger">missing</span>}
            </p>
            <div className="flex gap-1.5">
              <Select
                aria-label={`${item.label} for ${row.name}`}
                value={item.status}
                onChange={async (event) => {
                  const status = event.target.value as EquipmentStatus
                  setBusy(item.item)
                  try {
                    await setEquipmentCheck(tripId, {
                      hikerSub: row.sub,
                      item: item.item,
                      status,
                      note: notes[item.item]?.trim() || null,
                      remarks: remarks[item.item]?.trim() || null,
                    })
                    onSaved()
                    window.location.reload()
                  } catch (error) {
                    onError((error as Error).message)
                  } finally {
                    setBusy(null)
                  }
                }}
                disabled={busy === item.item}
              >
                <option value="checked">{EQUIPMENT_LABELS.checked}</option>
                <option value="missing">{EQUIPMENT_LABELS.missing}</option>
                <option value="not_suitable">{EQUIPMENT_LABELS.not_suitable}</option>
                <option value="pending">{EQUIPMENT_LABELS.pending}</option>
                <option value="not_checked">{EQUIPMENT_LABELS.not_checked}</option>
                <option value="not_applicable">{EQUIPMENT_LABELS.not_applicable}</option>
              </Select>
            </div>
            <Input
              className="sm:col-span-2"
              placeholder="Your remark (optional)"
              value={remarks[item.item] ?? item.remarks ?? ''}
              onChange={(event) => setRemarks({ ...remarks, [item.item]: event.target.value })}
              maxLength={300}
            />
            {canException && item.status === 'missing' && (
              <Input
                className="sm:col-span-2"
                placeholder="Organiser note for this exception (audited)"
                value={notes[item.item] ?? item.note ?? ''}
                onChange={(event) => setNotes({ ...notes, [item.item]: event.target.value })}
                maxLength={300}
              />
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}

function Briefing({ data }: { data: LeaderDashboardData }) {
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const done = data.briefing.filter((item) => item.done).length
  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Pre-departure checklist</h2>
        <p className="mt-1 text-[12.5px] text-muted">{done} of {BRIEFING_ITEMS.length} confirmed. Each tick is saved against this hike and your account.</p>
        <div className="mt-3 grid gap-2">
          {data.briefing.map((item) => (
            <label key={item.key} className="flex items-center gap-2.5 rounded-tile bg-surface-2 px-3 py-2 text-[13px]">
              <Checkbox
                checked={item.done}
                disabled={busy === item.key}
                onChange={async (event) => {
                  setBusy(item.key)
                  try {
                    await setBriefingItem(data.hike.id, item.key, event.target.checked)
                    toast(event.target.checked ? 'Check confirmed' : 'Check reopened')
                    window.location.reload()
                  } catch (error) {
                    toast((error as Error).message, 'danger')
                  } finally {
                    setBusy(null)
                  }
                }}
              />
              {item.label}
            </label>
          ))}
        </div>
      </Card>
      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Group facts for the briefing</h2>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <CountTile label="Headcount" value={data.counts.registered} />
          <CountTile label="Junior Hikers" value={data.counts.juniors} />
          <CountTile label="Gear issues" value={data.counts.equipmentMissing} tone={data.counts.equipmentMissing ? 'danger' : 'neutral'} />
          <CountTile label="No ride" value={data.counts.carpoolUnassigned} tone={data.counts.carpoolUnassigned ? 'warning' : 'neutral'} />
        </div>
        <dl className="mt-3 grid gap-1.5 text-[12.5px] sm:grid-cols-2">
          <Detail label="Meeting point" value={data.hike.meetingPoint ?? 'Not recorded'} />
          <Detail label="Expected duration" value={data.hike.distanceKm != null ? `${data.hike.distanceKm} km · ${data.hike.difficulty ?? 'difficulty not recorded'}` : 'Not recorded'} />
          <Detail label="Leaders" value={data.leaders.map((leader) => leader.name).join(', ') || 'None named'} />
          <Detail label="Emergency numbers" value="Police 999 · Ambulance 998 · Fire 997" />
        </dl>
      </Card>
    </div>
  )
}

function Report({ data }: { data: LeaderDashboardData }) {
  const toast = useToast()
  const [headcount, setHeadcount] = useState(data.report?.headcount?.toString() ?? String(data.counts.attended || data.counts.confirmed))
  const [withdrawn, setWithdrawn] = useState(data.report?.withdrawn?.toString() ?? '0')
  const [incidents, setIncidents] = useState(data.report?.incidents ?? false)
  const [incidentsNote, setIncidentsNote] = useState(data.report?.incidentsNote ?? '')
  const [lostGear, setLostGear] = useState(data.report?.lostGear ?? '')
  const [observations, setObservations] = useState(data.report?.observations ?? '')
  const [busy, setBusy] = useState(false)

  const submit = async (status: 'submitted' | 'verified') => {
    setBusy(true)
    try {
      await saveLeaderReport(data.hike.id, {
        headcount: headcount === '' ? null : Number(headcount),
        withdrawn: withdrawn === '' ? null : Number(withdrawn),
        incidents,
        incidentsNote: incidents ? incidentsNote.trim() || null : null,
        lostGear: lostGear.trim() || null,
        observations: observations.trim() || null,
        status,
      })
      toast(status === 'verified' ? 'Report verified' : 'Report submitted')
    } catch (error) {
      toast((error as Error).message, 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-3">
      {data.report && (
        <Card className="p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h2 className="text-[13.5px] font-semibold">Current report</h2>
            <Badge tone={data.report.status === 'verified' ? 'success' : 'warning'} dot>
              {data.report.status === 'verified' ? 'Verified' : 'Submitted, waiting for the organiser'}
            </Badge>
          </div>
          <p className="mt-1 text-[12px] text-muted">
            Submitted {new Date(data.report.submittedAt).toLocaleString('en-GB', { timeZone: data.hike.timezone ?? 'Asia/Dubai' })}
          </p>
        </Card>
      )}
      {data.permissions.canExportSummary && (
        <Card className="p-4">
          <h2 className="text-[13.5px] font-semibold">Operational summary</h2>
          <p className="mt-1 text-[12px] text-muted">
            Counts, attendance, equipment and carpooling. No emergency contact or medical detail is included.
          </p>
          <a
            className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-control border border-line-strong bg-surface px-3 text-[13px] text-fg"
            href={leaderSummaryUrl(data.hike.id)}
          >
            <Download className="size-4" /> Download CSV
          </a>
        </Card>
      )}
      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Closing report</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Final headcount" hint="People who finished the hike with the group.">
            <Input type="number" min={0} value={headcount} onChange={(event) => setHeadcount(event.target.value)} />
          </Field>
          <Field label="Left early or withdrew" hint="Number of participants who did not finish.">
            <Input type="number" min={0} value={withdrawn} onChange={(event) => setWithdrawn(event.target.value)} />
          </Field>
        </div>
        <Field label="Incidents or safety concerns">
          <label className="flex items-center gap-2 text-[13px]">
            <Checkbox checked={incidents} onChange={(event) => setIncidents(event.target.checked)} />
            There was an incident or a safety concern
          </label>
        </Field>
        {incidents && (
          <Field label="Describe it" hint="What happened, who was involved, and what you did.">
            <Textarea value={incidentsNote} onChange={(event) => setIncidentsNote(event.target.value)} maxLength={2000} />
          </Field>
        )}
        <Field label="Lost or damaged equipment">
          <Input value={lostGear} onChange={(event) => setLostGear(event.target.value)} maxLength={1000} placeholder="Optional" />
        </Field>
        <Field label="Observations">
          <Textarea value={observations} onChange={(event) => setObservations(event.target.value)} maxLength={2000} placeholder="Trail condition, route notes, anything the organiser should know" />
        </Field>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => submit('submitted')} loading={busy}>Submit report</Button>
          {data.permissions.canVerifyCompletion && (
            <Button variant="secondary" onClick={() => submit('verified')} loading={busy}>Submit and verify</Button>
          )}
        </div>
        <p className="mt-2 text-[11.5px] text-muted">
          A report is not a completion record. Marking a hike completed stays with the organiser and the master admin, so the Adventure Passport and badges keep their existing rule.
        </p>
      </Card>
    </div>
  )
}

/** Incidents stay with the operational roles of this hike. */
function Incidents({ data }: { data: LeaderDashboardData }) {
  const toast = useToast()
  const [category, setCategory] = useState<string>(INCIDENT_CATEGORIES[0])
  const [description, setDescription] = useState('')
  const [people, setPeople] = useState('')
  const [immediateAction, setImmediateAction] = useState('')
  const [escalation, setEscalation] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [occurredAt, setOccurredAt] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!description.trim()) return toast('Describe what happened.', 'danger')
    setBusy(true)
    try {
      const form = new FormData()
      form.set('category', category)
      form.set('description', description.trim())
      form.set('people', people.trim())
      form.set('immediateAction', immediateAction.trim())
      form.set('escalation', escalation.trim())
      form.set('followUp', followUp.trim())
      if (occurredAt) form.set('occurredAt', String(new Date(occurredAt).getTime()))
      if (photo) form.set('photo', photo)
      await reportLeaderIncident(data.hike.id, form)
      toast('Incident recorded. The organiser and the other leaders were told.')
      setDescription('')
      setPeople('')
      setImmediateAction('')
      setEscalation('')
      setFollowUp('')
      setOccurredAt('')
      setPhoto(null)
      window.location.reload()
    } catch (error) {
      toast((error as Error).message, 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold">
          <AlertTriangle className="size-4 text-danger" /> Record an incident
        </h2>
        <p className="mt-1 text-[12px] text-muted">
          Only the organiser, the assigned leaders and the master admin can read this. Ordinary members never see it.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Category">
            <Select value={category} onChange={(event) => setCategory(event.target.value)}>
              {INCIDENT_CATEGORIES.map((entry) => (
                <option key={entry} value={entry}>{entry}</option>
              ))}
            </Select>
          </Field>
          <Field label="When it happened" hint="Leave empty for now.">
            <Input type="datetime-local" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} />
          </Field>
        </div>
        <Field label="What happened">
          <Textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} />
        </Field>
        <Field label="People involved" hint="Optional.">
          <Input value={people} onChange={(event) => setPeople(event.target.value)} maxLength={1000} />
        </Field>
        <Field label="Immediate action taken">
          <Textarea rows={2} value={immediateAction} onChange={(event) => setImmediateAction(event.target.value)} maxLength={2000} />
        </Field>
        <Field label="Emergency services or escalation" hint="Optional.">
          <Input value={escalation} onChange={(event) => setEscalation(event.target.value)} maxLength={1000} />
        </Field>
        <Field label="Follow-up action" hint="Optional.">
          <Textarea rows={2} value={followUp} onChange={(event) => setFollowUp(event.target.value)} maxLength={2000} />
        </Field>
        <Field label="Photograph" hint="Optional. JPG, PNG or WebP, up to 8 MB.">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
            className="block w-full text-[12.5px] text-muted file:mr-2 file:rounded-control file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:text-[12.5px] file:text-fg"
          />
        </Field>
        <Button className="mt-2" variant="primary" loading={busy} onClick={() => void submit()}>
          Record incident
        </Button>
      </Card>

      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Incidents on this hike ({data.incidents.length})</h2>
        {data.incidents.length === 0 ? (
          <p className="mt-1 text-[12.5px] text-muted">No incident has been recorded.</p>
        ) : (
          <ul className="mt-2 grid gap-2">
            {data.incidents.map((incident) => (
              <IncidentRow key={incident.id} incident={incident} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

function IncidentRow({ incident }: { incident: LeaderIncident }) {
  return (
    <li className="rounded-tile bg-surface-2 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <p className="text-[12.5px] font-semibold text-danger">{incident.category}</p>
        <p className="text-[11.5px] text-muted">{new Date(incident.occurredAt).toLocaleString('en-GB')}</p>
      </div>
      <p className="mt-1 whitespace-pre-wrap text-[12.5px]">{incident.description}</p>
      <dl className="mt-1.5 grid gap-1 text-[11.5px] text-muted sm:grid-cols-2">
        {incident.people && <Detail label="People involved" value={incident.people} />}
        {incident.immediateAction && <Detail label="Immediate action" value={incident.immediateAction} />}
        {incident.escalation && <Detail label="Escalation" value={incident.escalation} />}
        {incident.followUp && <Detail label="Follow-up" value={incident.followUp} />}
        <Detail label="Recorded by" value={incident.createdByName ?? 'A leader'} />
      </dl>
      {incident.photoUrl && (
        <a href={incident.photoUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[12px] font-medium text-accent">
          Open attached photograph
        </a>
      )}
    </li>
  )
}

/** Private operational notes and handover notes. */
function Notes({ data }: { data: LeaderDashboardData }) {
  const toast = useToast()
  const [kind, setKind] = useState<string>(NOTE_KINDS[0].kind)
  const [body, setBody] = useState('')
  const [participantSub, setParticipantSub] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!body.trim()) return toast('Write the note first.', 'danger')
    setBusy(true)
    try {
      await addLeaderNote(data.hike.id, { kind, body: body.trim(), participantSub: participantSub || null })
      toast('Note saved')
      setBody('')
      setParticipantSub('')
      window.location.reload()
    } catch (error) {
      toast((error as Error).message, 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold">
          <FileText className="size-4" /> Leader notes and handover
        </h2>
        <p className="mt-1 text-[12px] text-muted">
          These notes stay private to the operational team. They never appear on the public hike page.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Note type">
            <Select value={kind} onChange={(event) => setKind(event.target.value)}>
              {NOTE_KINDS.map((entry) => (
                <option key={entry.kind} value={entry.kind}>{entry.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="About a participant" hint="Optional.">
            <Select value={participantSub} onChange={(event) => setParticipantSub(event.target.value)}>
              <option value="">Whole hike</option>
              {data.participants.map((participant) => (
                <option key={participant.sub} value={participant.sub}>{participant.name}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Note">
          <Textarea rows={3} value={body} onChange={(event) => setBody(event.target.value)} maxLength={2000} />
        </Field>
        <Button className="mt-2" variant="primary" loading={busy} onClick={() => void submit()}>Save note</Button>
      </Card>

      <Card className="p-4">
        <h2 className="text-[13.5px] font-semibold">Saved notes ({data.notes.length})</h2>
        {data.notes.length === 0 ? (
          <p className="mt-1 text-[12.5px] text-muted">No note has been written for this hike.</p>
        ) : (
          <ul className="mt-2 grid gap-2">
            {data.notes.map((note) => (
              <NoteRow key={note.id} note={note} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

function NoteRow({ note }: { note: LeaderNote }) {
  return (
    <li className="rounded-tile bg-surface-2 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <p className="text-[12px] font-semibold">{NOTE_KINDS.find((entry) => entry.kind === note.kind)?.label ?? note.kind}</p>
        <p className="text-[11.5px] text-muted">{new Date(note.createdAt).toLocaleString('en-GB')}</p>
      </div>
      <p className="mt-1 whitespace-pre-wrap text-[12.5px]">{note.body}</p>
      <p className="mt-1 text-[11.5px] text-muted">
        {note.createdByName ?? 'A leader'}
        {note.participantName ? ` · about ${note.participantName}` : ''}
      </p>
    </li>
  )
}
