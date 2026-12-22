import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck, Sparkles, Trash2, UserPlus, UserMinus, Users } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { HikerWithStats } from '../../shared/types'
import {
  cleanOrphans,
  demoteAdmin,
  mergeHikerProfile,
  promoteAdmin,
  removeDemoProfiles,
  useAdminEmails,
  useDemoProfiles,
  useOrphans,
  useSigninFunnel,
  type SigninFunnelSplit,
} from '../lib/api'
import { Button, ConfirmDialog, Field, Input, Select, Skeleton } from './ui'

type NoticeState = { tone: 'ok' | 'error'; text: string } | null

const pctLabel = (rate: number | null) => (rate === null ? '—' : `${rate}%`)

function Notice({ notice }: { notice: NoticeState }) {
  if (!notice) return null
  return (
    <p
      className={
        'mt-2 rounded-card border p-3 text-[12.5px] ' +
        (notice.tone === 'ok'
          ? 'border-accent/30 bg-accent-soft text-accent'
          : 'border-danger/30 bg-danger-soft text-danger')
      }
    >
      {notice.text}
    </p>
  )
}

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback

/**
 * Master-admin controls that had a backend route but no screen: admin account
 * management (promote/demote), orphan-record cleanup, duplicate-profile merge,
 * starter demo-profile removal and the sign-in funnel. Every write is
 * masterGuard-checked on the server; the dashboard only renders this panel
 * for a master, and the queries stay off until then.
 */
export type AdminMasterPart = 'admins' | 'merge' | 'demo' | 'orphans' | 'funnel'

export function AdminMasterPanel({
  master,
  ownEmail,
  hikerList,
  parts,
}: {
  master: boolean
  ownEmail: string
  hikerList: HikerWithStats[]
  parts?: AdminMasterPart[]
}) {
  const show = (part: AdminMasterPart) => !parts || parts.includes(part)
  const queryClient = useQueryClient()
  const admins = useAdminEmails(master)
  const orphans = useOrphans(master)
  const demoProfiles = useDemoProfiles(master)
  const funnel = useSigninFunnel(master)

  const [promoteEmail, setPromoteEmail] = useState('')
  const [adminNotice, setAdminNotice] = useState<NoticeState>(null)
  const promote = useMutation({
    mutationFn: (email: string) => promoteAdmin(email),
    onSuccess: async (data) => {
      setPromoteEmail('')
      setAdminNotice({ tone: 'ok', text: `${data.promoted} is now an admin.` })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'admin-emails'] })
    },
    onError: (error) =>
      setAdminNotice({ tone: 'error', text: errorText(error, 'Could not promote that email.') }),
  })

  const [demoting, setDemoting] = useState<string | null>(null)
  const demote = useMutation({
    mutationFn: (email: string) => demoteAdmin(email),
    onSuccess: async (data) => {
      setDemoting(null)
      setAdminNotice({ tone: 'ok', text: `${data.demoted} is no longer an admin.` })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'admin-emails'] })
    },
    onError: (error) => {
      setDemoting(null)
      setAdminNotice({ tone: 'error', text: errorText(error, 'Could not remove that admin.') })
    },
  })

  const [cleanConfirm, setCleanConfirm] = useState(false)
  const [cleanNotice, setCleanNotice] = useState<NoticeState>(null)
  const clean = useMutation({
    mutationFn: cleanOrphans,
    onSuccess: async (data) => {
      setCleanConfirm(false)
      const rows = data.cleaned.reduce((sum, c) => sum + c.rows, 0)
      setCleanNotice({
        tone: 'ok',
        text: `Cleaned ${rows} row${rows === 1 ? '' : 's'} and ${data.filesDeleted} file${data.filesDeleted === 1 ? '' : 's'}. History rows stay.`,
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'orphans'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'reconciliation'] }),
        queryClient.invalidateQueries({ queryKey: ['hikers'] }),
      ])
    },
    onError: (error) => {
      setCleanConfirm(false)
      setCleanNotice({
        tone: 'error',
        text: errorText(error, 'The cleanup did not finish.'),
      })
    },
  })

  const [mergeSource, setMergeSource] = useState('')
  const [mergeTarget, setMergeTarget] = useState('')
  const [mergeNotice, setMergeNotice] = useState<NoticeState>(null)
  const [confirmMerge, setConfirmMerge] = useState(false)
  const merge = useMutation({
    mutationFn: () => mergeHikerProfile(mergeSource, mergeTarget),
    onSuccess: async (data) => {
      setConfirmMerge(false)
      setMergeNotice({
        tone: 'ok',
        text: `Merged into ${data.target.name}: ${data.moved.logsKept} hike history rows kept, ${data.moved.rsvps} RSVPs, ${data.moved.trips} hikes, ${data.moved.photos} photos moved.`,
      })
      setMergeSource('')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['hikers'] }),
        queryClient.invalidateQueries({ queryKey: ['me'] }),
      ])
    },
    onError: (error) => {
      setConfirmMerge(false)
      setMergeNotice({ tone: 'error', text: errorText(error, 'The merge did not finish.') })
    },
  })

  const [demoNotice, setDemoNotice] = useState<NoticeState>(null)
  const [confirmDemo, setConfirmDemo] = useState(false)
  const removeDemo = useMutation({
    mutationFn: removeDemoProfiles,
    onSuccess: async (data) => {
      setConfirmDemo(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'demo-profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['hikers'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'reconciliation'] }),
      ])
      setDemoNotice({
        tone: 'ok',
        text: `Removed ${data.removed} demo profile${data.removed === 1 ? '' : 's'} and ${data.logsRemoved} hike history rows${data.skipped.length ? `; skipped ${data.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}` : ''}.`,
      })
    },
    onError: (error) => {
      setConfirmDemo(false)
      setDemoNotice({ tone: 'error', text: errorText(error, 'Demo profiles could not be removed.') })
    },
  })

  if (!master) return null

  const own = ownEmail.trim().toLowerCase()
  const adminList = admins.data?.adminEmails ?? []
  const orphanTables = orphans.data?.tables ?? []
  const cleanableOrphans = orphanTables.filter((t) => t.clean).reduce((sum, t) => sum + t.total, 0)
  const demoList = demoProfiles.data?.profiles ?? []
  const demoKept = demoList.filter((p) => p.trails > 0)
  const nameFor = (sub: string) => hikerList.find((h) => h.sub === sub)?.name ?? sub
  const funnelTotals: { label: string; value: SigninFunnelSplit; rate: number | null }[] = funnel.data
    ? [
        { label: 'Starts', value: funnel.data.totals.starts, rate: null },
        { label: 'Completions', value: funnel.data.totals.completions, rate: funnel.data.totals.completionRate },
        { label: 'Abandonments', value: funnel.data.totals.abandonments, rate: funnel.data.totals.abandonmentRate },
      ]
    : []

  function submitPromote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    promote.mutate(promoteEmail.trim().toLowerCase())
  }

  return (
    <>
      {/* Admin accounts --------------------------------------------------- */}
      {show('admins') && (
      <section className="mt-7 first:mt-0">
        <h2 className="flex items-center gap-2 text-[14px] font-semibold">
          <ShieldCheck className="size-4" aria-hidden /> Admin accounts
        </h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          Promotions are saved in the site settings, so they survive a redeploy. An address set in the deployment
          variable can only be removed there — the site will tell you if you try.
        </p>

        <form onSubmit={submitPromote} className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <Field label="Email to make an admin">
              <Input
                type="email"
                required
                value={promoteEmail}
                placeholder="person@example.com"
                onChange={(e) => setPromoteEmail(e.target.value)}
              />
            </Field>
          </div>
          <Button type="submit" variant="primary" loading={promote.isPending}>
            <UserPlus /> Make admin
          </Button>
        </form>
        <Notice notice={adminNotice} />

        {admins.isLoading ? (
          <Skeleton className="mt-3 h-[72px] rounded-card" />
        ) : admins.error ? (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            Could not load the admin list.
          </p>
        ) : adminList.length === 0 ? (
          <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">
            No admin addresses are stored yet. The deployment list still applies; promoting here adds one that survives redeploys.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {adminList.map((email) => (
              <li key={email} className="flex items-center gap-3 p-3">
                <span className="min-w-0 flex-1">
                  <span className="block break-all text-[13px] font-medium">{email}</span>
                  {email === own && <span className="block text-[11.5px] text-muted">You (master admin)</span>}
                </span>
                <Button size="sm" variant="secondary" disabled={email === own} onClick={() => setDemoting(email)}>
                  <UserMinus /> Remove admin
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      {/* Duplicate profiles ----------------------------------------------- */}
      {show('merge') && (
      <section className="mt-7 first:mt-0">
        <h2 className="flex items-center gap-2 text-[14px] font-semibold">
          <Users className="size-4" aria-hidden /> Merge duplicate profiles
        </h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          When the same person has two profiles, move everything from the spare onto the real one. The profile that
          holds the master sign-in must be the one you keep. Hike history rows the keeper already has are skipped so no
          hike is counted twice.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="Profile to remove (merge from)">
            <Select value={mergeSource} onChange={(e) => setMergeSource(e.target.value)}>
              <option value="">Choose a hiker…</option>
              {hikerList.map((h) => (
                <option key={h.sub} value={h.sub}>
                  {h.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Profile to keep (merge into)">
            <Select value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
              <option value="">Choose a hiker…</option>
              {hikerList.map((h) => (
                <option key={h.sub} value={h.sub}>
                  {h.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button
            variant="secondary"
            disabled={!mergeSource || !mergeTarget || mergeSource === mergeTarget}
            onClick={() => setConfirmMerge(true)}
          >
            Merge profiles
          </Button>
        </div>
        <Notice notice={mergeNotice} />
      </section>
      )}

      {/* Demo profiles ----------------------------------------------------- */}
      {show('demo') && (
      <section className="mt-7 first:mt-0">
        <h2 className="flex items-center gap-2 text-[14px] font-semibold">
          <Sparkles className="size-4" aria-hidden /> Starter demo profiles
        </h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          The sample members the site ships with. Removing them deletes their hike history rows, RSVPs and photo credits;
          anyone who created a trail is left alone, and their hikes pass to the group profile.
        </p>
        {demoProfiles.isLoading ? (
          <Skeleton className="mt-3 h-[64px] rounded-card" />
        ) : demoList.length === 0 ? (
          <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">
            No demo profiles remain.
          </p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {demoList.map((p) => (
                <li key={p.sub} className="p-3">
                  <span className="block truncate text-[13px] font-medium">{p.name}</span>
                  <span className="block text-[11.5px] text-muted">
                    {p.logs} logs · {p.rsvps} RSVPs · {p.photos} photos · {p.trips} hikes · {p.trails} trails
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button variant="danger" disabled={demoKept.length === demoList.length} onClick={() => setConfirmDemo(true)}>
                <Trash2 /> Remove demo profiles
              </Button>
              {demoKept.length > 0 && (
                <span className="text-[12px] text-muted">
                  Kept because they own trails: {demoKept.map((p) => p.name).join(', ')}.
                </span>
              )}
            </div>
          </>
        )}
        <Notice notice={demoNotice} />
      </section>
      )}

      {/* Orphan records ---------------------------------------------------- */}
      {show('orphans') && (
      <section className="mt-7 first:mt-0">
        <h2 className="flex items-center gap-2 text-[14px] font-semibold">
          <Trash2 className="size-4" aria-hidden /> Leftover records
        </h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          Rows left behind by deleted profiles. They never show on the site, but they still count in statistics, so
          they are cleared here. Records the site keeps as history are listed but never cleaned.
        </p>
        {orphans.isLoading ? (
          <Skeleton className="mt-3 h-[64px] rounded-card" />
        ) : orphans.error ? (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            Could not load the leftover-records report.
          </p>
        ) : (orphans.data?.orphaned ?? 0) === 0 ? (
          <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">
            Nothing is left over. Every row points at a real profile.
          </p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              {orphanTables.map((t) => (
                <li key={`${t.table}:${t.column}`} className="p-3">
                  <p className="text-[13px] font-medium">
                    {t.table} <span className="text-muted">({t.column})</span>
                    <span className="ml-2 text-[11.5px] font-medium text-faint">
                      {t.total} rows {t.clean ? '· can be cleaned' : '· kept as history'}
                    </span>
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] text-muted">
                    {t.subs.map((s) => `${nameFor(s.sub)} (${s.rows})`).join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
            {cleanableOrphans > 0 && (
              <div className="mt-3">
                <Button variant="danger" loading={clean.isPending} onClick={() => setCleanConfirm(true)}>
                  Clean {cleanableOrphans} leftover row{cleanableOrphans === 1 ? '' : 's'}
                </Button>
              </div>
            )}
          </>
        )}
        <Notice notice={cleanNotice} />
      </section>
      )}

      {/* Sign-in funnel ---------------------------------------------------- */}
      {show('funnel') && (
      <section className="mt-7 first:mt-0">
        <h2 className="text-[14px] font-semibold">Sign-in funnel (30 days)</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          Where people start signing in or registering, and how many finish. Abandonments are starts that never
          completed, so a closed tab still counts.
        </p>
        {funnel.isLoading ? (
          <Skeleton className="mt-3 h-[88px] rounded-card" />
        ) : funnel.error || !funnel.data ? (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            Could not load the sign-in funnel.
          </p>
        ) : (
          <>
            <div className="mt-3 grid grid-cols-3 gap-2.5">
              {funnelTotals.map((row) => (
                <div key={row.label} className="rounded-card border border-line bg-surface p-3.5 shadow-card">
                  <p className="text-[18px] font-semibold leading-none tabular-nums">
                    {row.value.login + row.value.register}
                  </p>
                  <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-faint">
                    {row.label}
                    {row.rate !== null ? ` · ${pctLabel(row.rate)}` : ''}
                  </p>
                  <p className="mt-1 text-[11.5px] text-muted">
                    login {row.value.login} · register {row.value.register}
                  </p>
                </div>
              ))}
            </div>
            {funnel.data.daily.length > 0 && (
              <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                {[...funnel.data.daily].reverse().slice(0, 14).map((day) => (
                  <li key={day.day} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3 text-[12.5px]">
                    <span className="font-medium">{day.day}</span>
                    <span className="text-muted">
                      starts {day.starts.login + day.starts.register} · done {day.completions.login + day.completions.register} ·
                      abandoned {day.abandonments.login + day.abandonments.register}
                    </span>
                    <span className="text-muted">completion {pctLabel(day.completionRate)}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-[11.5px] text-faint">
              Counts come from the daily sign-in counter, not from session records.
            </p>
          </>
        )}
      </section>
      )}

      <ConfirmDialog
        open={Boolean(demoting)}
        onClose={() => setDemoting(null)}
        onConfirm={() => demoting && demote.mutate(demoting)}
        title="Remove this admin?"
        description={`${demoting ?? ''} will lose admin access on this site. If the address is set in the deployment variable, it must be removed there instead.`}
        confirmLabel="Remove admin"
        loading={demote.isPending}
      />
      <ConfirmDialog
        open={cleanConfirm}
        onClose={() => setCleanConfirm(false)}
        onConfirm={() => clean.mutate()}
        title="Clean leftover records?"
        description={`${cleanableOrphans} rows point at profiles that no longer exist. They are invisible on the site and deleted here, with their files. History rows are never cleaned.`}
        confirmLabel="Clean records"
        loading={clean.isPending}
      />
      <ConfirmDialog
        open={confirmMerge}
        onClose={() => setConfirmMerge(false)}
        onConfirm={() => merge.mutate()}
        title="Merge these profiles?"
        description={`Everything ${mergeSource ? nameFor(mergeSource) : 'the spare profile'} owns moves to ${mergeTarget ? nameFor(mergeTarget) : 'the kept profile'}, then the spare profile is deleted. Hike history rows the keeper already has are skipped.`}
        confirmLabel="Merge profiles"
        loading={merge.isPending}
      />
      <ConfirmDialog
        open={confirmDemo}
        onClose={() => setConfirmDemo(false)}
        onConfirm={() => removeDemo.mutate()}
        title="Remove demo profiles?"
        description="Every starter demo profile that created no trails is deleted with its hike history rows, RSVPs and photo credits. Their hikes pass to the group profile. Real members are never touched."
        confirmLabel="Remove demo profiles"
        loading={removeDemo.isPending}
      />
    </>
  )
}
