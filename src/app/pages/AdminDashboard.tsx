import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, Copy, Mountain, ShieldAlert, User, Users } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'

import type { DuplicateGroup } from '../../shared/trip-duplicates'
import { AdminBackupPanel } from '../components/AdminBackupPanel'
import { AdminStoragePanel } from '../components/AdminStoragePanel'
import { AdminLogRepairPanel, type RepairSelection } from '../components/AdminLogRepairPanel'
import { AdminMasterPanel } from '../components/AdminMasterPanel'
import { AdminRamblerPanel } from '../components/AdminRamblerPanel'
import { Button, Card, ConfirmDialog, ConsentLinkBox, Field, Input, PageHeader, Skeleton, useToast } from '../components/ui'
import {
  mergeDuplicateTrip,
  useDuplicateTrips,
  useHikers,
  useMe,
  useMissingEmergency,
  useMissingGender,
  useReconciliation,
  useAuditLog,
  useHiddenTrails,
  useTrails,
  useTrips,
  restoreTrailToLibrary,
  useAdminJuniors,
  resendJuniorApproval,
  juniorAdminConsentPdfUrl,
  type JuniorRecord,
  api,
} from '../lib/api'
import { formatDateDMY, formatDateTimeDMY } from '../lib/format'

const slotLabel = (ms: number) =>
  formatDateTimeDMY(ms, 'Asia/Dubai')

function Stat({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-surface p-3.5 shadow-card">
      <span className="grid size-8 place-items-center rounded-tile bg-surface-2 text-muted">{icon}</span>
      <p className="display mt-2 text-[20px] font-semibold leading-none tabular-nums">{value}</p>
      <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-faint">{label}</p>
    </div>
  )
}

function JuniorManagementPanel({ master }: { master: boolean }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const juniors = useAdminJuniors(true)
  const [overrideFor, setOverrideFor] = useState<string | null>(null)
  const [overrideReason, setOverrideReason] = useState('')
  const [guardianFor, setGuardianFor] = useState<string | null>(null)
  const [guardianDraft, setGuardianDraft] = useState({ name: '', relationship: '', email: '', mobile: '' })
  const [confirmAction, setConfirmAction] = useState<{ sub: string; action: 'suspend' | 'reinstate' } | null>(null)
  const [consentLink, setConsentLink] = useState<{ sub: string; link: string } | null>(null)

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'juniors'] })
    await queryClient.invalidateQueries({ queryKey: ['me'] })
  }

  const act = useMutation({
    mutationFn: async (input: { sub: string; kind: string; reason?: string }) => {
      if (input.kind === 'resend') return resendJuniorApproval(input.sub, true)
      if (input.kind === 'override') {
        return api(`/admin/juniors/${encodeURIComponent(input.sub)}/status`, { method: 'PATCH', json: { action: 'override', reason: input.reason } })
      }
      if (input.kind === 'guardian') {
        return api(`/admin/juniors/${encodeURIComponent(input.sub)}/guardian`, {
          method: 'PATCH',
          json: {
            guardianName: guardianDraft.name || undefined,
            relationship: guardianDraft.relationship || undefined,
            guardianEmail: guardianDraft.email || undefined,
            guardianMobile: guardianDraft.mobile || undefined,
          },
        })
      }
      return api(`/admin/juniors/${encodeURIComponent(input.sub)}/status`, { method: 'PATCH', json: { action: input.kind } })
    },
    onSuccess: async (result, input) => {
      await invalidate()
      setOverrideFor(null)
      setOverrideReason('')
      setGuardianFor(null)
      setConfirmAction(null)
      const link = input.kind === 'resend' && result && typeof result === 'object' && 'link' in result ? (result as { link?: string }).link : undefined
      const sent = result && typeof result === 'object' && 'sent' in result ? (result as { sent?: boolean }).sent : undefined
      if (link) setConsentLink({ sub: input.sub, link })
      toast(
        input.kind === 'resend'
          ? link ? 'Email is off — copy the link below' : sent ? 'Approval link resent' : 'No email was sent'
          : input.kind === 'suspend'
            ? 'Junior Hiker suspended'
            : input.kind === 'reinstate'
              ? 'Junior Hiker reinstated'
              : input.kind === 'override'
                ? 'Override recorded (not parental consent)'
                : 'Guardian details updated',
      )
    },
    onError: (e: Error) => toast(e.message, 'danger'),
  })

  const items = juniors.data?.items ?? []
  const fmtDate = (ms: number | null | undefined) =>
    ms ? formatDateDMY(ms) : '—'

  return (
    <section className="mt-6" id="junior-hikers">
      <h2 className="text-[15px] font-semibold">Junior Hiker Management</h2>
      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
        Only an Approved Junior Hiker with a signed consent record can join eligible hikes. No admin action here substitutes for
        parental consent. Overrides are master-admin only, need a reason, and are recorded.
      </p>
      {juniors.isLoading ? (
        <div className="mt-3"><Skeleton className="h-24 w-full" /></div>
      ) : juniors.isError ? (
        <p className="mt-3 text-[13px] text-danger">Could not load Junior Hikers.</p>
      ) : items.length === 0 ? (
        <p className="mt-3 rounded-card border border-line p-4 text-[13px] text-muted">No Junior Hikers under 18 are currently registered.</p>
      ) : (
        <div className="mt-3 space-y-3">
          {items.map((j: JuniorRecord) => (
            <Card key={j.sub} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold">
                    {j.name}{' '}
                    <span className="ml-1 inline-flex rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">
                      {j.statusLabel}
                    </span>
                  </p>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted">
                    Legal name {j.legalName} · Date of birth {j.dateOfBirth ?? '—'} · Age {j.age ?? '—'} · Registered {fmtDate(j.registeredAt)}
                  </p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
                    Consent version {j.consentVersion ?? '—'} · Approved {fmtDate(j.approvedAt)}
                    {j.withdrawnAt ? ` · Withdrawn ${fmtDate(j.withdrawnAt)}` : ''}
                    {j.parentName ? ` · Parent member ${j.parentName}` : ''}
                  </p>
                  {master && (
                    <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
                      Guardian {j.guardianName ?? '—'} ({j.guardianRelationship ?? '—'}) · {j.guardianEmail ?? '—'} · {j.guardianMobile ?? '—'}
                    </p>
                  )}
                  {j.upcoming && j.upcoming.length > 0 && (
                    <p className="mt-1 text-[12px] text-muted">
                      Upcoming: {j.upcoming.map((u) => `${u.title} (${fmtDate(u.meetAt)})`).join(', ')}
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {(j.status === 'pending_parent_approval' || j.status === 'pending_verification' || j.status === 'rejected') && (
                  <Button size="sm" variant="secondary" disabled={act.isPending} onClick={() => act.mutate({ sub: j.sub, kind: 'resend' })}>
                    Resend approval link
                  </Button>
                )}
                {j.hasConsent && (
                  <a href={juniorAdminConsentPdfUrl(j.sub)} className="inline-flex h-9 items-center rounded-control border border-line bg-surface px-3 text-[12.5px] font-medium">
                    Download signed consent (PDF)
                  </a>
                )}
                {master && (
                  <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => { setGuardianFor(j.sub); setGuardianDraft({ name: j.guardianName ?? '', relationship: j.guardianRelationship ?? '', email: j.guardianEmail ?? '', mobile: j.guardianMobile ?? '' }) }}>
                    Update guardian contacts
                  </Button>
                )}
                {j.status !== 'suspended' ? (
                  <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => setConfirmAction({ sub: j.sub, action: 'suspend' })}>
                    Suspend
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" disabled={act.isPending} onClick={() => setConfirmAction({ sub: j.sub, action: 'reinstate' })}>
                    Reinstate
                  </Button>
                )}
                {master && j.status !== 'approved' && j.status !== 'suspended' && (
                  <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => setOverrideFor(j.sub)}>
                    Record override…
                  </Button>
                )}
              </div>
              {consentLink?.sub === j.sub && <ConsentLinkBox link={consentLink.link} onClose={() => setConsentLink(null)} />}
              {guardianFor === j.sub && (
                <div className="mt-3 grid gap-2 rounded-tile border border-line p-3 sm:grid-cols-2">
                  <Field label="Guardian full name"><Input value={guardianDraft.name} maxLength={120} onChange={(e) => setGuardianDraft({ ...guardianDraft, name: e.target.value })} /></Field>
                  <Field label="Relationship"><Input value={guardianDraft.relationship} maxLength={60} onChange={(e) => setGuardianDraft({ ...guardianDraft, relationship: e.target.value })} /></Field>
                  <Field label="Guardian email"><Input type="email" value={guardianDraft.email} onChange={(e) => setGuardianDraft({ ...guardianDraft, email: e.target.value })} /></Field>
                  <Field label="Guardian mobile"><Input value={guardianDraft.mobile} onChange={(e) => setGuardianDraft({ ...guardianDraft, mobile: e.target.value })} /></Field>
                  <div className="flex gap-2 sm:col-span-2">
                    <Button size="sm" variant="primary" disabled={act.isPending} onClick={() => act.mutate({ sub: j.sub, kind: 'guardian' })}>Save and resend link if pending</Button>
                    <Button size="sm" variant="secondary" disabled={act.isPending} onClick={() => setGuardianFor(null)}>Cancel</Button>
                  </div>
                </div>
              )}
              {overrideFor === j.sub && (
                <div className="mt-3 rounded-tile border border-warning bg-warning-soft/60 p-3">
                  <p className="text-[12.5px] leading-relaxed">
                    This records an administrative override. It does <strong>not</strong> replace parental consent, and the Junior Hiker
                    still cannot join protected hikes until a parent signs. A reason is required.
                  </p>
                  <Field label="Reason *">
                    <Input value={overrideReason} maxLength={500} placeholder="Why is this override needed?" onChange={(e) => setOverrideReason(e.target.value)} />
                  </Field>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="primary" disabled={act.isPending || !overrideReason.trim()} onClick={() => act.mutate({ sub: j.sub, kind: 'override', reason: overrideReason.trim() })}>Record override</Button>
                    <Button size="sm" variant="secondary" disabled={act.isPending} onClick={() => setOverrideFor(null)}>Cancel</Button>
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={confirmAction?.action === 'suspend' ? 'Suspend this Junior Hiker?' : 'Reinstate this Junior Hiker?'}
        description={
          confirmAction?.action === 'suspend'
            ? 'Future hike places will be cancelled. This is recorded in the audit trail.'
            : 'The Junior Hiker returns to their last consent state (approved only if a signed consent exists).'
        }
        confirmLabel={confirmAction?.action === 'suspend' ? 'Suspend' : 'Reinstate'}
        loading={act.isPending}
        onConfirm={() => { if (confirmAction) act.mutate({ sub: confirmAction.sub, kind: confirmAction.action }) }}
      />
    </section>
  )
}

export type AdminDashboardPart =
  | 'overview' | 'safety' | 'gender' | 'duplicates' | 'juniors' | 'backup'
  | 'storage' | 'master' | 'rambler' | 'reconciliation' | 'logrepair'
  | 'hidden' | 'audit' | 'quick'

export function AdminDashboard({ only, embedded = false }: { only?: AdminDashboardPart[]; embedded?: boolean } = {}) {
  const queryClient = useQueryClient()
  const { data: me } = useMe()
  const master = Boolean(me?.user.isMasterAdmin)
  const show = (part: AdminDashboardPart) => !only || only.includes(part)

  const missing = useMissingEmergency(master)
  const missingGender = useMissingGender(master)
  const hikers = useHikers('')
  const trails = useTrails({ sort: 'name' })
  const trips = useTrips({ scope: 'upcoming' })

  const duplicates = useDuplicateTrips(master)
  const drift = useReconciliation(master)
  const audit = useAuditLog(master)
  const hiddenTrails = useHiddenTrails(master)
  const restoreTrail = useMutation({
    mutationFn: (id: string) => restoreTrailToLibrary(id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'hidden-trails'] }),
        queryClient.invalidateQueries({ queryKey: ['trails'] }),
      ])
    },
  })

  // Which member the repair controls are pointed at. A drift row sets it here so
  // the master does not have to search for the same hiker again.
  const [repairHiker, setRepairHiker] = useState<RepairSelection | null>(null)

  // The listing the master chose to survive; the rest of its group merges into it.
  const [keeping, setKeeping] = useState<{ group: DuplicateGroup; keepId: string } | null>(null)
  const merge = useMutation({
    mutationFn: async ({ group, keepId }: { group: DuplicateGroup; keepId: string }) => {
      let moved = 0
      for (const trip of group.trips) {
        if (trip.id === keepId) continue
        const result = await mergeDuplicateTrip(trip.id, keepId)
        moved += result.rsvpsMoved
      }
      return { moved, merged: group.trips.length - 1 }
    },
    onSuccess: async () => {
      setKeeping(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'duplicate-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['trips'] }),
      ])
    },
  })

  
  const items = missing.data?.items ?? []
  const missingName = items.filter((hiker) => hiker.isMissingName).length
  const missingPhone = items.filter((hiker) => hiker.isMissingPhone).length
  const genderItems = missingGender.data?.items ?? []
  const count = (value: number | undefined) => (value === undefined ? '—' : String(value))

  return (
    <div className={embedded ? '' : 'mx-auto max-w-[900px] px-5 py-6 sm:px-8 sm:py-8'}>
      {!embedded && (
        <PageHeader
          title={master ? 'Master Administration' : 'Admin Dashboard'}
          subtitle={master ? 'Platform-wide safety and member oversight. Emergency details are only visible to the master admin.' : 'Operational overview and management.'}
        />
      )}

      {show('overview') && (
      <section className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        <Stat label="Hikers" value={count(hikers.data?.items.length)} icon={<Users className="size-4" aria-hidden />} />
        <Stat label="Trails" value={count(trails.data?.items.length)} icon={<Mountain className="size-4" aria-hidden />} />
        <Stat label="Upcoming hikes" value={count(trips.data?.items.length)} icon={<ArrowRight className="size-4" aria-hidden />} />
        <Stat
          label="Safety gaps"
          value={master ? count(missing.data ? items.length : undefined) : '—'}
          icon={<ShieldAlert className="size-4" aria-hidden />}
        />
        <a
          href="#gender-gaps"
          className="block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          aria-label="Members with no gender set — jump to the Gender not recorded section"
        >
          <Stat
            label="Gender gaps"
            value={master ? count(missingGender.data ? genderItems.length : undefined) : '—'}
            icon={<User className="size-4" aria-hidden />}
          />
        </a>
      </section>
      )}

      {show('safety') && master && (
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Safety records needing attention</h2>

        <div className="mt-3 flex items-start gap-3 rounded-card border border-warning/30 bg-warning-soft p-4">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold text-warning">
              {missing.isLoading
                ? 'Checking safety records…'
                : items.length === 0
                  ? 'Every safety record is complete'
                  : `${items.length} hiker${items.length === 1 ? '' : 's'} missing an emergency contact`}
            </p>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
              Each member needs an emergency contact name and phone before they join a hike. Open a hiker&rsquo;s profile to fill in what is
              missing.
            </p>
            {items.length > 0 && (
              <p className="mt-1.5 text-[12px] font-medium text-fg">
                {missingName} missing a name · {missingPhone} missing a phone
              </p>
            )}
          </div>
        </div>

        {missing.error && (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            {missing.error instanceof Error ? missing.error.message : 'Could not load safety records.'}
          </p>
        )}

        {missing.isLoading ? (
          <div className="mt-3 grid gap-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-[74px] rounded-card" />
            ))}
          </div>
        ) : items.length > 0 ? (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {items.map((hiker) => (
              <li key={hiker.sub}>
                <Link to={`/hikers/${encodeURIComponent(hiker.sub)}`} className="flex items-center gap-3 p-3.5 transition-colors hover:bg-raised/40">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-warning-soft text-warning">
                    <ShieldAlert className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium">{hiker.name}</span>
                    <span className="block truncate text-[12px] text-muted">{hiker.homeBase || 'No home base set'}</span>
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {hiker.isMissingName && (
                        <span className="rounded-[6px] bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
                          No emergency name
                        </span>
                      )}
                      {hiker.isMissingPhone && (
                        <span className="rounded-[6px] bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
                          No emergency phone
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-accent">
                    Open profile <ArrowRight className="size-3.5" aria-hidden />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : !missing.error ? (
          <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">
            Nothing to fix — every hiker on the roster has an emergency contact name and phone on file.
          </p>
        ) : null}
      </section>
      )}

      {show('gender') && master && (
      <section id="gender-gaps" className="mt-7 scroll-mt-6">
        <h2 className="text-[14px] font-semibold">Gender not recorded</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          Gender is optional. Members can set it in Settings, and until they do, their name shows without a
          Male/Female chip on the hike manifest. This list shows who is still blank.
        </p>
        {missingGender.isLoading ? (
          <div className="mt-3 grid gap-2">
            {Array.from({ length: 2 }).map((_, index) => (
              <Skeleton key={index} className="h-[58px] rounded-card" />
            ))}
          </div>
        ) : missingGender.error ? (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            Could not load the gender report. Reload to try again.
          </p>
        ) : genderItems.length === 0 ? (
          <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">
            Every member has a gender on file.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {genderItems.map((hiker) => (
              <li key={hiker.sub}>
                <Link to={`/hikers/${encodeURIComponent(hiker.sub)}`} className="flex items-center gap-3 p-3.5 transition-colors hover:bg-raised/40">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium">{hiker.name}</span>
                    <span className="block truncate text-[12px] text-muted">{hiker.homeBase || 'No home base set'} · no gender set</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-accent">
                    Open profile <ArrowRight className="size-3.5" aria-hidden />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      {show('duplicates') && (
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Possible duplicate hikes</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          The same hike can reach the schedule twice when an imported event and a member&rsquo;s own hike describe it differently. These pairs
          share a meeting time and most of their title words. Merging keeps every RSVP, photo and hike history entry and leaves one hike on the
          schedule.
        </p>

        {duplicates.isLoading ? (
          <div className="mt-3 grid gap-2">
            {Array.from({ length: 2 }).map((_, index) => (
              <Skeleton key={index} className="h-[92px] rounded-card" />
            ))}
          </div>
        ) : duplicates.error ? (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            Could not check for duplicates. Reload to try again.
          </p>
        ) : (duplicates.data?.groups.length ?? 0) === 0 ? (
          <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">
            No two hikes share a time and a title closely enough to be the same hike.
          </p>
        ) : (
          <div className="mt-3 grid gap-2.5">
            {(duplicates.data?.groups ?? []).map((group) => (
              <Card key={group.key} className="p-4">
                <p className="flex items-center gap-1.5 text-[11.5px] font-medium uppercase tracking-[0.06em] text-warning">
                  <Copy className="size-3.5" aria-hidden /> {group.reason}
                </p>
                <ul className="mt-2 divide-y divide-line">
                  {group.trips.map((trip) => (
                    <li key={trip.id} className="flex items-center gap-3 py-2">
                      <div className="min-w-0 flex-1">
                        <Link to={`/schedule/${trip.id}`} className="block truncate text-[13px] font-medium hover:underline">
                          {trip.title}
                        </Link>
                        <p className="text-[11.5px] text-muted">
                          {slotLabel(trip.meetAt)} · {trip.organizer} · {trip.going} going
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setKeeping({ group, keepId: trip.id })}
                        loading={merge.isPending && keeping?.keepId === trip.id}
                      >
                        Keep this
                      </Button>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        )}

        {merge.error && (
          <p className="mt-2 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            {merge.error instanceof Error ? merge.error.message : 'The merge did not finish.'}
          </p>
        )}
        {merge.isSuccess && (
          <p className="mt-2 rounded-card border border-accent/30 bg-accent-soft p-3 text-[12.5px] text-accent">
            Merged {merge.data.merged} duplicate{merge.data.merged === 1 ? '' : 's'}, moving {merge.data.moved} RSVP
            {merge.data.moved === 1 ? '' : 's'} to the hike you kept.
          </p>
        )}

        <ConfirmDialog
          open={Boolean(keeping)}
          onClose={() => setKeeping(null)}
          onConfirm={() => {
            if (keeping) merge.mutate(keeping)
          }}
          title="Merge these hikes?"
          description={
            keeping
              ? `Keeps "${keeping.group.trips.find((trip) => trip.id === keeping.keepId)?.title ?? ''}". The other ${keeping.group.trips.length - 1} listing${keeping.group.trips.length === 2 ? '' : 's'} will be deleted after its RSVPs, photos and hike history entries move over.`
              : ''
          }
          confirmLabel="Merge hikes"
          loading={merge.isPending}
        />
      </section>
      )}

      {show('juniors') && master && <JuniorManagementPanel master={master} />}

      {show('backup') && <AdminBackupPanel master={master} />}

      {show('storage') && <AdminStoragePanel />}

      {show('master') && <AdminMasterPanel master={master} ownEmail={me?.user.email ?? ''} hikerList={hikers.data?.items ?? []} />}

      {show('rambler') && master && <AdminRamblerPanel />}

      {show('reconciliation') && master && (
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Reconciliation</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          Every hike history row should join a library trail. When the community total and the trail ascents disagree, this is where the
          difference is: rows with no trail link, and hikes that were never given one.
        </p>

        {drift.isLoading ? (
          <Skeleton className="mt-3 h-28 rounded-card" />
        ) : drift.error ? (
          <p className="mt-2 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            {drift.error instanceof Error ? drift.error.message : 'Reconciliation could not load.'}
          </p>
        ) : drift.data ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Hike history rows" value={String(drift.data.summary.logs)} icon={<Users className="size-4" aria-hidden />} />
              <Stat label="Trail ascents" value={String(drift.data.summary.trailAscents)} icon={<Mountain className="size-4" aria-hidden />} />
              <Stat
                label="Gap"
                value={String(drift.data.summary.gap)}
                icon={<AlertTriangle className="size-4" aria-hidden />}
              />
              <Stat
                label="Hikes with no trail"
                value={String(drift.data.summary.tripsWithoutTrail)}
                icon={<ArrowRight className="size-4" aria-hidden />}
              />
            </div>

            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <div>
                <h3 className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-faint">Logs with no trail link</h3>
                {drift.data.logs.length === 0 ? (
                  <p className="mt-2 text-[12.5px] text-muted">None. Every log joins a trail.</p>
                ) : (
                  <ul className="mt-2 max-h-64 divide-y divide-line overflow-y-auto rounded-card border border-line bg-surface">
                    {drift.data.logs.map((log) => (
                      <li key={log.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setRepairHiker({ sub: log.hikerSub, name: log.hiker })
                            document.getElementById('hike-history-repair')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                          }}
                          title="Open the repair controls for this hiker"
                          className="w-full px-3 py-2 text-left transition-colors hover:bg-raised/40"
                        >
                          <span className="block truncate text-[12.5px] font-medium">{log.trailName}</span>
                          <span className="block text-[11.5px] text-muted">
                            {log.hiker} · {log.hikedOn} · {log.trailId ? 'trail is missing from the library' : 'no trail chosen'}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {drift.data.logs.length >= drift.data.limit && drift.data.summary.gap > drift.data.logs.length && (
                  <p className="mt-1 text-[11.5px] text-faint">
                    Showing the newest {drift.data.logs.length} of {drift.data.summary.gap}.
                  </p>
                )}
              </div>

              <div>
                <h3 className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-faint">Hikes with no trail</h3>
                {drift.data.trips.length === 0 ? (
                  <p className="mt-2 text-[12.5px] text-muted">None. Every hike points at a trail.</p>
                ) : (
                  <ul className="mt-2 max-h-64 divide-y divide-line overflow-y-auto rounded-card border border-line bg-surface">
                    {drift.data.trips.map((trip) => (
                      <li key={trip.id} className="px-3 py-2">
                        <p className="truncate text-[12.5px] font-medium">{trip.title}</p>
                        <p className="text-[11.5px] text-muted">
                          {trip.organizer} · {slotLabel(trip.meetAt)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
                {drift.data.trips.length >= drift.data.limit && drift.data.summary.tripsWithoutTrail > drift.data.trips.length && (
                  <p className="mt-1 text-[11.5px] text-faint">
                    Showing the newest {drift.data.trips.length} of {drift.data.summary.tripsWithoutTrail}.
                  </p>
                )}
              </div>
            </div>
          </>
        ) : null}
      </section>
      )}

      {show('logrepair') && <AdminLogRepairPanel selected={repairHiker} onSelect={setRepairHiker} />}

      {show('hidden') && (
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Trails hidden from the library</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          Routes the title or trip filter currently suppresses. Restore a genuine route here instead of editing the keyword lists.
        </p>

        {hiddenTrails.isLoading ? (
          <div className="mt-3 grid gap-2">
            {Array.from({ length: 2 }).map((_, index) => (
              <Skeleton key={index} className="h-[52px] rounded-card" />
            ))}
          </div>
        ) : hiddenTrails.error ? (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            Could not load the hidden trails.
          </p>
        ) : (hiddenTrails.data?.items.length ?? 0) === 0 ? (
          <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">
            Nothing is hidden. Every trail in the library reads as a route.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {(hiddenTrails.data?.items ?? []).map((trail) => (
              <li key={trail.id} className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{trail.name}</span>
                  <span className="block text-[11.5px] text-muted">
                    {trail.region} · {trail.reason === 'title' ? 'title matches an event word' : trail.reason === 'trips' ? 'every trip is a social event' : 'title and trips both read as events'}
                    {trail.tripCount > 0 ? ` · ${trail.socialTripCount}/${trail.tripCount} trips` : ''}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => restoreTrail.mutate(trail.id)}
                  loading={restoreTrail.isPending && restoreTrail.variables === trail.id}
                >
                  Restore to library
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      {show('audit') && master && (
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Recent audit entries</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          Append-only oversight log, newest first. It includes master-only changes and organizer edits to scheduled hikes, so any change can be traced to a person.
        </p>

        {audit.isLoading ? (
          <div className="mt-3 grid gap-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-[52px] rounded-card" />
            ))}
          </div>
        ) : audit.error ? (
          <p className="mt-3 rounded-card border border-danger/30 bg-danger-soft p-3 text-[12.5px] text-danger">
            Could not load the audit log.
          </p>
        ) : (audit.data?.items.length ?? 0) === 0 ? (
          <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[12.5px] text-muted">No audit entries recorded yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {(audit.data?.items ?? []).map((entry) => (
              <li key={entry.id} className="px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-[12.5px] font-medium">{entry.action}</span>
                  <span className="shrink-0 text-[11.5px] text-faint">{slotLabel(entry.createdAt)}</span>
                </div>
                <p className="mt-0.5 truncate text-[11.5px] text-muted">
                  {entry.actorEmail} · {entry.targetType} {entry.targetLabel ? `“${entry.targetLabel}”` : entry.targetId}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      {show('quick') && (
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Quick actions</h2>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { to: '/hikers', label: 'Manage hikers', hint: 'Profiles, safety details and badges.' },
            { to: '/schedule', label: 'Manage hikes', hint: 'Plan, edit or cancel a scheduled hike.' },
            { to: '/admin?tab=requests', label: 'Requests & Notifications', hint: 'Pending member requests and admin notifications in one place.' },
            { to: '/admin?tab=website', label: 'Customize site', hint: 'Copy, colours and menu toggles.' },
            ...(master ? [
              { to: '/admin?tab=reports', label: 'Analytics', hint: 'Hikers, hikes, RSVPs and trail popularity.' },
              { to: '/admin?tab=community', label: 'Safety review', hint: 'Open closing checklists, incidents and follow-up actions.' },
              { to: '/admin?tab=reports', label: 'Hikes import and export', hint: 'Add many hikes from a CSV file, or download the schedule.' },
            ] : []),
            { to: '/admin?tab=members', label: 'Hiker Registration Form', hint: 'Add, hide and reorder registration fields. Draft, preview and publish.' },
          ].map((action) => (
            <Link
              key={action.to}
              to={action.to}
              className="rounded-card border border-line bg-surface p-3.5 shadow-card transition-colors hover:border-pine/25"
            >
              <span className="block text-[13px] font-semibold">{action.label}</span>
              <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">{action.hint}</span>
            </Link>
          ))}
        </div>
      </section>
      )}
    </div>
  )
}
