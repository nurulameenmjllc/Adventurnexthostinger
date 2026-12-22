import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Award,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Crown,
  Download,
  Heart,
  Images,
  Megaphone,
  ShieldCheck,
  Trophy,
  X,
} from 'lucide-react'

import { PHOTO_CATEGORIES, photoPhaseLabel, type PhotoContestView, type PhotoEntryView } from '../../shared/photo-month'
import { formatDmyDate } from '../../shared/date'
import {
  announcePhotoMonth,
  confirmPhotoResults,
  createPhotoMonthContest,
  moderatePhotoEntry,
  submitPhotoEntry,
  updatePhotoContest,
  updatePhotoEntry,
  useMe,
  usePhotoMonthGallery,
  usePhotoMonthSummary,
  votePhotoEntry,
  withdrawPhotoEntry,
} from '../lib/api'
import { DateInput, MonthInput } from '../components/date-field'
import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, PageHeader, Select, Spinner, Textarea, useToast } from '../components/ui'

/**
 * PHOTO OF THE MONTH. The gallery is the page: one large winner, then the
 * month's photographs, then the permanent archive. Everything that changes a
 * record (a vote, a submission, a result) is decided by the server.
 */

const TILE = 'aspect-[4/3] w-full object-cover'

const PHASE_TONE = {
  upcoming: 'neutral',
  submissions: 'success',
  voting: 'warning',
  results: 'neutral',
  announced: 'success',
  archived: 'neutral',
} as const

/** Shrink a photograph in the browser before upload, keeping the framing. */
async function optimisedFile(file: File, maxEdge = 2000): Promise<File> {
  if (file.type === 'image/png' || typeof createImageBitmap !== 'function') return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    if (scale === 1) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext('2d')
    if (!context) return file
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    if (!blob) return file
    return new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' })
  } catch {
    return file
  }
}

function Lightbox({ entry, onClose }: { entry: PhotoEntryView; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-charcoal/90 p-4" role="dialog" aria-label={entry.title}>
      <button type="button" onClick={onClose} className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white" aria-label="Close">
        <X className="size-5" />
      </button>
      <figure className="max-h-full w-full max-w-5xl">
        <img src={entry.src} alt={entry.title} className="mx-auto max-h-[78vh] w-auto rounded-tile object-contain" />
        <figcaption className="mt-3 text-center text-[13px] text-white/85">
          <strong className="text-white">{entry.title}</strong> · {entry.photographerName}
          {entry.location ? ` · ${entry.location}` : ''}
        </figcaption>
      </figure>
    </div>
  )
}

function EntryCard({
  entry,
  contest,
  onVote,
  onOpen,
  voting,
  busy,
}: {
  entry: PhotoEntryView
  contest: PhotoContestView
  onVote: (entryId: string) => void
  onOpen: () => void
  voting: boolean
  busy: boolean
}) {
  const myVote = contest.myVotes === entry.id
  const canVote = voting && entry.status === 'approved' && !entry.isMine
  return (
    <li className="overflow-hidden rounded-tile border border-line bg-surface shadow-card">
      <button type="button" onClick={onOpen} className="block w-full" aria-label={`Open ${entry.title}`}>
        {entry.src ? (
          <img src={entry.src} alt={entry.title} className={TILE} loading="lazy" />
        ) : (
          <span className="grid aspect-[4/3] place-items-center bg-surface-2 text-muted">
            <Images className="size-6" />
          </span>
        )}
      </button>
      <div className="space-y-1.5 px-3 py-3">
        <p className="truncate text-[13px] font-semibold text-fg">{entry.title}</p>
        <p className="truncate text-[12px] text-muted">
          {entry.photographerName}
          {entry.location ? ` · ${entry.location}` : ''}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {entry.category && <Badge tone="neutral">{entry.category}</Badge>}
          {entry.isMine && <Badge tone="info">Yours</Badge>}
          {entry.status !== 'approved' && <Badge tone={entry.status === 'rejected' ? 'danger' : 'warning'}>{entry.status}</Badge>}
          {typeof entry.voteCount === 'number' && entry.status === 'approved' && (
            <Badge tone="neutral">
              {entry.voteCount} {entry.voteCount === 1 ? 'vote' : 'votes'}
            </Badge>
          )}
        </div>
        {entry.rejectionReason && <p className="text-[12px] text-danger">{entry.rejectionReason}</p>}
        {canVote && (
          <Button size="sm" variant={myVote ? 'primary' : 'secondary'} loading={busy} onClick={() => onVote(entry.id)}>
            <Heart className={myVote ? 'size-3.5 fill-current' : 'size-3.5'} /> {myVote ? 'Your vote' : 'Vote'}
          </Button>
        )}
        {voting && entry.isMine && <p className="text-[11.5px] text-faint">You cannot vote for your own photograph.</p>}
      </div>
    </li>
  )
}

export function PhotoOfMonth() {
  const toast = useToast()
  const me = useMe()
  const gallery = usePhotoMonthGallery()
  const isAdmin = Boolean(me.data?.user?.isAdmin)
  const contest = gallery.data?.contest ?? null
  const [open, setOpen] = useState<PhotoEntryView | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [archiveLimit, setArchiveLimit] = useState(3)

  const archive = useMemo(() => (gallery.data?.archive ?? []).slice(0, archiveLimit), [gallery.data?.archive, archiveLimit])
  const refresh = () => void gallery.refetch()

  const vote = async (entryId: string) => {
    setBusy(entryId)
    try {
      const result = await votePhotoEntry(entryId)
      toast(result.unchanged ? 'Your vote was already recorded.' : 'Vote recorded — thank you.')
      refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That vote could not be recorded.', 'danger')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5 pb-10">
      <PageHeader
        title="PHOTO OF THE MONTH"
        subtitle="CAPTURE THE MOMENT. SHARE THE ADVENTURE."
        actions={contest ? <Badge tone={PHASE_TONE[contest.phase]} dot>{photoPhaseLabel(contest.phase)}</Badge> : null}
      />
      <p className="-mt-3 text-[11.5px] uppercase tracking-[0.18em] text-muted">ADVENTUR NEXT — LIVE • LOVE • HIKE</p>

      {gallery.isLoading && (
        <Card className="grid place-items-center py-16">
          <Spinner />
        </Card>
      )}

      {gallery.isError && (
        <Card className="py-10">
          <EmptyState title="The gallery did not load" description="Check your connection and try again." />
        </Card>
      )}

      {contest && (
        <>
          <ContestBanner contest={contest} />

          {contest.phase === 'announced' || contest.phase === 'archived' ? (
            <WinnerPanel contest={contest} onOpen={setOpen} />
          ) : null}

          <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
            <section aria-label="This month's photographs">
              <div className="mb-2 flex items-end justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-fg">
                  {contest.phase === 'voting' ? 'Vote for your favourite' : `${contest.monthLabel} gallery`}
                </h2>
                {contest.phase === 'voting' && (
                  <p className="text-[12px] text-muted">One vote per member · closes {formatDmyDate(contest.votingDeadline)}</p>
                )}
              </div>
              {contest.entries.filter((entry) => entry.status === 'approved').length === 0 ? (
                <Card className="py-10">
                  <EmptyState
                    title="No approved photographs yet"
                    description={
                      contest.phase === 'submissions'
                        ? 'Be the first to share one. Photographs appear here after an admin approves them.'
                        : 'The gallery fills as photographs are approved for this month.'
                    }
                  />
                </Card>
              ) : (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {contest.entries
                    .filter((entry) => entry.status === 'approved')
                    .map((entry) => (
                      <EntryCard
                        key={entry.id}
                        entry={entry}
                        contest={contest}
                        voting={contest.canVote}
                        busy={busy === entry.id}
                        onVote={(entryId) => void vote(entryId)}
                        onOpen={() => setOpen(entry)}
                      />
                    ))}
                </ul>
              )}

              {contest.mySubmitted > 0 && (
                <MySubmissions contest={contest} onChanged={refresh} />
              )}
            </section>

            <aside className="space-y-3">
              {contest.canSubmit && <SubmitPanel contest={contest} onDone={refresh} />}
              <StatsCard />
              {isAdmin && <AdminPanel contest={contest} onChanged={refresh} />}
            </aside>
          </div>
        </>
      )}

      <section aria-label="Photo of the Month archive">
        <div className="mb-2 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-fg">Winners gallery</h2>
            <p className="text-[12px] text-muted">Every month we have celebrated, kept for good.</p>
          </div>
        </div>
        {archive.length === 0 ? (
          <Card className="py-8">
            <EmptyState title="The archive is waiting for its first winner" description="Past winners stay here permanently once a month is confirmed." />
          </Card>
        ) : (
          <>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {archive.map((item) => (
                <li key={item.monthKey} className="overflow-hidden rounded-tile border border-line bg-surface shadow-card">
                  {item.winner?.src ? (
                    <img src={item.winner.src} alt={item.winner.title} className={TILE} loading="lazy" />
                  ) : (
                    <div className="grid aspect-[4/3] place-items-center bg-surface-2 text-muted">
                      <Trophy className="size-6" />
                    </div>
                  )}
                  <div className="space-y-1 px-3 py-3">
                    <p className="text-[11.5px] uppercase tracking-wide text-faint">{item.monthLabel}</p>
                    <p className="truncate text-[13px] font-semibold text-fg">{item.winner?.title ?? 'Winner'}</p>
                    <p className="truncate text-[12px] text-muted">{item.winner?.photographerName}</p>
                    {item.runnerUp && <p className="truncate text-[11.5px] text-faint">Runner-up: {item.runnerUp.photographerName}</p>}
                    {item.third && <p className="truncate text-[11.5px] text-faint">Third: {item.third.photographerName}</p>}
                  </div>
                </li>
              ))}
            </ul>
            {(gallery.data?.archive.length ?? 0) > archiveLimit && (
              <Button className="mt-3" onClick={() => setArchiveLimit((value) => value + 6)}>
                Show more months <ChevronRight className="size-4" />
              </Button>
            )}
          </>
        )}
      </section>

      {open && <Lightbox entry={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function ContestBanner({ contest }: { contest: PhotoContestView }) {
  const line =
    contest.phase === 'submissions'
      ? `Submissions close ${formatDmyDate(contest.submissionDeadline)} · ${Math.max(0, contest.maxEntries - contest.mySubmitted)} of ${contest.maxEntries} left for you`
      : contest.phase === 'voting'
        ? `Voting closes ${formatDmyDate(contest.votingDeadline)} · one vote per member`
        : contest.phase === 'upcoming'
          ? `Opens ${contest.submissionOpensAt ? formatDmyDate(contest.submissionOpensAt) : 'soon'}`
          : contest.phase === 'results'
            ? 'Voting has closed — results are being confirmed'
            : `Winner announced${contest.resultsConfirmedAt ? ` ${formatDmyDate(contest.resultsConfirmedAt)}` : ''}`
  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
        <div>
          <h2 className="text-[16px] font-semibold text-fg">{contest.title}</h2>
          {contest.description && <p className="mt-1 max-w-2xl text-[13px] text-muted">{contest.description}</p>}
        </div>
        <p className="text-[12.5px] text-muted">{line}</p>
      </div>
    </section>
  )
}

function WinnerPanel({ contest, onOpen }: { contest: PhotoContestView; onOpen: (entry: PhotoEntryView) => void }) {
  const winner = contest.results.winner
  if (!winner) return null
  return (
    <section className="overflow-hidden rounded-card border border-warning/40 bg-surface shadow-card" aria-label="Winner">
      <div className="relative">
        <button type="button" onClick={() => onOpen(winner)} className="block w-full">
          <img src={winner.src} alt={winner.title} className="max-h-[420px] w-full object-cover" />
        </button>
        <span className="absolute left-4 top-4 inline-flex items-center gap-1.5 rounded-full bg-warning px-3 py-1 text-[11.5px] font-semibold text-charcoal">
          <Crown className="size-3.5" /> Photo of the Month
        </span>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-4 sm:px-5">
        <div>
          <p className="text-[11.5px] uppercase tracking-wide text-faint">{contest.monthLabel}</p>
          <h2 className="text-[18px] font-semibold text-fg">{winner.title}</h2>
          <p className="text-[13px] text-muted">
            {winner.photographerName}
            {winner.location ? ` · ${winner.location}` : ''}
            {typeof winner.voteCount === 'number' ? ` · ${winner.voteCount} votes` : ''}
          </p>
          {winner.description && <p className="mt-1 max-w-2xl text-[13px] text-muted">{winner.description}</p>}
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="success" dot>
            Winner badge earned
          </Badge>
          <a
            className="inline-flex h-9 items-center gap-1.5 rounded-control border border-line-strong bg-surface px-3 text-[13px] text-fg"
            href={winner.src}
            download={`${winner.title.replace(/\s+/g, '-').toLowerCase()}.jpg`}
          >
            <Download className="size-4" /> Winner card
          </a>
        </div>
      </div>
      {(contest.results.runnerUp || contest.results.third) && (
        <div className="grid gap-3 border-t border-line px-4 py-3 sm:grid-cols-2 sm:px-5">
          {[contest.results.runnerUp, contest.results.third].filter(Boolean).map((entry) => (
            <div key={entry!.id} className="flex items-center gap-3">
              <img src={entry!.src} alt={entry!.title} className="size-14 rounded-tile object-cover" />
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-semibold text-fg">{entry!.title}</p>
                <p className="truncate text-[12px] text-muted">
                  {entry!.photographerName} · {entry!.place === 2 ? 'Runner-up' : 'Third place'}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function SubmitPanel({ contest, onDone }: { contest: PhotoContestView; onDone: () => void }) {
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [form, setForm] = useState({ title: '', category: PHOTO_CATEGORIES[0] as string, description: '', location: '' })
  const [ownWork, setOwnWork] = useState(false)
  const [rules, setRules] = useState(false)
  const [juniorPermission, setJuniorPermission] = useState(false)
  const [busy, setBusy] = useState(false)
  const left = Math.max(0, contest.maxEntries - contest.mySubmitted)

  if (left === 0) {
    return (
      <Card className="p-4">
        <p className="text-[13px] text-fg">You have used all {contest.maxEntries} submissions for {contest.monthLabel}.</p>
        <p className="mt-1 text-[12px] text-muted">You can still withdraw one before the deadline.</p>
      </Card>
    )
  }

  const submit = async () => {
    if (!file) return toast('Choose a photograph first.', 'danger')
    if (!ownWork) return toast('Confirm the photograph is your own work, or that you have permission.', 'danger')
    if (!rules) return toast('Agree to the competition rules.', 'danger')
    setBusy(true)
    try {
      const data = new FormData()
      data.set('file', await optimisedFile(file))
      data.set('title', form.title)
      data.set('category', form.category)
      data.set('description', form.description)
      data.set('location', form.location)
      data.set('ownWork', String(ownWork))
      data.set('rulesAccepted', String(rules))
      data.set('juniorPermission', String(juniorPermission))
      await submitPhotoEntry(data)
      toast('Photograph submitted. It appears once an admin approves it.')
      setFile(null)
      setForm({ title: '', category: PHOTO_CATEGORIES[0] as string, description: '', location: '' })
      setOwnWork(false)
      setRules(false)
      setJuniorPermission(false)
      if (fileRef.current) fileRef.current.value = ''
      onDone()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That photograph could not be submitted.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h2 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
          <Camera className="size-4" /> Enter a photograph
        </h2>
        <p className="text-[12px] text-muted">
          {left} of {contest.maxEntries} submissions left · up to {Math.round(contest.maxBytes / 1_048_576)} MB · JPG, PNG or WebP
        </p>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        className="block w-full text-[12.5px] text-muted file:mr-2 file:rounded-control file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:text-[12.5px] file:text-fg"
      />
      <Field label="Title">
        <Input value={form.title} maxLength={120} onChange={(event) => setForm({ ...form, title: event.target.value })} />
      </Field>
      <Field label="Category">
        <Select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>
          {PHOTO_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Short story" hint="Optional, up to 600 characters.">
        <Textarea
          rows={3}
          maxLength={600}
          value={form.description}
          onChange={(event) => setForm({ ...form, description: event.target.value })}
        />
      </Field>
      <Field label="Location or trail" hint="Optional. Leave empty when the place must stay private.">
        <Input maxLength={160} value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} />
      </Field>
      <label className="flex items-start gap-2 text-[12.5px] text-fg">
        <Checkbox checked={ownWork} onChange={(event) => setOwnWork(event.target.checked)} />
        This photograph is my own work, or I have permission to submit it.
      </label>
      <label className="flex items-start gap-2 text-[12.5px] text-fg">
        <Checkbox checked={rules} onChange={(event) => setRules(event.target.checked)} />
        I agree to the competition rules and to moderation.
      </label>
      <label className="flex items-start gap-2 text-[12.5px] text-fg">
        <Checkbox checked={juniorPermission} onChange={(event) => setJuniorPermission(event.target.checked)} />
        If a Junior Hiker is identifiable, a parent or guardian has given permission.
      </label>
      <Button variant="primary" className="w-full" loading={busy} onClick={() => void submit()}>
        Submit photograph
      </Button>
      <p className="flex items-start gap-1.5 text-[11.5px] text-faint">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" /> Photographs stay private until an admin approves them.
      </p>
    </Card>
  )
}

function MySubmissions({ contest, onChanged }: { contest: PhotoContestView; onChanged: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const mine = contest.entries.filter((entry) => entry.isMine)
  const withdraw = async (entryId: string) => {
    setBusy(entryId)
    try {
      await withdrawPhotoEntry(entryId)
      toast('Photograph withdrawn.')
      onChanged()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That photograph could not be withdrawn.', 'danger')
    } finally {
      setBusy(null)
    }
  }
  const rename = async (entry: PhotoEntryView) => {
    const title = window.prompt('New title', entry.title)
    if (!title) return
    try {
      await updatePhotoEntry(entry.id, { title, description: entry.description, category: entry.category ?? PHOTO_CATEGORIES[0], location: entry.location })
      toast('Photograph updated. It goes back to moderation.')
      onChanged()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That photograph could not be updated.', 'danger')
    }
  }
  return (
    <Card className="mt-4 space-y-2 p-4">
      <h2 className="text-[14px] font-semibold text-fg">Your submissions</h2>
      <ul className="divide-y divide-line">
        {mine.map((entry) => (
          <li key={entry.id} className="flex flex-wrap items-center gap-2 py-2">
            <img src={entry.src} alt={entry.title} className="size-10 rounded-tile object-cover" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] font-medium text-fg">{entry.title}</p>
              <p className="text-[11.5px] text-muted">
                {entry.status}
                {entry.rejectionReason ? ` · ${entry.rejectionReason}` : ''}
              </p>
            </div>
            {contest.phase === 'submissions' && entry.status !== 'disqualified' && (
              <>
                <Button size="sm" loading={busy === entry.id} onClick={() => void rename(entry)}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void withdraw(entry.id)}>
                  Withdraw
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function StatsCard() {
  const [stats, setStats] = useState<{ wins: number; runnerUps: number; entries: number } | null>(null)
  useEffect(() => {
    let live = true
    void fetch('/api/photo-month/me/stats', { credentials: 'same-origin' })
      .then((response) => (response.ok ? (response.json() as Promise<{ totals?: { wins: number; runnerUps: number; entries: number } }>) : null))
      .then((body) => {
        if (live) setStats(body?.totals ?? null)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  if (!stats) return null
  return (
    <Card className="p-4">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
        <Award className="size-4" /> Your photography
      </h2>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
        {[
          { label: 'Wins', value: stats.wins },
          { label: 'Podiums', value: stats.runnerUps },
          { label: 'Approved', value: stats.entries },
        ].map((item) => (
          <div key={item.label} className="rounded-tile bg-surface-2 py-2">
            <dd className="text-[16px] font-semibold text-fg">{item.value}</dd>
            <dt className="text-[11px] uppercase tracking-wide text-faint">{item.label}</dt>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11.5px] text-faint">Recognition comes from confirmed results only.</p>
    </Card>
  )
}

function AdminPanel({ contest, onChanged }: { contest: PhotoContestView; onChanged: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const [monthKey, setMonthKey] = useState('')
  const [deadline, setDeadline] = useState('')
  const summary = usePhotoMonthSummary(contest.id, true)
  const [winnerChoice, setWinnerChoice] = useState('')
  const pending = contest.entries.filter((entry) => entry.status === 'submitted' || entry.status === 'hidden')

  const run = async (key: string, action: () => Promise<unknown>, message: string) => {
    setBusy(key)
    try {
      await action()
      toast(message)
      onChanged()
      void summary.refetch()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That action failed.', 'danger')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
        <ShieldCheck className="size-4" /> Admin — {contest.monthLabel}
      </h2>

      <div className="space-y-2">
        <p className="text-[12px] font-medium text-fg">Moderation ({pending.length} waiting)</p>
        {pending.length === 0 && <p className="text-[12px] text-muted">Nothing is waiting for review.</p>}
        {pending.map((entry) => (
          <div key={entry.id} className="rounded-tile border border-line p-2">
            <div className="flex items-center gap-2">
              <img src={entry.src} alt={entry.title} className="size-10 rounded-tile object-cover" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-medium text-fg">{entry.title}</p>
                <p className="truncate text-[11.5px] text-muted">{entry.photographerName}</p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button size="sm" variant="primary" loading={busy === `a-${entry.id}`} onClick={() => void run(`a-${entry.id}`, () => moderatePhotoEntry(entry.id, 'approve'), 'Approved.')}>
                <Check className="size-3.5" /> Approve
              </Button>
              <Button
                size="sm"
                loading={busy === `r-${entry.id}`}
                onClick={() => {
                  const reason = window.prompt('Reason for rejection')
                  if (reason) void run(`r-${entry.id}`, () => moderatePhotoEntry(entry.id, 'reject', reason), 'Rejected.')
                }}
              >
                Reject
              </Button>
              <Button
                size="sm"
                variant="ghost"
                loading={busy === `d-${entry.id}`}
                onClick={() => {
                  const reason = window.prompt('Reason for disqualification')
                  if (reason) void run(`d-${entry.id}`, () => moderatePhotoEntry(entry.id, 'disqualify', reason), 'Disqualified.')
                }}
              >
                Disqualify
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <p className="text-[12px] font-medium text-fg">Results</p>
        {(summary.data?.ranking ?? []).slice(0, 5).map((row) => (
          <div key={row.id} className="flex items-center justify-between gap-2 text-[12px]">
            <span className="truncate text-fg">
              {row.title} <span className="text-faint">· {row.submitterName}</span>
            </span>
            <Badge tone="neutral">{row.votes}</Badge>
          </div>
        ))}
        {summary.data && summary.data.suspicious.length > 0 && (
          <p className="text-[11.5px] text-warning">
            {summary.data.suspicious.length} voter(s) changed votes three or more times — review before confirming.
          </p>
        )}
        <Field label="Winner, when the top two are tied">
          <Select value={winnerChoice} onChange={(event) => setWinnerChoice(event.target.value)}>
            <option value="">Use the configured tie rule</option>
            {(summary.data?.ranking ?? [])
              .filter((row) => row.status === 'approved')
              .map((row) => (
                <option key={row.id} value={row.id}>
                  {row.title} — {row.votes}
                </option>
              ))}
          </Select>
        </Field>
        <Button
          className="w-full"
          loading={busy === 'results'}
          onClick={() => void run('results', () => confirmPhotoResults(contest.id, winnerChoice || undefined), 'Results confirmed and announced.')}
        >
          <Trophy className="size-4" /> Confirm and announce
        </Button>
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <p className="text-[12px] font-medium text-fg">Announcements</p>
        <div className="flex flex-wrap gap-1.5">
          {[
            { kind: 'open', label: 'Open' },
            { kind: 'reminder', label: 'Deadline' },
            { kind: 'voting', label: 'Voting open' },
            { kind: 'winner', label: 'Winner' },
          ].map((item) => (
            <Button
              key={item.kind}
              size="sm"
              loading={busy === `n-${item.kind}`}
              onClick={() => void run(`n-${item.kind}`, () => announcePhotoMonth(contest.id, item.kind), 'Notification sent.')}
            >
              <Megaphone className="size-3.5" /> {item.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <p className="text-[12px] font-medium text-fg">Open a new month</p>
        <Field label="Month" hint="Month format: MM/YYYY (Month/Year).">
          <MonthInput value={monthKey} onChange={setMonthKey} />
        </Field>
        <Field label="Voting closes" hint="Date format: DD/MM/YYYY (Day/Month/Year).">
          <DateInput value={deadline} onChange={setDeadline} />
        </Field>
        <Button
          className="w-full"
          loading={busy === 'create'}
          disabled={!monthKey}
          onClick={() =>
            void run(
              'create',
              () =>
                createPhotoMonthContest({
                  monthKey,
                  votingDeadline: deadline ? new Date(`${deadline}T23:59:00Z`).getTime() : undefined,
                }),
              'Competition created.',
            )
          }
        >
          Create competition
        </Button>
        <Button
          size="sm"
          className="w-full"
          variant="ghost"
          loading={busy === 'archive'}
          onClick={() => void run('archive', () => updatePhotoContest(contest.id, { status: 'archived' }), 'Competition archived.')}
        >
          <ChevronLeft className="size-3.5" /> Archive this month
        </Button>
      </div>
    </Card>
  )
}
