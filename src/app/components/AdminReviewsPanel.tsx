import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleAlert, Clock, RefreshCw, Star } from 'lucide-react'

import { syncGoogleReviewsNow, useReviewsDiagnostics } from '../lib/api'
import { relativeTime, formatDateTimeDMY } from '../lib/format'
import { Button, Skeleton } from './ui'

const when = (ms: number | null) => (ms ? `${relativeTime(ms)} · ${formatDateTimeDMY(ms)}` : 'Never')

function Status({ tone, children }: { tone: 'ok' | 'warn' | 'bad'; children: React.ReactNode }) {
  const styles =
    tone === 'ok'
      ? 'border-pine/25 bg-pine/10 text-pine'
      : tone === 'warn'
        ? 'border-warning/30 bg-warning-soft text-warning'
        : 'border-danger/30 bg-danger-soft text-danger'
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'warn' ? Clock : CircleAlert
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${styles}`}>
      <Icon className="size-3.5" aria-hidden />
      {children}
    </span>
  )
}

/**
 * Admin health for the Google reviews snapshot: is a key configured, when did it
 * last work, what did Google say when it did not, and what the page is serving
 * right now. Also the manual "Sync now" button.
 */
export function AdminReviewsPanel() {
  const client = useQueryClient()
  const { data, isPending, isError, error } = useReviewsDiagnostics()

  const sync = useMutation({
    mutationFn: syncGoogleReviewsNow,
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['reviews-diagnostics'] }),
        client.invalidateQueries({ queryKey: ['reviews'] }),
      ]),
  })

  if (isPending) return <Skeleton className="mt-7 h-40 w-full" />

  if (isError || !data) {
    return (
      <section className="mt-7 rounded-card border border-line bg-surface p-4 sm:p-5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Google reviews</h2>
        <p className="mt-2 text-[12.5px] text-muted">
          Diagnostics could not load{error instanceof Error ? `: ${error.message}` : '.'}
        </p>
      </section>
    )
  }

  const tone = !data.configured ? 'warn' : data.lastError ? 'bad' : data.stale ? 'warn' : 'ok'
  const label = !data.configured
    ? 'Key not set'
    : data.lastError
      ? 'Last sync failed'
      : data.stale
        ? 'Snapshot is stale'
        : data.cache.live
          ? 'Live and syncing daily'
          : 'Ready for the first sync'

  const rows: { label: string; value: React.ReactNode }[] = [
    { label: 'API key', value: data.configured ? 'Configured' : 'Missing' },
    { label: 'Place ID', value: <code className="text-[11.5px]">{data.placeId}</code> },
    { label: 'Source', value: data.usingDefaultPlaceId ? 'Default listing (set GOOGLE_PLACE_ID to change)' : 'GOOGLE_PLACE_ID' },
    { label: 'Cached reviews', value: `${data.cache.reviews} of ${data.cache.total} · ${data.cache.rating.toFixed(1)}★` },
    { label: 'Snapshot taken', value: data.cache.fetchedAt ? `${when(data.cache.fetchedAt)}${data.cache.ageHours !== null ? ` (${data.cache.ageHours}h old)` : ''}` : 'No snapshot yet' },
    { label: 'Last attempt', value: when(data.lastAttemptAt) },
    { label: 'Last success', value: when(data.lastSuccessAt) },
    { label: 'Next attempt', value: data.nextSyncDueAt ? when(data.nextSyncDueAt) : '—' },
    { label: 'Cadence', value: `Every ${data.syncIntervalHours}h; ${data.retryFloorMinutes}min retry after a failure` },
    { label: 'Attempts / failures', value: `${data.attempts} attempts · ${data.consecutiveFailures} failing in a row` },
    {
      label: 'Last response',
      value:
        data.lastHttpStatus === null && !data.lastApiStatus
          ? '—'
          : `${data.lastHttpStatus ?? 'no HTTP'} · ${data.lastApiStatus ?? 'no API status'}${data.lastDurationMs ? ` · ${data.lastDurationMs}ms` : ''}`,
    },
  ]

  return (
    <section className="mt-7 rounded-card border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Star className="size-4 text-[#d99a2b]" aria-hidden />
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Google reviews</h2>
          <Status tone={tone}>{label}</Status>
        </div>
        <Button variant="secondary" onClick={() => sync.mutate()} loading={sync.isPending} disabled={!data.configured}>
          <RefreshCw className="size-3.5" /> Sync now
        </Button>
      </div>

      {!data.configured && (
        <div className="mt-3 rounded-tile border border-warning/30 bg-warning-soft/60 p-3 text-[12.5px] leading-relaxed text-fg/85">
          <p className="font-semibold">Live reviews need a Google Places API key.</p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-4">
            <li>In Google Cloud, enable <strong>Places API</strong> and create an API key, restricted to that API.</li>
            <li>Add it under <strong>Sites → Secrets</strong> as <code className="text-[11.5px]">GOOGLE_PLACES_API_KEY</code>.</li>
            <li>
              Optional: pin the listing with <code className="text-[11.5px]">GOOGLE_PLACE_ID</code>; the panel above shows
              the default it uses.
            </li>
            <li>Deploy again so the key reaches the Worker, then press <strong>Sync now</strong>.</li>
          </ol>
          <p className="mt-1.5 text-faint">
            Until then the page shows the group’s written testimonials. A failed sync never removes the last good
            snapshot.
          </p>
        </div>
      )}

      {data.lastError && (
        <p className="mt-3 rounded-tile border border-danger/30 bg-danger-soft/60 px-3 py-2 text-[12.5px] text-fg/85">
          <span className="font-semibold">Google said:</span> {data.lastError}
        </p>
      )}
      {sync.isError && (
        <p className="mt-3 rounded-tile border border-danger/30 bg-danger-soft/60 px-3 py-2 text-[12.5px] text-fg/85">
          {sync.error instanceof Error ? sync.error.message : 'The sync request failed.'}
        </p>
      )}

      <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-[12.5px] sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
            <dt className="text-faint">{row.label}</dt>
            <dd className="min-w-0 text-right font-medium">{row.value}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-2.5 text-[11.5px] leading-relaxed text-faint">{data.note}</p>
    </section>
  )
}
