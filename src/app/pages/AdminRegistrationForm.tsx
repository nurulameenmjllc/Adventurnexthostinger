import { ArrowDown, ArrowUp, Eye, Lock, Monitor, Plus, RotateCcw, Save, Smartphone, Trash2, Upload } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'

import {
  DynamicRegistrationFields,
  type RegistrationValues,
} from '../components/DynamicRegistrationFields'
import { Button, ConfirmDialog, Dialog, Field, Input, PageHeader, Select, Textarea, useToast } from '../components/ui'
import { formatDateTimeDMY } from '../lib/format'
import {
  publishRegistrationForm,
  resetRegistrationDraft,
  restoreRegistrationForm,
  saveRegistrationDraft,
  useMe,
  useRegistrationFormAdmin,
} from '../lib/api'
import {
  CORE_REQUIRED_KEYS,
  FIELD_TYPE_LABELS,
  isOptionType,
  sanitizeRegistrationForm,
  type RegistrationField,
  type RegistrationFieldType,
  type RegistrationFormConfig,
} from '../../shared/registration-form'

const NEW_FIELD_TYPES: RegistrationFieldType[] = [
  'short_text', 'long_text', 'number', 'date', 'email', 'phone_international', 'whatsapp_international',
  'select', 'multi_select', 'radio', 'checkbox', 'yes_no', 'file', 'photo',
]

function slugify(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'question'
}

type DraftState = {
  fields: RegistrationField[]
  savedAt: number | null
  publishedVersion: number
}

function sectionOrderOf(fields: RegistrationField[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const field of fields) {
    const name = field.section.trim() || 'Member details'
    if (!seen.has(name)) {
      seen.add(name)
      out.push(name)
    }
  }
  return out.length ? out : ['Member details']
}

export function AdminRegistrationFormPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { data: me } = useMe()
  const toast = useToast()
  const client = useQueryClient()
  const isAdmin = Boolean(me?.user.isAdmin || me?.user.isMasterAdmin)
  const { data: state, isLoading, error } = useRegistrationFormAdmin(isAdmin)

  const [draft, setDraft] = useState<DraftState | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [previewMode, setPreviewMode] = useState<'both' | 'desktop' | 'mobile'>('both')
  const [newLabel, setNewLabel] = useState('Preferred contact method')
  const [newType, setNewType] = useState<RegistrationFieldType>('short_text')
  const [confirmDelete, setConfirmDelete] = useState<RegistrationField | null>(null)
  const [confirmPublish, setConfirmPublish] = useState(false)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [previewValues, setPreviewValues] = useState<RegistrationValues>({})

  useEffect(() => {
    if (state && !draft) {
      setDraft({
        fields: state.draft.fields.map((f) => ({ ...f })),
        savedAt: state.updatedAt,
        publishedVersion: state.published.version,
      })
    }
  }, [state, draft])

  const fields = draft?.fields ?? []
  const selected = fields.find((f) => f.id === selectedId) ?? fields[0] ?? null

  const dirty = useMemo(() => {
    if (!state || !draft) return false
    return JSON.stringify(draft.fields) !== JSON.stringify(state.draft.fields)
  }, [state, draft])

  const updateField = (id: string, patch: Partial<RegistrationField>) => {
    if (!draft) return
    setDraft({
      ...draft,
      fields: draft.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    })
  }

  const moveField = (id: string, dir: -1 | 1) => {
    if (!draft) return
    const index = draft.fields.findIndex((f) => f.id === id)
    const next = index + dir
    if (index < 0 || next < 0 || next >= draft.fields.length) return
    const copy = [...draft.fields]
    const [item] = copy.splice(index, 1)
    copy.splice(next, 0, item)
    setDraft({ ...draft, fields: copy })
  }

  const addField = () => {
    if (!draft) return
    const label = newLabel.trim()
    if (!label) {
      toast('Give the new field a label first.', 'danger')
      return
    }
    const base = slugify(label)
    let key = `custom_${base}`
    let n = 2
    while (draft.fields.some((f) => f.key === key)) {
      key = `custom_${base}_${n}`
      n += 1
    }
    const optionType = isOptionType(newType)
    const fileType = newType === 'file' || newType === 'photo'
    const field: RegistrationField = {
      id: key,
      key,
      label,
      type: newType,
      required: false,
      enabled: true,
      section: sectionOrderOf(draft.fields)[0] || 'Member details',
      help: '',
      placeholder: '',
      options: optionType ? ['Option 1', 'Option 2'] : [],
      min: newType === 'number' ? 0 : null,
      max: newType === 'number' ? null : null,
      maxSizeMb: fileType ? 5 : 5,
      accept: fileType ? '' : '',
      core: false,
    }
    setDraft({ ...draft, fields: [...draft.fields, field] })
    setSelectedId(field.id)
    toast(`Added “${label}”. Rename it any time — the saved answers stay linked.`)
  }

  const deleteField = (field: RegistrationField) => {
    if (!draft) return
    if (field.core) {
      updateField(field.id, { enabled: false })
      toast('Core field hidden. Its saved values stay on member records.')
      setConfirmDelete(null)
      return
    }
    setDraft({ ...draft, fields: draft.fields.filter((f) => f.id !== field.id) })
    if (selectedId === field.id) setSelectedId(null)
    toast('Field removed from the form. Saved answers are kept hidden on member records.')
    setConfirmDelete(null)
  }

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      if (!draft) throw new Error('No draft to save.')
      const clean = sanitizeRegistrationForm({ version: 1, fields: draft.fields })
      if (!clean) throw new Error('That draft is not valid. Check each field name and its options.')
      return saveRegistrationDraft(clean)
    },
    onSuccess: async (next) => {
      await client.invalidateQueries({ queryKey: ['registration-form-admin'] })
      setDraft({
        fields: next.draft.fields.map((f) => ({ ...f })),
        savedAt: next.updatedAt,
        publishedVersion: next.published.version,
      })
      toast('Draft saved. Members still see the published form.')
    },
    onError: (e: Error) => toast(e.message, 'danger'),
  })

  const publishMutation = useMutation({
    mutationFn: publishRegistrationForm,
    onSuccess: async (next) => {
      await client.invalidateQueries({ queryKey: ['registration-form-admin'] })
      await client.invalidateQueries({ queryKey: ['registration-form'] })
      setDraft({
        fields: next.draft.fields.map((f) => ({ ...f })),
        savedAt: next.updatedAt,
        publishedVersion: next.published.version,
      })
      setConfirmPublish(false)
      toast('Published. The registration form now uses this version.')
    },
    onError: (e: Error) => toast(e.message, 'danger'),
  })

  const restoreMutation = useMutation({
    mutationFn: restoreRegistrationForm,
    onSuccess: async (next) => {
      await client.invalidateQueries({ queryKey: ['registration-form-admin'] })
      await client.invalidateQueries({ queryKey: ['registration-form'] })
      setDraft({
        fields: next.draft.fields.map((f) => ({ ...f })),
        savedAt: next.updatedAt,
        publishedVersion: next.published.version,
      })
      setConfirmRestore(false)
      toast('Previous version restored and published.')
    },
    onError: (e: Error) => toast(e.message, 'danger'),
  })

  const resetMutation = useMutation({
    mutationFn: resetRegistrationDraft,
    onSuccess: async (next) => {
      await client.invalidateQueries({ queryKey: ['registration-form-admin'] })
      setDraft({
        fields: next.draft.fields.map((f) => ({ ...f })),
        savedAt: next.updatedAt,
        publishedVersion: next.published.version,
      })
      toast('Draft discarded. You are back on the published form.')
    },
    onError: (e: Error) => toast(e.message, 'danger'),
  })

  if (!me) return null
  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-[820px] px-5 py-10 sm:px-8">
        <PageHeader title="Hiker registration form" subtitle="This builder is for admins only." />
        <p className="mt-4 rounded-tile border border-line bg-surface p-4 text-[13px] text-muted">
          You need an Admin or Master Admin account to change the registration form. Members still fill in and update their own details as before.
        </p>
      </div>
    )
  }

  if (isLoading || !draft) {
    return (
      <div className="mx-auto max-w-[820px] px-5 py-16 text-center text-[13px] text-muted">
        {error ? 'Could not load the form builder. Refresh and try again.' : 'Loading the registration form…'}
      </div>
    )
  }

  const lockedRequired = (field: RegistrationField) => CORE_REQUIRED_KEYS.includes(field.key) || Boolean(field.lockedRequired)
  const previewConfig: RegistrationFormConfig = {
    version: draft.publishedVersion,
    fields,
  }

  return (
    <div className={embedded ? '' : 'mx-auto max-w-[1120px] px-5 py-8 sm:px-8'}>
      {!embedded && (
        <PageHeader
          title="Hiker registration form customisation"
          subtitle="Add, rename, reorder, enable or hide fields, then save a draft and publish when ready. Renaming a field never changes where its answers are stored, and hiding a field never deletes member data."
        />
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-tile border border-line bg-surface p-3 text-[12.5px] text-muted">
        <span className="metric inline-flex h-6 items-center rounded-full border border-line bg-surface-2 px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em]">
          Live: version {state?.published.version}
        </span>
        <span>{dirty ? 'Draft has unsaved changes.' : 'Draft matches the last save.'}</span>
        {draft.savedAt && <span>Last saved {formatDateTimeDMY(draft.savedAt)}.</span>}
        <span className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={!dirty && !state?.previous} onClick={() => setShowPreview(true)}>
            <Eye className="size-3.5" /> Preview form
          </Button>
          <Button size="sm" variant="secondary" loading={saveDraftMutation.isPending} disabled={!dirty} onClick={() => saveDraftMutation.mutate()}>
            <Save className="size-3.5" /> Save as draft
          </Button>
          <Button size="sm" loading={publishMutation.isPending} disabled={!dirty && JSON.stringify(fields) === JSON.stringify(state?.published.fields)} onClick={() => setConfirmPublish(true)}>
            <Upload className="size-3.5" /> Publish changes
          </Button>
          {state?.previous && (
            <Button size="sm" variant="secondary" loading={restoreMutation.isPending} onClick={() => setConfirmRestore(true)}>
              <RotateCcw className="size-3.5" /> Restore previous version
            </Button>
          )}
          {dirty && (
            <Button size="sm" variant="ghost" loading={resetMutation.isPending} onClick={() => resetMutation.mutate()}>
              Discard draft
            </Button>
          )}
        </span>
      </div>

      <div className="mt-4 rounded-tile border border-line bg-surface p-4">
        <p className="text-[13px] font-semibold">Add a new field</p>
        <p className="mt-0.5 text-[12.5px] text-muted">New questions save into a safe bag on the member record. Nothing already saved is moved or deleted.</p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <Field label="Field label">
              <Input value={newLabel} maxLength={80} placeholder="e.g. Preferred contact method" onChange={(e) => setNewLabel(e.target.value)} />
            </Field>
          </div>
          <div className="min-w-[200px]">
            <Field label="Type">
              <Select value={newType} onChange={(e) => setNewType(e.target.value as RegistrationFieldType)}>
                {NEW_FIELD_TYPES.map((t) => (
                  <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Button onClick={addField}>
            <Plus className="size-4" /> Add field
          </Button>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <section className="rounded-tile border border-line bg-surface p-4">
          <h2 className="text-[14px] font-semibold">Fields in order</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">Use the arrows to move a field. Disabled fields are hidden from new registrations; their saved values stay on member records.</p>
          <div className="mt-3 space-y-2">
            {fields.map((field, index) => {
              const active = selected?.id === field.id
              return (
                <div key={field.id} className={`rounded-tile border p-3 ${active ? 'border-pine/40 bg-pine/[0.04]' : 'border-line'}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSelectedId(field.id)}>
                      <span className="block truncate text-[13px] font-medium">
                        {index + 1}. {field.label || '(no label)'}
                        {field.required && <span className="text-danger"> *</span>}
                      </span>
                      <span className="block text-[11.5px] text-faint">
                        {FIELD_TYPE_LABELS[field.type]} · {field.section}
                        {field.core ? ' · built-in field' : ' · custom question'}
                      </span>
                    </button>
                    <span className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" aria-label={`Move ${field.label} up`} disabled={index === 0} onClick={() => moveField(field.id, -1)}>
                        <ArrowUp className="size-3.5" />
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Move ${field.label} down`} disabled={index === fields.length - 1} onClick={() => moveField(field.id, 1)}>
                        <ArrowDown className="size-3.5" />
                      </Button>
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[12.5px]">
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={field.enabled} onChange={(e) => updateField(field.id, { enabled: e.target.checked })} className="size-4 accent-pine" />
                      Shown on the form
                    </label>
                    <label className={`inline-flex items-center gap-1.5 ${lockedRequired(field) ? 'text-faint' : ''}`}>
                      <input
                        type="checkbox"
                        checked={field.required}
                        disabled={lockedRequired(field)}
                        onChange={(e) => updateField(field.id, { required: e.target.checked })}
                        className="size-4 accent-pine"
                      />
                      Mandatory
                      {lockedRequired(field) && <Lock className="size-3.5" aria-label="Always mandatory for safety" />}
                    </label>
                    <span className="ml-auto">
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(field)}>
                        <Trash2 className="size-3.5" /> {field.core ? 'Hide instead' : 'Delete'}
                      </Button>
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <div className="space-y-4">
          {selected && (
            <section className="rounded-tile border border-line bg-surface p-4">
              <h2 className="text-[14px] font-semibold">Edit field</h2>
              <p className="mt-0.5 text-[12px] text-muted">
                {selected.core ? 'Built-in field. Changing the label is safe — answers stay linked to this field.' : 'Custom question. Renaming the label is safe — answers stay linked by the hidden key.'}
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Label">
                  <Input value={selected.label} maxLength={80} onChange={(e) => updateField(selected.id, { label: e.target.value })} />
                </Field>
                <Field label="Section">
                  <Input value={selected.section} maxLength={60} placeholder="Member details" onChange={(e) => updateField(selected.id, { section: e.target.value.trim() || 'Member details' })} />
                </Field>
                <Field label="Placeholder text">
                  <Input value={selected.placeholder} maxLength={120} placeholder="Shown inside the box" onChange={(e) => updateField(selected.id, { placeholder: e.target.value })} />
                </Field>
                <Field label="Type" hint={selected.core ? 'Built-in fields keep their type so saved answers stay valid.' : undefined}>
                  <Select value={selected.type} disabled={selected.core} onChange={(e) => updateField(selected.id, { type: e.target.value as RegistrationFieldType })}>
                    {Object.entries(FIELD_TYPE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="mt-3">
                <Field label="Description / instructions" hint="Shown under the label to help the member answer.">
                  <Textarea rows={2} value={selected.help} maxLength={300} onChange={(e) => updateField(selected.id, { help: e.target.value })} />
                </Field>
              </div>

              {(isOptionType(selected.type) || selected.options.length > 0) && (
                <div className="mt-4 rounded-tile border border-line bg-surface-2/40 p-3">
                  <p className="text-[12.5px] font-semibold">Choices</p>
                  <p className="mt-0.5 text-[12px] text-muted">One choice per line. Members pick from these exact words.</p>
                  <div className="mt-2 space-y-1.5">
                    {selected.options.map((option, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Input value={option} maxLength={120} onChange={(e) => {
                          const next = [...selected.options]
                          next[i] = e.target.value
                          updateField(selected.id, { options: next })
                        }} />
                        <Button size="sm" variant="ghost" aria-label={`Remove choice ${option}`} onClick={() => updateField(selected.id, { options: selected.options.filter((_, x) => x !== i) })}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    ))}
                    <Button size="sm" variant="secondary" onClick={() => updateField(selected.id, { options: [...selected.options, ''] })}>
                      <Plus className="size-3.5" /> Add choice
                    </Button>
                  </div>
                </div>
              )}

              {(selected.type === 'number') && (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Field label="Minimum value">
                    <Input type="number" value={selected.min === null || selected.min === undefined ? '' : String(selected.min)} placeholder="No minimum" onChange={(e) => updateField(selected.id, { min: e.target.value === '' ? null : Number(e.target.value) })} />
                  </Field>
                  <Field label="Maximum value">
                    <Input type="number" value={selected.max === null || selected.max === undefined ? '' : String(selected.max)} placeholder="No maximum" onChange={(e) => updateField(selected.id, { max: e.target.value === '' ? null : Number(e.target.value) })} />
                  </Field>
                </div>
              )}

              {(selected.type === 'file' || selected.type === 'photo') && (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <Field label="Accepted file types" hint="Leave blank for images and common documents.">
                    <Input value={selected.accept} maxLength={200} placeholder="image/png,image/jpeg,.pdf" onChange={(e) => updateField(selected.id, { accept: e.target.value })} />
                  </Field>
                  <Field label="Maximum size (MB)">
                    <Input type="number" min={1} max={50} value={String(selected.maxSizeMb)} onChange={(e) => updateField(selected.id, { maxSizeMb: Math.max(1, Math.min(50, Number(e.target.value) || 5)) })} />
                  </Field>
                </div>
              )}

              <p className="mt-3 text-[12px] text-faint">
                Hidden key: <span className="metric">{selected.key}</span>. This never changes when you rename the label.
              </p>
            </section>
          )}

          <section className="rounded-tile border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold">Live preview</h2>
                <p className="text-[12.5px] text-muted">The draft, as a member would see it. Nothing here is saved yet.</p>
              </div>
              <div className="flex gap-1 rounded-control border border-line p-1" role="group" aria-label="Preview size">
                <Button size="sm" variant={previewMode === 'desktop' ? 'primary' : 'ghost'} onClick={() => setPreviewMode('desktop')}>
                  <Monitor className="size-3.5" /> Desktop
                </Button>
                <Button size="sm" variant={previewMode === 'mobile' ? 'primary' : 'ghost'} onClick={() => setPreviewMode('mobile')}>
                  <Smartphone className="size-3.5" /> Mobile
                </Button>
                <Button size="sm" variant={previewMode === 'both' ? 'primary' : 'ghost'} onClick={() => setPreviewMode('both')}>
                  Both
                </Button>
              </div>
            </div>
            <PreviewForm config={previewConfig} mode={previewMode} values={previewValues} onChange={(key, value) => setPreviewValues((prev) => ({ ...prev, [key]: value }))} />
          </section>
        </div>
      </div>

      <p className="mt-4 text-[12.5px] leading-relaxed text-muted">
        Safety note: mobile number, WhatsApp number, home base, emergency contact and medical notes stay mandatory even if you untick them, because hike leaders rely on them. New mandatory questions ask existing members to complete them in Settings — they are never locked out of their account.
      </p>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title={confirmDelete?.core ? 'Hide this built-in field?' : 'Remove this field?'}
        description={
          confirmDelete?.core
            ? `${confirmDelete.label} is a built-in field. Hiding it removes it from new registrations, but every saved answer stays on member records and reappears unchanged if you show it again.`
            : `Remove “${confirmDelete?.label}” from the form? Members will no longer see it. Answers members already gave stay saved on their records, hidden, and come back if you add the same question again with this key.`
        }
        confirmLabel={confirmDelete?.core ? 'Hide field' : 'Remove field'}
        onConfirm={() => confirmDelete && deleteField(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
      />
      <ConfirmDialog
        open={confirmPublish}
        title="Publish this registration form?"
        description="Members will see this version straight away. The version live now stays as the restore point, so you can go back with one click if anything looks wrong."
        confirmLabel="Publish changes"
        loading={publishMutation.isPending}
        onConfirm={() => publishMutation.mutate()}
        onClose={() => setConfirmPublish(false)}
      />
      <ConfirmDialog
        open={confirmRestore}
        title="Restore the previous version?"
        description="The form live now is replaced by the version before it, and the current live version becomes the new restore point."
        confirmLabel="Restore previous version"
        loading={restoreMutation.isPending}
        onConfirm={() => restoreMutation.mutate()}
        onClose={() => setConfirmRestore(false)}
      />

      <Dialog
        open={showPreview}
        onClose={() => setShowPreview(false)}
        title="Registration form preview"
        description="Draft preview. Nothing is saved from here; use Save as draft or Publish in the builder."
        width={previewMode === 'mobile' ? 420 : 760}
        footer={<Button variant="primary" onClick={() => setShowPreview(false)}>Close preview</Button>}
      >
        <PreviewForm config={previewConfig} mode={previewMode === 'desktop' ? 'desktop' : 'mobile'} values={previewValues} onChange={(key, value) => setPreviewValues((prev) => ({ ...prev, [key]: value }))} />
      </Dialog>

      <p className="mt-6 text-[12px] text-faint">
        <Link to="/admin?tab=members" className="font-medium text-accent hover:underline">Back to Admin Panel</Link>
      </p>
    </div>
  )
}

function PreviewForm({
  config,
  mode,
  values,
  onChange,
}: {
  config: RegistrationFormConfig
  mode: 'desktop' | 'mobile' | 'both'
  values: RegistrationValues
  onChange: (key: string, value: RegistrationValues[string]) => void
}) {
  const renderOne = (widthClass: string, label: string) => (
    <div key={label} className={widthClass}>
      <p className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-faint">
        {label === 'Mobile' ? <Smartphone className="size-3.5" /> : <Monitor className="size-3.5" />} {label} preview
      </p>
      <div className="rounded-tile border border-line bg-surface-2/30 p-4">
        <p className="text-[13px] font-semibold">Complete your member registration</p>
        <div className="mt-3">
          <DynamicRegistrationFields fields={config.fields} values={values} onChange={onChange} preview />
        </div>
      </div>
    </div>
  )

  if (mode === 'desktop') return renderOne('mx-auto w-full max-w-[720px]', 'Desktop')
  if (mode === 'mobile') return renderOne('mx-auto w-full max-w-[360px]', 'Mobile')
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      {renderOne('w-full', 'Desktop')}
      {renderOne('w-full', 'Mobile')}
    </div>
  )
}
