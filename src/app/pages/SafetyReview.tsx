import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardList, ShieldAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { HIKE_OUTCOME_LABEL } from '../../shared/types'
import type { SafetyReviewItem } from '../../shared/safety-review'
import { Card, PageHeader, Skeleton } from '../components/ui'
import { useMe, useSafetyReview } from '../lib/api'

const slotLabel = (ms: number) =>
  new Date(ms).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Dubai',
  })

const dayLabel = (ms: number) =>
  new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' })

function Stat({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-surface p-3.5 shadow-card">
      <span className="grid size-8 place-items-center rounded-tile bg-surface-2 text-muted">{icon}</span>
      <p className="display mt-2 text-[20px] font-semibold leading-none tabular-nums">{value}</p>
      <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-faint">{label}</p>
    </div>
  )
}

function Tag({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'danger' | 'warning' }) {
  const toneClass =
    tone === 'danger'
      ? 'bg-danger-soft text-danger'
      : tone === 'warning'
        ? 'bg-warning-soft text-warning'
        : 'bg-surface-2 text-muted'
  return (
    <span className={`inline-flex rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${toneClass}`}>
      {children}
    </span>
  )
}

function Note({ label, text }: { label: string; text: string | null }) {
  if (!text?.trim()) return null
  return (
    <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
      <span className="font-semibold text-fg">{label}: </span>
      {text.trim()}
    </p>
  )
}

function SafetyRow({ item }: { item: SafetyReviewItem }) {
  const closing = item.closing
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={`/schedule/${encodeURIComponent(item.tripId)}`} className="text-[14px] font-semibold hover:underline">
            {item.title}
          </Link>
          <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
            {slotLabel(item.meetAt)}
            {item.trailName ? ` · ${item.trailName}` : ''}
            {item.organizerName ? ` · Organiser ${item.organizerName}` : ''}
          </p>
        </div>
        <span className="flex flex-wrap gap-1.5">
          {item.closingMissing && <Tag tone="warning">Closing checklist missing</Tag>}
          {item.notAccounted && <Tag tone="danger">Not accounted for</Tag>}
          {item.hasIncidents && <Tag tone="danger">Incident recorded</Tag>}
          {item.hasFollowUp && <Tag tone="warning">Follow-up still open</Tag>}
        </span>
      </div>

      {closing ? (
        <div className="mt-3 rounded-tile border border-line p-3">
          <p className="text-[12.5px] font-semibold">
            Closing checklist · {HIKE_OUTCOME_LABEL[closing.outcome]} · saved {dayLabel(closing.closedAt)}
          </p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            {closing.allAccounted ? 'Everyone is accounted for.' : 'Someone is not accounted for.'}
            {closing.incidents ? ' An incident was recorded.' : ''}
            {closing.followUp ? ' A follow-up action is still needed.' : ''}
          </p>
          <Note label="Not accounted for" text={closing.accountedNote} />
          <Note label="Incident" text={closing.incidentNotes} />
          <Note label="Follow-up still needed" text={closing.followUpNotes} />
        </div>
      ) : (
        <p className="mt-3 rounded-tile border border-warning/30 bg-warning-soft p-3 text-[12.5px] leading-relaxed text-warning">
          No closing checklist is saved for this hike yet. Ask the organiser to complete it on the hike page.
        </p>
      )}

      {item.incidents.length > 0 && (
        <div className="mt-3 space-y-2">
          {item.incidents.map((incident) => (
            <div key={incident.id} className="rounded-tile border border-line p-3">
              <p className="text-[12.5px] font-semibold">
                {incident.category} · {dayLabel(incident.occurredAt)}
                {incident.createdByName ? ` · recorded by ${incident.createdByName}` : ''}
              </p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{incident.description}</p>
              <Note label="People involved" text={incident.people} />
              <Note label="Immediate action" text={incident.immediateAction} />
              <Note label="Escalation" text={incident.escalation} />
              <Note label="Follow-up still needed" text={incident.followUp} />
            </div>
          ))}
        </div>
      )}

      <p className="mt-3">
        <Link
          to={`/schedule/${encodeURIComponent(item.tripId)}`}
          className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent hover:underline"
        >
          Open the hike <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </p>
    </Card>
  )
}

export function SafetyReview() {
  const { data: me } = useMe()
  const master = Boolean(me?.user.isMasterAdmin)
  const review = useSafetyReview(master)
  const items = review.data?.items ?? []
  const counts = review.data?.counts

  if (me && !master) {
    return (
      <div className="mx-auto max-w-[640px] px-5 py-10 sm:px-8">
        <PageHeader title="Safety review" subtitle="Only the master admin can open this page." />
        <Link to="/" className="mt-4 inline-flex text-[13px] font-semibold text-accent">
          Back to home
        </Link>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[900px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="Safety review"
        subtitle="Every hike with a safety record still open: a missing closing checklist, someone not accounted for, an incident, or a follow-up action that still needs work."
      />

      <section className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Stat label="Open hikes" value={counts ? String(counts.hikes) : '—'} icon={<ShieldAlert className="size-4" aria-hidden />} />
        <Stat label="Missing closing checklist" value={counts ? String(counts.missingClosing) : '—'} icon={<ClipboardList className="size-4" aria-hidden />} />
        <Stat label="With follow-up open" value={counts ? String(counts.withFollowUp) : '—'} icon={<AlertTriangle className="size-4" aria-hidden />} />
      </section>

      {review.isLoading ? (
        <div className="mt-5 grid gap-2.5">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-[150px] rounded-card" />
          ))}
        </div>
      ) : review.error ? (
        <p className="mt-5 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
          {review.error instanceof Error ? review.error.message : 'Could not load the safety review.'}
        </p>
      ) : items.length === 0 ? (
        <div className="mt-5 flex items-start gap-3 rounded-card border border-line bg-surface p-4">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
          <div>
            <p className="text-[13.5px] font-semibold">Nothing is open</p>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
              Every started hike has a closing checklist, everyone is accounted for, and no follow-up action is still open.
            </p>
          </div>
        </div>
      ) : (
        <>
          <p className="mt-5 text-[12.5px] leading-relaxed text-muted">
            {counts?.notAccounted ? `${counts.notAccounted} hike${counts.notAccounted === 1 ? '' : 's'} not fully accounted for. ` : ''}
            {counts?.withIncidents
              ? `${counts.withIncidents} hike${counts.withIncidents === 1 ? '' : 's'} with an incident recorded (${counts.incidents} report${counts.incidents === 1 ? '' : 's'}). `
              : ''}
            Newest hike first.
          </p>
          <div className="mt-3 grid gap-2.5">
            {items.map((item) => (
              <SafetyRow key={item.tripId} item={item} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
