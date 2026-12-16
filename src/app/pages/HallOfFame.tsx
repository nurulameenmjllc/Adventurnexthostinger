import {
  Award,
  CalendarDays,
  Crown,
  Download,
  Medal,
  Mountain,
  Search,
  ShieldCheck,
  Leaf,
  Sparkles,
  Star,
  Trophy,
  Users,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'

import {
  HALL_CATEGORY_HINTS,
  HALL_CATEGORY_LABELS,
  type HallAward,
  type HallBoard,
  type HallCategoryKey,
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
import { avatarUrl } from '../lib/format'

/**
 * HALL OF FAME.
 *
 * The wall shows only awards the community verified and the member agreed to
 * publish. Hike numbers come from verified attendance; RAMBLER rows come from
 * the RAMBLER records; badges stay on the member profile. Nothing is copied.
 */

const FOREST = 'bg-[#0d2419]'
const GOLD = 'text-[#d8b45a]'
const GOLD_BORDER = 'border-[#d8b45a]/35'

const CATEGORY_ICON: Record<HallCategoryKey, typeof Trophy> = {
  hikes: Mountain,
  volunteers: Sparkles,
  leaders: ShieldCheck,
  explorers: Star,
  rambler: Medal,
  community: Users,
  annual: Crown,
  environment: Leaf,
}

const date = (value: number | null | undefined) =>
  value == null ? '—' : new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

function Emblem({ award, size = 44 }: { award: HallAward; size?: number }) {
  const Icon = CATEGORY_ICON[award.category] ?? Trophy
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full border ${GOLD_BORDER} bg-[#122e21] ${GOLD}`}
      style={{ width: size, height: size }}
    >
      <Icon style={{ width: size * 0.45, height: size * 0.45 }} />
    </span>
  )
}

function AwardCard({ award, onOpen, onCertificate }: { award: HallAward; onOpen: () => void; onCertificate: () => void }) {
  return (
    <article className={`group rounded-card border ${GOLD_BORDER} bg-surface p-4 transition hover:-translate-y-0.5 hover:shadow-card`}>
      <div className="flex items-start gap-3">
        <Emblem award={award} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold">{award.memberName}</p>
          <p className={`text-[12px] font-medium ${GOLD}`}>{award.title}</p>
          <p className="text-[11px] text-muted">
            {award.membershipNumber ? `${award.membershipNumber} · ` : ''}
            {date(award.achievedAt)}
          </p>
        </div>
        <Avatar name={award.memberName} hue={award.hue} src={award.picture ?? undefined} size={38} />
      </div>
      {award.story && <p className="mt-2 line-clamp-3 text-[12px] italic text-muted">“{award.story}”</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={onOpen}>View profile</Button>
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
        <p className={`text-[11px] font-semibold tracking-[0.3em] ${GOLD}`}>ADVENTUR NEXT</p>
        <p className="text-[9px] tracking-[0.35em] text-[#b9b2a2]">LIVE • LOVE • HIKE</p>
        <p className="mt-4 text-[10px] tracking-[0.3em] text-[#b9b2a2]">HALL OF FAME</p>
        <p className="mt-3 text-[22px] font-semibold leading-tight">{award.memberName}</p>
        <p className={`mt-1 text-[14px] font-medium ${GOLD}`}>{award.title}</p>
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
    <Dialog open onClose={onClose} title="Hall of Fame profile" width={560}>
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
            <dl className="grid grid-cols-2 gap-2 text-[12.5px] sm:grid-cols-4">
              <div className="rounded-tile bg-surface-2 p-2.5"><dt className="text-[10.5px] text-muted">Verified hikes</dt><dd className="text-[16px] font-semibold">{profile.verifiedHikes}</dd></div>
              <div className="rounded-tile bg-surface-2 p-2.5"><dt className="text-[10.5px] text-muted">Trails</dt><dd className="text-[16px] font-semibold">{profile.distinctTrails}</dd></div>
              <div className="rounded-tile bg-surface-2 p-2.5"><dt className="text-[10.5px] text-muted">Hikes led</dt><dd className="text-[16px] font-semibold">{profile.ledHikes}</dd></div>
              <div className="rounded-tile bg-surface-2 p-2.5"><dt className="text-[10.5px] text-muted">RAMBLER</dt><dd className="text-[16px] font-semibold">{profile.ramblerEditions}</dd></div>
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
            <Link to={`/hikers/${encodeURIComponent(profile.sub)}`} className="text-[12.5px] font-semibold text-accent">Open the full member profile</Link>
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

export function HallOfFame() {
  const { board, isLoading } = useHall()
  const me = useMe()
  const toast = useToast()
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

  if (isLoading || !board) {
    return <div className="mx-auto max-w-5xl px-4 py-10"><Skeleton className="h-64 rounded-card" /></div>
  }

  const century = board.hikers.filter((hiker) => hiker.hikeCount >= 100)
  const activeCategories = board.categories.filter((category) => category.active && category.key !== 'rambler')
  const awardsByCategory = (key: HallCategoryKey) => board.awards.filter((award) => award.category === key)

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16">
      <section className={`relative mt-4 overflow-hidden rounded-card ${FOREST} px-5 py-10 text-[#f4efe2] sm:px-10 sm:py-14`}>
        <div className="pointer-events-none absolute inset-0 opacity-25" aria-hidden>
          <div className="absolute -right-10 bottom-0 h-56 w-72 rounded-t-full bg-[#1d4a33]" />
          <div className="absolute right-24 bottom-0 h-40 w-56 rounded-t-full bg-[#173d2a]" />
          <div className="absolute -left-8 bottom-0 h-32 w-48 rounded-t-full bg-[#16382a]" />
        </div>
        <div className="relative">
          <p className={`text-[11px] font-semibold tracking-[0.35em] ${GOLD}`}>HALL OF FAME</p>
          <h1 className="mt-3 max-w-2xl text-[26px] font-semibold leading-tight sm:text-[34px]">
            More than miles. More than mountains. A community of achievers.
          </h1>
          <p className="mt-4 max-w-xl text-[13.5px] leading-relaxed text-[#d7d0c0]">
            Every mountain has a story. Every achievement has a person behind it.
          </p>
          <p className="mt-1 max-w-xl text-[13.5px] leading-relaxed text-[#d7d0c0]">
            Celebrating the people who make ADVENTUR NEXT more than a hiking group.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setNominateOpen(true)}><Sparkles className="size-4" /> Suggest a member</Button>
            <a href="#century" className={`inline-flex items-center gap-1.5 rounded-control border ${GOLD_BORDER} px-3 py-2 text-[12.5px] font-semibold ${GOLD}`}>
              <Mountain className="size-4" /> Century Hikers
            </a>
          </div>
          <dl className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Members with verified hikes', board.stats.members],
              ['Century Hikers', board.stats.centuryHikers],
              ['Published awards', board.stats.awards],
              ['RAMBLER finishers', board.stats.ramblerFinishers],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-tile border border-white/10 bg-white/5 px-3 py-2.5">
                <dt className="text-[10.5px] uppercase tracking-wide text-[#b9b2a2]">{label}</dt>
                <dd className="mt-0.5 text-[20px] font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {board.myAwards.length > 0 && (
        <Card className="mt-6 p-4 sm:p-5">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold"><Award className="size-4" /> Your recognitions</h2>
          <p className="mt-1 text-[12px] text-muted">Publish an award when you are ready. A Junior Hiker needs a parent or guardian.</p>
          <ul className="mt-3 space-y-2">
            {board.myAwards.map((award) => (
              <li key={award.id} className="flex flex-wrap items-center gap-2 rounded-tile bg-surface-2 p-2.5">
                <Emblem award={award} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{award.title}</span>
                  <span className="block text-[11px] text-muted">{date(award.achievedAt)} · {award.status}</span>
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

      <section id="century" className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[16px] font-semibold">CENTURY HIKERS — 100 HIKES CLUB</h2>
          <span className="text-[11.5px] text-muted">Verified attendance only</span>
        </div>
        {century.length === 0
          ? (
            <EmptyState
              icon={<Mountain className="size-6" />}
              title="The first Century Hiker is on the way"
              description="A member joins this gallery after 100 verified hikes. Every hike counts once."
            />
          )
          : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {century.map((hiker) => {
                const top = board.milestones
                  .filter((milestone) => milestone.category === 'hikes' && milestone.active && milestone.threshold <= hiker.hikeCount)
                  .sort((a, b) => b.threshold - a.threshold)[0]
                return (
                  <button
                    key={hiker.sub}
                    type="button"
                    onClick={() => setMemberSub(hiker.sub)}
                    className={`rounded-card border ${GOLD_BORDER} bg-surface p-4 text-left transition hover:-translate-y-0.5 hover:shadow-card`}
                  >
                    <div className="flex items-center gap-3">
                      <span className={`grid size-12 place-items-center rounded-full border ${GOLD_BORDER} bg-[#122e21] ${GOLD}`}>
                        <Crown className="size-6" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-semibold">{hiker.name}</p>
                        <p className={`text-[12px] font-medium ${GOLD}`}>{top?.label ?? 'Century Hiker'}</p>
                      </div>
                    </div>
                    <p className="mt-3 text-[12px] text-muted">
                      {hiker.hikeCount} verified hikes · first on {date(hiker.firstHikeAt)}
                    </p>
                    {hiker.nextMilestone && (
                      <p className="mt-1 text-[11.5px] text-muted">Next: {hiker.nextMilestone.label} at {hiker.nextMilestone.threshold}</p>
                    )}
                  </button>
                )
              })}
            </div>
          )}
      </section>

      {activeCategories.map((category) => {
        const awards = awardsByCategory(category.key)
        const Icon = CATEGORY_ICON[category.key] ?? Trophy
        return (
          <section key={category.key} className="mt-8">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Icon className="size-4" /> {category.label}</h2>
            <p className="mt-1 text-[12px] text-muted">{HALL_CATEGORY_HINTS[category.key]}</p>
            {awards.length === 0
              ? <p className="mt-2 rounded-tile bg-surface-2 px-3 py-2 text-[12px] text-muted">No verified recognition yet.</p>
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
          </section>
        )
      })}

      <section className="mt-8">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Medal className="size-4" /> RAMBLER Achievers</h2>
        <p className="mt-1 text-[12px] text-muted">{HALL_CATEGORY_HINTS.rambler}</p>
        {board.rambler.length === 0
          ? <p className="mt-2 rounded-tile bg-surface-2 px-3 py-2 text-[12px] text-muted">No verified finisher yet.</p>
          : (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {board.rambler.map((entry) => (
                <button
                  key={entry.memberSub}
                  type="button"
                  onClick={() => setMemberSub(entry.memberSub)}
                  className="rounded-card border border-line bg-surface p-4 text-left transition hover:-translate-y-0.5 hover:shadow-card"
                >
                  <div className="flex items-center gap-3">
                    <Avatar name={entry.memberName} hue={entry.hue} src={entry.picture ?? undefined} size={40} />
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold">{entry.memberName}</p>
                      <p className="text-[11.5px] text-muted">
                        {entry.editions === 1 ? 'RAMBLER Finisher' : `${entry.editions}-time RAMBLER`} · {entry.years.join(', ')}
                      </p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
      </section>

      <section className="mt-8">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><CalendarDays className="size-4" /> Recognition timeline</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <Select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as 'all' | HallCategoryKey)}>
            <option value="all">All categories</option>
            {board.categories.map((category) => <option key={category.key} value={category.key}>{category.label}</option>)}
          </Select>
          <Select value={yearFilter} onChange={(event) => setYearFilter(event.target.value)}>
            <option value="all">All years</option>
            {board.years.map((year) => <option key={year} value={String(year)}>{year}</option>)}
          </Select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-faint" />
            <Input className="pl-8" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Member or award" />
          </div>
        </div>
        {timeline.length === 0
          ? <p className="mt-3 rounded-tile bg-surface-2 px-3 py-2 text-[12px] text-muted">No recognition matches these filters.</p>
          : (
            <ol className="mt-3 space-y-2">
              {timeline.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 rounded-tile bg-surface-2 px-3 py-2">
                  <span className={`text-[11px] font-semibold ${GOLD}`}>{entry.year}</span>
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-[12.5px]" onClick={() => setMemberSub(entry.memberSub)}>
                    {entry.memberName} · {entry.title}
                  </button>
                  <span className="shrink-0 text-[11px] text-muted">{date(entry.achievedAt)}</span>
                </li>
              ))}
            </ol>
          )}
      </section>

      <section className="mt-8">
        <h2 className="text-[15px] font-semibold">The climb to the next milestone</h2>
        <p className="mt-1 text-[12px] text-muted">Verified hikes only. A cancelled, postponed or unmarked hike never counts.</p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {board.hikers.slice(0, 12).map((hiker) => (
            <li key={hiker.sub} className="flex items-center gap-3 rounded-tile bg-surface-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{hiker.name}</span>
              <span className="shrink-0 text-[12px] font-semibold">{hiker.hikeCount}</span>
              {hiker.nextMilestone && <span className="shrink-0 text-[11px] text-muted">→ {hiker.nextMilestone.threshold}</span>}
            </li>
          ))}
        </ul>
      </section>

      {me.data?.user?.isAdmin && <div className="mt-8"><AdminPanel board={board} /></div>}

      <p className="mt-8 text-center text-[11px] tracking-[0.2em] text-muted">
        CELEBRATING OUR PEOPLE. RECOGNISING OUR ACHIEVEMENTS. PRESERVING OUR HISTORY.
      </p>

      <NominationDialog open={nominateOpen} onClose={() => setNominateOpen(false)} board={board} />
      <MemberDialog sub={memberSub} onClose={() => setMemberSub(null)} />
      <CertificateDialog award={certificate ?? openAward} onClose={() => { setCertificate(null); setOpenAward(null) }} />
    </div>
  )
}
