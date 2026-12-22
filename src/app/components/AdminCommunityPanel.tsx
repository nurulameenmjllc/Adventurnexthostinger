import { Ban, CheckCircle2, Eye, EyeOff, Flag, History, MessageCircleOff, ShieldCheck, UserX } from 'lucide-react'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'

import {
  approveAchievement,
  liftStoryRestriction,
  moderateStory,
  moderateStoryComment,
  rejectAchievement,
  resolveStoryReport,
  restrictStoryPosting,
  useCommunityAdmin,
} from '../lib/api'
import { relativeTime, formatDateTimeDMY } from '../lib/format'
import { Badge, Button, Dialog, Field, Input, Select, Skeleton, useToast } from './ui'

type Report = {
  id: string
  reporter_sub: string
  reporter_name?: string | null
  target_type: string
  target_id: string
  achievement_id: string
  post_title?: string | null
  reason: string
  details?: string | null
  created_at: number
}

type ModerationRow = {
  id: string
  actor_sub: string
  action: string
  target_type: string
  target_id: string
  achievement_id?: string | null
  reason?: string | null
  created_at: number
}

type Restriction = {
  hiker_sub: string
  hiker_name?: string | null
  restricted_until: number
  reason?: string | null
}

type HiddenPost = {
  id: string
  title: string
  author_sub: string
  author_name: string
  hidden_at: number | null
  hidden_by: string | null
  moderation_reason?: string | null
}

type PendingPost = { id: string; title: string; author_sub: string; category: string; created_at: number }

const when = (ms: number | null | undefined) => (ms ? `${relativeTime(ms)} · ${formatDateTimeDMY(ms)}` : '—')

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-[13px] font-semibold text-fg">{children}</h3>
}

/**
 * Community Management for ADVENTURE STORIES: open reports, pending stories,
 * hidden stories, posting restrictions and the moderation history. Every
 * action records a reason in the audit trail on the server.
 */
export function AdminCommunityPanel() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const { data, isPending, isError, error } = useCommunityAdmin('pending')
  const [reasonFor, setReasonFor] = useState<{ kind: 'hide-post' | 'remove-post' | 'reject-post' | 'restrict'; id: string; label: string } | null>(null)
  const [reasonText, setReasonText] = useState('')
  const [restrictDays, setRestrictDays] = useState('7')
  const [busy, setBusy] = useState(false)

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['community-admin'] })
    void queryClient.invalidateQueries({ queryKey: ['achievements'] })
  }

  const run = async (task: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await task()
      toast(done)
      refresh()
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : 'That action could not be completed.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const confirmReason = async () => {
    if (!reasonFor) return
    const reason = reasonText.trim() || undefined
    if (reasonFor.kind === 'hide-post') await run(() => moderateStory(reasonFor.id, 'hide', reason), 'Story hidden.')
    else if (reasonFor.kind === 'remove-post') await run(() => moderateStory(reasonFor.id, 'remove', reason), 'Story removed.')
    else if (reasonFor.kind === 'reject-post') await run(() => rejectAchievement(reasonFor.id, reason ?? 'Not approved by a moderator.'), 'Story not approved.')
    else if (reasonFor.kind === 'restrict') {
      const days = Math.min(365, Math.max(1, Number(restrictDays) || 7))
      await run(() => restrictStoryPosting(reasonFor.id, days, reason), `Posting restricted for ${days} day${days === 1 ? '' : 's'}.`)
    }
    setReasonFor(null)
    setReasonText('')
  }

  if (isPending) return <Skeleton className="mt-7 h-48 w-full" />

  if (isError || !data) {
    return (
      <section className="mt-7 rounded-card border border-line bg-surface p-4 sm:p-5" aria-label="Community Management">
        <h2 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint"><ShieldCheck className="size-4" /> Community Management</h2>
        <p className="mt-2 text-[12.5px] text-muted">Community data could not load{error instanceof Error ? `: ${error.message}` : '.'}</p>
      </section>
    )
  }

  const reports: Report[] = data.reports ?? []
  const pendingPosts: PendingPost[] = data.pendingPosts ?? []
  const hiddenPosts: HiddenPost[] = data.hiddenPosts ?? []
  const restrictions: Restriction[] = data.restrictions ?? []
  const moderation: ModerationRow[] = data.moderation ?? []

  return (
    <section className="mt-7 rounded-card border border-line bg-surface p-4 sm:p-5" aria-label="Community Management">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">
          <ShieldCheck className="size-4" /> Community Management — Adventure Stories
        </h2>
        <Badge tone="neutral">{reports.length} open report{reports.length === 1 ? '' : 's'}</Badge>
      </div>
      <p className="mt-1.5 text-[12.5px] text-muted">
        Approve or reject new stories, act on reports, hide or restore content, and temporarily restrict posting. Every action is recorded with its reason.
      </p>

      <div className="mt-5 flex flex-col gap-6">
        <div>
          <SectionTitle>Stories waiting for approval ({pendingPosts.length})</SectionTitle>
          {pendingPosts.length === 0 ? (
            <p className="mt-1.5 text-[12.5px] text-muted">Nothing is waiting.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {pendingPosts.map((post) => (
                <li key={post.id} className="flex flex-wrap items-center gap-2 rounded-tile bg-surface-2/60 px-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <Link to={`/achievements/${post.id}`} className="block truncate text-[13.5px] font-medium text-fg hover:text-accent">{post.title}</Link>
                    <span className="text-[12px] text-muted">{when(post.created_at)}</span>
                  </span>
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(() => approveAchievement(post.id, true), 'Story approved.')}>
                    <CheckCircle2 className="size-3.5" /> Approve
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => { setReasonFor({ kind: 'reject-post', id: post.id, label: post.title }); setReasonText('') }}>
                    Do not approve
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <SectionTitle>Open reports ({reports.length})</SectionTitle>
          {reports.length === 0 ? (
            <p className="mt-1.5 text-[12.5px] text-muted">No open reports. Thank you, moderators.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {reports.map((report) => (
                <li key={report.id} className="rounded-tile bg-surface-2/60 px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Flag className="size-4 shrink-0 text-danger" />
                    <span className="text-[13px] font-medium text-fg">{report.reason}</span>
                    <Badge tone="neutral">{report.target_type}</Badge>
                    <span className="text-[11.5px] text-faint">{when(report.created_at)}</span>
                  </div>
                  <p className="mt-1 text-[12.5px] text-muted">
                    Reported by {report.reporter_name ?? 'a member'}
                    {report.post_title ? <> on <Link to={`/achievements/${report.achievement_id}`} className="font-medium text-accent hover:underline">“{report.post_title}”</Link></> : null}
                    {report.details ? <> — “{report.details}”</> : null}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(() => resolveStoryReport(report.id, 'actioned'), 'Report resolved — action taken.')}>
                      Mark actioned
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => void run(() => resolveStoryReport(report.id, 'dismissed'), 'Report dismissed.')}>
                      Dismiss
                    </Button>
                    {report.target_type === 'comment' && (
                      <Button size="sm" disabled={busy} onClick={() => void run(() => moderateStoryComment(report.achievement_id, report.target_id, 'hide'), 'Comment hidden.')}>
                        <EyeOff className="size-3.5" /> Hide comment
                      </Button>
                    )}
                    {report.target_type === 'post' && (
                      <>
                        <Button size="sm" disabled={busy} onClick={() => { setReasonFor({ kind: 'hide-post', id: report.achievement_id, label: report.post_title ?? 'this story' }); setReasonText('') }}>
                          <EyeOff className="size-3.5" /> Hide story
                        </Button>
                        <Button size="sm" disabled={busy} onClick={() => { setReasonFor({ kind: 'remove-post', id: report.achievement_id, label: report.post_title ?? 'this story' }); setReasonText('') }}>
                          <Ban className="size-3.5" /> Remove story
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <SectionTitle>Hidden stories ({hiddenPosts.length})</SectionTitle>
          {hiddenPosts.length === 0 ? (
            <p className="mt-1.5 text-[12.5px] text-muted">Nothing is hidden.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {hiddenPosts.map((post) => (
                <li key={post.id} className="flex flex-wrap items-center gap-2 rounded-tile bg-surface-2/60 px-3 py-2.5">
                  <EyeOff className="size-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <Link to={`/achievements/${post.id}`} className="block truncate text-[13.5px] font-medium text-fg hover:text-accent">{post.title}</Link>
                    <span className="text-[12px] text-muted">by {post.author_name}{post.moderation_reason ? ` · ${post.moderation_reason}` : ''}</span>
                  </span>
                  <Button size="sm" disabled={busy} onClick={() => void run(() => moderateStory(post.id, 'restore'), 'Story restored.')}>
                    <Eye className="size-3.5" /> Restore
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => { setReasonFor({ kind: 'remove-post', id: post.id, label: post.title }); setReasonText('') }}>
                    <Ban className="size-3.5" /> Remove
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => { setReasonFor({ kind: 'restrict', id: post.author_sub, label: post.author_name }); setReasonText(''); setRestrictDays('7') }}>
                    <UserX className="size-3.5" /> Restrict author
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <SectionTitle>Posting restrictions ({restrictions.length})</SectionTitle>
          {restrictions.length === 0 ? (
            <p className="mt-1.5 text-[12.5px] text-muted">No member is currently restricted from posting.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {restrictions.map((restriction) => (
                <li key={restriction.hiker_sub} className="flex flex-wrap items-center gap-2 rounded-tile bg-surface-2/60 px-3 py-2.5">
                  <MessageCircleOff className="size-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 text-[13px] text-fg">
                    <strong>{restriction.hiker_name ?? 'A member'}</strong>
                    <span className="text-muted"> · restricted until {when(restriction.restricted_until)}{restriction.reason ? ` · ${restriction.reason}` : ''}</span>
                  </span>
                  <Button size="sm" disabled={busy} onClick={() => void run(() => liftStoryRestriction(restriction.hiker_sub), 'Restriction lifted.')}>
                    Lift restriction
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <SectionTitle>
            <span className="flex items-center gap-1.5"><History className="size-4" /> Moderation history</span>
          </SectionTitle>
          {moderation.length === 0 ? (
            <p className="mt-1.5 text-[12.5px] text-muted">No moderation actions recorded yet.</p>
          ) : (
            <ul className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto pr-1">
              {moderation.map((row) => (
                <li key={row.id} className="flex flex-wrap items-baseline gap-x-2 text-[12.5px] text-muted">
                  <span className="font-medium text-fg">{row.action}</span>
                  <span>{row.target_type}</span>
                  <span className="text-faint">{when(row.created_at)}</span>
                  {row.reason && <span>· {row.reason}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {reasonFor && (
        <Dialog
          open
          onClose={() => setReasonFor(null)}
          title={
            reasonFor.kind === 'hide-post'
              ? 'Hide this story?'
              : reasonFor.kind === 'remove-post'
                ? 'Remove this story?'
                : reasonFor.kind === 'reject-post'
                  ? 'Do not approve this story?'
                  : 'Restrict posting?'
          }
          description={`“${reasonFor.label}” — the member is notified, and the reason is kept in the moderation history.`}
          width={460}
          footer={
            <>
              <Button onClick={() => setReasonFor(null)}>Cancel</Button>
              <Button variant={reasonFor.kind === 'remove-post' ? 'danger' : 'primary'} loading={busy} onClick={() => void confirmReason()}>
                {reasonFor.kind === 'hide-post' ? 'Hide story' : reasonFor.kind === 'remove-post' ? 'Remove story' : reasonFor.kind === 'reject-post' ? 'Do not approve' : 'Restrict posting'}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            {reasonFor.kind === 'restrict' && (
              <Field label="Restriction length (days)">
                <Select value={restrictDays} onChange={(e) => setRestrictDays(e.target.value)}>
                  {[1, 3, 7, 14, 30, 90].map((days) => (
                    <option key={days} value={days}>{days} day{days === 1 ? '' : 's'}</option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Reason (shown to the member)">
              <Input value={reasonText} onChange={(e) => setReasonText(e.target.value)} placeholder="A short, kind explanation helps everyone learn." maxLength={500} />
            </Field>
          </div>
        </Dialog>
      )}
    </section>
  )
}
