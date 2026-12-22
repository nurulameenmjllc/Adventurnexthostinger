import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { ApiError, createBackup, dryRunBackup, restoreBackup, useBackups } from '../lib/api'
import { backupAgeLabel, isBackupStale } from '../lib/backup-age'
import { Button, ConfirmDialog, Skeleton } from './ui'

const fileSize = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/** Whether the bucket can serve every image the records point at. */
const imageLine = (images: { present: number; referenced: number; missing: number }) =>
  `images ${images.present} of ${images.referenced} in place${images.missing > 0 ? ` · ${images.missing} missing` : ''}`

/** What the backup's own copy of the image bytes can put back on a restore. */
const copyLine = (images: { recoverable: number; pending?: number }) =>
  `${images.recoverable > 0 ? ` · ${images.recoverable} recoverable from the backup` : ''}${images.pending ? ` · ${images.pending} not copied yet` : ''}`

const savedAt = (ms: number) =>
  new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })

/**
 * Records backup: export, list, download, dry run and restore. Extracted from the
 * admin dashboard so its five mutations and confirm dialogs stay together.
 */
export function AdminBackupPanel({ master }: { master: boolean }) {
  if (!master) return null
  const queryClient = useQueryClient()
  const backups = useBackups(master)
  const [restoring, setRestoring] = useState<string | null>(null)
  // Only set after the restore refuses because some images have no bytes at all.
  const [allowBrokenImages, setAllowBrokenImages] = useState(false)
  const exportBackup = useMutation({
    mutationFn: createBackup,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'backups'] }),
  })
  const restore = useMutation({
    mutationFn: (name: string) => restoreBackup(name, { allowBrokenImages }),
    onSuccess: async () => {
      setRestoring(null)
      setAllowBrokenImages(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'backups'] }),
        queryClient.invalidateQueries({ queryKey: ['trips'] }),
        queryClient.invalidateQueries({ queryKey: ['hikers'] }),
      ])
    },
  })
  const dryRun = useMutation({ mutationFn: dryRunBackup })
  const imagesRefused = restore.error instanceof ApiError && restore.error.code === 'images_missing'
  // Backups are manual, so the age is the only sign that nothing recent exists
  // outside the platform. Newest item wins: the list may include restored copies.
  const newestBackup = Math.max(0, ...(backups.data?.items ?? []).map((item) => item.uploaded))
  const backupIsStale = newestBackup > 0 && isBackupStale(newestBackup)
  // The source ('cron'/'manual') is stored alongside the timestamp; fall back to
  // 'manual' when the record cannot be read, which is the same behaviour as the
  // health endpoint.
  const sourceLabel = backups.data?.items?.[0]?.source ?? 'manual'

  return (
    <section className="mt-7">
      <h2 className="text-[14px] font-semibold">Records backup</h2>
      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
        Everything the community has — trails, hikes, RSVPs, hike history, hikers and site settings — exported as one JSON file in this site&rsquo;s
        file storage, with a copy of every photo, avatar and brand image beside it so a restore can put the files back. Run it before risky changes, and
        keep a copy so the records also live outside the platform.
      </p>

      {newestBackup > 0 && (
        <p
          className={
            'mt-2 inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-[11.5px] font-medium ' +
            (backupIsStale ? 'bg-warning-soft text-warning' : 'bg-accent-soft text-accent')
          }
        >
          Last export {backupAgeLabel(newestBackup)} · {sourceLabel}
          {backupIsStale ? ' · nothing recent outside the platform' : ''}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" loading={exportBackup.isPending} onClick={() => exportBackup.mutate()}>
          Export everything now
        </Button>
        {exportBackup.data && (
          <span className="text-[12px] text-muted">
            Saved {exportBackup.data.name} · {fileSize(exportBackup.data.bytes)} · images {exportBackup.data.images.present} of{' '}
            {exportBackup.data.images.referenced} in place
            {copyLine(exportBackup.data.images)}
          </span>
        )}
      </div>

      {exportBackup.error && (
        <p className="mt-2 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
          {exportBackup.error instanceof Error ? exportBackup.error.message : 'The backup did not run.'}
        </p>
      )}
      {restore.error && !imagesRefused && (
        <p className="mt-2 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
          {restore.error instanceof Error ? restore.error.message : 'The restore did not finish.'}
        </p>
      )}
      {imagesRefused && (
        <div className="mt-2 rounded-card border border-warning/30 bg-warning-soft p-3 text-[12.5px] text-warning">
          <p>{restore.error instanceof Error ? restore.error.message : 'Some images are missing.'}</p>
          <p className="mt-1 text-[11.5px]">
            Nothing was changed: the records are still the live ones, so you can put the image copies in place and restore again.
          </p>
          <Button
            className="mt-2"
            size="sm"
            variant="secondary"
            loading={restore.isPending}
            onClick={() => {
              setAllowBrokenImages(true)
              if (restoring) restore.mutate(restoring)
            }}
          >
            Restore the records without the missing images
          </Button>
        </div>
      )}
      {restore.data && (
        <div className="mt-2 rounded-card border border-accent/30 bg-accent-soft p-3 text-[12.5px] text-accent">
          <p>Records restored. A snapshot of the state before the restore was kept as {restore.data.safetyCopy}.</p>
          <p className="mt-1 text-[11.5px]">
            Counts match: {restore.data.verification.countsMatch ? 'yes' : 'no'} · {imageLine(restore.data.verification.images)}
            {restore.data.verification.images.restored > 0 && ` · ${restore.data.verification.images.restored} put back from the backup`} · unlinked
            logs {restore.data.verification.reconciliation.unlinked}
          </p>
        </div>
      )}

      {dryRun.data && (
        <div className="mt-2 rounded-card border border-line bg-surface p-3 text-[12.5px]">
          <p className="font-medium">Dry run for {dryRun.data.preview.name}</p>
          <p className="mt-1 text-muted">
            {imageLine(dryRun.data.preview.images)}
            {copyLine(dryRun.data.preview.images)} · unlinked logs {dryRun.data.preview.reconciliation.unlinked}
          </p>
          {dryRun.data.preview.images.missingKeys.length > 0 && (
            <p className="mt-1 text-[11.5px] text-warning">Missing: {dryRun.data.preview.images.missingKeys.join(', ')}</p>
          )}
        </div>
      )}
      {dryRun.error && (
        <p className="mt-2 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
          {dryRun.error instanceof Error ? dryRun.error.message : 'The dry run did not finish.'}
        </p>
      )}

      {backups.isLoading ? (
        <Skeleton className="mt-3 h-[76px] rounded-card" />
      ) : backups.error ? (
        <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
          Could not list backups.
        </p>
      ) : (backups.data?.items.length ?? 0) === 0 ? (
        <p className="mt-3 rounded-card border border-warning/30 bg-warning-soft p-4 text-[12.5px] text-warning">
          No backup yet. The community&rsquo;s records exist in one place only until you export one.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {(backups.data?.items ?? []).slice(0, 6).map((item) => (
            <li key={item.name} className="flex flex-wrap items-center gap-2 p-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium">{item.name}</span>
                <span className="block text-[11.5px] text-muted">
                  {savedAt(item.uploaded)} · {fileSize(item.size)}
                </span>
              </span>
              <a
                href={`/api/admin/backups/${encodeURIComponent(item.name)}`}
                className="text-[12px] font-semibold text-accent hover:underline"
                download={item.name}
              >
                Download
              </a>
              <Button size="sm" variant="ghost" onClick={() => dryRun.mutate(item.name)}>
                Dry run
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setAllowBrokenImages(false)
                  restore.reset()
                  setRestoring(item.name)
                }}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(restoring)}
        onClose={() => setRestoring(null)}
        onConfirm={() => restoring && restore.mutate(restoring)}
        title="Replace the live records?"
        description={`Restoring ${restoring ?? ''} deletes the current trails, hikes, RSVPs, hike history and settings, then writes the backup back. A snapshot of the current state is saved first, so this can be undone.`}
        confirmLabel="Restore records"
        loading={restore.isPending}
      />
    </section>
  )
}
