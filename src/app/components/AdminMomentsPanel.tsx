import { useQuery } from '@tanstack/react-query'
import {
  Archive,
  CalendarClock,
  Eye,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'

import {
  MOMENT_CATEGORIES,
  MOMENT_CATEGORY_LABEL,
  MOMENT_STATUSES,
  MOMENT_STATUS_LABEL,
  MOMENT_TAGLINE,
  momentMissingFields,
  type Moment,
  type MomentInput,
  type MomentStatus,
} from '../../shared/moments'
import { api } from '../lib/api'
import { cx } from '../lib/cx'
import { formatDateDMY } from '../lib/format'
import { useMomentMutations, useMomentsAdmin } from '../lib/moments-api'
import { DateInput, DateTimeInput } from './date-field'
import {
  MomentCategoryPill,
  MomentCover,
  MomentDateLabel,
  MomentStory,
} from './MomentVisuals'
import { Button, ConfirmDialog, Field, Input, Select, Skeleton, Textarea, useToast } from './ui'

interface MomentForm {
  id: string | null
  status: MomentStatus
  title: string
  category: string
  summary: string
  body: string
  coverKey: string | null
  coverUrl: string | null
  photoKeys: string[]
  photoUrls: string[]
  externalUrl: string
  tripId: string
  momentDate: string // YYYY-MM-DD
  publishAt: string // YYYY-MM-DDTHH:mm
  publishEndAt: string
  featuredFrom: string
  featuredUntil: string
  homepageFeatured: boolean
  isFeatured: boolean
  momentOfMonth: boolean
  showUpcoming: boolean
}

const pad = (value: number) => String(value).padStart(2, '0')

function toLocalInput(ms: number | null | undefined): string {
  if (!ms) return ''
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function localToMs(value: string): number | null {
  if (!value.trim()) return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

function isoDate(ms: number | null | undefined): string {
  if (!ms) return ''
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dateIsoToMs(value: string): number | null {
  if (!value.trim()) return null
  const ms = new Date(`${value}T12:00:00`).getTime()
  return Number.isFinite(ms) ? ms : null
}

function emptyForm(): MomentForm {
  return {
    id: null,
    status: 'draft',
    title: '',
    category: 'family',
    summary: '',
    body: '',
    coverKey: null,
    coverUrl: null,
    photoKeys: [],
    photoUrls: [],
    externalUrl: '',
    tripId: '',
    momentDate: '',
    publishAt: '',
    publishEndAt: '',
    featuredFrom: '',
    featuredUntil: '',
    homepageFeatured: false,
    isFeatured: false,
    momentOfMonth: false,
    showUpcoming: true,
  }
}

function formFromMoment(moment: Moment): MomentForm {
  return {
    id: moment.id,
    status: moment.status,
    title: moment.title,
    category: moment.category,
    summary: moment.summary,
    body: moment.body,
    coverKey: moment.coverKey,
    coverUrl: moment.coverUrl,
    photoKeys: moment.photoKeys,
    photoUrls: moment.photoUrls,
    externalUrl: moment.externalUrl ?? '',
    tripId: moment.tripId ?? '',
    momentDate: isoDate(moment.momentDate),
    publishAt: toLocalInput(moment.publishAt),
    publishEndAt: toLocalInput(moment.publishEndAt),
    featuredFrom: toLocalInput(moment.featuredFrom),
    featuredUntil: toLocalInput(moment.featuredUntil),
    homepageFeatured: moment.homepageFeatured,
    isFeatured: moment.isFeatured,
    momentOfMonth: moment.momentOfMonth,
    showUpcoming: moment.showUpcoming,
  }
}

function formToInput(form: MomentForm): MomentInput {
  return {
    title: form.title,
    category: form.category,
    summary: form.summary,
    body: form.body,
    coverKey: form.coverKey,
    photoKeys: form.photoKeys,
    externalUrl: form.externalUrl.trim() || null,
    tripId: form.tripId || null,
    momentDate: dateIsoToMs(form.momentDate),
    publishAt: localToMs(form.publishAt),
    publishEndAt: localToMs(form.publishEndAt),
    featuredFrom: localToMs(form.featuredFrom),
    featuredUntil: localToMs(form.featuredUntil),
    homepageFeatured: form.homepageFeatured,
    isFeatured: form.isFeatured,
    momentOfMonth: form.momentOfMonth,
    showUpcoming: form.showUpcoming,
  }
}

function StatusBadge({ status }: { status: MomentStatus }) {
  const tone: Record<MomentStatus, string> = {
    draft: 'border-line-strong bg-surface-2 text-muted',
    scheduled: 'border-warning/30 bg-warning-soft text-warning',
    published: 'border-pine/25 bg-pine/10 text-pine',
    archived: 'border-line bg-surface-2 text-faint',
  }
  return (
    <span className={cx('inline-flex items-center rounded-full border px-2.5 py-1 text-[10.5px] font-semibold', tone[status])}>
      {MOMENT_STATUS_LABEL[status]}
    </span>
  )
}

function PreviewModal({ form, onClose }: { form: MomentForm; onClose: () => void }) {
  const input = formToInput(form)
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:p-8" role="dialog" aria-modal="true" aria-label="Moment preview">
      <div className="mx-auto max-w-[860px] overflow-hidden rounded-card border border-line bg-bg shadow-pop">
        <div className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3">
          <p className="text-[12.5px] font-semibold text-fg">Preview — as visitors will see it</p>
          <Button variant="ghost" size="sm" onClick={onClose}>
            <X className="size-4" /> Close
          </Button>
        </div>
        <article className="p-5 sm:p-8">
          <div className="flex flex-wrap items-center gap-2">
            <MomentCategoryPill category={form.category} />
            {form.isFeatured && (
              <span className="rounded-full bg-pine/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-pine">
                Featured Moment
              </span>
            )}
            {form.momentOfMonth && (
              <span className="rounded-full bg-cta/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-cta">
                Moment of the Month
              </span>
            )}
          </div>
          <h1 className="display mt-3 max-w-[26ch] text-[30px] font-semibold leading-[1.05] tracking-[-0.03em] text-fg sm:text-[40px]">
            {form.title || 'Untitled moment'}
          </h1>
          {form.summary && <p className="mt-2 max-w-[64ch] text-[14px] leading-relaxed text-muted">{form.summary}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <MomentDateLabel momentDate={input.momentDate} />
            <span className="text-[11.5px] text-faint">{MOMENT_CATEGORY_LABEL[form.category] ?? 'Moment'}</span>
          </div>
          <div className="mt-4 overflow-hidden rounded-card border border-line bg-surface-2">
            <div className="relative aspect-[16/9] w-full">
              <MomentCover src={form.coverUrl} alt={form.title || 'Moment'} className="absolute inset-0" />
            </div>
          </div>
          <MomentStory body={form.body} className="mt-5" />
          {!form.body && <p className="mt-5 text-[12.5px] text-faint">The full story has not been written yet.</p>}
          {form.externalUrl && <p className="mt-4 text-[12.5px] text-accent">Reference link: {form.externalUrl}</p>}
          {input.tripId && <p className="mt-2 text-[12.5px] text-pine">Related hike or event attached.</p>}
          <p className="mt-6 text-[12px] italic text-muted">{MOMENT_TAGLINE}</p>
        </article>
      </div>
    </div>
  )
}

export function AdminMomentsPanel() {
  const toast = useToast()
  const { data, isLoading } = useMomentsAdmin()
  const mutations = useMomentMutations()
  const [statusFilter, setStatusFilter] = useState<'all' | MomentStatus>('all')
  const [form, setForm] = useState<MomentForm | null>(null)
  const [preview, setPreview] = useState<MomentForm | null>(null)
  const [confirm, setConfirm] = useState<{ action: 'archive' | 'restore' | 'unpublish'; moment: Moment } | null>(null)
  const [uploading, setUploading] = useState<'cover' | 'photos' | null>(null)
  const coverInput = useRef<HTMLInputElement>(null)
  const photosInput = useRef<HTMLInputElement>(null)

  const trips = useQuery({
    queryKey: ['moments', 'trip-options'],
    queryFn: async () => {
      const [upcoming, past] = await Promise.all([
        api<{ items: { id: string; title: string; meetAt: number }[] }>('/trips?scope=upcoming&pageSize=100'),
        api<{ items: { id: string; title: string; meetAt: number }[] }>('/trips?scope=past&pageSize=100'),
      ])
      const seen = new Set<string>()
      const all = [...(upcoming.items ?? []), ...(past.items ?? [])].filter((trip) => {
        if (!trip?.id || seen.has(trip.id)) return false
        seen.add(trip.id)
        return true
      })
      return all.sort((a, b) => (b.meetAt ?? 0) - (a.meetAt ?? 0))
    },
    staleTime: 120_000,
  })

  const items = data?.items ?? []
  const counts = data?.counts ?? { draft: 0, published: 0, scheduled: 0, archived: 0 }
  const filtered = useMemo(
    () => (statusFilter === 'all' ? items : items.filter((moment) => moment.status === statusFilter)),
    [items, statusFilter],
  )

  const patch = (changes: Partial<MomentForm>) => setForm((current) => (current ? { ...current, ...changes } : current))

  const save = async (silent = false): Promise<Moment | null> => {
    if (!form) return null
    const input = formToInput(form)
    try {
      const saved = form.id
        ? await mutations.update.mutateAsync({ id: form.id, input })
        : await mutations.create.mutateAsync(input)
      setForm((current) => (current ? { ...current, id: saved.id, status: saved.status, publishAt: current.publishAt || toLocalInput(saved.publishAt), publishEndAt: current.publishEndAt || toLocalInput(saved.publishEndAt) } : current))
      if (!silent) toast('Moment saved')
      return saved
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save the moment', 'danger')
      return null
    }
  }

  const runAction = async (momentId: string, action: 'publish' | 'schedule' | 'unpublish' | 'archive' | 'restore', publishAtMs?: number | null) => {
    try {
      const updated = await mutations.action.mutateAsync({ id: momentId, action, publishAt: publishAtMs })
      setForm((current) => (current && current.id === updated.id ? formFromMoment(updated) : current))
      toast(
        action === 'publish'
          ? 'Moment published'
          : action === 'schedule'
            ? 'Moment scheduled'
            : action === 'unpublish'
              ? 'Moment moved back to draft'
              : action === 'archive'
                ? 'Moment archived. Its story and photographs are preserved.'
                : 'Moment restored',
      )
      return updated
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Action failed', 'danger')
      return null
    }
  }

  const publishNow = async () => {
    if (!form) return
    const saved = await save(true)
    if (!saved) return
    const until = localToMs(form.publishEndAt)
    if (until && until <= Date.now()) {
      toast('The publication end date is in the past. Clear it or set a future end date.', 'danger')
      return
    }
    await runAction(saved.id, 'publish')
  }

  const schedulePost = async () => {
    if (!form) return
    const at = localToMs(form.publishAt)
    if (!at) {
      toast('Set a publication start date and time, then choose Schedule.', 'danger')
      return
    }
    if (at <= Date.now()) {
      toast('The schedule time must be in the future. Use Publish to publish now.', 'danger')
      return
    }
    const saved = await save(true)
    if (!saved) return
    await runAction(saved.id, 'schedule', at)
  }

  const uploadCover = async (file: File | undefined) => {
    if (!file || !form) return
    setUploading('cover')
    try {
      const uploaded = await mutations.upload.mutateAsync(file)
      patch({ coverKey: uploaded.key, coverUrl: uploaded.url })
      toast('Cover photograph uploaded')
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Upload failed', 'danger')
    } finally {
      setUploading(null)
      if (coverInput.current) coverInput.current.value = ''
    }
  }

  const uploadPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0 || !form) return
    setUploading('photos')
    try {
      const keys = [...form.photoKeys]
      const urls = [...form.photoUrls]
      for (const file of Array.from(files)) {
        const uploaded = await mutations.upload.mutateAsync(file)
        keys.push(uploaded.key)
        urls.push(uploaded.url)
      }
      patch({ photoKeys: keys, photoUrls: urls })
      toast('Photographs uploaded')
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Upload failed', 'danger')
    } finally {
      setUploading(null)
      if (photosInput.current) photosInput.current.value = ''
    }
  }

  const requiredMissing = form ? momentMissingFields(formToInput(form)) : []
  const busy = mutations.create.isPending || mutations.update.isPending || mutations.action.isPending

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">
            <Sparkles className="size-3.5" aria-hidden /> The Adventur Next Moments
          </p>
          <p className="mt-1 max-w-[70ch] text-[12.5px] leading-relaxed text-muted">
            Create editorial stories and celebrations. Drafts, scheduled posts and archived stories stay out of public view. Archiving never
            deletes a story or its photographs.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            setForm(emptyForm())
            setPreview(null)
          }}
        >
          <Plus className="size-4" /> Create New Moment
        </Button>
      </div>

      {form && (
        <section className="rounded-card border border-line bg-surface p-4 shadow-card sm:p-5" aria-label="Moment editor">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-semibold text-fg">{form.id ? 'Edit moment' : 'New moment'}</h3>
              {form.id && <StatusBadge status={form.status} />}
              {requiredMissing.length > 0 && (
                <span className="text-[11.5px] text-warning">To publish, add: {requiredMissing.join(', ')}</span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => setPreview(form)}>
                <Eye className="size-3.5" /> Preview
              </Button>
              <Button variant="secondary" size="sm" onClick={() => void save()} loading={mutations.create.isPending || mutations.update.isPending} disabled={busy}>
                Save {form.status === 'published' ? 'changes' : 'draft'}
              </Button>
              <Button variant="primary" size="sm" onClick={() => void publishNow()} disabled={busy || requiredMissing.length > 0}>
                <Send className="size-3.5" /> Publish
              </Button>
              <Button variant="secondary" size="sm" onClick={() => void schedulePost()} disabled={busy || requiredMissing.length > 0}>
                <CalendarClock className="size-3.5" /> Schedule
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setForm(null)}>
                <X className="size-3.5" /> Close
              </Button>
            </div>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
            {/* Content */}
            <div className="space-y-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">Content</p>
              <Field label="Title">
                <Input value={form.title} maxLength={160} onChange={(e) => patch({ title: e.target.value })} placeholder="New Year celebrations at the top of the ridge" />
              </Field>
              <Field label="Category">
                <Select value={form.category} onChange={(e) => patch({ category: e.target.value })}>
                  {MOMENT_CATEGORIES.map((cat) => (
                    <option key={cat.key} value={cat.key}>
                      {cat.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Short introduction" hint="One or two sentences shown on cards and at the top of the story.">
                <Textarea value={form.summary} rows={2} maxLength={500} onChange={(e) => patch({ summary: e.target.value })} />
              </Field>
              <Field label="Full story" hint="Leave a blank line between paragraphs.">
                <Textarea value={form.body} rows={10} maxLength={20000} onChange={(e) => patch({ body: e.target.value })} />
              </Field>

              <div>
                <p className="mb-1 text-[12px] font-medium text-fg">Main cover photograph</p>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="h-24 w-36 overflow-hidden rounded-tile border border-line bg-surface-2">
                    <MomentCover src={form.coverUrl} alt="Cover preview" sizes="144px" />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <input
                      ref={coverInput}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                      className="hidden"
                      onChange={(e) => void uploadCover(e.target.files?.[0])}
                    />
                    <Button variant="secondary" size="sm" onClick={() => coverInput.current?.click()} loading={uploading === 'cover'}>
                      <Upload className="size-3.5" /> Upload cover
                    </Button>
                    {form.coverKey && (
                      <Button variant="ghost" size="sm" onClick={() => patch({ coverKey: null, coverUrl: null })}>
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-[11px] text-faint">JPEG, PNG, WebP, GIF or AVIF, up to 12 MB. Without a photograph, a clearly labelled editorial illustration is used.</p>
              </div>

              <div>
                <p className="mb-1 text-[12px] font-medium text-fg">Additional photographs</p>
                <input
                  ref={photosInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                  multiple
                  className="hidden"
                  onChange={(e) => void uploadPhotos(e.target.files)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => photosInput.current?.click()} loading={uploading === 'photos'}>
                    <ImagePlus className="size-3.5" /> Add photographs
                  </Button>
                  <span className="text-[11.5px] text-faint">{form.photoKeys.length} attached (max 12)</span>
                </div>
                {form.photoUrls.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {form.photoUrls.map((url, index) => (
                      <div key={url} className="relative h-16 w-20 overflow-hidden rounded-tile border border-line bg-surface-2">
                        <img src={url} alt={`Additional photograph ${index + 1}`} className="h-full w-full object-cover" />
                        <button
                          type="button"
                          aria-label="Remove photograph"
                          onClick={() =>
                            patch({
                              photoKeys: form.photoKeys.filter((_, i) => i !== index),
                              photoUrls: form.photoUrls.filter((_, i) => i !== index),
                            })
                          }
                          className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-black/65 text-white"
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <Field label="External reference link (optional)" hint="Starts with http:// or https://">
                <Input value={form.externalUrl} maxLength={500} placeholder="https://..." onChange={(e) => patch({ externalUrl: e.target.value })} />
              </Field>

              <Field label="Related ADVENTUR NEXT hike or event (optional)">
                <Select value={form.tripId} onChange={(e) => patch({ tripId: e.target.value })}>
                  <option value="">No linked hike or event</option>
                  {(trips.data ?? []).map((trip) => (
                    <option key={trip.id} value={trip.id}>
                      {formatDateDMY(trip.meetAt)} · {trip.title}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            {/* Dates and display */}
            <div className="space-y-4">
              <div className="space-y-3">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">Dates</p>
                <Field label="Event or celebration date" hint="Separate from publication dates. For example, New Year's Day.">
                  <DateInput value={form.momentDate} onChange={(value) => patch({ momentDate: value })} />
                </Field>
                <Field label="Publication start date and time" hint="Used to schedule the post, or to record when it starts showing.">
                  <DateTimeInput value={form.publishAt} onChange={(value) => patch({ publishAt: value })} wrapperClassName="flex flex-wrap gap-2" />
                </Field>
                <Field label="Publication end date and time (optional)" hint="After this time the post stops showing publicly but stays in the archive.">
                  <DateTimeInput value={form.publishEndAt} onChange={(value) => patch({ publishEndAt: value })} wrapperClassName="flex flex-wrap gap-2" />
                </Field>
                <Field label="Featured display start (optional)">
                  <DateTimeInput value={form.featuredFrom} onChange={(value) => patch({ featuredFrom: value })} wrapperClassName="flex flex-wrap gap-2" />
                </Field>
                <Field label="Featured display end (optional)">
                  <DateTimeInput value={form.featuredUntil} onChange={(value) => patch({ featuredUntil: value })} wrapperClassName="flex flex-wrap gap-2" />
                </Field>
              </div>

              <div className="space-y-2 rounded-tile border border-line bg-surface-2/50 p-3">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">Display settings</p>
                {(
                  [
                    ['homepageFeatured', 'Feature on homepage', 'Show this moment in the homepage Moments section.'],
                    ['isFeatured', 'Select as Featured Moment', 'The large editorial story. Only one moment is featured at a time.'],
                    ['momentOfMonth', 'Select as Moment of the Month', 'Highlighted on the homepage and Moments page. Only one at a time.'],
                    ['showUpcoming', 'Show in the upcoming collection', 'Hide it from upcoming lists when the date is not an upcoming celebration.'],
                  ] as const
                ).map(([key, label, hint]) => (
                  <label key={key} className="flex items-start gap-2.5 text-[12.5px]">
                    <input
                      type="checkbox"
                      checked={Boolean(form[key])}
                      onChange={(e) => patch({ [key]: e.target.checked } as Partial<MomentForm>)}
                      className="mt-0.5 size-4 rounded border-line-strong"
                    />
                    <span>
                      <span className="block font-medium text-fg">{label}</span>
                      <span className="block text-[11.5px] leading-relaxed text-muted">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>

              <div className="rounded-tile border border-line bg-surface-2/50 p-3">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">Publication status</p>
                <p className="mt-1 text-[12.5px] text-fg">
                  {form.status === 'archived'
                    ? 'Archived — hidden from public pages, kept in the archive.'
                    : form.status === 'published'
                      ? 'Published — visible to everyone while inside its publication window.'
                      : form.status === 'scheduled'
                        ? `Scheduled${form.publishAt ? ` for ${formatDateDMY(localToMs(form.publishAt) ?? 0)}` : ''} — publishes automatically.`
                        : 'Draft — visible to admins only.'}
                </p>
                {form.id && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {form.status === 'published' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setConfirm({ action: 'unpublish', moment: { ...(items.find((i) => i.id === form.id) as Moment) } })}
                      >
                        Unpublish
                      </Button>
                    )}
                    {form.status !== 'archived' && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setConfirm({ action: 'archive', moment: { ...(items.find((i) => i.id === form.id) as Moment) } })}
                      >
                        <Archive className="size-3.5" /> Archive
                      </Button>
                    )}
                    {form.status === 'archived' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setConfirm({ action: 'restore', moment: { ...(items.find((i) => i.id === form.id) as Moment) } })}
                      >
                        <RotateCcw className="size-3.5" /> Restore archived post
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Dashboard */}
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Moment status">
        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'all'}
          onClick={() => setStatusFilter('all')}
          className={cx(
            'h-8 rounded-control px-3 text-[12.5px] font-medium transition-colors',
            statusFilter === 'all' ? 'bg-pine text-white' : 'border border-line-strong bg-surface text-muted hover:text-fg',
          )}
        >
          All Posts ({items.length})
        </button>
        {MOMENT_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            role="tab"
            aria-selected={statusFilter === status}
            onClick={() => setStatusFilter(status)}
            className={cx(
              'h-8 rounded-control px-3 text-[12.5px] font-medium transition-colors',
              statusFilter === status ? 'bg-pine text-white' : 'border border-line-strong bg-surface text-muted hover:text-fg',
            )}
          >
            {MOMENT_STATUS_LABEL[status]} ({counts[status] ?? 0})
          </button>
        ))}
      </div>

      {isLoading ? (
        <Skeleton className="h-40 rounded-card" />
      ) : filtered.length === 0 ? (
        <p className="rounded-card border border-dashed border-line-strong bg-surface-2/40 p-6 text-center text-[12.5px] text-muted">
          {statusFilter === 'all' ? 'No moments yet. Use Create New Moment to write the first one.' : `No ${MOMENT_STATUS_LABEL[statusFilter].toLowerCase()} moments.`}
        </p>
      ) : (
        <ul className="space-y-2">
          {filtered.map((moment) => (
            <li key={moment.id} className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-3 shadow-card">
              <div className="h-16 w-24 shrink-0 overflow-hidden rounded-tile border border-line bg-surface-2">
                <MomentCover src={moment.coverUrl} alt={moment.title} sizes="96px" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-[13.5px] font-semibold text-fg">{moment.title}</p>
                  <StatusBadge status={moment.status} />
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted">
                  <span>{MOMENT_CATEGORY_LABEL[moment.category] ?? 'Moment'}</span>
                  {moment.momentDate && <span>· {formatDateDMY(moment.momentDate)}</span>}
                  {moment.isFeatured && <span>· Featured</span>}
                  {moment.momentOfMonth && <span>· Moment of the Month</span>}
                  {moment.homepageFeatured && <span>· Homepage</span>}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => setPreview(formFromMoment(moment))}>
                  <Eye className="size-3.5" /> Preview
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setForm(formFromMoment(moment))}>
                  <Pencil className="size-3.5" /> Edit
                </Button>
                {moment.status === 'archived' ? (
                  <Button variant="secondary" size="sm" onClick={() => setConfirm({ action: 'restore', moment })}>
                    <RotateCcw className="size-3.5" /> Restore
                  </Button>
                ) : (
                  <>
                    {moment.status !== 'published' && (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={momentMissingFields(moment).length > 0 || busy}
                        title={momentMissingFields(moment).length > 0 ? `Add ${momentMissingFields(moment).join(', ')} first` : undefined}
                        onClick={() => void runAction(moment.id, 'publish')}
                      >
                        <Send className="size-3.5" /> Publish
                      </Button>
                    )}
                    {moment.status === 'published' && (
                      <Button variant="secondary" size="sm" onClick={() => setConfirm({ action: 'unpublish', moment })}>
                        Unpublish
                      </Button>
                    )}
                    <Button variant="danger" size="sm" onClick={() => setConfirm({ action: 'archive', moment })}>
                      <Archive className="size-3.5" /> Archive
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {preview && <PreviewModal form={preview} onClose={() => setPreview(null)} />}

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return
          void runAction(confirm.moment.id, confirm.action).then(() => setConfirm(null))
        }}
        loading={mutations.action.isPending}
        title={
          confirm?.action === 'archive'
            ? 'Archive this moment?'
            : confirm?.action === 'unpublish'
              ? 'Move this moment back to draft?'
              : 'Restore this archived moment?'
        }
        description={
          confirm?.action === 'archive'
            ? 'The story and its photographs stay saved for the historical archive. It will no longer appear publicly.'
            : confirm?.action === 'unpublish'
              ? 'It will stop showing publicly until you publish it again. Nothing is deleted.'
              : 'The moment returns to its status before it was archived.'
        }
        confirmLabel={confirm?.action === 'archive' ? 'Archive' : confirm?.action === 'unpublish' ? 'Unpublish' : 'Restore'}
      />
    </div>
  )
}
