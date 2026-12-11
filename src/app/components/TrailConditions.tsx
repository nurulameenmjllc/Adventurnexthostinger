import { ShieldAlert, ThumbsUp } from 'lucide-react'
import { useState } from 'react'

import {
  TRAIL_REPORT_VALID_DAYS,
  isTrailReportExpired,
  selectCurrentTrailReport,
  selectUnconfirmedTrailReport,
  trailReportExpiresAt,
} from '../../shared/trail-reports'
import { TRAIL_CONDITIONS, type TrailCondition, type TrailReport } from '../../shared/types'
import { api, useApiMutation } from '../lib/api'
import { Badge, Button, Card, Field, Select, Textarea, useToast } from './ui'

const TONE: Record<TrailCondition, 'success' | 'warning' | 'danger' | 'neutral'> = {
  clear: 'success',
  caution: 'warning',
  hazard: 'danger',
  closed: 'neutral',
}

const label = (condition: TrailCondition) => TRAIL_CONDITIONS.find((c) => c.key === condition)?.label ?? condition

function ageLabel(ms: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60_000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Who said it and how recently somebody stood behind it. */
const provenance = (report: TrailReport) =>
  report.confirmedCount > 1
    ? `${report.author.name} · confirmed ${ageLabel(report.lastConfirmedAt)} by ${report.confirmedCount} hikers`
    : `${report.author.name} · reported ${ageLabel(report.createdAt)}`

/**
 * Trail conditions: what members found on the ground, and a one-line form to add
 * today's report. A report only counts as current for a couple of weeks after
 * the last hiker confirmed it; after that it is shown as unconfirmed until
 * somebody taps "Still like this". Admin reports are resolved rather than
 * deleted, so the page keeps a short safety history.
 */
export function TrailConditions({
  trailId,
  reports,
  isAdmin,
}: {
  trailId: string
  reports: TrailReport[]
  isAdmin: boolean
}) {
  const toast = useToast()
  const [condition, setCondition] = useState<TrailCondition>('clear')
  const [note, setNote] = useState('')

  const add = useApiMutation(
    (input: { condition: TrailCondition; note: string }) =>
      api<{ items: TrailReport[] }>(`/trails/${encodeURIComponent(trailId)}/reports`, { method: 'POST', json: input }),
    ['trail'],
    {
      onSuccess: () => {
        setNote('')
        toast('Thanks — the report is on the trail page')
      },
    },
  )

  const confirm = useApiMutation(
    (reportId: string) =>
      api<{ items: TrailReport[]; report: TrailReport | null; alreadyConfirmed: boolean }>(
        `/trails/${encodeURIComponent(trailId)}/reports/${encodeURIComponent(reportId)}/confirm`,
        { method: 'POST' },
      ),
    ['trail'],
    {
      onSuccess: (result) =>
        toast(
          result.alreadyConfirmed
            ? 'You already confirmed this today — thanks'
            : `Confirmed — good for another ${TRAIL_REPORT_VALID_DAYS} days`,
        ),
    },
  )

  const resolve = useApiMutation(
    (reportId: string) =>
      api<{ items: TrailReport[] }>(`/trails/${encodeURIComponent(trailId)}/reports/${encodeURIComponent(reportId)}`, {
        method: 'PATCH',
      }),
    ['trail'],
    { onSuccess: () => toast('Marked as resolved') },
  )

  const current = selectCurrentTrailReport(reports)
  const lapsed = current ? null : selectUnconfirmedTrailReport(reports)
  const needsNote = condition === 'hazard' || condition === 'closed'
  const canPost = !needsNote || note.trim().length > 0

  const stillLikeThis = (report: TrailReport) => (
    <Button
      size="sm"
      variant="ghost"
      loading={confirm.isPending && confirm.variables === report.id}
      aria-label={`Confirm the ${label(report.condition).toLowerCase()} report from ${report.author.name} is still accurate`}
      onClick={() => confirm.mutate(report.id)}
    >
      <ThumbsUp /> Still like this
    </Button>
  )

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
          <ShieldAlert className="size-4 text-accent" aria-hidden /> Trail conditions
        </h2>
        {current ? (
          <Badge tone={TONE[current.condition]} dot>
            {label(current.condition)} · {ageLabel(current.lastConfirmedAt)}
          </Badge>
        ) : lapsed ? (
          <Badge tone="warning" dot>
            Unconfirmed · {ageLabel(lapsed.lastConfirmedAt)}
          </Badge>
        ) : (
          <span className="text-[12px] text-faint">No current reports</span>
        )}
      </div>
      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
        What hikers found here lately — water, closures, rockfall or a clear path. A report stays current for {TRAIL_REPORT_VALID_DAYS} days
        after the last hiker confirms it; after that it is shown as unconfirmed. Reports are from members, not an official authority: use your
        own judgement before you go.
      </p>

      {current && (
        <div className="mt-3 rounded-tile border border-line bg-surface-2 px-3 py-2.5 text-[12.5px] leading-relaxed">
          <span className="font-semibold">{label(current.condition)}</span>
          {current.note ? ` — ${current.note}` : ''}
          <span className="mt-0.5 block text-[11.5px] text-faint">{provenance(current)}</span>
        </div>
      )}

      {/* A lapsed report is still useful, but it is history: the trail page says
          so and offers the one tap that puts it back on the record. */}
      {lapsed && (
        <div className="mt-3 rounded-tile border border-warning/30 bg-warning-soft px-3 py-2.5 text-[12.5px] leading-relaxed">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Unconfirmed — {label(lapsed.condition).toLowerCase()}</span>
            <span className="text-[11.5px] text-faint">last confirmed {ageLabel(lapsed.lastConfirmedAt)}</span>
            <span className="ml-auto">{stillLikeThis(lapsed)}</span>
          </div>
          {lapsed.note && <p className="mt-1">{lapsed.note}</p>}
          <span className="mt-1 block text-[11.5px] text-muted">
            Nobody has checked this trail in {TRAIL_REPORT_VALID_DAYS} days. If you have been there since, one tap keeps it useful — otherwise
            it is only history.
          </span>
        </div>
      )}

      {reports.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-t border-line">
          {reports.slice(0, 5).map((report) => {
            const expired = !report.resolvedAt && isTrailReportExpired(report)
            return (
              <li key={report.id} className="py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={report.resolvedAt ? 'neutral' : expired ? 'warning' : TONE[report.condition]}>
                    {expired ? `${label(report.condition)} · unconfirmed` : label(report.condition)}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-muted">
                    {provenance(report)}
                    {report.resolvedAt
                      ? ` · resolved ${ageLabel(report.resolvedAt)}`
                      : expired
                        ? ` · unconfirmed since ${ageLabel(trailReportExpiresAt(report))}`
                        : ''}
                  </span>
                  {!report.resolvedAt && stillLikeThis(report)}
                  {isAdmin && !report.resolvedAt && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={resolve.isPending && resolve.variables === report.id}
                      onClick={() => resolve.mutate(report.id)}
                    >
                      Resolve
                    </Button>
                  )}
                </div>
                {report.note && <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{report.note}</p>}
              </li>
            )
          })}
        </ul>
      )}

      <form
        className="mt-4 grid gap-2.5 border-t border-line pt-4 sm:grid-cols-[170px_1fr]"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canPost) return
          add.mutate({ condition, note: note.trim() })
        }}
      >
        <Field label="Condition">
          <Select value={condition} onChange={(event) => setCondition(event.target.value as TrailCondition)}>
            {TRAIL_CONDITIONS.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="What did you find?" hint={needsNote ? 'A hazard or closure needs a line about what is blocking the trail.' : 'Optional, but helpful.'}>
          <Textarea
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
            placeholder="e.g. Water crossing at the second wadi is knee-deep after yesterday's rain."
            className="min-h-[64px]"
          />
        </Field>
        <div className="flex items-center justify-end gap-2 sm:col-span-2">
          {add.error && <p className="mr-auto text-[12px] text-danger">{add.error.message}</p>}
          <Button type="submit" variant="primary" loading={add.isPending} disabled={!canPost}>
            Post report
          </Button>
        </div>
      </form>
    </Card>
  )
}
