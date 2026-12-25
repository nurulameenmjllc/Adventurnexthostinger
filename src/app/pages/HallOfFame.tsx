import {
  ArrowRight,
  Award,
  CalendarDays,
  Compass,
  Crown,
  Download,
  Leaf,
  Mountain,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trophy,
  Users,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'

import {
  HALL_CATEGORY_LABELS,
  type HallAward,
  type HallBoard,
  type HallCategoryKey,
  type HallMilestone,
} from '../../shared/hall-of-fame'
import {
  nominateForHall,
  publishHallAward,
  recalculateHall,
  recordHallAward,
  reviewHallNomination,
  updateHallAward,
  updateHallMilestone,
  useHall,
  useHallAdmin,
  useHallMember,
  useMe,
} from '../lib/api'
import { Avatar, Badge, Button, Card, Dialog, EmptyState, Field, Input, Select, Skeleton, Textarea, useToast } from '../components/ui'
import { avatarUrl, formatDateDMY } from '../lib/format'

/**
 * HALL OF FAME.
 *
 * The wall shows only awards the community verified and the member agreed to
 * publish. Hike numbers come from verified attendance; badges stay on the
 * member profile. Nothing is copied.
 */

const FOREST = 'bg-[#0b2419]'
const GOLD_TEXT = 'text-[#d8b45a]'
const GOLD_ACCENT = 'text-[#b8903f]'
const GOLD_BORDER = 'border-[#d8b45a]/35'

const CATEGORY_ICON: Record<HallCategoryKey, typeof Trophy> = {
  hikes: Mountain,
  volunteers: Sparkles,
  leaders: ShieldCheck,
  explorers: Star,
  community: Users,
  annual: Crown,
  environment: Leaf,
}

const date = (value: number | null | undefined) =>
  value == null ? '—' : formatDateDMY(value)

const profilePath = (sub: string) => `/hikers/${encodeURIComponent(sub)}`

function Emblem({ award, size = 44 }: { award: HallAward; size?: number }) {
  const Icon = CATEGORY_ICON[award.category] ?? Trophy
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full border ${GOLD_BORDER} bg-[#122e21] ${GOLD_TEXT}`}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <Icon style={{ width: size * 0.45, height: size * 0.45 }} />
    </span>
  )
}

function SectionHeading({
  eyebrow,
  title,
  subtitle,
  action,
}: {
  eyebrow?: string
  title: string
  subtitle?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow && <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted">{eyebrow}</p>}
        <h2 className="display mt-1 text-[24px] font-bold leading-[1.05] tracking-[-0.02em] sm:text-[27px]">{title}</h2>
        {subtitle && <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-muted">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

function AwardCard({ award, onOpen, onCertificate }: { award: HallAward; onOpen: () => void; onCertificate: () => void }) {
  return (
    <article className="group flex flex-col rounded-card border border-line bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:border-[#d8b45a]/50 hover:shadow-pop">
      <div className="flex items-start gap-3">
        <Link to={profilePath(award.memberSub)} className="shrink-0 rounded-full" aria-label={`Open ${award.memberName}'s profile`}>
          <Avatar name={award.memberName} hue={award.hue} src={award.picture ?? undefined} size={46} />
        </Link>
        <div className="min-w-0 flex-1">
          <Link
            to={profilePath(award.memberSub)}
            className="block truncate text-[14px] font-semibold leading-snug transition-colors hover:text-accent hover:underline"
          >
            {award.memberName}
          </Link>
          <p className={`mt-0.5 text-[12px] font-semibold ${GOLD_ACCENT}`}>{award.title}</p>
          <p className="mt-0.5 text-[11px] text-muted">
            {award.membershipNumber ? `${award.membershipNumber} · ` : ''}
            {date(award.achievedAt)}
          </p>
        </div>
        <Emblem award={award} size={36} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] font-medium text-muted">
          {HALL_CATEGORY_LABELS[award.category]}
        </span>
        {award.hikeCount != null && (
          <span className="metric rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] font-medium text-muted">
            {award.hikeCount} verified hikes
          </span>
        )}
      </div>
      {award.story && <p className="mt-2.5 line-clamp-3 text-[12px] italic leading-relaxed text-muted">“{award.story}”</p>}
      <div className="mt-auto flex flex-wrap gap-2 pt-3.5">
        <Button size="sm" variant="secondary" onClick={onOpen}>Hall record</Button>
        <Button size="sm" variant="ghost" onClick={onCertificate}><Download className="size-3.5" /> Certificate</Button>
      </div>
    </article>
  )
}

/** A shareable certificate, drawn on a canvas so it downloads without a server. */
function CertificateDialog({ award, onClose }: { award: HallAward | null; onClose: () => void }) {
  const toast = useToast()
  if (!award) return null

  const download = () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1600
    canvas.height = 1100
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#0d2419'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = '#d8b45a'
    ctx.lineWidth = 6
    ctx.strokeRect(48, 48, canvas.width - 96, canvas.height - 96)
    ctx.lineWidth = 2
    ctx.strokeRect(72, 72, canvas.width - 144, canvas.height - 144)
    ctx.textAlign = 'center'
    ctx.fillStyle = '#d8b45a'
    ctx.font = '600 34px Georgia, serif'
    ctx.fillText('ADVENTUR NEXT', canvas.width / 2, 190)
    ctx.font = '20px Georgia, serif'
    ctx.fillText('LIVE • LOVE • HIKE', canvas.width / 2, 230)
    ctx.fillStyle = '#f4efe2'
    ctx.font = '600 26px Georgia, serif'
    ctx.fillText('HALL OF FAME', canvas.width / 2, 330)
    ctx.font = 'italic 22px Georgia, serif'
    ctx.fillText('MORE THAN MILES. MORE THAN MOUNTAINS.', canvas.width / 2, 372)
    ctx.fillStyle = '#ffffff'
    ctx.font = '700 64px Georgia, serif'
    ctx.fillText(award.memberName, canvas.width / 2, 520)
    ctx.fillStyle = '#d8b45a'
    ctx.font = '600 40px Georgia, serif'
    ctx.fillText(award.title, canvas.width / 2, 600)
    ctx.fillStyle = '#e8e2d4'
    ctx.font = '24px Georgia, serif'
    ctx.fillText(`Awarded ${date(award.achievedAt)}`, canvas.width / 2, 680)
    if (award.hikeCount != null) ctx.fillText(`${award.hikeCount} verified hikes`, canvas.width / 2, 720)
    ctx.font = '18px Georgia, serif'
    ctx.fillStyle = '#b9b2a2'
    ctx.fillText(`Reference ${award.reference}`, canvas.width / 2, 940)
    ctx.fillText('Verified by ADVENTUR NEXT', canvas.width / 2, 975)
    const link = document.createElement('a')
    link.download = `${award.memberName.replace(/\s+/g, '-')}-${award.title.replace(/\s+/g, '-')}.png`
    link.href = canvas.toDataURL('image/png')
    link.click()
    toast('Certificate downloaded')
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Achievement certificate"
      description="Share it with your family and friends."
      footer={<Button variant="primary" onClick={download}><Download className="size-4" /> Download PNG</Button>}
    >
      <div className={`rounded-card border ${GOLD_BORDER} ${FOREST} p-6 text-center text-[#f4efe2]`}>
        <p className={`text-[11px] font-semibold tracking-[0.3em] ${GOLD_TEXT}`}>ADVENTUR NEXT</p>
        <p className="text-[9px] tracking-[0.35em] text-[#b9b2a2]">LIVE • LOVE • HIKE</p>
        <p className="mt-4 text-[10px] tracking-[0.3em] text-[#b9b2a2]">HALL OF FAME</p>
        <p className="mt-3 text-[22px] font-semibold leading-tight">{award.memberName}</p>
        <p className={`mt-1 text-[14px] font-medium ${GOLD_TEXT}`}>{award.title}</p>
        <p className="mt-2 text-[11.5px] text-[#cfc8b8]">
          {date(award.achievedAt)}{award.hikeCount != null ? ` · ${award.hikeCount} verified hikes` : ''}
        </p>
        <p className="mt-4 text-[9px] tracking-[0.2em] text-[#8f897b]">{award.reference}</p>
      </div>
    </Dialog>
  )
}

function MemberDialog({ sub, onClose }: { sub: string | null; onClose: () => void }) {
  const { profile, isLoading } = useHallMember(sub)
  if (!sub) return null
  return (
    <Dialog open onClose={onClose} title="Hall of Fame record" width={560}>
      {isLoading || !profile
        ? <Skeleton className="h-40 rounded-card" />
        : (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <Avatar name={profile.name} hue={profile.hue} src={avatarUrl(profile as never) ?? profile.picture ?? undefined} size={56} />
              <div className="min-w-0">
                <p className="truncate text-[16px] font-semibold">{profile.name}</p>
                <p className="text-[12px] text-muted">
                  {profile.membershipNumber ?? 'ADVENTUR NEXT member'}
                  {profile.joinedAt ? ` · joined ${date(profile.joinedAt)}` : ''}
                </p>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-[12.5px] sm:grid-cols-3">
              <div className="rounded-tile bg-surface-2 p-2.5"><dt className="text-[10.5px] text-muted">Verified hikes</dt><dd className="metric text-[16px] font-semibold">{profile.verifiedHikes}</dd></div>
              <div className="rounded-tile bg-surface-2 p-2.5"><dt className="text-[10.5px] text-muted">Trails</dt><dd className="metric text-[16px] font-semibold">{profile.distinctTrails}</dd></div>
              <div className="rounded-tile bg-surface-2 p-2.5"><dt className="text-[10.5px] text-muted">Hikes led</dt><dd className="metric text-[16px] font-semibold">{profile.ledHikes}</dd></div>
            </dl>
            <div>
              <h3 className="text-[12px] font-semibold">Recognitions</h3>
              {profile.awards.length === 0
                ? <p className="mt-1 text-[12px] text-muted">No published recognition yet.</p>
                : (
                  <ul className="mt-1.5 space-y-1.5">
                    {profile.awards.map((award) => (
                      <li key={award.id} className="flex items-center gap-2 rounded-tile bg-surface-2 px-2.5 py-2 text-[12px]">
                        <Emblem award={award} size={28} />
                        <span className="min-w-0 flex-1 truncate">{award.title}</span>
                        <span className="shrink-0 text-[11px] text-muted">{date(award.achievedAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
            </div>
            {profile.badges.length > 0 && (
              <div>
                <h3 className="text-[12px] font-semibold">Badges</h3>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {profile.badges.map((badge) => <Badge key={badge.key}>{badge.label}</Badge>)}
                </div>
              </div>
            )}
            <p className="text-[11px] text-muted">
              Hikes are counted from verified attendance only. Private contact details are never shown here.
            </p>
            <Link to={profilePath(profile.sub)} className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent hover:underline">
              Open the full member profile <ArrowRight className="size-3.5" />
            </Link>
          </div>
        )}
    </Dialog>
  )
}

function NominationDialog({ open, onClose, board }: { open: boolean; onClose: () => void; board: HallBoard }) {
  const toast = useToast()
  const [nominee, setNominee] = useState('')
  const [category, setCategory] = useState<HallCategoryKey>('volunteers')
  const [reason, setReason] = useState('')
  const [evidence, setEvidence] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const people = board.hikers

  const submit = async () => {
    setSending(true)
    setError(null)
    try {
      await nominateForHall({ nomineeSub: nominee, category, reason, evidence })
      toast('Nomination sent for review')
      setNominee('')
      setReason('')
      setEvidence('')
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The nomination could not be sent.')
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Suggest a member for recognition"
      description="An administrator reviews every suggestion. A nomination is not an award."
      footer={<Button variant="primary" loading={sending} disabled={!nominee || reason.trim().length < 10} onClick={submit}>Send nomination</Button>}
    >
      <div className="space-y-3">
        <Field label="Member">
          <Select value={nominee} onChange={(event) => setNominee(event.target.value)}>
            <option value="">Choose a member…</option>
            {people.map((person) => <option key={person.sub} value={person.sub}>{person.name}</option>)}
          </Select>
        </Field>
        <Field label="Category">
          <Select value={category} onChange={(event) => setCategory(event.target.value as HallCategoryKey)}>
            {(['volunteers', 'leaders', 'explorers', 'community'] as HallCategoryKey[]).map((key) => (
              <option key={key} value={key}>{HALL_CATEGORY_LABELS[key]}</option>
            ))}
          </Select>
        </Field>
        <Field label="Why this member?">
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="What did they do, and when?" />
        </Field>
        <Field label="Supporting details (optional)">
          <Textarea value={evidence} onChange={(event) => setEvidence(event.target.value)} placeholder="Links, dates or witnesses" />
        </Field>
        {error && <p className="text-[12px] text-danger">{error}</p>}
      </div>
    </Dialog>
  )
}

function AdminPanel({ board }: { board: HallBoard }) {
  const toast = useToast()
  const { data, isLoading } = useHallAdmin(true)
  const [busy, setBusy] = useState(false)
  const [memberSub, setMemberSub] = useState('')
  const [category, setCategory] = useState<HallCategoryKey>('volunteers')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [publish, setPublish] = useState(true)

  const run = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true)
    try {
      await work()
      toast(message)
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'That did not work.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold"><ShieldCheck className="size-4" /> Hall of Fame management</h2>
      <p className="mt-1 text-[12px] text-muted">
        Only an administrator sees this. Every change is written to the audit log.
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" loading={busy} onClick={() => run(recalculateHall, 'Milestones recalculated')}>
          Recalculate milestones
        </Button>
      </div>

      <section className="mt-4 border-t border-line pt-3">
        <h3 className="text-[12.5px] font-semibold">Record a verified award</h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Select value={memberSub} onChange={(event) => setMemberSub(event.target.value)}>
            <option value="">Choose a member…</option>
            {board.hikers.map((person) => <option key={person.sub} value={person.sub}>{person.name}</option>)}
          </Select>
          <Select value={category} onChange={(event) => setCategory(event.target.value as HallCategoryKey)}>
            {(['volunteers', 'leaders', 'explorers', 'community', 'annual'] as HallCategoryKey[]).map((key) => (
              <option key={key} value={key}>{HALL_CATEGORY_LABELS[key]}</option>
            ))}
          </Select>
          <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Award title, e.g. Outstanding Volunteer" />
          <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder="What was verified, and by whom" />
        </div>
        <label className="mt-2 flex items-center gap-2 text-[12px]">
          <input type="checkbox" checked={publish} onChange={(event) => setPublish(event.target.checked)} /> Publish on the wall
        </label>
        <Button
          className="mt-2"
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!memberSub || !title.trim()}
          onClick={() => run(
            () => recordHallAward({ memberSub, category, title, note, publish }),
            'Award recorded',
          )}
        >
          Record award
        </Button>
      </section>

      <section className="mt-4 border-t border-line pt-3">
        <h3 className="text-[12.5px] font-semibold">Recorded awards</h3>
        {isLoading && <Skeleton className="mt-2 h-16 rounded-card" />}
        {data && data.awards.length === 0 && <p className="mt-1 text-[12px] text-muted">No award recorded yet.</p>}
        <ul className="mt-2 space-y-1.5">
          {data?.awards.slice(0, 20).map((award) => (
            <li key={award.id} className="flex flex-wrap items-center gap-2 rounded-tile bg-surface-2 px-2.5 py-2 text-[12px]">
              <span className="min-w-0 flex-1 truncate">
                {award.memberName} · {award.title}
                <span className="block text-[11px] text-muted">{award.status} · {date(award.achievedAt)}</span>
              </span>
              {award.status !== 'published' && (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => updateHallAward(award.id, { status: 'published' }), 'Award published')}>Publish</Button>
              )}
              {award.status === 'published' && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => updateHallAward(award.id, { status: 'hidden' }), 'Award hidden')}>Hide</Button>
              )}
              {award.status !== 'revoked' && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => run(() => updateHallAward(award.id, { status: 'revoked', reason: 'Revoked by an administrator' }), 'Award revoked')}
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-4 border-t border-line pt-3">
        <h3 className="text-[12.5px] font-semibold">Nominations</h3>
        {isLoading && <Skeleton className="mt-2 h-16 rounded-card" />}
        {data && data.nominations.length === 0 && <p className="mt-1 text-[12px] text-muted">No nominations yet.</p>}
        <ul className="mt-2 space-y-2">
          {data?.nominations.map((nomination) => (
            <li key={nomination.id} className="rounded-tile bg-surface-2 p-2.5 text-[12px]">
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <span className="font-medium">{nomination.nomineeName}</span>
                <Badge tone={nomination.status === 'pending' ? 'warning' : nomination.status === 'approved' ? 'success' : 'neutral'}>
                  {nomination.status.replace('_', ' ')}
                </Badge>
              </div>
              <p className="mt-1 text-[11.5px] text-muted">{HALL_CATEGORY_LABELS[nomination.category]} · by {nomination.nominatorName}</p>
              <p className="mt-1">{nomination.reason}</p>
              {nomination.status === 'pending' && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => reviewHallNomination(nomination.id, { decision: 'approve', note: 'Verified by an administrator' }), 'Nomination approved')}>Approve</Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => reviewHallNomination(nomination.id, { decision: 'more_info', note: 'Please add more detail' }), 'More information requested')}>Ask for more</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => reviewHallNomination(nomination.id, { decision: 'reject', note: 'Not verified' }), 'Nomination rejected')}>Reject</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-4 border-t border-line pt-3">
        <h3 className="text-[12.5px] font-semibold">Milestone ladder</h3>
        <ul className="mt-2 space-y-1.5">
          {board.milestones.map((milestone) => (
            <li key={milestone.key} className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="min-w-0 flex-1 truncate">{milestone.label} · {milestone.threshold}</span>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => run(() => updateHallMilestone(milestone.key, { active: !milestone.active }), milestone.active ? 'Step switched off' : 'Step switched on')}
              >
                {milestone.active ? 'Switch off' : 'Switch on'}
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-4 border-t border-line pt-3">
        <h3 className="text-[12.5px] font-semibold">Recent changes</h3>
        <ul className="mt-2 space-y-1 text-[11.5px] text-muted">
          {data?.events.slice(0, 8).map((event) => (
            <li key={event.id}>{event.action} · {event.detail ?? event.targetId} · {date(event.createdAt)}</li>
          ))}
        </ul>
      </section>
    </Card>
  )
}

const LADDER_GROUPS: { category: HallCategoryKey; title: string; icon: typeof Trophy }[] = [
  { category: 'hikes', title: 'Hiking milestones', icon: Mountain },
  { category: 'leaders', title: 'Leader milestones', icon: ShieldCheck },
  { category: 'explorers', title: 'Trail exploration', icon: Compass },
]

function MilestoneLadder({ milestones }: { milestones: HallMilestone[] }) {
  const groups = LADDER_GROUPS.map((group) => ({
    ...group,
    steps: milestones
      .filter((milestone) => milestone.category === group.category && milestone.active)
      .sort((a, b) => a.threshold - b.threshold),
  })).filter((group) => group.steps.length > 0)
  if (groups.length === 0) return null

  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      {groups.map((group) => {
        const Icon = group.icon
        return (
          <div key={group.category} className="rounded-card border border-line bg-surface p-4 shadow-card">
            <h3 className="flex items-center gap-2 text-[12.5px] font-semibold">
              <span className={`grid size-7 place-items-center rounded-full bg-surface-2 ${GOLD_ACCENT}`}>
                <Icon className="size-3.5" />
              </span>
              {group.title}
            </h3>
            <ol className="mt-3 space-y-1.5">
              {group.steps.map((step) => (
                <li key={step.key} className="flex items-center gap-2 text-[12px]">
                  <span className="metric w-9 shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-center text-[11px] font-semibold text-fg">
                    {step.threshold}
                  </span>
                  <span className="min-w-0 truncate text-muted">{step.label}</span>
                </li>
              ))}
            </ol>
          </div>
        )
      })}
    </div>
  )
}

function progressToNext(count: number, nextThreshold: number, hikeSteps: HallMilestone[]): number {
  const reached = hikeSteps.filter((step) => step.threshold <= count).sort((a, b) => b.threshold - a.threshold)[0]?.threshold ?? 0
  const span = nextThreshold - reached
  if (span <= 0) return 100
  return Math.max(0, Math.min(100, Math.round(((count - reached) / span) * 100)))
}

export function HallOfFame() {
  const { board, isLoading, isError } = useHall()
  const me = useMe()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [openAward, setOpenAward] = useState<HallAward | null>(null)
  const [certificate, setCertificate] = useState<HallAward | null>(null)
  const [memberSub, setMemberSub] = useState<string | null>(null)
  const [nominateOpen, setNominateOpen] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState<'all' | HallCategoryKey>('all')
  const [yearFilter, setYearFilter] = useState('all')
  const [search, setSearch] = useState('')

  const timeline = useMemo(() => {
    if (!board) return []
    return board.timeline.filter((entry) => {
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false
      if (yearFilter !== 'all' && String(entry.year) !== yearFilter) return false
      if (search.trim() && !entry.memberName.toLowerCase().includes(search.trim().toLowerCase()) && !entry.title.toLowerCase().includes(search.trim().toLowerCase())) return false
      return true
    })
  }, [board, categoryFilter, yearFilter, search])

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 pb-16">
        <Skeleton className="mt-4 h-72 rounded-card" />
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-44 rounded-card" />)}
        </div>
      </div>
    )
  }

  if (isError || !board) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <Card className="p-2">
          <EmptyState
            icon={<Trophy className="size-6" />}
            title="The Hall of Fame could not load"
            description="Check your connection and try again."
            action={
              <Button variant="secondary" onClick={() => void queryClient.invalidateQueries({ queryKey: ['hall'] })}>
                Try again
              </Button>
            }
          />
        </Card>
      </div>
    )
  }

  const century = board.hikers.filter((hiker) => hiker.hikeCount >= 100)
  const activeCategories = board.categories.filter((category) => category.active)
  const awardsByCategory = (key: HallCategoryKey) => board.awards.filter((award) => award.category === key)
  const hikeSteps = board.milestones
    .filter((milestone) => milestone.category === 'hikes' && milestone.active)
    .sort((a, b) => a.threshold - b.threshold)
  const leaderBoard = board.hikers.slice(0, 12)

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16">
      <section className={`relative mt-4 overflow-hidden rounded-card border border-[#d8b45a]/25 ${FOREST} px-5 py-9 text-[#f4efe2] shadow-card sm:px-10 sm:py-12 lg:py-14`}>
        <svg className="pointer-events-none absolute inset-x-0 bottom-0 h-48 w-full opacity-80" viewBox="0 0 900 220" preserveAspectRatio="none" aria-hidden>
          <circle cx="760" cy="42" r="58" fill="#d8b45a" opacity="0.16" />
          <path d="M0 220 L170 96 L280 160 L420 62 L560 176 L680 104 L820 190 L900 150 L900 220Z" fill="#123326" />
          <path d="M0 220 L130 166 L250 192 L390 128 L520 198 L660 150 L760 200 L900 168 L900 220Z" fill="#0a2017" />
        </svg>
        <div className="relative">
          <p className={`flex items-center gap-2 text-[11px] font-semibold tracking-[0.32em] ${GOLD_TEXT}`}>
            <Trophy className="size-4" aria-hidden /> HALL OF FAME
          </p>
          <h1 className="display mt-3 max-w-3xl text-[34px] font-bold leading-[0.95] text-[#f8f3e6] sm:text-[50px]">
            More than miles. More than mountains.
          </h1>
          <p className="mt-4 max-w-2xl text-[13.5px] leading-relaxed text-[#d7d0c0] sm:text-[14.5px]">
            Celebrating the hikers, leaders and volunteers who make ADVENTUR NEXT more than a hiking group.
            Hiking numbers come from verified attendance. Every other recognition is reviewed and confirmed by the community.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => setNominateOpen(true)}><Sparkles className="size-4" /> Suggest a member</Button>
            <a href="#recognitions" className={`inline-flex h-9 items-center gap-1.5 rounded-control border ${GOLD_BORDER} px-3.5 text-[13px] font-semibold ${GOLD_TEXT} transition-colors hover:bg-white/5`}>
              Explore recognitions <ArrowRight className="size-4" />
            </a>
          </div>
          <dl className="mt-8 grid max-w-2xl gap-2 sm:grid-cols-3 sm:gap-3">
            {[
              ['Hikers with verified hikes', board.stats.members],
              ['Century hikers', board.stats.centuryHikers],
              ['Published recognitions', board.stats.awards],
            ].map(([label, value]) => (
              <div key={String(label)} className="flex items-center justify-between gap-3 rounded-tile border border-white/10 bg-white/5 px-3 py-2.5 sm:block">
                <dt className="text-[10.5px] uppercase tracking-wide text-[#b9b2a2]">{label}</dt>
                <dd className="metric mt-0.5 text-[24px] font-semibold leading-none text-[#f8f3e6]">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {board.myAwards.length > 0 && (
        <Card className="mt-6 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-[14px] font-semibold"><Award className={`size-4 ${GOLD_ACCENT}`} /> Your recognitions</h2>
              <p className="mt-1 text-[12px] text-muted">Publish an award when you are ready. A Junior Hiker needs a parent or guardian.</p>
            </div>
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {board.myAwards.map((award) => (
              <li key={award.id} className="flex flex-wrap items-center gap-2 rounded-tile border border-line bg-surface-2 p-2.5">
                <Emblem award={award} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{award.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                    {date(award.achievedAt)}
                    <span>·</span>
                    <Badge tone={award.status === 'published' ? 'success' : award.status === 'revoked' ? 'danger' : 'warning'}>
                      {award.status === 'published' ? 'Published' : award.status === 'revoked' ? 'Revoked' : 'Not published'}
                    </Badge>
                  </span>
                </span>
                {award.status !== 'published' && award.status !== 'revoked' && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={async () => {
                      try {
                        await publishHallAward(award.id, { publish: true })
                        toast('Published in the Hall of Fame')
                      } catch (cause) {
                        toast(cause instanceof Error ? cause.message : 'That did not work.')
                      }
                    }}
                  >
                    Publish
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => setCertificate(award)}><Download className="size-3.5" /> Certificate</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <section id="recognitions" className="mt-10 scroll-mt-20">
        <SectionHeading
          eyebrow="Explore"
          title="Recognition categories"
          subtitle="The ways ADVENTUR NEXT celebrates its members. Open a category to see the verified recognitions."
        />
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {activeCategories.map((category) => {
            const Icon = CATEGORY_ICON[category.key] ?? Trophy
            const count = awardsByCategory(category.key).length
            return (
              <a
                key={category.key}
                href={`#category-${category.key}`}
                className="group flex items-start gap-3 rounded-card border border-line bg-surface p-3 shadow-card transition hover:-translate-y-0.5 hover:border-[#d8b45a]/50 hover:shadow-pop"
              >
                <span className={`grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 ${GOLD_ACCENT}`}>
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-semibold leading-snug transition-colors group-hover:text-accent">{category.label}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-muted">{category.hint}</span>
                </span>
                <span className="metric shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-muted">{count}</span>
              </a>
            )
          })}
        </div>
      </section>

      <section className="mt-10">
        <SectionHeading
          eyebrow="Achievement ladder"
          title="How members climb"
          subtitle="The active milestones on record. Steps are confirmed by verified attendance or completed hikes."
        />
        <MilestoneLadder milestones={board.milestones} />
      </section>

      <section id="century" className="mt-10 scroll-mt-20">
        <SectionHeading
          eyebrow="Leading hikers"
          title="Century Hikers"
          subtitle="Members with 100 or more verified ADVENTUR NEXT hikes. A cancelled, postponed or unmarked hike never counts."
          action={<span className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-muted">Verified attendance only</span>}
        />
        {century.length === 0
          ? (
            <Card className="mt-3">
              <EmptyState
                icon={<Mountain className="size-6" />}
                title="The first Century Hiker is on the way"
                description="A member joins this gallery after 100 verified hikes. Every hike counts once."
              />
            </Card>
          )
          : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {century.map((hiker, index) => {
                const top = hikeSteps.filter((milestone) => milestone.threshold <= hiker.hikeCount).sort((a, b) => b.threshold - a.threshold)[0]
                const progress = hiker.nextMilestone ? progressToNext(hiker.hikeCount, hiker.nextMilestone.threshold, hikeSteps) : null
                return (
                  <article key={hiker.sub} className={`relative flex flex-col overflow-hidden rounded-card border ${GOLD_BORDER} bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:shadow-pop`}>
                    <span className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-[#d8b45a]/10 to-transparent" aria-hidden />
                    <div className="relative flex items-start gap-3">
                      <Link to={profilePath(hiker.sub)} className="shrink-0 rounded-full" aria-label={`Open ${hiker.name}'s profile`}>
                        <Avatar name={hiker.name} hue={hiker.hue} src={hiker.picture ?? undefined} size={50} />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <Link to={profilePath(hiker.sub)} className="block truncate text-[14.5px] font-semibold leading-snug transition-colors hover:text-accent hover:underline">
                          {hiker.name}
                        </Link>
                        <p className={`mt-0.5 text-[12px] font-semibold ${GOLD_ACCENT}`}>{top?.label ?? 'Century Hiker'}</p>
                        <p className="mt-0.5 text-[11px] text-muted">First hike {date(hiker.firstHikeAt)}</p>
                      </div>
                      <span
                        className={`metric shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${index === 0 ? 'bg-[#d8b45a] text-[#0b2419]' : 'bg-surface-2 text-muted'}`}
                        title={`Rank ${index + 1}`}
                      >
                        #{index + 1}
                      </span>
                    </div>
                    <div className="relative mt-4 flex items-baseline gap-1.5">
                      <span className="metric text-[30px] font-bold leading-none">{hiker.hikeCount}</span>
                      <span className="text-[11.5px] font-medium uppercase tracking-wide text-muted">verified hikes</span>
                    </div>
                    {hiker.nextMilestone ? (
                      <div className="relative mt-3">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                          <span>Next: {hiker.nextMilestone.label}</span>
                          <span className="metric">{hiker.hikeCount}/{hiker.nextMilestone.threshold}</span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                          <div className="h-full rounded-full bg-[#d8b45a]" style={{ width: `${progress ?? 0}%` }} />
                        </div>
                      </div>
                    ) : (
                      <p className="relative mt-3 text-[11px] font-medium text-success">Top milestone reached</p>
                    )}
                    <div className="relative mt-4">
                      <Button size="sm" variant="secondary" onClick={() => setMemberSub(hiker.sub)}>Hall record</Button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
      </section>

      <section className="mt-10">
        <SectionHeading
          eyebrow="Leaderboard"
          title="The climb to the next milestone"
          subtitle="Hikers ordered by verified hikes. Each row shows the next active milestone on the ladder."
        />
        {leaderBoard.length === 0
          ? (
            <p className="mt-3 rounded-tile border border-dashed border-line px-4 py-3 text-[12px] text-muted">
              No verified hikes are on record yet. Hikers appear here after their first verified hike.
            </p>
          )
          : (
            <ol className="mt-3 overflow-hidden rounded-card border border-line bg-surface shadow-card">
              {leaderBoard.map((hiker, index) => {
                const progress = hiker.nextMilestone ? progressToNext(hiker.hikeCount, hiker.nextMilestone.threshold, hikeSteps) : null
                return (
                  <li key={hiker.sub} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line/70 px-3 py-2.5 last:border-b-0 sm:px-4">
                    <span className="metric w-5 shrink-0 text-center text-[11px] font-semibold text-faint">{index + 1}</span>
                    <Avatar name={hiker.name} hue={hiker.hue} src={hiker.picture ?? undefined} size={30} />
                    <Link to={profilePath(hiker.sub)} className="min-w-0 flex-1 truncate text-[13px] font-medium transition-colors hover:text-accent hover:underline">
                      {hiker.name}
                    </Link>
                    <span className="metric shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11.5px] font-semibold">{hiker.hikeCount}</span>
                    <span className="w-full pl-8 text-[11px] text-muted sm:w-44 sm:pl-0 sm:text-right">
                      {hiker.nextMilestone ? (
                        <>
                          Next: {hiker.nextMilestone.label} <span className="metric">({hiker.nextMilestone.threshold})</span>
                          <span className="ml-2 inline-block h-1 w-12 overflow-hidden rounded-full bg-surface-2 align-middle">
                            <span className="block h-full rounded-full bg-[#d8b45a]" style={{ width: `${progress ?? 0}%` }} />
                          </span>
                        </>
                      ) : (
                        'All milestones reached'
                      )}
                    </span>
                  </li>
                )
              })}
            </ol>
          )}
      </section>

      <section className="mt-10">
        <SectionHeading
          eyebrow="Recognition wall"
          title="Verified recognitions"
          subtitle="Each recognition is verified and published by the member. Select a member's name to open their public profile."
        />
        <div className="mt-4 space-y-8">
          {activeCategories.map((category) => {
            const awards = awardsByCategory(category.key)
            const Icon = CATEGORY_ICON[category.key] ?? Trophy
            return (
              <div key={category.key} id={`category-${category.key}`} className="scroll-mt-20">
                <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line pb-2">
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-2 text-[15px] font-semibold">
                      <span className={`grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 ${GOLD_ACCENT}`}>
                        <Icon className="size-3.5" />
                      </span>
                      {category.label}
                    </h3>
                    <p className="mt-1 text-[12px] text-muted">{category.hint}</p>
                  </div>
                  <span className="metric shrink-0 rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-semibold text-muted">
                    {awards.length} {awards.length === 1 ? 'recognition' : 'recognitions'}
                  </span>
                </div>
                {awards.length === 0
                  ? (
                    <p className="mt-3 rounded-tile border border-dashed border-line px-3 py-2.5 text-[12px] text-muted">
                      No verified recognition has been published in this category yet.
                    </p>
                  )
                  : (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {awards.map((award) => (
                        <AwardCard
                          key={award.id}
                          award={award}
                          onOpen={() => setMemberSub(award.memberSub)}
                          onCertificate={() => setCertificate(award)}
                        />
                      ))}
                    </div>
                  )}
              </div>
            )
          })}
        </div>
      </section>

      <section className="mt-10">
        <SectionHeading
          eyebrow="History"
          title="Recognition timeline"
          subtitle="The latest published recognitions, newest first."
          action={<CalendarDays className="hidden size-5 text-muted sm:block" aria-hidden />}
        />
        {board.awards.length === 0
          ? (
            <p className="mt-3 rounded-tile border border-dashed border-line px-4 py-3 text-[12px] text-muted">
              No recognitions have been published yet. Published awards appear here in date order.
            </p>
          )
          : (
            <>
              <div className="mt-3 grid gap-2 rounded-card border border-line bg-surface p-3 shadow-card sm:grid-cols-3">
                <Select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as 'all' | HallCategoryKey)} aria-label="Filter by category">
                  <option value="all">All categories</option>
                  {activeCategories.map((category) => <option key={category.key} value={category.key}>{category.label}</option>)}
                </Select>
                <Select value={yearFilter} onChange={(event) => setYearFilter(event.target.value)} aria-label="Filter by year">
                  <option value="all">All years</option>
                  {board.years.map((year) => <option key={year} value={String(year)}>{year}</option>)}
                </Select>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-faint" />
                  <Input className="pl-8" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Member or award" aria-label="Search recognitions" />
                </div>
              </div>
              {timeline.length === 0
                ? <p className="mt-3 rounded-tile bg-surface-2 px-3 py-2 text-[12px] text-muted">No recognition matches these filters.</p>
                : (
                  <ol className="mt-3 overflow-hidden rounded-card border border-line bg-surface shadow-card">
                    {timeline.map((entry) => (
                      <li key={entry.id} className="flex items-center gap-3 border-b border-line/70 px-3 py-2.5 last:border-b-0 sm:px-4">
                        <span className={`metric w-10 shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-center text-[10.5px] font-semibold ${GOLD_ACCENT}`}>{entry.year}</span>
                        <div className="min-w-0 flex-1">
                          <Link to={profilePath(entry.memberSub)} className="block truncate text-[12.5px] font-medium transition-colors hover:text-accent hover:underline">
                            {entry.memberName}
                          </Link>
                          <span className="block truncate text-[11.5px] text-muted">{entry.title}</span>
                        </div>
                        <span className="shrink-0 text-[11px] text-muted">{date(entry.achievedAt)}</span>
                      </li>
                    ))}
                  </ol>
                )}
            </>
          )}
      </section>

      {me.data?.user?.isAdmin && <div className="mt-10"><AdminPanel board={board} /></div>}

      <div className="mt-10 flex items-center justify-center gap-2 text-center text-[10.5px] uppercase tracking-[0.22em] text-muted">
        <Mountain className="size-3.5 shrink-0" aria-hidden />
        <span>Celebrating our people. Recognising our achievements. Preserving our history.</span>
      </div>

      <NominationDialog open={nominateOpen} onClose={() => setNominateOpen(false)} board={board} />
      <MemberDialog sub={memberSub} onClose={() => setMemberSub(null)} />
      <CertificateDialog award={certificate ?? openAward} onClose={() => { setCertificate(null); setOpenAward(null) }} />
    </div>
  )
}
