import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { deleteLogAdmin, relinkLog, useHikers, useMemberLogs, useTrails } from '../lib/api'
import { Button, ConfirmDialog, Skeleton } from './ui'

export interface RepairSelection {
  sub: string
  name: string
}

/**
 * Hike history repair: find a hiker, pick one of their logs, then relink it to a
 * library trail or remove a stray entry. Master-only routes; the dashboard only
 * renders this for the master admin.
 *
 * The selected hiker lives in the dashboard so a row in the drift list can open
 * these controls on that member instead of the master searching their name again.
 */
export function AdminLogRepairPanel({
  selected,
  onSelect,
}: {
  selected: RepairSelection | null
  onSelect: (hiker: RepairSelection | null) => void
}) {
  const queryClient = useQueryClient()
  const [repairHikerQuery, setRepairHikerQuery] = useState(selected?.name ?? '')
  const repairSub = selected?.sub ?? null

  // A drift row selects someone this search box has never heard of, so show
  // their name here too — the hiker list then highlights the same row.
  useEffect(() => {
    if (selected) setRepairHikerQuery(selected.name)
  }, [selected])
  const [repairTrailQuery, setRepairTrailQuery] = useState('')
  const [repairTrailId, setRepairTrailId] = useState<string | null>(null)
  const [repairPending, setRepairPending] = useState<{ kind: 'relink' | 'delete'; logId: string } | null>(null)
  const repairHikers = useHikers(repairHikerQuery)
  const repairLogs = useMemberLogs(repairSub ?? '', Boolean(repairSub))
  const repairTrails = useTrails({ sort: 'name' })
  // Both actions change the same two views: this hiker's hike history and the
  // reconciliation counts that depend on every log pointing at a trail.
  const afterRepair = async () => {
    setRepairPending(null)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['memberLogs', repairSub] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'reconciliation'] }),
    ])
  }
  const repairRelink = useMutation({
    mutationFn: ({ logId, trailId }: { logId: string; trailId: string }) => relinkLog(logId, { trailId }),
    onSuccess: afterRepair,
  })
  const repairDelete = useMutation({
    mutationFn: (logId: string) => deleteLogAdmin(logId),
    onSuccess: afterRepair,
  })

  return (
    <section id="hike-history-repair" className="mt-7 scroll-mt-4">
      <h2 className="text-[14px] font-semibold">Hike history repair</h2>
      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
        Relink a hand-logged hike to its library trail, or remove a stray entry such as a test row. Community totals and trail ascents
        agree only when every log points at a trail.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          value={repairTrailQuery}
          onChange={(event) => setRepairTrailQuery(event.target.value)}
          placeholder="Filter trails"
          className="h-8 w-32 rounded-control border border-line-strong bg-surface px-2 text-[12px]"
        />
        <select
          value={repairTrailId ?? ''}
          onChange={(event) => setRepairTrailId(event.target.value || null)}
          className="h-8 min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-2 text-[12px]"
        >
          <option value="">Trail to relink to…</option>
          {(repairTrails.data?.items ?? [])
            .filter((trail) => trail.name.toLowerCase().includes(repairTrailQuery.trim().toLowerCase()))
            .slice(0, 40)
            .map((trail) => (
              <option key={trail.id} value={trail.id}>
                {trail.name}
              </option>
            ))}
        </select>
      </div>
      <p className="mt-1 text-[11.5px] text-muted">
        Pick the library trail, then Relink the log that belongs to it.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div>
          <label className="block text-[11.5px] font-medium uppercase tracking-[0.06em] text-faint">Hiker</label>
          <input
            value={repairHikerQuery}
            onChange={(event) => {
              setRepairHikerQuery(event.target.value)
              onSelect(null)
            }}
            placeholder="Search by name"
            className="mt-1 h-9 w-full rounded-control border border-line-strong bg-surface px-3 text-[13.5px]"
          />
          <ul className="mt-2 max-h-48 divide-y divide-line overflow-y-auto rounded-card border border-line bg-surface">
            {(repairHikers.data?.items ?? [])
              .filter((hiker) => hiker.name.toLowerCase().includes(repairHikerQuery.trim().toLowerCase()))
              .slice(0, 8)
              .map((hiker) => (
                <li key={hiker.sub}>
                  <button
                    type="button"
                    onClick={() => onSelect({ sub: hiker.sub, name: hiker.name })}
                    className={
                      'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12.5px] transition-colors ' +
                      (repairSub === hiker.sub ? 'bg-accent-soft text-accent' : 'hover:bg-raised/40')
                    }
                  >
                    <span className="truncate font-medium">{hiker.name}</span>
                    <span className="text-[11px] text-muted">{hiker.sub.slice(0, 8)}</span>
                  </button>
                </li>
              ))}
          </ul>
        </div>

        <div>
          <label className="block text-[11.5px] font-medium uppercase tracking-[0.06em] text-faint">Their hike history</label>
          {!repairSub ? (
            <p className="mt-2 text-[12.5px] text-muted">Pick a hiker to see their logs.</p>
          ) : repairLogs.isLoading ? (
            <Skeleton className="mt-2 h-24 rounded-card" />
          ) : (repairLogs.data?.items.length ?? 0) === 0 ? (
            <p className="mt-2 text-[12.5px] text-muted">No logs for this hiker.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {(repairLogs.data?.items ?? []).map((log) => (
                <li key={log.id} className="p-3">
                  <p className="text-[12.5px] font-medium">{log.trailName}</p>
                  <p className="text-[11.5px] text-muted">
                    {log.hikedOn} · {log.distanceKm} km · {log.trailId ? `trail ${log.trailId.slice(0, 8)}` : 'no trail link'}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!repairTrailId}
                      loading={repairRelink.isPending && repairPending?.logId === log.id}
                      onClick={() => setRepairPending({ kind: 'relink', logId: log.id })}
                    >
                      Relink
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={repairDelete.isPending && repairPending?.logId === log.id}
                      onClick={() => setRepairPending({ kind: 'delete', logId: log.id })}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {repairRelink.error && (
        <p className="mt-2 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
          {repairRelink.error instanceof Error ? repairRelink.error.message : 'The relink did not finish.'}
        </p>
      )}
      {repairDelete.error && (
        <p className="mt-2 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
          {repairDelete.error instanceof Error ? repairDelete.error.message : 'The delete did not finish.'}
        </p>
      )}

      <ConfirmDialog
        open={Boolean(repairPending)}
        onClose={() => setRepairPending(null)}
        onConfirm={() => {
          if (!repairPending) return
          if (repairPending.kind === 'relink' && repairTrailId) repairRelink.mutate({ logId: repairPending.logId, trailId: repairTrailId })
          if (repairPending.kind === 'delete') repairDelete.mutate(repairPending.logId)
        }}
        title={repairPending?.kind === 'relink' ? 'Relink this log?' : 'Delete this log?'}
        description={
          repairPending?.kind === 'relink'
            ? 'The log and its trip will point at the chosen library trail, so community totals and trail ascents agree.'
            : 'This removes the entry from the member\u2019s hike history. It cannot be undone.'
        }
        confirmLabel={repairPending?.kind === 'relink' ? 'Relink' : 'Delete'}
        loading={repairRelink.isPending || repairDelete.isPending}
      />
    </section>
  )
}
