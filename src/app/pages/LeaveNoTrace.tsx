import {
  AlertTriangle,
  CalendarDays,
  Check,
  Clock,
  Leaf,
  MapPin,
  Megaphone,
  Recycle,
  ShieldCheck,
  Trash2,
  Download,
  BarChart3,
  Camera,
  Award,
  Clock3,
  Scale,
  MapPinned,
  Users,
} from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import {
  CLEANUP_CHECKLIST,
  ENV_KINDS,
  HAZARD_WARNING,
  LEAVE_NO_TRACE_PRINCIPLES,
  type EnvActivity,
  type EnvBoard,
  type EnvCampaign,
  type EnvImpactPeriod,
} from '../../shared/leave-no-trace'
import {
  createEnvCampaign,
  downloadEnvExport,
  joinEnvCampaign,
  reviewEnvReport,
  saveEnvArticle,
  submitEnvReport,
  updateEnvCampaign,
  useEnvActivity,
  useLeaveNoTrace,
  useMe,
  verifyEnvContribution,
} from '../lib/api'
import { DateInput } from '../components/date-field'
import { Badge, Button, Card, EmptyState, Field, Input, Select, Skeleton, Textarea, useToast } from '../components/ui'
import { formatDateDMY } from '../lib/format'

const FOREST = 'bg-[#0d2419]'
const GOLD = 'text-[#d8b45a]'
const fmtDate = (value: number | null | undefined) =>
  value == null ? 'Not recorded' : formatDateDMY(value)
const fmtTime = (value: number | null | undefined) =>
  value == null ? '' : ' · ' + new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

function Impact({ board, canManageAdmin }: { board: EnvBoard; canManageAdmin: boolean }) {
  const [period, setPeriod] = useState<EnvImpactPeriod>('all')
  const impact = board.impact.periods?.[period] ?? board.impact
  const fmt = (n: number | null, unit = '') => (n === null ? 'Not recorded' : `${n.toLocaleString('en-GB')}${unit}`)
  const cells: { label: string; value: string; hint?: string }[] = [
    { label: 'Environmental activities completed', value: String(impact.activitiesCompleted) },
    { label: 'Verified volunteers', value: String(impact.verifiedVolunteers) },
    { label: 'Volunteer hours contributed', value: fmt(impact.recordedHours, ' hours'), hint: 'Only hours an organiser recorded' },
    { label: 'Clean-up activities', value: String(impact.cleanupActivities) },
    { label: 'Waste collected (bags)', value: fmt(impact.bagsCollected), hint: 'From approved reports only' },
    { label: 'Waste measured', value: fmt(impact.measuredWeightKg, ' kg'), hint: impact.measuredReports ? `Measured in ${impact.measuredReports} report${impact.measuredReports === 1 ? '' : 's'}` : 'Weighed and recorded by organisers' },
    { label: 'Recycled (verified)', value: fmt(impact.recycledWeightKg, ' kg'), hint: impact.recyclingReports ? `From ${impact.recyclingReports} approved report${impact.recyclingReports === 1 ? '' : 's'}` : 'Only where measured and approved' },
    { label: 'UAE locations covered', value: String(impact.locationsCovered) },
    { label: 'Conservation activities', value: String(impact.conservationActivities) },
    { label: 'Awareness activities', value: String(impact.awarenessActivities) },
    { label: 'Conservation + awareness', value: String(impact.conservationActivities + impact.awarenessActivities) },
    { label: 'Verified participations', value: String(impact.verifiedParticipations), hint: 'Registrations never count here' },
  ]
  const periodButtons: { key: EnvImpactPeriod; label: string }[] = [
    { key: 'month', label: 'This month' },
    { key: 'year', label: 'This year' },
    { key: 'all', label: 'All-time' },
  ]
  const maxTrend = Math.max(1, ...impact.monthlyTrend.map((p) => p.activities), ...impact.yearlyTrend.map((p) => p.activities))
  const maxCat = Math.max(1, ...impact.categories.map((c) => c.activities + c.participations))
  const completedWithPhotos = board.activities.filter((a) => a.status === 'past' && a.reportStatus === 'approved' && (a.beforePhotoId || a.afterPhotoId))
  const timeline = board.activities.filter((a) => a.status !== 'upcoming' && a.status !== 'cancelled').slice().sort((a, b) => (b.meetAt ?? 0) - (a.meetAt ?? 0)).slice(0, 12)
  const exportCsv = async () => {
    try { await downloadEnvExport() } catch { /* surfaced by helper message */ }
  }
  return (
    <section aria-label="Environmental impact dashboard" className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="display text-xl font-semibold tracking-tight">Environmental Impact Dashboard</h2>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-muted">
            Every figure below comes only from approved activity reports and organiser-verified participation. Nothing is
            estimated, and nothing is invented. Where a figure was not recorded, we say so.
          </p>
        </div>
        {canManageAdmin ? (
          <Button variant="secondary" onClick={() => void exportCsv()}>
            <Download className="size-4" /> Export CSV / Excel
          </Button>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Impact period">
        {periodButtons.map((b) => (
          <Button key={b.key} variant={period === b.key ? 'primary' : 'secondary'} onClick={() => setPeriod(b.key)} aria-pressed={period === b.key}>
            {b.label}
          </Button>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cells.map((cell) => (
          <Card key={cell.label} className="p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{cell.label}</p>
            <p className="display mt-1 text-2xl font-semibold tracking-tight">{cell.value}</p>
            {cell.hint ? <p className="mt-0.5 text-[11.5px] text-faint">{cell.hint}</p> : null}
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><BarChart3 className="size-4 text-pine" /> Monthly &amp; yearly activity trends</h3>
          <p className="mt-1 text-[12.5px] text-muted">Completed (approved-report) activities per month, last 12 months. Verified figures only.</p>
          {impact.monthlyTrend.length ? (
            <div className="mt-4 space-y-2">
              {impact.monthlyTrend.map((point) => (
                <div key={point.period} className="flex items-center gap-3 text-[12px]">
                  <span className="w-20 shrink-0 font-medium text-muted">{point.label}</span>
                  <span className="h-3 flex-1 overflow-hidden rounded-full bg-surface2" role="progressbar" aria-valuenow={point.activities} aria-valuemin={0} aria-valuemax={maxTrend} aria-label={`${point.label}: ${point.activities} activities`}>
                    <span className="block h-full rounded-full bg-pine" style={{ width: `${Math.round((point.activities / maxTrend) * 100)}%` }} />
                  </span>
                  <span className="w-16 shrink-0 text-right font-semibold">{point.activities}</span>
                  <span className="hidden w-28 shrink-0 text-right text-faint sm:block">{point.participations} verified volunteers</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-[13px] text-faint">No monthly trend yet — approved activity reports will appear here as months pass.</p>
          )}
          {impact.yearlyTrend.length ? (
            <p className="mt-4 border-t border-line pt-3 text-[12.5px] text-muted">
              <span className="font-semibold text-ink">By year:</span>{' '}
              {impact.yearlyTrend.map((p) => `${p.label} — ${p.activities} activit${p.activities === 1 ? 'y' : 'ies'}`).join(' · ')}
            </p>
          ) : null}
        </Card>

        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Leaf className="size-4 text-pine" /> Activities by category</h3>
          <p className="mt-1 text-[12.5px] text-muted">Approved activities and verified participations, grouped by environmental category.</p>
          <div className="mt-4 space-y-2.5">
            {impact.categories.map((cat) => (
              <div key={cat.key} className="flex items-center gap-3 text-[12px]">
                <span className="w-36 shrink-0 font-medium text-muted">{cat.label}</span>
                <span className="h-3 flex-1 overflow-hidden rounded-full bg-surface2" role="progressbar" aria-valuenow={cat.activities + cat.participations} aria-valuemin={0} aria-valuemax={maxCat} aria-label={`${cat.label}: ${cat.activities} activities, ${cat.participations} participations`}>
                  <span className="block h-full rounded-full bg-[#7fb069]" style={{ width: `${Math.round(((cat.activities + cat.participations) / maxCat) * 100)}%` }} />
                </span>
                <span className="w-24 shrink-0 text-right text-muted">{cat.activities} · {cat.participations} verified</span>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-start gap-2 rounded-control bg-surface2 px-3 py-2.5 text-[12.5px] text-muted">
            <MapPinned className="mt-0.5 size-4 shrink-0 text-pine" />
            <span>
              <strong className="text-ink">UAE locations covered:</strong>{' '}
              {impact.locations.length ? impact.locations.map((l) => `${l.name} (${l.activities})`).join(' · ') : 'Not recorded yet — approved reports will list their locations here.'}
            </span>
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Camera className="size-4 text-pine" /> Completed activities — before &amp; after</h3>
          {completedWithPhotos.length ? (
            <div className="mt-3 grid grid-cols-2 gap-3">
              {completedWithPhotos.slice(0, 6).map((a) => (
                <figure key={a.tripId}>
                  <div className="grid grid-cols-2 gap-1.5">
                    {a.beforePhotoId ? <img src={`/api/gallery/file/${encodeURIComponent(a.beforePhotoId)}`} alt={`${a.title} before`} className="aspect-[4/3] w-full rounded-control object-cover" loading="lazy" /> : <div className="aspect-[4/3] rounded-control bg-surface2" />}
                    {a.afterPhotoId ? <img src={`/api/gallery/file/${encodeURIComponent(a.afterPhotoId)}`} alt={`${a.title} after`} className="aspect-[4/3] w-full rounded-control object-cover" loading="lazy" /> : <div className="aspect-[4/3] rounded-control bg-surface2" />}
                  </div>
                  <figcaption className="mt-1 text-[12px] font-medium leading-snug">{a.title}<span className="block text-[11px] font-normal text-muted">{fmtDate(a.meetAt)} · {a.kindLabel}</span></figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[13px] text-faint">No approved before-and-after photographs yet. Organisers add them to the activity report.</p>
          )}
        </Card>

        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Clock3 className="size-4 text-pine" /> Contribution timeline</h3>
          {timeline.length ? (
            <ol className="mt-3 space-y-3 border-l-2 border-line pl-4">
              {timeline.map((a) => (
                <li key={a.tripId} className="relative">
                  <span className="absolute -left-[21px] top-1 size-2.5 rounded-full bg-pine" aria-hidden />
                  <p className="text-[13px] font-semibold leading-snug">{a.title}</p>
                  <p className="text-[12px] text-muted">
                    {fmtDate(a.meetAt)} · {a.kindLabel} · {a.verifiedCount} verified participant{a.verifiedCount === 1 ? '' : 's'}
                    {a.reportStatus === 'approved' && a.bagsCollected != null ? ` · ${a.bagsCollected} bags` : ''}
                    {a.reportStatus === 'approved' && a.wasteWeightKg != null ? ` · ${a.wasteWeightKg} kg measured` : ''}
                    {a.reportStatus === 'approved' && a.recycledWeightKg != null ? ` · ${a.recycledWeightKg} kg recycled` : ''}
                  </p>
                  <p className="text-[11.5px] text-faint">{a.reportStatus === 'approved' ? 'Report approved' : a.reportStatus === 'submitted' ? 'Report awaiting approval' : 'Report not recorded'}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-[13px] text-faint">No completed environmental activities yet. The first approved report starts the timeline.</p>
          )}
        </Card>
      </div>

      <Card className="mt-4 p-5">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Award className="size-4 text-pine" /> Nature Guardian badges</h3>
        <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">
          Our Mountains. Our Responsibility. Verified contributions earn original ADVENTUR NEXT badges in your Adventure
          Passport: <strong className="text-ink">Nature Guardian</strong> for your first verified contribution,{' '}
          <strong className="text-ink">Trail Protector</strong> for repeated trail clean-ups,{' '}
          <strong className="text-ink">Wadi Guardian</strong> for wadi conservation,{' '}
          <strong className="text-ink">Mountain Caretaker</strong> for repeated mountain conservation,{' '}
          <strong className="text-ink">Eco Explorer</strong> for awareness and responsible-hiking activities, and{' '}
          <strong className="text-ink">Environmental Champion</strong> — awarded personally by the Master Admin for an
          exceptional contribution, with the reason recorded. Registration alone never earns a badge.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link to="/badges"><Button variant="secondary">View my badges</Button></Link>
          <Link to="/passport"><Button variant="secondary">My Adventure Passport</Button></Link>
          <Link to="/hall-of-fame"><Button variant="secondary">Nature Guardians Hall of Fame</Button></Link>
        </div>
      </Card>
    </section>
  )
}

function ActivityCard({ activity, canManage }: { activity: EnvActivity; canManage: boolean }) {
  const [open, setOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [verifyOpen, setVerifyOpen] = useState(false)
  const toast = useToast()
  const [reportText, setReportText] = useState('')
  const [bags, setBags] = useState('')
  const [weight, setWeight] = useState('')
  const [recycledWeight, setRecycledWeight] = useState('')
  const [measured, setMeasured] = useState(false)
  const [outcomes, setOutcomes] = useState('')
  const [issues, setIssues] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [beforeId, setBeforeId] = useState(activity.beforePhotoId ?? '')
  const [afterId, setAfterId] = useState(activity.afterPhotoId ?? '')
  const [busy, setBusy] = useState(false)
  const { data: detail } = useEnvActivity(activity.tripId, canManage && (verifyOpen || reportOpen))
  const roster = detail?.roster ?? []
  const photoChoices = activity.photoIds.length ? activity.photoIds : detail?.activity.photoIds ?? []

  const saveReport = async () => {
    setBusy(true)
    try {
      await submitEnvReport(activity.tripId, {
        reportText,
        bagsCollected: bags === '' ? null : Number(bags),
        wasteWeightKg: weight === '' ? null : Number(weight),
        recycledWeightKg: recycledWeight === '' ? null : Number(recycledWeight),
        wasteMeasured: measured,
        outcomes: outcomes || null,
        issues: issues || null,
        followUp: followUp || null,
        beforePhotoId: beforeId || null,
        afterPhotoId: afterId || null,
      })
      toast('Report submitted. It will appear here after an admin approves it.')
      setReportOpen(false)
      window.location.reload()
    } catch {
      toast('Could not submit the report.')
    } finally {
      setBusy(false)
    }
  }

  const review = async (approve: boolean) => {
    setBusy(true)
    try {
      await reviewEnvReport(activity.tripId, approve)
      toast(approve ? 'Report approved and published.' : 'Report sent back.')
      window.location.reload()
    } catch {
      toast('Could not review the report.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="overflow-hidden">
      <div className={`${FOREST} px-5 py-4 text-[#f4efe2]`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] ${GOLD}`}>
              <Leaf className="size-3.5" /> {activity.kindLabel}
            </p>
            <h3 className="display mt-1 text-lg font-semibold tracking-tight">{activity.title}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-[#cfd8cf]">
              <span className="inline-flex items-center gap-1">
                <CalendarDays className="size-3.5" /> {fmtDate(activity.meetAt)}
                {fmtTime(activity.meetAt)}
              </span>
              {activity.trailName || activity.region ? (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3.5" /> {activity.trailName ?? activity.region}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <Users className="size-3.5" /> {activity.verifiedCount} verified
                {activity.capacity ? ` of ${activity.capacity}` : ''}
              </span>
            </p>
          </div>
          <Badge tone={activity.status === 'cancelled' ? 'danger' : activity.status === 'upcoming' ? 'success' : 'neutral'}>
            {activity.status === 'cancelled' ? 'Cancelled' : activity.status === 'upcoming' ? 'Upcoming' : 'Completed'}
          </Badge>
        </div>
      </div>

      <div className="px-5 py-4">
        {activity.objective ? <p className="text-[13.5px] leading-relaxed text-ink">{activity.objective}</p> : null}
        {activity.meetingPoint ? (
          <p className="mt-2 text-[12.5px] text-muted">
            <span className="font-semibold text-ink">Meeting point:</span> {activity.meetingPoint}
          </p>
        ) : null}
        {activity.areaBoundaries ? (
          <p className="mt-1 text-[12.5px] text-muted">
            <span className="font-semibold text-ink">Clean-up area:</span> {activity.areaBoundaries}
          </p>
        ) : null}
        {activity.supplies ? (
          <p className="mt-1 text-[12.5px] text-muted">
            <span className="font-semibold text-ink">Bring / provided:</span> {activity.supplies}
          </p>
        ) : null}
        {activity.disposal ? (
          <p className="mt-1 text-[12.5px] text-muted">
            <span className="font-semibold text-ink">Disposal:</span> {activity.disposal}
          </p>
        ) : null}
        {activity.safetyNotes ? (
          <p className="mt-2 flex gap-2 rounded-control border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] leading-relaxed text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> <span>{activity.safetyNotes}</span>
          </p>
        ) : null}

        {activity.reportStatus === 'approved' ? (
          <div className="mt-3 border-t border-line pt-3">
            <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-pine">
              <ShieldCheck className="size-4" /> Approved report
            </p>
            {activity.reportText ? <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-relaxed">{activity.reportText}</p> : null}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
              {activity.bagsCollected != null ? (
                <span className="inline-flex items-center gap-1">
                  <Trash2 className="size-3.5" /> {activity.bagsCollected} bags collected
                </span>
              ) : null}
              {activity.wasteWeightKg != null ? (
                <span className="inline-flex items-center gap-1">
                  <Scale className="size-3.5" /> {activity.wasteWeightKg} kg measured
                </span>
              ) : activity.wasteMeasured ? (
                <span>Weight measured</span>
              ) : null}
              {activity.recycledWeightKg != null ? (
                <span className="inline-flex items-center gap-1">
                  <Recycle className="size-3.5" /> {activity.recycledWeightKg} kg recycled (verified)
                </span>
              ) : null}
              {activity.recycledNote ? (
                <span>Recycling: {activity.recycledNote}</span>
              ) : null}
            </div>
            {activity.outcomes ? (
              <p className="mt-2 text-[13px] leading-relaxed">
                <span className="font-semibold">Outcome:</span> {activity.outcomes}
              </p>
            ) : null}
            {activity.issues ? (
              <p className="mt-1 text-[13px]">
                <span className="font-semibold">Issues:</span> {activity.issues}
              </p>
            ) : null}
            {activity.followUp ? (
              <p className="mt-1 text-[13px]">
                <span className="font-semibold">Follow-up:</span> {activity.followUp}
              </p>
            ) : null}
            {(activity.beforePhotoId || activity.afterPhotoId) && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                {activity.beforePhotoId ? (
                  <figure>
                    <img
                      src={`/api/gallery/file/${encodeURIComponent(activity.beforePhotoId)}`}
                      alt="Before the clean-up"
                      className="aspect-[4/3] w-full rounded-control object-cover"
                      loading="lazy"
                    />
                    <figcaption className="mt-1 text-center text-[11px] font-semibold uppercase tracking-wide text-muted">Before</figcaption>
                  </figure>
                ) : null}
                {activity.afterPhotoId ? (
                  <figure>
                    <img
                      src={`/api/gallery/file/${encodeURIComponent(activity.afterPhotoId)}`}
                      alt="After the clean-up"
                      className="aspect-[4/3] w-full rounded-control object-cover"
                      loading="lazy"
                    />
                    <figcaption className="mt-1 text-center text-[11px] font-semibold uppercase tracking-wide text-muted">After</figcaption>
                  </figure>
                ) : null}
              </div>
            )}
          </div>
        ) : activity.reportStatus === 'submitted' ? (
          <p className="mt-3 flex items-center gap-1.5 text-[12.5px] font-semibold text-amber-700">
            <Clock className="size-4" /> Report submitted — waiting for approval before it is published.
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap gap-2">
          <Link to={`/schedule/${encodeURIComponent(activity.tripId)}`}>
            <Button variant="secondary">Open activity page</Button>
          </Link>
          {canManage ? (
            <>
              <Button variant="secondary" onClick={() => setVerifyOpen((v) => !v)}>
                Verify participation
              </Button>
              {activity.status === 'past' && activity.reportStatus !== 'approved' ? (
                <Button variant="secondary" onClick={() => setReportOpen((v) => !v)}>
                  {activity.reportStatus === 'submitted' ? 'Edit report' : 'Write report'}
                </Button>
              ) : null}
              {activity.reportStatus === 'submitted' ? (
                <>
                  <Button disabled={busy} onClick={() => void review(true)}>
                    Approve report
                  </Button>
                  <Button variant="danger" disabled={busy} onClick={() => void review(false)}>
                    Send back
                  </Button>
                </>
              ) : null}
            </>
          ) : null}
          <Button variant="ghost" onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide details' : 'More details'}
          </Button>
        </div>

        {open ? (
          <div className="mt-3 border-t border-line pt-3 text-[13px] leading-relaxed text-muted">
            <p>
              <span className="font-semibold text-ink">Organiser:</span> {activity.organizerName ?? 'ADVENTUR NEXT'}
            </p>
            <p>
              <span className="font-semibold text-ink">Permissions checked:</span> {activity.permissionsChecked ? 'Yes' : 'Not recorded'}
            </p>
            <p>
              <span className="font-semibold text-ink">Registered:</span> {activity.registeredCount}
              {activity.capacity ? ` of ${activity.capacity} places` : ''}
            </p>
            <p>
              <span className="font-semibold text-ink">Verified participation:</span> {activity.verifiedCount}
            </p>
            {activity.photoIds.length ? (
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {activity.photoIds.slice(0, 8).map((id) => (
                  <img
                    key={id}
                    src={`/api/gallery/file/${encodeURIComponent(id)}`}
                    alt="Activity photograph"
                    className="aspect-[4/3] w-full rounded-control object-cover"
                    loading="lazy"
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {verifyOpen ? <VerifyPanel activity={activity} roster={roster} onDone={() => setVerifyOpen(false)} /> : null}

        {reportOpen ? (
          <div className="mt-4 space-y-3 border-t border-line pt-4">
            <Field label="What was done">
              <Textarea value={reportText} onChange={(e) => setReportText(e.target.value)} rows={4} placeholder="Describe the work, the area covered and what was achieved." />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Bags collected (counted)">
                <Input inputMode="numeric" value={bags} onChange={(e) => setBags(e.target.value)} placeholder="Not recorded" />
              </Field>
              <Field label="Weight in kg (only if measured)">
                <Input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="Not recorded" />
              </Field>
              <Field label="Recycled weight in kg (only if measured)">
                <Input inputMode="decimal" value={recycledWeight} onChange={(e) => setRecycledWeight(e.target.value)} placeholder="Not recorded" />
              </Field>
              <Field label="Was the weight measured?">
                <Select value={measured ? 'yes' : 'no'} onChange={(e) => setMeasured(e.target.value === 'yes')}>
                  <option value="no">Estimate — do not publish as measured</option>
                  <option value="yes">Measured</option>
                </Select>
              </Field>
            </div>
            <Field label="Outcome">
              <Textarea value={outcomes} onChange={(e) => setOutcomes(e.target.value)} rows={2} />
            </Field>
            <Field label="Safety or operational issues">
              <Textarea value={issues} onChange={(e) => setIssues(e.target.value)} rows={2} />
            </Field>
            <Field label="Follow-up">
              <Textarea value={followUp} onChange={(e) => setFollowUp(e.target.value)} rows={2} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Before photograph">
                <Select value={beforeId} onChange={(e) => setBeforeId(e.target.value)}>
                  <option value="">None</option>
                  {photoChoices.map((id, i) => (
                    <option key={id} value={id}>
                      Photo {i + 1}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="After photograph">
                <Select value={afterId} onChange={(e) => setAfterId(e.target.value)}>
                  <option value="">None</option>
                  {photoChoices.map((id, i) => (
                    <option key={id} value={id}>
                      Photo {i + 1}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <p className="text-[12px] leading-relaxed text-muted">{HAZARD_WARNING}</p>
            <div className="flex gap-2">
              <Button disabled={busy || !reportText.trim()} onClick={() => void saveReport()}>
                Submit for approval
              </Button>
              <Button variant="ghost" onClick={() => setReportOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  )
}

function VerifyPanel({ activity, roster, onDone }: { activity: EnvActivity; roster: { sub: string; name: string }[]; onDone: () => void }) {
  const toast = useToast()
  const [sub, setSub] = useState('')
  const [hours, setHours] = useState('')
  const [role, setRole] = useState('participant')
  const [busy, setBusy] = useState(false)

  const run = async (verify: boolean) => {
    if (!sub) {
      toast('Choose a member who was marked present for this activity.')
      return
    }
    setBusy(true)
    try {
      await verifyEnvContribution(activity.tripId, { hikerSub: sub, verify, role, hours: hours === '' ? null : Number(hours) })
      toast(verify ? 'Participation verified. The member earned their contribution.' : 'Contribution removed.')
      if (verify) onDone()
      window.location.reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not verify.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 space-y-3 border-t border-line pt-4">
      <p className="text-[13px] leading-relaxed text-muted">
        Verify only members the leader marked present. Registration alone earns nothing, and a photo earns nothing. One
        verification per member per activity.
      </p>
      <Field label="Member marked present">
        <Select value={sub} onChange={(e) => setSub(e.target.value)}>
          <option value="">Choose a participant…</option>
          {roster.map((person) => (
            <option key={person.sub} value={person.sub}>
              {person.name}
            </option>
          ))}
        </Select>
      </Field>
      {roster.length === 0 ? (
        <p className="text-[12px] leading-relaxed text-muted">No participant is marked present yet. Mark attendance first, then verify here.</p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Role">
          <Select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="participant">Participant</option>
            <option value="safety_briefing">Safety briefing</option>
            <option value="logistics">Logistics and supplies</option>
            <option value="team_lead">Team lead</option>
          </Select>
        </Field>
        <Field label="Hours (optional, only if recorded)">
          <Input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Not recorded" />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run(true)}>
          <Check className="size-4" /> Verify
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void run(false)}>
          Remove verification
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  )
}

function CampaignCard({ campaign, canManage }: { campaign: EnvCampaign; canManage: boolean }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const join = async () => {
    setBusy(true)
    try {
      await joinEnvCampaign(campaign.id)
      toast('You joined the campaign. An organiser will verify your participation.')
      window.location.reload()
    } catch {
      toast('Could not join the campaign.')
    } finally {
      setBusy(false)
    }
  }
  const close = async () => {
    setBusy(true)
    try {
      await updateEnvCampaign(campaign.id, { active: false })
      window.location.reload()
    } catch {
      toast('Could not close the campaign.')
    } finally {
      setBusy(false)
    }
  }
  const activeNow = campaign.active && campaign.endsAt >= Date.now()
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-pine">
            <Megaphone className="size-3.5" /> Campaign
          </p>
          <h3 className="display mt-1 text-lg font-semibold tracking-tight">{campaign.title}</h3>
        </div>
        <Badge tone={activeNow ? 'success' : 'neutral'}>{activeNow ? 'Open' : 'Closed'}</Badge>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-muted">{campaign.objective}</p>
      <p className="mt-2 text-[12.5px] text-muted">
        {fmtDate(campaign.startsAt)} — {fmtDate(campaign.endsAt)} · {campaign.joinedCount} joined · {campaign.verifiedCount} verified
      </p>
      {campaign.instructions ? <p className="mt-2 text-[13px] leading-relaxed">{campaign.instructions}</p> : null}
      {campaign.resultSummary ? (
        <p className="mt-2 rounded-control bg-surface2 px-3 py-2 text-[13px]">
          <span className="font-semibold">Result:</span> {campaign.resultSummary}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {!campaign.myJoined && activeNow ? (
          <Button disabled={busy} onClick={() => void join()}>
            Join campaign
          </Button>
        ) : campaign.myJoined ? (
          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-pine">
            <Check className="size-4" /> You joined{campaign.myVerified ? ' — verified' : ' — waiting for verification'}
          </span>
        ) : null}
        {canManage && campaign.active ? (
          <Button variant="ghost" disabled={busy} onClick={() => void close()}>
            Close campaign
          </Button>
        ) : null}
      </div>
    </Card>
  )
}

export function LeaveNoTrace() {
  const toast = useToast()
  const { data, isPending, isError } = useLeaveNoTrace()
  const me = useMe()
  const [filter, setFilter] = useState<'all' | 'upcoming' | 'past'>('all')
  const [kindFilter, setKindFilter] = useState('')
  const [campaignOpen, setCampaignOpen] = useState(false)
  const [articleOpen, setArticleOpen] = useState(false)
  const [cTitle, setCTitle] = useState('')
  const [cObjective, setCObjective] = useState('')
  const [cStarts, setCStarts] = useState('')
  const [cEnds, setCEnds] = useState('')
  const [cInstructions, setCInstructions] = useState('')
  const [aTitle, setATitle] = useState('')
  const [aBody, setABody] = useState('')
  const [busy, setBusy] = useState(false)

  if (isPending) {
    return (
      <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="mt-4 h-64 w-full" />
      </div>
    )
  }
  if (isError || !data) {
    return (
      <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
        <EmptyState icon={<Leaf className="size-6" />} title="Leave No Trace" description="The programme could not be loaded. Please try again." />
      </div>
    )
  }

  const activities = data.activities.filter((a) => {
    if (filter === 'upcoming' && a.status !== 'upcoming') return false
    if (filter === 'past' && a.status === 'upcoming') return false
    if (kindFilter && a.kind !== kindFilter) return false
    return true
  })

  const createCampaign = async () => {
    setBusy(true)
    try {
      await createEnvCampaign({
        title: cTitle,
        objective: cObjective,
        instructions: cInstructions || null,
        startsAt: new Date(cStarts).getTime(),
        endsAt: new Date(cEnds).getTime(),
      })
      toast('Campaign created.')
      setCampaignOpen(false)
      window.location.reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create the campaign.')
    } finally {
      setBusy(false)
    }
  }

  const createArticle = async () => {
    setBusy(true)
    try {
      await saveEnvArticle({ title: aTitle, body: aBody, topic: 'guidance' })
      toast('Guidance published.')
      setArticleOpen(false)
      window.location.reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not publish.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <section className={`${FOREST} overflow-hidden rounded-card text-[#f4efe2]`}>
        <div className="px-6 py-8 sm:px-10 sm:py-10">
          <p className={`flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] ${GOLD}`}>
            <Leaf className="size-4" /> Leave No Trace
          </p>
          <h1 className="display mt-3 max-w-2xl text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Every trail we walk is part of nature’s home. Let’s make sure we leave it as beautiful as we found it.
          </h1>
          <p className="mt-3 max-w-xl text-[14px] leading-relaxed text-[#cfd8cf]">
            Our mountains. Our responsibility. Explore responsibly. Protect nature. Leave no trace.
          </p>
        </div>
      </section>

      <Impact board={data} canManageAdmin={Boolean(me.data?.user?.isAdmin || me.data?.user?.isMasterAdmin)} />

      {me.data ? (
        <section aria-label="My environmental contributions" className="mt-8">
          <h2 className="display text-xl font-semibold tracking-tight">My environmental contributions</h2>
          <p className="mt-1 text-[13px] text-muted">
            Only organiser-verified participation appears here. Registration and photographs alone earn nothing.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              { label: 'Verified activities', value: data.myCounts.total },
              { label: 'Clean-up hikes', value: data.myCounts.cleanups },
              { label: 'Wadi activities', value: data.myCounts.wadi },
              { label: 'Mountain activities', value: data.myCounts.mountain },
              { label: 'Awareness activities', value: data.myCounts.awareness },
            ].map((c) => (
              <Card key={c.label} className="p-4 text-center">
                <p className="display text-2xl font-semibold">{c.value}</p>
                <p className="mt-0.5 text-[11.5px] text-muted">{c.label}</p>
              </Card>
            ))}
          </div>
          {data.myContributions.length ? (
            <div className="mt-3 space-y-2">
              {data.myContributions.slice(0, 8).map((c) => (
                <Card key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div>
                    <p className="text-[13.5px] font-semibold">{c.activityTitle}</p>
                    <p className="text-[12px] text-muted">
                      {fmtDate(c.date)} · {c.location ?? 'Location not recorded'} · {c.role}
                      {c.hours != null ? ` · ${c.hours} hours recorded` : ''}
                    </p>
                  </div>
                  <Badge tone="success">Verified</Badge>
                </Card>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-[13px] text-faint">No verified contribution yet. Join a clean-up activity and ask the organiser to verify your participation.</p>
          )}
          <p className="mt-2 text-[12.5px] text-muted">
            Badges for this work appear in your <Link to="/badges" className="font-semibold text-pine underline">badge collection</Link> and on your{' '}
            <Link to="/passport" className="font-semibold text-pine underline">Adventure Passport</Link>.
          </p>
        </section>
      ) : null}

      <section aria-label="Activities" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="display text-xl font-semibold tracking-tight">Environmental activities</h2>
          <div className="flex flex-wrap gap-2">
            {(['all', 'upcoming', 'past'] as const).map((f) => (
              <Button key={f} variant={filter === f ? 'primary' : 'secondary'} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'upcoming' ? 'Upcoming' : 'Completed'}
              </Button>
            ))}
            <Select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} className="w-auto">
              <option value="">All kinds</option>
              {ENV_KINDS.map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-muted">
          To run a clean-up, an organiser plans it as a normal social event from the Schedule, then marks it as an
          environmental activity on its page. Registration and attendance use the normal systems.
        </p>
        {activities.length ? (
          <div className="mt-4 space-y-4">
            {activities.map((a) => (
              <ActivityCard key={a.tripId} activity={a} canManage={data.canManage} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Leaf className="size-6" />}
            title="No activities yet"
            description="No environmental activity matches this filter. Organisers can plan one from the Schedule."
          />
        )}
      </section>

      <section aria-label="Campaigns" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="display text-xl font-semibold tracking-tight">Campaigns and challenges</h2>
          {data.canManage ? (
            <Button variant="secondary" onClick={() => setCampaignOpen((v) => !v)}>
              <Megaphone className="size-4" /> New campaign
            </Button>
          ) : null}
        </div>
        {campaignOpen ? (
          <Card className="mt-3 space-y-3 p-5">
            <Field label="Campaign title">
              <Input value={cTitle} onChange={(e) => setCTitle(e.target.value)} placeholder="Keep Our Mountains Clean" />
            </Field>
            <Field label="Objective">
              <Textarea value={cObjective} onChange={(e) => setCObjective(e.target.value)} rows={3} />
            </Field>
            <Field label="How to take part">
              <Textarea value={cInstructions} onChange={(e) => setCInstructions(e.target.value)} rows={3} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Starts" hint="Date format: DD/MM/YYYY (Day/Month/Year).">
                <DateInput value={cStarts} onChange={setCStarts} />
              </Field>
              <Field label="Ends" hint="Date format: DD/MM/YYYY (Day/Month/Year).">
                <DateInput value={cEnds} onChange={setCEnds} />
              </Field>
            </div>
            <div className="flex gap-2">
              <Button disabled={busy || !cTitle.trim() || !cObjective.trim() || !cStarts || !cEnds} onClick={() => void createCampaign()}>
                Create campaign
              </Button>
              <Button variant="ghost" onClick={() => setCampaignOpen(false)}>
                Cancel
              </Button>
            </div>
          </Card>
        ) : null}
        {data.campaigns.length ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {data.campaigns.map((c) => (
              <CampaignCard key={c.id} campaign={c} canManage={data.canManage} />
            ))}
          </div>
        ) : (
          <EmptyState icon={<Megaphone className="size-6" />} title="No campaigns yet" description="Campaigns such as “Keep Our Mountains Clean” will appear here." />
        )}
      </section>

      <section aria-label="Hike responsibly" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="display text-xl font-semibold tracking-tight">Hike Responsibly</h2>
            <p className="mt-1 text-[13px] text-muted">Practical guidance for every ADVENTUR NEXT hike in the UAE.</p>
          </div>
          {data.canManage ? (
            <Button variant="secondary" onClick={() => setArticleOpen((v) => !v)}>
              Publish guidance
            </Button>
          ) : null}
        </div>
        {articleOpen ? (
          <Card className="mt-3 space-y-3 p-5">
            <Field label="Title">
              <Input value={aTitle} onChange={(e) => setATitle(e.target.value)} />
            </Field>
            <Field label="Text">
              <Textarea value={aBody} onChange={(e) => setABody(e.target.value)} rows={6} />
            </Field>
            <div className="flex gap-2">
              <Button disabled={busy || !aTitle.trim() || !aBody.trim()} onClick={() => void createArticle()}>
                Publish
              </Button>
              <Button variant="ghost" onClick={() => setArticleOpen(false)}>
                Cancel
              </Button>
            </div>
          </Card>
        ) : null}
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {LEAVE_NO_TRACE_PRINCIPLES.map((p, i) => (
            <Card key={p.title} className="p-5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-pine">Principle {i + 1}</p>
              <h3 className="display mt-1 font-semibold">{p.title}</h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{p.body}</p>
            </Card>
          ))}
        </div>
        <Card className="mt-4 p-5">
          <h3 className="display font-semibold">In the UAE mountains and wadis</h3>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-muted">
            <li>Never leave rubbish in the mountains, wadis or on trails. Carry it back with you.</li>
            <li>Do not collect plants, rocks or natural objects from protected places.</li>
            <li>Stay on suitable established routes where required, and respect private property and restricted areas.</li>
            <li>Keep noise low so wildlife and other visitors are not disturbed.</li>
            <li>Never enter a wadi during dangerous weather or flood conditions.</li>
            <li>Use a reusable water bottle and reduce single-use packaging where practical.</li>
            <li>On a clean-up: gloves on, bags ready, and never handle sharp, chemical, medical or unknown waste — report it instead.</li>
          </ul>
        </Card>
        {data.articles.filter((a) => a.id).map((a) => (
          <Card key={a.id} className="mt-4 p-5">
            <h3 className="display font-semibold">{a.title}</h3>
            <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-muted">{a.body}</p>
          </Card>
        ))}
      </section>

      <section aria-label="Clean-up organiser checklist" className="mt-10">
        <h2 className="display text-xl font-semibold tracking-tight">Before a clean-up hike</h2>
        <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-muted">
          The organiser works through this list, defines the collection area and boundaries, and confirms where the
          collected waste goes. Collected rubbish is taken to an authorised disposal facility — never left in another
          place.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {CLEANUP_CHECKLIST.map((item) => (
            <p key={item} className="flex items-start gap-2 rounded-control border border-line bg-surface px-3 py-2.5 text-[13px]">
              <Check className="mt-0.5 size-4 shrink-0 text-pine" /> {item}
            </p>
          ))}
        </div>
        <p className="mt-3 flex gap-2 rounded-control border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] leading-relaxed text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {HAZARD_WARNING}
        </p>
      </section>

      <section aria-label="Share your story" className="mt-10">
        <Card className="p-5">
          <h2 className="display font-semibold">Share a Leave No Trace story</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            Post a clean-up photograph, a responsible-hiking tip or a nature observation in Adventure Stories under the
            “Leave No Trace” category. Nothing is published automatically — stories go through the usual moderation, and
            Junior Hikers need a parent or guardian to agree first.
          </p>
          <div className="mt-3">
            <Link to="/achievements">
              <Button variant="secondary">Open Adventure Stories</Button>
            </Link>
          </div>
        </Card>
      </section>

      <p className="mt-10 text-center text-[12px] text-faint">ADVENTUR NEXT · LIVE • LOVE • HIKE</p>
    </div>
  )
}
