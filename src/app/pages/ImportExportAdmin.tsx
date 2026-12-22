import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, FileSpreadsheet, History, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router'

import { Button, Card, PageHeader, Skeleton } from '../components/ui'
import { formatDateTimeDMY } from '../lib/format'
import { importHikesFromCsv, useHikeTransferHistory, useMe } from '../lib/api'

const when = (ms: number) => formatDateTimeDMY(ms, 'Asia/Dubai')

/** The counts a previous import or export wrote into its audit row. */
function counts(details: string | null): string {
  if (!details) return ''
  try {
    const value = JSON.parse(details) as Record<string, number>
    const parts: string[] = []
    if (value.imported !== undefined) parts.push(`${value.imported} imported`)
    const skipped = (value.duplicates ?? 0) + (value.invalid ?? 0)
    if (skipped > 0) parts.push(`${skipped} skipped`)
    if (value.trailsCreated > 0) parts.push(`${value.trailsCreated} trails added`)
    if (value.hikes !== undefined) parts.push(`${value.hikes} hikes`)
    return parts.join(' · ')
  } catch {
    return ''
  }
}

/**
 * Bulk hike import and export. Master admin only, on the page and on every
 * request: the worker refuses the same routes for anyone else.
 */
export function ImportExportAdmin({ embedded = false }: { embedded?: boolean } = {}) {
  const { data: me } = useMe()
  const master = Boolean(me?.user.isMasterAdmin)
  const client = useQueryClient()
  const history = useHikeTransferHistory(master)
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)

  const upload = useMutation({
    mutationFn: importHikesFromCsv,
    onSuccess: async () => {
      setFile(null)
      if (input.current) input.current.value = ''
      await Promise.all([
        client.invalidateQueries({ queryKey: ['admin', 'hike-transfer-history'] }),
        client.invalidateQueries({ queryKey: ['trips'] }),
        client.invalidateQueries({ queryKey: ['trails'] }),
      ])
    },
  })

  if (!me) return null

  if (!master) {
    return (
      <div className="mx-auto max-w-[640px] px-5 py-10 sm:px-8">
        <PageHeader title="Hikes import and export" subtitle="Only the master admin can open this page." />
        <Link to="/" className="mt-4 inline-flex text-[13px] font-semibold text-accent">
          Back to home
        </Link>
      </div>
    )
  }

  const result = upload.data

  return (
    <div className={embedded ? '' : 'mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8'}>
      {!embedded && (
        <PageHeader
          title="Hikes import and export"
          subtitle="Add many hikes from a spreadsheet, and download the whole schedule as a CSV file. Master admin only."
        />
      )}

      <Card className={embedded ? 'p-4' : 'mt-5 p-4'}>
        <div className="flex items-center gap-2">
          <Upload className="size-4 text-accent" aria-hidden />
          <h2 className="text-[14px] font-semibold">Import hikes</h2>
        </div>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          The file needs a header row with <code>title</code>, <code>trail</code> and <code>meet_at</code>. Optional columns are{' '}
          <code>region</code>, <code>category</code>, <code>meeting_point</code>, <code>pace</code>, <code>capacity</code>,{' '}
          <code>details</code> and <code>status</code>. Times read as UAE time unless they carry an offset, e.g.{' '}
          <code>2026-12-19 06:30</code> or <code>2026-12-19T06:30:00+04:00</code>. A trail the library does not hold yet is
          created. At most 500 hikes fit in one file.
        </p>

        <a
          href="/api/admin/hikes/import-template"
          className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent hover:underline"
          download
        >
          <Download className="size-3.5" aria-hidden /> Download the CSV template
        </a>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(event) => {
              upload.reset()
              setFile(event.target.files?.[0] ?? null)
            }}
          />
          <Button variant="secondary" onClick={() => input.current?.click()} disabled={upload.isPending}>
            <FileSpreadsheet /> {file ? 'Choose another file' : 'Choose CSV file'}
          </Button>
          {file && <span className="min-w-0 truncate text-[12.5px] text-muted">{file.name}</span>}
          <Button variant="primary" loading={upload.isPending} disabled={!file} onClick={() => file && upload.mutate(file)}>
            Import hikes
          </Button>
        </div>

        {upload.error && (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            {upload.error instanceof Error ? upload.error.message : 'The import did not run.'}
          </p>
        )}

        {result && (
          <div className="mt-3 rounded-card border border-accent/30 bg-accent-soft p-3 text-[12.5px] text-accent">
            <p>
              Imported {result.imported} of {result.rows} hikes.
              {result.skipped > 0 && ` Skipped ${result.skipped} (${result.duplicates} already on the schedule, ${result.invalid} with a problem).`}
              {result.trailsCreated > 0 && ` Added ${result.trailsCreated} trails to the library.`}
            </p>
            {result.errors.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11.5px]">
                {result.errors.map((error, at) => (
                  <li key={at}>{error}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>

      <Card className="mt-4 p-4">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="size-4 text-accent" aria-hidden />
          <h2 className="text-[14px] font-semibold">Export hikes</h2>
        </div>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          Every hike on the schedule, with its trail and status, in the same columns the import reads. Keep the file as a copy
          of the schedule.
        </p>
        <a
          href="/api/admin/hikes/export"
          className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent hover:underline"
          download
        >
          <Download className="size-3.5" aria-hidden /> Download hikes CSV
        </a>
      </Card>

      <Card className="mt-4 p-4">
        <div className="flex items-center gap-2">
          <History className="size-4 text-accent" aria-hidden />
          <h2 className="text-[14px] font-semibold">Import and export history</h2>
        </div>

        {history.isLoading ? (
          <Skeleton className="mt-3 h-[64px] rounded-card" />
        ) : history.error ? (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            Could not load the history.
          </p>
        ) : (history.data?.items.length ?? 0) === 0 ? (
          <p className="mt-3 text-[12.5px] text-muted">No import or export yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line">
            {(history.data?.items ?? []).map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-2 p-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-medium">
                    {entry.action === 'hike.import' ? 'Imported hikes' : 'Exported hikes'}
                    {entry.targetLabel ? ` · ${entry.targetLabel}` : ''}
                  </span>
                  <span className="block text-[11.5px] text-muted">
                    {when(entry.createdAt)} · {entry.actorEmail}
                    {counts(entry.details) ? ` · ${counts(entry.details)}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
