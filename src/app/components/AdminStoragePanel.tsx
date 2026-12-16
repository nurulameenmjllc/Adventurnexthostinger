import { HardDrive, Image as ImageIcon } from 'lucide-react'

import { useStorageStats } from '../lib/api'
import { Skeleton } from './ui'

const fileSize = (bytes: number) => {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GB`
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-card border border-line bg-surface p-3.5 shadow-card">
      <p className="display text-[20px] font-semibold leading-none tabular-nums">{value}</p>
      <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-faint">{label}</p>
    </div>
  )
}

/**
 * Automatic image optimisation summary: totals across all stored images and
 * the largest images that are still unoptimised. The endpoint is admin-only.
 */
export function AdminStoragePanel() {
  const stats = useStorageStats(true)

  return (
    <section className="mt-7">
      <h2 className="text-[14px] font-semibold">Image storage and optimisation</h2>
      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
        Totals for every image the records point at. Images without an optimisation record are waiting for the
        automatic optimiser to process them on a Node host. Failed jobs are records where optimisation made no saving.
      </p>

      {stats.isLoading ? (
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
          {Array.from({ length: 7 }).map((_, index) => (
            <Skeleton key={index} className="h-[76px] rounded-card" />
          ))}
        </div>
      ) : stats.error ? (
        <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
          Could not load storage statistics. Reload to try again.
        </p>
      ) : stats.data ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
            <Metric label="Total images" value={String(stats.data.totalImages)} />
            <Metric label="Original size" value={fileSize(stats.data.totalOriginalBytes)} />
            <Metric label="Optimised size" value={fileSize(stats.data.totalOptimizedBytes)} />
            <Metric label="Total saved" value={fileSize(stats.data.totalSavedBytes)} />
            <Metric label="Savings" value={`${stats.data.savingsPercent}%`} />
            <Metric label="Awaiting optimisation" value={String(stats.data.awaitingOptimization)} />
            <Metric label="Failed jobs" value={String(stats.data.failedJobs)} />
          </div>

          <h3 className="mt-5 text-[11.5px] font-medium uppercase tracking-[0.06em] text-faint">
            Largest unoptimised images
          </h3>
          {stats.data.largeUnoptimizedImages.length === 0 ? (
            <p className="mt-2 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">
              No unoptimised images are recorded.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {stats.data.largeUnoptimizedImages.map((image) => (
                <li key={image.key} className="flex items-center gap-3 px-3.5 py-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-tile bg-surface-2 text-muted">
                    {image.kind === 'Avatar' ? (
                      <ImageIcon className="size-4" aria-hidden />
                    ) : (
                      <HardDrive className="size-4" aria-hidden />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium">{image.key}</span>
                    <span className="block text-[11.5px] text-muted">{image.kind}</span>
                  </span>
                  <span className="shrink-0 text-[12px] font-semibold tabular-nums">{fileSize(image.sizeBytes)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </section>
  )
}
