import { ImagePlus, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { cx } from '../lib/cx'
import {
  fetchLogoSlots,
  publishLogo,
  removeLogoSlot,
  restoreLogo,
  stageLogo,
  type LogoSlotKey,
  type LogoSlotState,
} from '../lib/api'
import { Button, useToast } from './ui'

/**
 * Master-admin logo management. Each slot stages an upload first: the preview
 * shows the staged file on the desktop header, the phone header, and on light
 * and dark backgrounds, while the live logo stays untouched until Publish.
 * Publishing keeps the logo it replaces as the previous copy, so Restore
 * always has a way back, and Remove keeps the removed file the same way.
 * Only the master admin sees this section; the server refuses everyone else.
 */

const SLOT_META: Record<
  LogoSlotKey,
  { title: string; hint: string; recommended: string; fallback: string }
> = {
  main: {
    title: 'Main website logo',
    hint: 'Shown at the top-left of the header on desktop, and everywhere the main logo appears.',
    recommended: 'Recommended: a wide logo, about 800 × 200 px (4:1), transparent PNG or SVG works best. JPG and WebP are accepted too.',
    fallback: 'This is the main logo. The mobile, login and favicon slots fall back to it when they have no logo of their own.',
  },
  mobile: {
    title: 'Mobile logo',
    hint: 'Optional alternative shown in the phone header instead of the main logo.',
    recommended: 'Recommended: a compact logo, about 600 × 200 px (3:1), transparent PNG or SVG works best. JPG and WebP are accepted too.',
    fallback: 'No separate mobile logo yet — phones show the main website logo.',
  },
  favicon: {
    title: 'Browser favicon',
    hint: 'The small icon in the browser tab and in bookmarks.',
    recommended: 'Recommended: square, at least 512 × 512 px. PNG or SVG works best.',
    fallback: 'No separate favicon yet — the tab shows the main website logo.',
  },
  login: {
    title: 'Login / sign-in logo',
    hint: 'Shown on the sign-in and password-reset pages.',
    recommended: 'Recommended: a wide logo, about 800 × 200 px (4:1), transparent PNG or SVG works best. JPG and WebP are accepted too.',
    fallback: 'No separate login logo yet — the sign-in page shows the main website logo.',
  },
}

const ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml,.svg'

function formatWhen(at: number | null): string {
  if (!at) return ''
  const d = new Date(at)
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** One logo slot: live logo, staged preview, and its publish/restore/remove actions. */
function LogoSlotCard({
  slot,
  state,
  onDone,
}: {
  slot: LogoSlotKey
  state: LogoSlotState | undefined
  onDone: () => Promise<void>
}) {
  const toast = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState('')
  const [stagedName, setStagedName] = useState('')
  const meta = SLOT_META[slot]
  const liveUrl = state?.url ?? null
  const stagedUrl = state?.stagedUrl ?? null
  const previousUrl = state?.previousUrl ?? null

  async function act(label: string, run: () => Promise<unknown>, done: string) {
    setBusy(label)
    try {
      await run()
      toast(done)
      await onDone()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not finish. Please try again.', 'danger')
    } finally {
      setBusy('')
    }
  }

  async function onPick(file: File | undefined) {
    if (!file) return
    setStagedName(file.name)
    await act(
      'stage',
      () => stageLogo(slot, file),
      'Preview ready — nothing is live yet. Check it, then publish.',
    )
  }

  const previewSrc = stagedUrl ?? liveUrl
  const busyAny = busy !== ''

  return (
    <div className="rounded-card border border-line bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium">{meta.title}</p>
          <p className="mt-0.5 text-[12.5px] text-muted">{meta.hint}</p>
          <p className="mt-1 text-[12px] text-faint">{meta.recommended}</p>
          <p className="mt-1 text-[12px] text-faint">
            {liveUrl
              ? `Live now${state?.updatedAt ? ` · published ${formatWhen(state.updatedAt)}` : ''}.`
              : 'Showing the shipped default logo.'}
          </p>
          {!liveUrl && <p className="mt-1 text-[12px] text-faint">{meta.fallback}</p>}
          {stagedUrl && (
            <p className="mt-1 text-[12px] font-medium text-pine">
              Staged preview ready{stagedName ? ` (${stagedName})` : ''} — the live logo has not changed yet.
            </p>
          )}
        </div>
        <img
          src={previewSrc ?? '/brand/adventur-next-mark.svg'}
          alt={`${meta.title} preview`}
          className="h-12 w-auto max-w-[180px] shrink-0 rounded-tile border border-line bg-surface-2 object-contain p-1"
        />
      </div>

      {stagedUrl && (
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <div className="rounded-tile bg-white p-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">Desktop header · light</p>
            <div className="flex items-center gap-2">
              <img src={stagedUrl} alt="" className="h-8 w-auto max-w-[150px] object-contain" />
              <img src={stagedUrl} alt="" className="h-8 w-auto max-w-[110px] object-contain sm:hidden" />
              <span className="display text-[15px] font-bold tracking-[-0.02em] text-[#0a3248]">
                ADVENTUR <span className="text-cta">NEXT</span>
              </span>
            </div>
          </div>
          <div className="rounded-tile bg-[#0a141f] p-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/60">Desktop header · dark</p>
            <div className="flex items-center gap-2">
              <img src={stagedUrl} alt="" className="h-8 w-auto max-w-[150px] object-contain" />
              <span className="display text-[15px] font-bold tracking-[-0.02em] text-white">
                ADVENTUR <span className="text-cta">NEXT</span>
              </span>
            </div>
          </div>
          <div className="rounded-tile bg-white p-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">Mobile header · light</p>
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-control border border-line text-neutral-600">☰</span>
              <img src={stagedUrl} alt="" className="h-8 w-auto max-w-[130px] object-contain" />
              <span className="display text-[14px] font-bold tracking-[-0.02em] text-[#0a3248]">
                ADVENTUR <span className="text-cta">NEXT</span>
              </span>
            </div>
          </div>
          <div className="rounded-tile bg-[#0a141f] p-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/60">Mobile header · dark</p>
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-control border border-white/25 text-white/80">☰</span>
              <img src={stagedUrl} alt="" className="h-8 w-auto max-w-[130px] object-contain" />
              <span className="display text-[14px] font-bold tracking-[-0.02em] text-white">
                ADVENTUR <span className="text-cta">NEXT</span>
              </span>
            </div>
          </div>
          <div className="rounded-tile border border-line p-3 sm:col-span-2">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">
              {slot === 'favicon' ? 'Browser tab' : 'Light and dark at larger size'}
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <img src={stagedUrl} alt="" className={cx('rounded-tile bg-white object-contain p-2', slot === 'favicon' ? 'size-12' : 'h-14 w-auto max-w-[260px]')} />
              <img src={stagedUrl} alt="" className={cx('rounded-tile bg-[#0a141f] object-contain p-2', slot === 'favicon' ? 'size-12' : 'h-14 w-auto max-w-[260px]')} />
              {slot === 'favicon' && (
                <span className="inline-flex items-center gap-1.5 rounded-tile bg-surface-2 px-2 py-1 text-[12px] text-muted">
                  <img src={stagedUrl} alt="" className="size-4 rounded-sm object-contain" /> Adventur Next – hiking…
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            void onPick(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <Button type="button" variant="secondary" className="gap-1.5" disabled={busyAny} onClick={() => inputRef.current?.click()}>
          <ImagePlus className="size-4" /> {busy === 'stage' ? 'Uploading…' : stagedUrl ? 'Choose a different file' : liveUrl ? 'Replace logo' : 'Upload logo'}
        </Button>
        {stagedUrl && (
          <Button
            type="button"
            variant="primary"
            loading={busy === 'publish'}
            disabled={busyAny && busy !== 'publish'}
            onClick={() =>
              act('publish', () => publishLogo(slot), 'Logo published — the site now shows the new one.')
            }
          >
            Publish
          </Button>
        )}
        {state?.hasPrevious && (
          <Button
            type="button"
            variant="secondary"
            className="gap-1.5"
            loading={busy === 'restore'}
            disabled={busyAny && busy !== 'restore'}
            onClick={() =>
              act('restore', () => restoreLogo(slot), 'Previous logo restored.')
            }
          >
            <RotateCcw className="size-4" /> Restore previous
          </Button>
        )}
        {liveUrl && (
          <Button
            type="button"
            variant="danger"
            className="gap-1.5"
            loading={busy === 'remove'}
            disabled={busyAny && busy !== 'remove'}
            onClick={() => {
              if (!window.confirm(`Remove the custom ${meta.title.toLowerCase()} and go back to the default? The removed logo is kept, so Restore can bring it back.`)) return
              void act('remove', () => removeLogoSlot(slot), 'Custom logo removed — default restored.')
            }}
          >
            <Trash2 className="size-4" /> Remove custom logo
          </Button>
        )}
        {previousUrl && (
          <span className="text-[12px] text-faint">A previous logo is kept and can be restored.</span>
        )}
      </div>
    </div>
  )
}

/** The whole Logo & Branding section. Caller gates it to the master admin. */
export function LogoManager() {
  const [slots, setSlots] = useState<LogoSlotState[] | null>(null)
  const [error, setError] = useState('')

  async function load() {
    try {
      setSlots(await fetchLogoSlots())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the current logos.')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  if (error && !slots) {
    return (
      <div className="rounded-card border border-line bg-surface p-4 shadow-card">
        <p className="text-[13px] text-danger">{error}</p>
        <Button type="button" variant="secondary" className="mt-2" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    )
  }
  if (!slots) {
    return (
      <div className="rounded-card border border-line bg-surface p-4 text-[13px] text-muted shadow-card">
        Loading logos…
      </div>
    )
  }

  const bySlot = new Map(slots.map((s) => [s.slot, s]))
  return (
    <div className="grid gap-2.5">
      {(Object.keys(SLOT_META) as LogoSlotKey[]).map((slot) => (
        <LogoSlotCard key={slot} slot={slot} state={bySlot.get(slot)} onDone={load} />
      ))}
      <p className="text-[12px] leading-relaxed text-faint">
        Uploads are checked before they are stored. SVG files are cleaned of scripts and outside links. PNG, JPG and
        WebP files are stored exactly as uploaded, so a high-resolution logo keeps its quality. The logo you see live
        only changes when you press Publish.
      </p>
    </div>
  )
}
