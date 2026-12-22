import { Flag, ImagePlus, Megaphone, ShieldCheck, Trophy, UserPlus, Users, Search, Archive, ArchiveRestore, Eye, EyeOff, CheckCircle2 } from 'lucide-react'
import { useEffect, useState, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import {
  addRamblerAnnouncement,
  addRamblerOrganiser,
  archiveRamblerEdition,
  completeRamblerEdition,
  createRamblerEdition,
  deleteRamblerAnnouncement,
  duplicateRamblerEdition,
  deleteRamblerPhoto,
  publishRamblerEdition,
  reorderRamblerPhotos,
  restoreRamblerEdition,
  unpublishRamblerEdition,
  updateRamblerAnnouncement,
  removeRamblerOrganiser,
  revokeRamblerFinisher,
  searchStoryMembers,
  updateRamblerEdition,
  uploadRamblerPhoto,
  verifyRamblerFinisher,
  useMe,
  useRambler,
  useRamblerFinishersAdmin,
  previewRamblerImport,
  executeRamblerImport,
  type RamblerEdition,
} from '../lib/api'
import { DateInput, DateTimeInput } from './date-field'
import { Badge, Button, Card, Dialog, Field, Input, Select, Skeleton, Textarea, useToast } from './ui'
import { formatDateDMY, toDateTimeInput } from '../lib/format'
import { formatIsoDmy } from '../../shared/date'

const STATUSES = [
  ['not_announced', 'Not yet announced'],
  ['coming_soon', 'Coming soon'],
  ['open', 'Open'],
  ['closed', 'Closed'],
  ['full', 'Full'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
] as const

type FormState = {
  year: string
  name: string
  editionAt: string
  location: string
  meetingPoint: string
  description: string
  routeName: string
  routeUrl: string
  distanceKm: string
  elevationM: string
  durationMin: string
  difficulty: string
  requiredEquipment: string
  eligibility: string
  safetyInstructions: string
  registrationStatus: string
  registrationUrl: string
  reportText: string
  published: boolean
  archived: boolean
}

const emptyForm: FormState = {
  year: '', name: '', editionAt: '', location: '', meetingPoint: '', description: '', routeName: '', routeUrl: '',
  distanceKm: '', elevationM: '', durationMin: '', difficulty: '', requiredEquipment: '', eligibility: '',
  safetyInstructions: '', registrationStatus: 'not_announced', registrationUrl: '', reportText: '',
  published: false, archived: false,
}

function categoryOf(e: RamblerEdition): 'draft' | 'upcoming' | 'completed' | 'archived' {
  if (e.archived) return 'archived'
  if (!e.published) return 'draft'
  if (e.registrationStatus === 'completed') return 'completed'
  return 'upcoming'
}

const CATEGORY_LABELS = { draft: 'Draft / Unpublished', upcoming: 'Upcoming / Published', completed: 'Completed', archived: 'Archived' } as const
const CATEGORY_COLORS = { draft: 'bg-amber-100 text-amber-800', upcoming: 'bg-green-100 text-green-800', completed: 'bg-blue-100 text-blue-800', archived: 'bg-gray-100 text-gray-600' } as const

function toForm(e: RamblerEdition): FormState {
  return {
    year: String(e.year), name: e.name,
    editionAt: toDateTimeInput(e.editionAt),
    location: e.location ?? '', meetingPoint: e.meetingPoint ?? '', description: e.description ?? '',
    routeName: e.routeName ?? '', routeUrl: e.routeUrl ?? '',
    distanceKm: e.distanceKm != null ? String(e.distanceKm) : '', elevationM: e.elevationM != null ? String(e.elevationM) : '',
    durationMin: e.durationMin != null ? String(e.durationMin) : '', difficulty: e.difficulty ?? '',
    requiredEquipment: e.requiredEquipment ?? '', eligibility: e.eligibility ?? '', safetyInstructions: e.safetyInstructions ?? '',
    registrationStatus: e.registrationStatus, registrationUrl: e.registrationUrl ?? '', reportText: e.reportText ?? '',
    published: e.published, archived: e.archived,
  }
}

function toPayload(f: FormState, isNew: boolean) {
  const num = (v: string) => (v.trim() === '' ? null : Number(v))
  const payload: Record<string, unknown> = {
    ...(isNew ? { year: Number(f.year) } : {}),
    name: f.name.trim() || undefined,
    editionAt: f.editionAt ? Date.parse(f.editionAt) : null,
    location: f.location.trim() || null,
    meetingPoint: f.meetingPoint.trim() || null,
    description: f.description.trim() || null,
    routeName: f.routeName.trim() || null,
    routeUrl: f.routeUrl.trim() || null,
    distanceKm: num(f.distanceKm),
    elevationM: num(f.elevationM),
    durationMin: num(f.durationMin),
    difficulty: f.difficulty.trim() || null,
    requiredEquipment: f.requiredEquipment.trim() || null,
    eligibility: f.eligibility.trim() || null,
    safetyInstructions: f.safetyInstructions.trim() || null,
    registrationStatus: f.registrationStatus,
    registrationUrl: f.registrationUrl.trim() || null,
    reportText: f.reportText.trim() || null,
    published: f.published,
    archived: f.archived,
  }
  return payload
}

function MemberPicker({ label, onPick }: { label: string; onPick: (sub: string, name: string) => void }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<{ sub: string; name: string }[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return }
    setBusy(true)
    const t = setTimeout(async () => {
      try { const r = await searchStoryMembers(q.trim()); setResults(r.members) } catch { setResults([]) } finally { setBusy(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [q])
  return (
    <div>
      <p className="text-[12.5px] font-medium text-fg">{label}</p>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search members by name…" className="mt-1.5" />
      {busy && <p className="mt-1 text-[11.5px] text-muted">Searching…</p>}
      {results.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {results.map((m) => (
            <li key={m.sub}>
              <button type="button" onClick={() => { onPick(m.sub, m.name); setQ(''); setResults([]) }} className="w-full rounded-control border border-line bg-surface px-3 py-2 text-left text-[13px] font-medium hover:bg-raised">{m.name}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function AdminRamblerPanel({ edition: preset }: { edition?: RamblerEdition }) {
  const toast = useToast()
  const toast2 = (m: string) => toast(m, 'danger')
  const queryClient = useQueryClient()
  const { data } = useRambler()
  const { data: me } = useMe()
  const isMaster = Boolean(data?.isMasterAdmin || me?.user.isMasterAdmin)
  const editions = data?.editions ?? []

  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [actionBusy, setActionBusy] = useState(false)
  const [selectedEditionId, setSelectedEditionId] = useState<string | null>(preset?.id ?? null)
  const effectiveEditionId = selectedEditionId ?? preset?.id ?? editions[0]?.id ?? null
  const current = editions.find((e) => e.id === effectiveEditionId) ?? preset ?? null
  const [form, setForm] = useState<FormState>(emptyForm)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [annTitle, setAnnTitle] = useState('')
  const [annBody, setAnnBody] = useState('')
  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null)
  const [orgName, setOrgName] = useState('')
  const [orgRole, setOrgRole] = useState('')
  const [orgSub, setOrgSub] = useState<string | null>(null)
  const [finisherSub, setFinisherSub] = useState('')
  const [finisherName, setFinisherName] = useState('')
  const [completedOn, setCompletedOn] = useState('')
  const [revokeTarget, setRevokeTarget] = useState<{ sub: string; name: string } | null>(null)
  const [revokeReason, setRevokeReason] = useState('')
  const [photoBusy, setPhotoBusy] = useState(false)
  const [importCsv, setImportCsv] = useState('')
  const [importPreview, setImportPreview] = useState<any>(null)
  const [importBusy, setImportBusy] = useState(false)
  const [importResult, setImportResult] = useState<any>(null)
  const [importActions, setImportActions] = useState<Record<number, string>>({})
  const [confirmReplaceAll, setConfirmReplaceAll] = useState(false)
  const finishersAdmin = useRamblerFinishersAdmin(current ? current.id : undefined, Boolean(current))

  useEffect(() => {
    if (preset) setForm(toForm(preset))
    else if (current) setForm(toForm(current))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id])

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['rambler'] })
    await queryClient.invalidateQueries({ queryKey: ['rambler-edition'] })
    await queryClient.invalidateQueries({ queryKey: ['rambler-finishers-admin'] })
    await queryClient.invalidateQueries({ queryKey: ['passport'] })
  }

  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = (e.target as HTMLInputElement).type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value
    setForm((f) => ({ ...f, [k]: value }))
  }

  const save = async () => {
    setSaving(true)
    try {
      if (creating) {
        if (!form.year || Number.isNaN(Number(form.year))) { toast2('Enter the edition year.'); return }
        const created = await createRamblerEdition(toPayload(form, true))
        toast(`${created.edition.name} created.`)
        setCreating(false)
        setSelectedEditionId(created.edition.id)
      } else if (current) {
        await updateRamblerEdition(current.id, toPayload(form, false))
        toast(`${current.name} saved.`)
      }
      await refresh()
    } catch (error) {
      toast2(error instanceof Error ? error.message : 'Could not save the edition.')
    } finally { setSaving(false) }
  }

  const newEdition = () => { setCreating(true); setForm(emptyForm) }

  const doAction = async (action: () => Promise<any>, successMsg: string) => {
    setActionBusy(true)
    try { await action(); toast(successMsg); await refresh() }
    catch (e) { toast2(e instanceof Error ? e.message : 'Action failed.') }
    finally { setActionBusy(false) }
  }

  const filteredEditions = useMemo(() => {
    let list = editions
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase()
      list = list.filter((e) => e.name.toLowerCase().includes(q) || String(e.year).includes(q) || (e.location ?? '').toLowerCase().includes(q))
    }
    if (statusFilter !== 'all') list = list.filter((e) => categoryOf(e) === statusFilter)
    return list
  }, [editions, searchQuery, statusFilter])

  const grouped = useMemo(() => {
    const groups: Record<string, RamblerEdition[]> = { draft: [], upcoming: [], completed: [], archived: [] }
    for (const e of filteredEditions) groups[categoryOf(e)].push(e)
    return groups
  }, [filteredEditions])
  const pendingReplace = Boolean(importPreview) && importPreview.rows.some(
    (r: any) => r.valid && (importActions[r.rowIndex] || (r.duplicate ? 'skip' : 'create')) === 'replace',
  )
  const hasParseErrors = Boolean(importPreview?.parseErrors?.length)
  const hasInvalidRows = Boolean(importPreview) && importPreview.rows.some((r: any) => !r.valid)
  const importBlocked = importBusy || importPreview?.valid === 0 || hasParseErrors || hasInvalidRows || (pendingReplace && !confirmReplaceAll)

  if (!data && !preset) return <Skeleton className="h-32" />

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[16px] font-bold text-fg"><Flag className="size-5 text-[#8a6d2f]" /> RAMBLER management</h2>
          <p className="mt-1 max-w-xl text-[12.5px] text-muted">Only the Master Admin can create an edition. The Master Admin or an organiser of this edition can edit it. Missing details stay blank and read as “Not yet announced” / “Not recorded”. Finisher changes are audited.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={effectiveEditionId ?? ''} onChange={(e) => { setSelectedEditionId(e.target.value); setCreating(false) }} className="w-44">
            {editions.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.year}){e.archived ? ' · Archived' : ''}{!e.published ? ' · Draft' : ''}</option>)}
          </Select>
          {isMaster && <Button type="button" variant="secondary" onClick={newEdition}>New edition</Button>}
        </div>
      </div>

      {!creating && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <Input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search editions by name, year or location…" className="pl-8" />
            </div>
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-44">
              <option value="all">All statuses</option>
              <option value="draft">Draft / Unpublished</option>
              <option value="upcoming">Upcoming / Published</option>
              <option value="completed">Completed</option>
              <option value="archived">Archived</option>
            </Select>
          </div>
          {(['draft', 'upcoming', 'completed', 'archived'] as const).map((cat) => {
            const items = grouped[cat]
            if (items.length === 0) return null
            return (
              <section key={cat} className="space-y-2">
                <h3 className="text-[13px] font-bold uppercase tracking-wider text-muted">{CATEGORY_LABELS[cat]} ({items.length})</h3>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {items.map((e) => (
                    <button key={e.id} type="button" onClick={() => { setSelectedEditionId(e.id); setCreating(false) }}
                      className={`rounded-card border p-3 text-left transition hover:shadow-md ${selectedEditionId === e.id ? 'border-[#8a6d2f] bg-[#f6f1e4]' : 'border-line bg-surface'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-bold text-fg">{e.name}</p>
                          <p className="text-[11.5px] text-muted">{e.year} · {e.location ?? 'No location'}</p>
                        </div>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${CATEGORY_COLORS[cat]}`}>{cat}</span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-muted">
                        {e.editionAt && <span>{formatDateDMY(e.editionAt)}</span>}
                        {e.tripId && <span>· Linked hike</span>}
                        <span>· {e.finisherCount} finisher{e.finisherCount !== 1 ? 's' : ''}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {current && !creating && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <span className="text-[12.5px] font-semibold text-fg">{current.name}</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${CATEGORY_COLORS[categoryOf(current)]}`}>{categoryOf(current)}</span>
          <div className="ml-auto flex flex-wrap gap-2">
            {!current.published && (
              <Button type="button" variant="secondary" size="sm" disabled={actionBusy} onClick={() => doAction(() => publishRamblerEdition(current.id), `${current.name} published.`)}>
                <Eye className="size-3.5" /> Publish
              </Button>
            )}
            {isMaster && (
              <Button type="button" variant="ghost" size="sm" disabled={actionBusy} onClick={async () => {
                try { const r = await duplicateRamblerEdition(current.id); toast(`Duplicated as “${r.duplicateName}”.`); await refresh() }
                catch (e) { toast2(e instanceof Error ? e.message : 'Could not duplicate.') }
              }}>
                Duplicate
              </Button>
            )}
            {current.published && (
              <Button type="button" variant="secondary" size="sm" disabled={actionBusy} onClick={() => doAction(() => unpublishRamblerEdition(current.id), `${current.name} unpublished.`)}>
                <EyeOff className="size-3.5" /> Unpublish
              </Button>
            )}
            {current.registrationStatus !== 'completed' && current.published && (
              <Button type="button" variant="secondary" size="sm" disabled={actionBusy} onClick={() => doAction(() => completeRamblerEdition(current.id), `${current.name} marked completed.`)}>
                <CheckCircle2 className="size-3.5" /> Mark completed
              </Button>
            )}
            {!current.archived && (
              <Button type="button" variant="ghost" size="sm" disabled={actionBusy} onClick={() => doAction(() => archiveRamblerEdition(current.id), `${current.name} archived.`)}>
                <Archive className="size-3.5" /> Archive
              </Button>
            )}
            {current.archived && (
              <Button type="button" variant="ghost" size="sm" disabled={actionBusy} onClick={() => doAction(() => restoreRamblerEdition(current.id), `${current.name} restored.`)}>
                <ArchiveRestore className="size-3.5" /> Restore
              </Button>
            )}
          </div>
        </div>
      )}

      <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
        {creating && (
          <Field label="Edition year *">
            <Input type="number" min={1900} max={2200} value={form.year} onChange={set('year')} placeholder="2028" required />
          </Field>
        )}
        <Field label="Edition name">
          <Input value={form.name} onChange={set('name')} placeholder={`RAMBLER ${form.year || effectiveEditionId || ''}`} />
        </Field>
        <Field label="Date & time" hint="Date DD/MM/YYYY · Time HH:MM (24-hour).">
          <DateTimeInput value={form.editionAt} onChange={(next) => setForm({ ...form, editionAt: next })} />
        </Field>
        <Field label="Registration status">
          <Select value={form.registrationStatus} onChange={set('registrationStatus')}>
            {STATUSES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </Select>
          <p className="mt-1 text-[11.5px] text-muted">A registration button is shown only while the status is Open and a link is set. Registration is never activated automatically.</p>
        </Field>
        <Field label="Location">
          <Input value={form.location} onChange={set('location')} placeholder="e.g. Hatta, Dubai" />
        </Field>
        <Field label="Meeting point">
          <Input value={form.meetingPoint} onChange={set('meetingPoint')} />
        </Field>
        <Field label="Official route name">
          <Input value={form.routeName} onChange={set('routeName')} />
        </Field>
        <Field label="Route map / link (https)">
          <Input type="url" value={form.routeUrl} onChange={set('routeUrl')} placeholder="https://…" />
        </Field>
        <Field label="Distance (km)">
          <Input type="number" step="0.01" min="0" value={form.distanceKm} onChange={set('distanceKm')} placeholder="Leave blank until verified" />
        </Field>
        <Field label="Elevation gain (m)">
          <Input type="number" min="0" value={form.elevationM} onChange={set('elevationM')} placeholder="Leave blank until verified" />
        </Field>
        <Field label="Expected duration (minutes)">
          <Input type="number" min="0" value={form.durationMin} onChange={set('durationMin')} />
        </Field>
        <Field label="Difficulty">
          <Input value={form.difficulty} onChange={set('difficulty')} placeholder="e.g. hard" />
        </Field>
        <Field label="Registration link (shown only when Open)">
          <Input type="url" value={form.registrationUrl} onChange={set('registrationUrl')} placeholder="https://…" />
        </Field>
        <div className="flex items-end gap-5 pb-1">
          <label className="flex items-center gap-2 text-[13px] font-medium text-fg"><input type="checkbox" checked={form.published} onChange={set('published')} /> Published</label>
          <label className="flex items-center gap-2 text-[13px] font-medium text-fg"><input type="checkbox" checked={form.archived} onChange={set('archived')} /> Archived</label>
        </div>
        <Field label="Description" className="sm:col-span-2">
          <Textarea value={form.description} onChange={set('description')} rows={4} />
        </Field>
        <Field label="Required equipment" className="sm:col-span-2">
          <Textarea value={form.requiredEquipment} onChange={set('requiredEquipment')} rows={3} />
        </Field>
        <Field label="Eligibility" className="sm:col-span-2">
          <Textarea value={form.eligibility} onChange={set('eligibility')} rows={2} />
        </Field>
        <Field label="Safety instructions" className="sm:col-span-2">
          <Textarea value={form.safetyInstructions} onChange={set('safetyInstructions')} rows={3} />
        </Field>
        <Field label="Post-event report & memories" className="sm:col-span-2">
          <Textarea value={form.reportText} onChange={set('reportText')} rows={4} placeholder="Written after the edition; leave blank until then." />
        </Field>
        <div className="flex items-center gap-2 sm:col-span-2">
          <Button type="submit" loading={saving}>{creating ? 'Create edition' : 'Save edition'}</Button>
          {creating && <Button type="button" variant="ghost" onClick={() => setCreating(false)}>Cancel</Button>}
        </div>
      </form>

      {current && !creating && (
        <>
          <div className="mt-7 grid gap-5 border-t border-line pt-5 lg:grid-cols-2">
            <section>
              <h3 className="flex items-center gap-2 text-[14px] font-bold text-fg"><Megaphone className="size-4 text-[#8a6d2f]" /> Announcement</h3>
              <div className="mt-3 space-y-3">
                <Field label="Title"><Input value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} /></Field>
                <Field label="Text"><Textarea value={annBody} onChange={(e) => setAnnBody(e.target.value)} rows={3} /></Field>
                <Button type="button" variant="secondary" disabled={!annTitle.trim() || !annBody.trim()} onClick={async () => {
                  try { await addRamblerAnnouncement(current.id, { title: annTitle.trim(), body: annBody.trim() }); toast('Announcement published.'); setAnnTitle(''); setAnnBody(''); await refresh() }
                  catch (e) { toast2(e instanceof Error ? e.message : 'Could not publish.') }
                }}>Publish announcement</Button>
                {isMaster && (
                  <>
                    <Button type="button" variant="ghost" size="sm" disabled={!annTitle.trim() || !annBody.trim() || !selectedAnnId} onClick={async () => {
                      try { await updateRamblerAnnouncement(current.id, selectedAnnId!, { title: annTitle.trim(), body: annBody.trim() }); toast('Announcement updated.'); setAnnTitle(''); setAnnBody(''); setSelectedAnnId(null); await refresh() }
                      catch (e) { toast2(e instanceof Error ? e.message : 'Could not update.') }
                    }}>
                      Update selected
                    </Button>
                    <Button type="button" variant="danger" size="sm" disabled={!selectedAnnId} onClick={async () => {
                      if (!window.confirm('Delete this announcement?')) return
                      try { await deleteRamblerAnnouncement(current.id, selectedAnnId!); toast('Announcement deleted.'); setSelectedAnnId(null); setAnnTitle(''); setAnnBody(''); await refresh() }
                      catch (e) { toast2(e instanceof Error ? e.message : 'Could not delete.') }
                    }}>
                      Delete selected
                    </Button>
                  </>
                )}
              </div>
              {current.announcements.length > 0 && (
                <ul className="mt-4 space-y-2 text-[12.5px] text-muted">
                  {current.announcements.map((a) => (
                    <li key={a.id} className="flex items-start gap-2">
                      <button type="button" className="flex-1 text-left" onClick={() => {
                        setSelectedAnnId(a.id)
                        setAnnTitle(a.title)
                        setAnnBody(a.body)
                      }}>
                        <span className={`font-semibold ${selectedAnnId === a.id ? 'text-accent' : 'text-fg'}`}>{a.title}</span>
                        <span className="text-muted"> — {a.body.slice(0, 90)}{a.body.length > 90 ? '…' : ''}</span>
                      </button>
                      <button type="button" className="shrink-0 rounded border border-line px-2 py-0.5 text-[10px] font-semibold text-muted hover:text-fg" onClick={() => {
                        setSelectedAnnId(a.id)
                        setAnnTitle(a.title)
                        setAnnBody(a.body)
                      }}>
                        {selectedAnnId === a.id ? 'Selected' : 'Select'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="flex items-center gap-2 text-[14px] font-bold text-fg"><Users className="size-4 text-[#8a6d2f]" /> Organisers &amp; support team</h3>
              <div className="mt-3 space-y-3">
                <Field label="Display name"><Input value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Shown on the edition page" /></Field>
                <Field label="Role"><Input value={orgRole} onChange={(e) => setOrgRole(e.target.value)} placeholder="e.g. Expedition lead, Sweep" /></Field>
                <MemberPicker label="Link to a member (optional)" onPick={(sub, name) => { setOrgSub(sub); setOrgName(name); toast(`Linked to ${name}.`) }} />
                {orgSub && <p className="text-[12px] text-muted">Linked member <span className="font-semibold text-fg">{orgName}</span> <button type="button" className="text-accent hover:underline" onClick={() => setOrgSub(null)}>unlink</button></p>}
                <Button type="button" variant="secondary" disabled={!orgName.trim() || !orgRole.trim()} onClick={async () => {
                  try { await addRamblerOrganiser(current.id, { displayName: orgName.trim(), role: orgRole.trim(), hikerSub: orgSub }); toast('Organiser added.'); setOrgName(''); setOrgRole(''); setOrgSub(null); await refresh() }
                  catch (e) { toast2(e instanceof Error ? e.message : 'Could not add organiser.') }
                }}><UserPlus className="size-4" /> Add organiser</Button>
              </div>
              {current.organisers.length > 0 && (
                <ul className="mt-4 space-y-1.5 text-[12.5px]">
                  {current.organisers.map((o) => (
                    <li key={o.id} className="flex items-center gap-2">
                      <span className="font-semibold text-fg">{o.displayName}</span><span className="text-muted">· {o.role}</span>
                      <button type="button" className="ml-auto text-accent hover:underline" onClick={async () => { try { await removeRamblerOrganiser(current.id, o.id); toast('Organiser removed.'); await refresh() } catch (e) { toast2(e instanceof Error ? e.message : 'Could not remove.') } }}>Remove</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <div className="mt-7 grid gap-5 border-t border-line pt-5 lg:grid-cols-2">
            <section>
              <h3 className="flex items-center gap-2 text-[14px] font-bold text-fg"><ImagePlus className="size-4 text-[#8a6d2f]" /> Official photographs</h3>
              <p className="mt-1 text-[12.5px] text-muted">Upload the official banner and edition photographs. A banner upload replaces the previous banner flag. JPEG/PNG/WebP/GIF/AVIF, max 12 MB.</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label className="inline-flex h-9 cursor-pointer items-center rounded-control border border-line px-3 text-[13px] font-semibold text-fg hover:bg-raised">
                  <input type="file" accept="image/*" className="sr-only" disabled={photoBusy} onChange={async (e) => {
                    const f = e.target.files?.[0]; e.target.value = ''
                    if (!f) return
                    setPhotoBusy(true)
                    try { await uploadRamblerPhoto(current.id, f); toast('Photograph uploaded.'); await refresh() } catch (err) { toast2(err instanceof Error ? err.message : 'Upload failed.') } finally { setPhotoBusy(false) }
                  }} /> Upload photo
                </label>
                <label className="inline-flex h-9 cursor-pointer items-center rounded-control bg-[#17352a] px-3 text-[13px] font-semibold text-[#e9d9a8] hover:bg-[#1d3a2c]">
                  <input type="file" accept="image/*" className="sr-only" disabled={photoBusy} onChange={async (e) => {
                    const f = e.target.files?.[0]; e.target.value = ''
                    if (!f) return
                    setPhotoBusy(true)
                    try { await uploadRamblerPhoto(current.id, f, { isBanner: true }); toast('Banner updated.'); await refresh() } catch (err) { toast2(err instanceof Error ? err.message : 'Upload failed.') } finally { setPhotoBusy(false) }
                  }} /> Upload as banner
                </label>
                {photoBusy && <span className="text-[12px] text-muted">Uploading…</span>}
              </div>
              {current.photos.length > 0 && (
                <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {current.photos.map((p) => (
                    <div key={p.id} className="group relative overflow-hidden rounded-control border border-line">
                      <img src={p.src} alt="" className="aspect-[4/3] w-full object-cover" />
                      {p.isBanner && <span className="absolute left-1 top-1 rounded bg-[#0f2a1e]/85 px-1.5 py-0.5 text-[9px] font-bold text-[#e9d9a8]">BANNER</span>}
                      <button type="button" aria-label="Remove photograph" className="absolute right-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white opacity-0 transition group-hover:opacity-100" onClick={async () => { try { await deleteRamblerPhoto(current.id, p.id); toast('Photograph removed.'); await refresh() } catch (err) { toast2(err instanceof Error ? err.message : 'Could not remove.') } }}>Remove</button>
                      <button type="button" aria-label="Move up" className="absolute right-1 bottom-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white opacity-0 transition group-hover:opacity-100" onClick={async () => {
                        const idx = current.photos.findIndex((ph) => ph.id === p.id)
                        if (idx <= 0) return
                        const newOrder = [...current.photos.map((ph) => ph.id)]
                        ;[newOrder[idx - 1], newOrder[idx]] = [newOrder[idx], newOrder[idx - 1]]
                        try { await reorderRamblerPhotos(current.id, newOrder); toast('Order updated.'); await refresh() } catch (err) { toast2(err instanceof Error ? err.message : 'Could not reorder.') }
                      }}>↑</button>
                      <button type="button" aria-label="Move down" className="absolute right-9 bottom-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white opacity-0 transition group-hover:opacity-100" onClick={async () => {
                        const idx = current.photos.findIndex((ph) => ph.id === p.id)
                        if (idx < 0 || idx >= current.photos.length - 1) return
                        const newOrder = [...current.photos.map((ph) => ph.id)]
                        ;[newOrder[idx], newOrder[idx + 1]] = [newOrder[idx + 1], newOrder[idx]]
                        try { await reorderRamblerPhotos(current.id, newOrder); toast('Order updated.'); await refresh() } catch (err) { toast2(err instanceof Error ? err.message : 'Could not reorder.') }
                      }}>↓</button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h3 className="flex items-center gap-2 text-[14px] font-bold text-fg"><Trophy className="size-4 text-[#8a6d2f]" /> Verify finishers</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">Record a finisher only from organiser verification of completion — never from attendance or registration alone. Verification is audited and notifies the member once. On the next Passport load it generates RAMBLER Finisher / 2-Time / 3-Time badges automatically.</p>
              <div className="mt-3 space-y-3">
                <MemberPicker label="Member who completed the expedition" onPick={(sub, name) => { setFinisherSub(sub); setFinisherName(name) }} />
                {finisherSub && <p className="text-[12.5px] text-fg">Selected: <span className="font-semibold">{finisherName}</span></p>}
                <Field label="Verified completion date" hint="Date format: DD/MM/YYYY (Day/Month/Year).">
                  <DateInput value={completedOn} onChange={setCompletedOn} />
                </Field>
                <Button type="button" disabled={!finisherSub || !completedOn} onClick={async () => {
                  try { await verifyRamblerFinisher(current.id, { hikerSub: finisherSub, completedOn }); toast(`${finisherName} verified as a RAMBLER ${current.year} finisher.`); setFinisherSub(''); setFinisherName(''); setCompletedOn(''); await refresh() }
                  catch (e) { toast2(e instanceof Error ? e.message : 'Could not verify finisher.') }
                }}><ShieldCheck className="size-4" /> Verify completion</Button>
              </div>
              {finishersAdmin.data && finishersAdmin.data.finishers.length > 0 && (
                <ul className="mt-4 space-y-1.5 text-[12.5px]">
                  {finishersAdmin.data.finishers.map((f) => (
                    <li key={f.sub} className="flex items-center gap-2">
                      <span className="font-semibold text-fg">{f.name}</span>
                      <span className="text-muted">· {formatIsoDmy(f.completedOn)}{f.revokedAt ? ' · revoked' : ''}</span>
                      {!f.revokedAt && <button type="button" className="ml-auto text-red-600 hover:underline" onClick={() => setRevokeTarget({ sub: f.sub, name: f.name })}>Revoke</button>}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 flex items-center gap-1.5 text-[11.5px] text-muted"><Badge tone="neutral">Audited</Badge> Revoking keeps the record and its reason; it never deletes history.</p>
            </section>
          </div>
        </>
      )}

      <Dialog
        open={Boolean(revokeTarget)}
        title={revokeTarget ? `Revoke ${revokeTarget.name}’s finisher record?` : 'Revoke finisher'}
        description="The verified record stays in the audit history with your reason. Their RAMBLER badge award should then be revoked through badge management if it was already earned."
        width={460}
        onClose={() => setRevokeTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRevokeTarget(null)}>Cancel</Button>
            <Button variant="danger" disabled={!revokeReason.trim()} onClick={async () => {
              if (!current || !revokeTarget) return
              try { await revokeRamblerFinisher(current.id, { hikerSub: revokeTarget.sub, reason: revokeReason.trim() }); toast('Finisher verification revoked (audited).'); setRevokeTarget(null); setRevokeReason(''); await refresh() }
              catch (e) { toast2(e instanceof Error ? e.message : 'Could not revoke.') }
            }}>Revoke verification</Button>
          </>
        }
      >
        <Field label="Reason (required, kept in the audit log)">
          <Textarea value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} rows={2} placeholder="Why is this verification being revoked?" />
        </Field>
      </Dialog>

      {isMaster && (
        <div className="mt-6 border-t border-line pt-5">
          <h3 className="text-[14px] font-bold text-fg">Historical CSV import</h3>
          <p className="mt-1 text-[12px] text-muted">Download the template, fill in historical edition data, then upload for preview before importing. Master Admin only. Maximum 1 MB and 500 rows.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href="/api/rambler/import/template" className="inline-flex h-9 items-center rounded-control border border-line px-3.5 text-[13px] font-semibold text-fg hover:bg-raised" download>Download CSV template</a>
          </div>
          <div className="mt-3">
            <textarea
              value={importCsv}
              onChange={(e) => setImportCsv(e.target.value)}
              placeholder="Paste CSV content here, or upload a file..."
              className="w-full rounded-control border border-line bg-surface p-3 text-[12px] font-mono"
              rows={6}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                if (file.size > 1_000_000) {
                  toast2('CSV file is larger than 1 MB.')
                  e.target.value = ''
                  return
                }
                const text = await file.text()
                setImportCsv(text)
              }}
              className="max-w-full text-[12px]"
            />
            <Button
              size="sm"
              disabled={importBusy || !importCsv.trim()}
              onClick={async () => {
                setImportBusy(true)
                setImportResult(null)
                setImportActions({})
                setConfirmReplaceAll(false)
                try {
                  const preview = await previewRamblerImport(importCsv)
                  setImportPreview(preview)
                  if (preview.parseErrors && preview.parseErrors.length > 0) toast2('The CSV file has errors. Fix them before importing.')
                } catch (err) {
                  toast2(err instanceof Error ? err.message : 'Preview failed')
                } finally { setImportBusy(false) }
              }}
            >Preview import</Button>
          </div>

          {importPreview && (
            <div className="mt-4">
              <p className="text-[13px] font-semibold text-fg">{importPreview.valid} of {importPreview.total} rows valid</p>
              {hasParseErrors && (
                <p className="mt-1 text-[12px] text-red-600">{importPreview.parseErrors.join(' ')}</p>
              )}
              {hasInvalidRows && (
                <p className="mt-1 text-[12px] text-red-600">Fix all row errors before importing. No row will be written until every row is valid.</p>
              )}
              <div className="mt-2 max-h-64 overflow-auto rounded-control border border-line">
                <table className="w-full text-[11.5px]">
                  <thead className="bg-raised">
                    <tr>
                      <th className="px-2 py-1 text-left">Row</th>
                      <th className="px-2 py-1 text-left">Year</th>
                      <th className="px-2 py-1 text-left">Name</th>
                      <th className="px-2 py-1 text-left">Status</th>
                      <th className="px-2 py-1 text-left">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importPreview.rows.map((r: any, i: number) => (
                      <tr key={i} className={r.valid ? '' : 'bg-red-50 dark:bg-red-900/20'}>
                        <td className="px-2 py-1">{r.rowIndex}</td>
                        <td className="px-2 py-1">{r.data.year}</td>
                        <td className="px-2 py-1">{r.data.name || `RAMBLER ${r.data.year}`}</td>
                        <td className="px-2 py-1">
                          {r.errors.length > 0 ? <span className="text-red-600">{r.errors.join(', ')}</span> :
                           r.duplicate ? <span className="text-amber-600">{r.duplicate.exact ? 'Duplicate' : 'Possible duplicate'}: {r.duplicate.name}</span> :
                           <span className="text-green-600">OK</span>}
                          {r.warnings?.length > 0 && <div className="text-[11px] text-amber-600">{r.warnings.join(', ')}</div>}
                        </td>
                        <td className="px-2 py-1">
                          {r.valid && (
                            <select
                              className="rounded border border-line bg-surface px-1 py-0.5 text-[11px]"
                              value={importActions[r.rowIndex] || (r.duplicate ? 'skip' : 'create')}
                              onChange={(e) => setImportActions((prev) => ({ ...prev, [r.rowIndex]: e.target.value }))}
                            >
                              {r.duplicate?.exact ? <option value="replace">Replace</option> : <option value="create">Create</option>}
                              <option value="skip">Skip</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={importBlocked}
                  onClick={async () => {
                    setImportBusy(true)
                    try {
                      const rows = importPreview.rows
                        .map((r: any) => {
                          if (!r.valid) return { data: r.data, skip: false }
                          const action = importActions[r.rowIndex] || (r.duplicate ? 'skip' : 'create')
                          if (action === 'skip') return { data: r.data, skip: true }
                          if (action === 'replace') {
                            if (r.duplicate?.exact && confirmReplaceAll) {
                              return { data: r.data, skip: false, replaceId: r.duplicate.id, confirmReplace: true }
                            }
                            return { data: r.data, skip: true }
                          }
                          return { data: r.data, skip: false }
                        })
                      const result = await executeRamblerImport(rows)
                      setImportResult(result)
                      setImportPreview(null)
                      setImportActions({})
                      setConfirmReplaceAll(false)
                      await refresh()
                      if (result.rolledBack) toast2('Import failed. All changes were rolled back.')
                      else if (result.rejected) toast2('Import rejected. Fix the row errors and try again.')
                      else toast(`Import complete: ${result.summary.created} created, ${result.summary.replaced} replaced, ${result.summary.skipped} skipped, ${result.summary.errors} errors.`)
                    } catch (err) {
                      toast2(err instanceof Error ? err.message : 'Import failed')
                    } finally { setImportBusy(false) }
                  }}>Import valid rows</Button>
                <label className="flex items-center gap-1.5 text-[12px] text-muted">
                  <input type="checkbox" checked={confirmReplaceAll} onChange={(e) => setConfirmReplaceAll(e.target.checked)} />
                  Confirm replacements
                </label>
                {pendingReplace && !confirmReplaceAll && (
                  <span className="text-[12px] text-amber-600">Tick Confirm replacements before importing. Replacement overwrites the matched edition and keeps its ID and linked hike.</span>
                )}
                <Button size="sm" variant="ghost" onClick={() => { setImportPreview(null); setImportResult(null); setImportActions({}); setConfirmReplaceAll(false) }}>Clear</Button>
              </div>
            </div>
          )}

          {importResult && (
            <div className="mt-3 rounded-control border border-line bg-raised p-3 text-[12.5px]">
              <p className="font-semibold">Import summary</p>
              <p>Created: {importResult.summary.created} · Replaced: {importResult.summary.replaced} · Skipped: {importResult.summary.skipped} · Errors: {importResult.summary.errors}</p>
              {importResult.rolledBack && (
                <p className="mt-1 text-red-600">The import failed and all changes were rolled back.</p>
              )}
              {importResult.results?.some((r: any) => r.status === 'error') && (
                <ul className="mt-1 list-disc pl-4 text-[12px] text-red-600">
                  {importResult.results.filter((r: any) => r.status === 'error').slice(0, 10).map((r: any) => (
                    <li key={r.rowIndex}>Row {r.rowIndex}: {r.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

    </Card>
  )
}
