import { useMutation, useQueryClient } from '@tanstack/react-query'
import { RotateCcw, Save, Settings } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { AdminNewsPanel } from '../components/AdminNewsPanel'
import { AdminReviewsPanel } from '../components/AdminReviewsPanel'
import { AdminCommunityPanel } from '../components/AdminCommunityPanel'
import { DateTimeInput } from '../components/date-field'
import { Button, ConfirmDialog, Field, Input, PageHeader, Textarea, useToast } from '../components/ui'
import { formatDateDMY } from '../lib/format'
import { resetSiteContent, saveSiteContent, useMe, useSiteContent } from '../lib/api'
import { cx } from '../lib/cx'
import { navIcon } from '../components/navIcons'
import { applyTheme } from '../lib/theme'
import { isNavGroup, navEntryVisible, navSubmenu, NAV_LINKS } from '../../shared/navigation'
import {
  DEFAULT_SITE_CONTENT,
  SITE_FIELDS,
  groupSiteFields,
  parseHiddenFeatures,
  SITE_GROUPS,
  THEME_PRESETS,
  type HiddenFeature,
  type SiteContent,
  type SiteField,
  type SiteGroupKey,
  type ThemePreset,
} from '../../shared/site-content'

function ColorField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const picker = /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        value={picker}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Pick a colour"
        className="size-9 shrink-0 cursor-pointer rounded-control border border-line-strong bg-surface p-0.5"
      />
      <div className="w-[124px] shrink-0">
        <Input value={value} maxLength={7} placeholder="#075985" onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  )
}

function PresetRow({ values, onApply }: { values: SiteContent; onApply: (preset: ThemePreset) => void }) {
  const hex = (value: string | undefined) => (value ?? '').trim().toLowerCase()
  return (
    <div className="border-b border-line pb-3">
      <p className="text-[13px] font-medium">Ready-made themes</p>
      <p className="mt-0.5 text-[12px] text-muted">
        Alpine is the built-in palette. Picking it keeps the design's own dark-mode colours; any other choice overrides both
        themes until you switch back.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {THEME_PRESETS.map((preset) => {
          const active = hex(values.themeAccent) === preset.accent && hex(values.themeHeader) === preset.header
          return (
            <button
              key={preset.key}
              type="button"
              onClick={() => onApply(preset)}
              aria-pressed={active}
              className={cx(
                'flex h-9 items-center gap-2 rounded-control border px-2.5 text-[12.5px] font-medium transition-colors',
                active
                  ? 'border-pine bg-pine/[0.06] text-fg'
                  : 'border-line-strong bg-surface text-muted hover:text-fg',
              )}
            >
              <span className="flex -space-x-1">
                <span className="size-3.5 rounded-full ring-1 ring-black/10" style={{ background: preset.accent }} />
                <span className="size-3.5 rounded-full ring-1 ring-black/10" style={{ background: preset.header }} />
              </span>
              {preset.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', on ? 'bg-pine' : 'bg-raised')}
    >
      <span
        className={cx(
          'absolute top-0.5 size-5 rounded-full bg-white shadow transition-[left]',
          on ? 'left-[22px]' : 'left-0.5',
        )}
      />
    </button>
  )
}

/**
 * The sidebar as a visitor sees it, driven by the unsaved draft so flipping a
 * toggle below shows the result straight away.
 */
function SidebarPreview({ values }: { values: SiteContent }) {
  const entries = NAV_LINKS.filter((entry) => navEntryVisible(entry, values))
  const shownItems = entries.flatMap((entry) => (isNavGroup(entry) ? navSubmenu(entry, values) : []))
  const totalItems = NAV_LINKS.reduce((count, entry) => count + (isNavGroup(entry) ? entry.submenu.length : 0), 0)
  const hidden = NAV_LINKS.length + totalItems - entries.length - shownItems.length
  return (
    <section className="rounded-card border border-line bg-surface p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Visitor view</h2>
        <span className="text-[11.5px] text-muted">
          {entries.length + shownItems.length} shown{hidden > 0 ? ` · ${hidden} hidden` : ''}
        </span>
      </div>
      <div className="mt-2.5 max-w-[230px] rounded-tile border border-line bg-bg p-2">
        <nav className="flex flex-col gap-0.5">
          {entries.map((entry) => {
            if (isNavGroup(entry)) {
              return (
                <div key={entry.label} className="mt-1.5 flex flex-col gap-0.5">
                  <span className="px-2.5 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">{entry.label}</span>
                  {navSubmenu(entry, values).map((item) => (
                    <span
                      key={item.to}
                      className="flex h-7 items-center rounded-control pl-6 pr-2.5 text-[12px] font-medium text-muted"
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              )
            }
            const Icon = navIcon(entry.to)
            return (
              <span
                key={entry.to}
                className={cx(
                  'flex h-8 items-center gap-2.5 rounded-control px-2.5 text-[13px] font-medium',
                  entry.to === '/' ? 'bg-surface text-fg shadow-card' : 'text-muted',
                )}
              >
                <Icon className="size-4" />
                {entry.labelKey ? values[entry.labelKey] || entry.label : entry.label}
              </span>
            )
          })}
        </nav>
        <div className="mt-1 flex flex-col gap-0.5 border-t border-line pt-1.5">
          <span className="flex h-8 items-center gap-2.5 rounded-control px-2.5 text-[13px] font-medium text-muted">
            <Settings className="size-4" /> Settings
          </span>
        </div>
      </div>
      <p className="mt-2 text-[12px] text-muted">
        Toggles below update this preview as you flip them. Settings and your own profile always show, the logo always links home, and a hidden page
        stays reachable by link.
      </p>
    </section>
  )
}

interface HiddenRow {
  id: string
  key: string
  reason: string
  until: string
}

let hiddenRowSeq = 0
const nextHiddenRowId = () => `hidden-row-${++hiddenRowSeq}`

function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function rowsFromJson(value: string): HiddenRow[] {
  return Object.entries(parseHiddenFeatures({ hiddenFeatures: value })).map(([key, feature]) => ({
    id: nextHiddenRowId(),
    key,
    reason: feature.reason,
    until: toLocalInput(feature.until),
  }))
}

function jsonFromRows(rows: HiddenRow[]): string {
  const out: Record<string, HiddenFeature> = {}
  for (const row of rows) {
    const key = row.key.trim()
    if (!key) continue
    out[key] = { reason: row.reason.trim(), until: row.until ? new Date(row.until).toISOString() : null }
  }
  return JSON.stringify(out)
}

/** Feature-key suggestions, so an admin does not have to remember the toggles. */
const FEATURE_KEY_OPTIONS = SITE_FIELDS.filter(
  (field) => field.group === 'navigation' && field.type === 'toggle',
).map((field) => ({ key: field.key, label: field.label }))

function HiddenFeatureStatus({ until }: { until: string }) {
  if (!until) return <span className="text-[11.5px] font-medium text-danger">Hidden indefinitely</span>
  const when = new Date(until)
  if (Number.isNaN(when.getTime())) return <span className="text-[11.5px] text-danger">Check the date</span>
  if (when.getTime() <= Date.now()) {
    return <span className="text-[11.5px] text-muted">Reactivated {formatDateDMY(when.getTime())}</span>
  }
  return <span className="text-[11.5px] text-muted">Hidden until {formatDateDMY(when.getTime())}</span>
}

function HiddenFeaturesEditor({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const [rows, setRows] = useState<HiddenRow[]>(() => rowsFromJson(value))
  const emitted = useRef(value)

  useEffect(() => {
    if (value !== emitted.current) {
      setRows(rowsFromJson(value))
      emitted.current = value
    }
  }, [value])

  const commit = (next: HiddenRow[]) => {
    setRows(next)
    const json = jsonFromRows(next)
    emitted.current = json
    onChange(json)
  }

  const patch = (id: string, changes: Partial<HiddenRow>) =>
    commit(rows.map((row) => (row.id === id ? { ...row, ...changes } : row)))

  return (
    <div className="space-y-2.5">
      {rows.length === 0 && (
        <p className="rounded-control border border-dashed border-line-strong bg-bg px-3 py-2.5 text-[12.5px] text-muted">
          Nothing is hidden. Add a menu key or option key below when something is under development.
        </p>
      )}
      {rows.map((row) => (
        <div key={row.id} className="rounded-control border border-line bg-bg p-3">
          <div className="grid gap-2 sm:grid-cols-[1.1fr_1.4fr_1fr]">
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">Feature key</span>
              <input
                list="hidden-feature-keys"
                value={row.key}
                placeholder="showAchievements"
                onChange={(e) => patch(row.id, { key: e.target.value })}
                className="h-9 w-full rounded-control border border-line-strong bg-surface px-2.5 text-[12.5px] text-fg outline-none focus:border-pine"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">Reason</span>
              <input
                value={row.reason}
                placeholder="Under development"
                onChange={(e) => patch(row.id, { reason: e.target.value })}
                className="h-9 w-full rounded-control border border-line-strong bg-surface px-2.5 text-[12.5px] text-fg outline-none focus:border-pine"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">Reactivate at</span>
              <DateTimeInput
                value={row.until}
                onChange={(next) => patch(row.id, { until: next })}
                className="h-9 w-full rounded-control border border-line-strong bg-surface px-2.5 text-[12.5px] text-fg outline-none focus:border-pine"
                wrapperClassName="flex flex-wrap gap-2"
              />
              <span className="mt-1 block text-[11px] text-faint">Date format: DD/MM/YYYY (Day/Month/Year) · Time HH:MM (24-hour).</span>
            </label>
          </div>
                      <div className="mt-2 flex items-center justify-between gap-3">
            <HiddenFeatureStatus until={row.until} />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => commit(rows.filter((item) => item.id !== row.id))}
                className="text-[11.5px] font-semibold text-danger hover:underline"
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      ))}
      <datalist id="hidden-feature-keys">
        {FEATURE_KEY_OPTIONS.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </datalist>
      <button
        type="button"
        onClick={() => commit([...rows, { id: nextHiddenRowId(), key: '', reason: '', until: '' }])}
        className="h-9 rounded-control border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-fg hover:border-pine"
      >
        + Add hidden feature
      </button>
    </div>
  )
}

export function AdminSite({ embedded = false }: { embedded?: boolean } = {}) {
  const { data: me } = useMe()
  const { data: site } = useSiteContent()
  const [draft, setDraft] = useState<SiteContent | null>(null)
  const [group, setGroup] = useState<SiteGroupKey>('identity')
  const [confirmReset, setConfirmReset] = useState(false)
  const toast = useToast()
  const client = useQueryClient()

  const saved = site ?? DEFAULT_SITE_CONTENT
  const values = draft ?? saved
  const dirty = Boolean(draft) && SITE_FIELDS.some((field) => (draft?.[field.key] ?? '') !== (saved[field.key] ?? ''))

  // Colour picks preview on the live site while editing, and fall back to the
  // saved palette if the admin leaves without saving.
  const savedRef = useRef(saved)
  savedRef.current = saved
  useEffect(() => {
    // Always re-apply the current values: this also restores the saved palette
    // when the admin discards a draft instead of keeping the unsaved preview.
    applyTheme(values)
  }, [draft, values])
  useEffect(() => () => applyTheme(savedRef.current), [])

  const save = useMutation({
    mutationFn: () => saveSiteContent(values),
    onSuccess: async (content) => {
      // Use the saved rows straight away, then refresh from the server.
      client.setQueryData(['site-content'], content)
      setDraft(null)
      await client.invalidateQueries({ queryKey: ['site-content'] })
      toast('Site updated')
    },
    onError: (error: Error) => toast(error.message, 'danger'),
  })

  const reset = useMutation({
    mutationFn: resetSiteContent,
    onSuccess: async (content) => {
      setConfirmReset(false)
      client.setQueryData(['site-content'], content)
      setDraft(null)
      await client.invalidateQueries({ queryKey: ['site-content'] })
      toast('Shipped copy restored')
    },
    onError: (error: Error) => toast(error.message, 'danger'),
  })

  if (me && !me.user.isAdmin) {
    return (
      <div className="mx-auto max-w-[640px] px-5 py-10 sm:px-8">
        <PageHeader title="Customize site" subtitle="Only the site admin can change these settings." />
        <Link to="/" className="mt-4 inline-flex text-[13px] font-semibold text-accent">
          Back to home
        </Link>
      </div>
    )
  }

  const set = (key: string, value: string) => setDraft({ ...(draft ?? saved), [key]: value })
  const fields = SITE_FIELDS.filter((field) => field.group === group)
  const activeGroup = SITE_GROUPS.find((item) => item.key === group)

  // Menu fields carry a `section`, listed in the order the sidebar shows them,
  // so each section renders as its own block instead of one long list. Groups
  // without sections (identity, theme, …) stay a single block.
  const blocks = groupSiteFields(fields)

  const renderField = (field: SiteField) =>
    field.type === 'toggle' ? (
      <div key={field.key} className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-medium">{field.label}</span>
          {field.hint && <span className="block text-[12px] text-muted">{field.hint}</span>}
        </span>
        <span className={cx('shrink-0 text-[11.5px] font-medium', values[field.key] !== '0' ? 'text-pine' : 'text-muted')}>
          {values[field.key] !== '0' ? 'Published' : 'Unpublished'}
        </span>
        <Toggle on={values[field.key] !== '0'} onChange={(next) => set(field.key, next ? '1' : '0')} label={field.label} />
      </div>
    ) : (field.key === 'hiddenFeatures' ? (
      <HiddenFeaturesEditor key={field.key} value={values[field.key] ?? '{}'} onChange={(next) => set(field.key, next)} />
    ) : (
      <Field key={field.key} label={field.label} hint={field.hint}>
        {field.type === 'color' ? (
          <ColorField value={values[field.key] ?? ''} onChange={(next) => set(field.key, next)} />
        ) : field.type === 'textarea' ? (
          <Textarea
            value={values[field.key] ?? ''}
            rows={4}
            maxLength={field.maxLength}
            placeholder={field.placeholder}
            onChange={(e) => set(field.key, e.target.value)}
          />
        ) : (
          <Input
            type={field.type === 'email' ? 'email' : 'text'}
            inputMode={field.type === 'url' ? 'url' : undefined}
            value={values[field.key] ?? ''}
            maxLength={field.maxLength}
            placeholder={field.placeholder}
            onChange={(e) => set(field.key, e.target.value)}
          />
                )}
      </Field>
    )
    )

  return (
    <div className={embedded ? '' : 'mx-auto max-w-[820px] px-5 py-6 pb-28 sm:px-8 sm:py-8'}>
      {!embedded && (
      <PageHeader
        title="Customize site"
        subtitle="Change the words, colours and menu across the website. Saved changes are live for every visitor."
        actions={
          <Button variant="ghost" onClick={() => setConfirmReset(true)} disabled={reset.isPending}>
            <RotateCcw /> Restore shipped copy
          </Button>
        }
      />
      )}

      <div className={embedded ? 'sticky top-0 z-10 bg-bg/95 py-2 backdrop-blur' : 'sticky top-0 z-10 -mx-5 bg-bg/95 px-5 py-2 backdrop-blur sm:-mx-8 sm:px-8'}>
        <div className="flex flex-wrap gap-1.5">
          {SITE_GROUPS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setGroup(item.key)}
            className={cx(
              'h-8 rounded-control px-3 text-[12.5px] font-medium transition-colors',
              item.key === group ? 'bg-pine text-white' : 'border border-line-strong bg-surface text-muted hover:text-fg',
            )}
          >
            {item.label}
          </button>
        ))}
        </div>
      </div>

      {activeGroup && <p className="mt-3 text-[12.5px] text-muted">{activeGroup.hint}</p>}

      {group === 'theme' && (
        <section className="rounded-card border border-line bg-surface p-4 sm:p-5">
          <h2 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">Live preview</h2>
          <p className="mb-3 text-[12px] text-muted">
            These elements update as you change the colours above. Save changes to make them live for every visitor.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary">Primary action</Button>
            <Button variant="secondary">Secondary action</Button>
            <Button variant="ghost">Ghost link</Button>
            <Button variant="danger">Danger action</Button>
          </div>
          <div className="mt-3 rounded-control border border-line bg-surface-2 px-3 py-2 text-[12px] text-fg">
            Supporting surface example <span className="text-muted">with general text</span>
          </div>
          <div className="mt-3 space-y-2">
            <div className="rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger">Error message example</div>
            <div className="rounded-control border border-success/30 bg-success-soft px-3 py-2 text-[12px] text-success">Success message example</div>
            <div className="rounded-control border border-warning/30 bg-warning-soft px-3 py-2 text-[12px] text-warning">Warning message example</div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-pine/25 bg-pine/10 px-2.5 py-1 text-[11px] font-semibold text-pine">Success badge</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/30 bg-warning-soft px-2.5 py-1 text-[11px] font-semibold text-warning">Warning badge</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-danger/30 bg-danger-soft px-2.5 py-1 text-[11px] font-semibold text-danger">Danger badge</span>
          </div>
        </section>
      )}

      <div className="mt-3 space-y-3">
        {group === 'navigation' && <SidebarPreview values={values} />}
        {blocks.map((block, blockIndex) => (
          <section
            key={block.title ?? `block-${blockIndex}`}
            className="rounded-card border border-line bg-surface p-4 sm:p-5"
          >
            {block.title && (
              <h2 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">{block.title}</h2>
            )}
            <div className="space-y-3">
              {blockIndex === 0 && group === 'theme' && (
                <PresetRow
                  values={values}
                  onApply={(preset) =>
                    setDraft({ ...(draft ?? saved), themeAccent: preset.accent, themeHeader: preset.header })
                  }
                />
              )}
              {block.items.map((field) => renderField(field))}
            </div>
          </section>
        ))}
      </div>

      <p className="mt-2 text-[12px] text-faint">
        Tip: the logo image and the homepage hero photo are uploaded in Admin Panel → Website &amp; Customisation → Branding &amp; images.
        Restoring the shipped copy also restores the default colours. Menu toggles hide a page from the sidebar; the page itself stays reachable by
        link.
      </p>

      {/* Kept here rather than the master-only dashboard so every admin can
          manage the homepage news and see why the reviews sync is healthy. */}
      {!embedded && (
        <div className="mt-7 border-t border-line pt-1">
          <AdminNewsPanel />
          <AdminReviewsPanel />
          <AdminCommunityPanel />
        </div>
      )}

      <div className={embedded ? 'sticky bottom-0 z-20 mt-5 flex flex-wrap items-center gap-2 border-t border-line bg-surface/95 py-3 backdrop-blur' : 'sticky bottom-0 z-20 -mx-5 mt-5 flex flex-wrap items-center gap-2 border-t border-line bg-surface/95 px-5 py-3 backdrop-blur sm:-mx-8 sm:px-8'}>
        <p className="min-w-0 flex-1 text-[12px] text-muted">
          {dirty ? 'You have unsaved changes.' : 'Everything here is saved.'}
        </p>
        {draft && (
          <Button variant="ghost" onClick={() => setDraft(null)} disabled={save.isPending}>
            Discard
          </Button>
        )}
        <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty}>
          <Save /> Save changes
        </Button>
      </div>

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => reset.mutate()}
        loading={reset.isPending}
        title="Restore the shipped copy?"
        description="Every customised field goes back to the text the site was built with. The logo, the homepage hero image and the rest of the site stay as they are."
        confirmLabel="Restore defaults"
      />
    </div>
  )
}
