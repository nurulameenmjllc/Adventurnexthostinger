import { BarChart3, Camera, FileSpreadsheet, ImagePlus, Settings2, Trash2 } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Link, useLocation } from 'react-router'

import { CountrySelect } from '../components/country-select'
import { DynamicRegistrationFields, type RegistrationValues } from '../components/DynamicRegistrationFields'
import { canonicalCountry } from '../../shared/community'
import { formatHikerName, formatHikerNameLive } from '../../shared/hiker-name'
import { formatDmyDate } from '../../shared/date'
import { UndertakingDialog, UndertakingSections } from '../components/undertaking'
import { DateInput } from '../components/date-field'
import { Avatar, Badge, Button, ConfirmDialog, ConsentLinkBox, Field, Input, PageHeader, Select, Textarea, useToast } from '../components/ui'
import { InternationalPhoneInput } from '../components/phone-input'
import { LogoManager } from '../components/LogoManager'
import { cx } from '../lib/cx'
import { BLOOD_TYPES, RELATIONSHIPS, optionsWith } from '../lib/profile-options'
import { DISCLAIMER_SECTIONS, DISCLAIMER_VERSION } from '../../shared/disclaimer'
import { JUNIOR_NOT_APPROVED_MESSAGE } from '../../shared/junior'
import { resendJuniorApproval, useJuniorMine, type JuniorRecord } from '../lib/api'
import { galleryThumb } from '../lib/images'
import {
  api,
  removeHeroImage,
  saveGalleries,
  saveHomeLockup,
  saveHomePhotos,
  saveSiteContent,
  sendWhatsAppTest,
  setHeroPhoto,
  uploadAvatar,
  uploadHeroImage,
  useApiMutation,
  useBrand,
  useInvalidate,
  uploadRegistrationFile,
  removeDemoProfiles,
  useMe,
  useRegistrationForm,
  useSiteContent,
} from '../lib/api'
import { avatarUrl, timeOfDay } from '../lib/format'
import { ADVENTURES, DEFAULT_CATEGORY_TILES, DEFAULT_PHOTO_BAND, GALLERY } from '../../shared/community'
import { UAE_EMIRATES, type Hiker, type HikerLevel } from '../../shared/types'
import { HIKING_YEAR_LABELS, hikingYearsOptionForStored, storedNumberForPickedRange } from '../../shared/hiking-years'

type ProfileForm = { name: string; bio: string; homeBase: string; level: HikerLevel; hikingYears: string; dateOfBirth: string; gender: string; email: string; nationality: string; whatsappOptIn: boolean; customFields: Record<string, string | number | boolean | string[] | null> }

/** Contact, emergency and medical details: one form, one save. */
type SafetyForm = {
  mobileNumber: string
  whatsappNumber: string
  homeBase: string
  emergencyName: string
  emergencyRelation: string
  emergencyPhone: string
  medicalNotes: string
  allergies: string
  medications: string
  bloodType: string
  insuranceProvider: string
  insurancePolicy: string
  fitnessNotes: string
}

/** The moment a record was written, as the member sees it: date, then clock time. */
const recordedOn = (ms: number) => `${formatDmyDate(ms)} · ${timeOfDay(ms)}`

const safetyFrom = (h: Hiker): SafetyForm => ({
  mobileNumber: h.mobileNumber ?? h.phone ?? '',
  whatsappNumber: h.whatsappNumber ?? h.phone ?? '',
  homeBase: h.homeBase ?? '',
  emergencyName: h.emergencyName ?? '',
  emergencyRelation: h.emergencyRelation ?? '',
  emergencyPhone: h.emergencyPhone ?? '',
  medicalNotes: h.medicalNotes ?? '',
  allergies: h.allergies ?? '',
  medications: h.medications ?? '',
  bloodType: h.bloodType ?? '',
  insuranceProvider: h.insuranceProvider ?? '',
  insurancePolicy: h.insurancePolicy ?? '',
  fitnessNotes: h.fitnessNotes ?? '',
})

type HeroEdit = { src: string; name: string; revoke?: boolean }

const HERO_ASPECTS = [
  { key: '16:9', label: '16:9', value: 16 / 9 },
  { key: '4:3', label: '4:3', value: 4 / 3 },
  { key: '1:1', label: 'Square', value: 1 },
] as const

function HeroCropDialog({
  edit,
  busy,
  onCancel,
  onConfirm,
  aspects = HERO_ASPECTS,
  title = 'Adjust homepage photo',
  subtitle = 'Drag to position, choose a crop shape, and use zoom to frame the photo before posting it to the home page.',
}: {
  edit: HeroEdit
  busy: boolean
  onCancel: () => void
  onConfirm: (file: File) => void
  aspects?: readonly { key: string; label: string; value: number }[]
  title?: string
  subtitle?: string
}) {
  const frameRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const previewRef = useRef<HTMLCanvasElement | null>(null)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [imgSize, setImgSize] = useState({ w: 0, h: 0 })
  const [frameSize, setFrameSize] = useState({ w: 0, h: 0 })
  const [aspect, setAspect] = useState(aspects[0])
  const [loadError, setLoadError] = useState(false)
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  const clamp = (ox: number, oy: number, z = zoom, fw = frameSize.w, fh = frameSize.h, iw = imgSize.w, ih = imgSize.h) => {
    if (!fw || !fh || !iw || !ih) return { x: ox, y: oy }
    const base = Math.max(fw / iw, fh / ih)
    const dw = iw * base * z
    const dh = ih * base * z
    const maxX = Math.max(0, (dw - fw) / 2)
    const maxY = Math.max(0, (dh - fh) / 2)
    return { x: Math.min(maxX, Math.max(-maxX, ox)), y: Math.min(maxY, Math.max(-maxY, oy)) }
  }

  useEffect(() => {
    const el = frameRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? 0
      const h = entry?.contentRect.height ?? 0
      setFrameSize({ w, h })
      setOffset((o) => clamp(o.x, o.y, zoom, w, h, imgSize.w, imgSize.h))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [zoom, imgSize.w, imgSize.h])

  function onImageLoad() {
    const img = imgRef.current
    if (!img || !img.naturalWidth) return
    setLoadError(false)
    const frame = frameRef.current
    if (frame?.clientWidth) setFrameSize({ w: frame.clientWidth, h: frame.clientHeight })
    setImgSize({ w: img.naturalWidth, h: img.naturalHeight })
    setOffset({ x: 0, y: 0 })
    setZoom(1)
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (busy) return
    drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return
    setOffset(clamp(drag.current.ox + e.clientX - drag.current.x, drag.current.oy + e.clientY - drag.current.y))
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    drag.current = null
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {}
  }

  function getCropRect() {
    const img = imgRef.current
    const fw = frameSize.w
    const fh = frameSize.h
    if (!img || !fw || !fh || !img.naturalWidth) return null
    const base = Math.max(fw / img.naturalWidth, fh / img.naturalHeight)
    const scale = base * zoom
    const dw = img.naturalWidth * scale
    const dh = img.naturalHeight * scale
    const sx = (dw / 2 - fw / 2 - offset.x) / scale
    const sy = (dh / 2 - fh / 2 - offset.y) / scale
    return { sx, sy, sw: fw / scale, sh: fh / scale }
  }

  useEffect(() => {
    const canvas = previewRef.current
    const img = imgRef.current
    const crop = getCropRect()
    if (!canvas || !img || !crop) return
    const w = 640
    const h = Math.max(1, Math.round(w * (crop.sh / crop.sw)))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h)
  }, [zoom, offset.x, offset.y, imgSize.w, imgSize.h, frameSize.w, frameSize.h, aspect.value])

  function changeZoom(next: number) {
    const z = Math.min(3, Math.max(1, Math.round(next * 100) / 100))
    setZoom(z)
    setOffset((o) => clamp(o.x, o.y, z))
  }

  async function confirm() {
    const img = imgRef.current
    const fw = frameSize.w
    const fh = frameSize.h
    const crop = getCropRect()
    if (!img || !fw || !fh || !img.naturalWidth || !crop) return
    // Never upscale beyond the source crop, so a 960w gallery photo stays sharp.
    const outW = Math.max(1, Math.min(1600, Math.round(crop.sw)))
    const outH = Math.max(1, Math.round(outW * (fh / fw)))
    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    if (!blob) return
    onConfirm(new File([blob], 'homepage-hero.jpg', { type: 'image/jpeg' }))
  }

  const base = imgSize.w ? Math.max(frameSize.w / imgSize.w, frameSize.h / imgSize.h) : 1
  const scale = base * zoom

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Adjust homepage photo">
      <div className="w-full max-w-[720px] rounded-t-card border border-line bg-surface shadow-dialog sm:rounded-card">
        <div className="border-b border-line px-4 py-3 sm:px-5">
          <h3 className="text-[15px] font-semibold">{title}</h3>
          <p className="mt-0.5 text-[12.5px] text-muted">{subtitle}</p>
        </div>
        <div className="p-4 sm:p-5">
          <div className="mx-auto mb-3 flex max-w-[640px] flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[12.5px] font-medium text-muted">Crop</span>
            {aspects.length > 1 && aspects.map((opt) => (
              <button
                key={opt.key}
                type="button"
                disabled={busy}
                aria-pressed={aspect.key === opt.key}
                onClick={() => setAspect(opt)}
                className={cx(
                  'rounded-control border px-2.5 py-1 text-[12.5px] font-medium transition-colors disabled:opacity-50',
                  aspect.key === opt.key ? 'border-pine bg-pine/10 text-pine' : 'border-line-strong bg-surface text-muted hover:text-fg',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div
            ref={frameRef}
            className="relative mx-auto w-full max-w-[640px] overflow-hidden rounded-tile bg-raised touch-none select-none"
            style={{ aspectRatio: `${aspect.value}` }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <img
              ref={imgRef}
              src={edit.src}
              alt="Photo to crop"
              draggable={false}
              onLoad={onImageLoad}
              onError={() => setLoadError(true)}
              className={cx(
                'pointer-events-none absolute left-1/2 top-1/2 max-w-none',
                imgSize.w > 0 && frameSize.w > 0 ? 'opacity-100' : 'opacity-0',
              )}
              style={{
                width: imgSize.w > 0 ? imgSize.w * scale : '100%',
                height: imgSize.w > 0 ? imgSize.h * scale : 'auto',
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              }}
            />
            {loadError ? (
              <div className="absolute inset-0 grid place-items-center bg-raised p-4 text-center text-[12.5px] text-muted">
                This photo couldn’t be loaded. Close this and pick a different photo.
              </div>
            ) : (
              imgSize.w === 0 && (
                <div className="absolute inset-0 grid place-items-center text-[12.5px] text-muted">Loading photo…</div>
              )
            )}
            <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/20" />
          </div>

          <div className="mx-auto mt-4 flex max-w-[640px] items-center gap-2">
            <button type="button" aria-label="Zoom out" disabled={busy || zoom <= 1} onClick={() => changeZoom(zoom - 0.1)} className="grid size-9 place-items-center rounded-control border border-line-strong bg-surface text-[16px] font-medium disabled:opacity-40">−</button>
            <input type="range" min={1} max={3} step={0.01} value={zoom} disabled={busy} onChange={(e) => changeZoom(Number(e.target.value))} className="h-2 min-w-0 flex-1 cursor-pointer accent-pine" aria-label="Zoom" />
            <button type="button" aria-label="Zoom in" disabled={busy || zoom >= 3} onClick={() => changeZoom(zoom + 0.1)} className="grid size-9 place-items-center rounded-control border border-line-strong bg-surface text-[16px] font-medium disabled:opacity-40">+</button>
            <span className="w-12 text-right text-[12px] tabular-nums text-muted">{Math.round(zoom * 100)}%</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || (zoom === 1 && offset.x === 0 && offset.y === 0)}
              onClick={() => {
                setZoom(1)
                setOffset({ x: 0, y: 0 })
              }}
            >
              Fit to frame
            </Button>
          </div>

          <div className="mx-auto mt-4 max-w-[640px]">
            <p className="mb-1.5 text-[12.5px] font-medium text-muted">Live preview · home-page header</p>
            <div className="relative isolate h-[140px] overflow-hidden rounded-tile bg-[#071f2b] sm:h-[168px]">
              <canvas ref={previewRef} className="absolute inset-0 h-full w-full object-cover object-center" aria-hidden />
              <div className="absolute inset-0 bg-[linear-gradient(to_top,#071f2b_0%,rgba(7,31,43,0.86)_32%,rgba(7,31,43,0.34)_65%,rgba(7,31,43,0.5)_100%)]" />
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_85%_10%,rgba(242,227,189,0.16),transparent_60%)]" />
              <div className="relative flex h-full flex-col justify-end p-3 sm:p-4">
                <span className="inline-flex w-fit items-center rounded-full border border-white/20 bg-white/10 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-white/80">Hero header</span>
                <p className="display mt-1.5 text-[15px] font-semibold leading-tight tracking-[-0.02em] text-white sm:text-[18px]">Your homepage headline</p>
                <p className="mt-0.5 text-[10.5px] text-white/70">How this photo will sit behind the home-page header</p>
              </div>
            </div>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button type="button" variant="primary" disabled={busy || !imgSize.w || loadError} loading={busy} onClick={() => void confirm()}>Use this photo</Button>
        </div>
      </div>
    </div>
  )
}

function PhotoPicker({
  title,
  hint,
  selected,
  busy,
  onToggle,
  sortable,
  onReorder,
}: {
  title: string
  hint: string
  selected: string[]
  busy: boolean
  onToggle: (src: string) => void
  /** Enables drag-to-reorder on the chosen photos, with position badges. */
  sortable?: boolean
  onReorder?: (next: string[]) => void
}) {
  const [dragSrc, setDragSrc] = useState<string | null>(null)
  const [overSrc, setOverSrc] = useState<string | null>(null)

  function nudge(src: string, delta: number) {
    if (!onReorder) return
    const from = selected.indexOf(src)
    const to = from + delta
    if (from < 0 || to < 0 || to >= selected.length) return
    const next = [...selected]
    next.splice(from, 1)
    next.splice(to, 0, src)
    onReorder(next)
  }

  function movePhoto(target: string) {
    if (!dragSrc || dragSrc === target || !onReorder) return
    const next = [...selected]
    const from = next.indexOf(dragSrc)
    const to = next.indexOf(target)
    if (from < 0 || to < 0) return
    next.splice(from, 1)
    next.splice(to, 0, dragSrc)
    setDragSrc(null)
    setOverSrc(null)
    onReorder(next)
  }

  return (
    <div className="mt-2.5 rounded-card bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <p className="text-[13.5px] font-medium">{title}</p>
        <p className="text-[11.5px] text-faint">
          {selected.length} selected{busy ? ' · saving…' : ''}
        </p>
      </div>
      <p className="mt-0.5 text-[12.5px] text-muted">{hint}</p>
      <div className="mt-2 grid max-h-[228px] grid-cols-4 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-6">
        {GALLERY.map((src) => {
          const index = selected.indexOf(src)
          const active = index >= 0
          const canDrop = Boolean(sortable && active && dragSrc && dragSrc !== src)
          return (
            <button
              key={src}
              type="button"
              aria-pressed={active}
              aria-label={active ? 'Remove this photo from the selection' : 'Add this photo to the selection'}
              disabled={busy}
              onClick={() => onToggle(src)}
              onDragOver={
                canDrop
                  ? (e) => {
                      e.preventDefault()
                      setOverSrc(src)
                    }
                  : undefined
              }
              onDragLeave={canDrop ? () => setOverSrc((current) => (current === src ? null : current)) : undefined}
              onDrop={
                canDrop
                  ? (e) => {
                      e.preventDefault()
                      movePhoto(src)
                    }
                  : undefined
              }
              className={cx(
                'relative overflow-hidden rounded-tile border transition-opacity',
                active ? 'border-pine ring-2 ring-pine' : 'border-line opacity-60 hover:opacity-100',
                overSrc === src && canDrop && 'ring-2 ring-accent',
              )}
            >
              <img
                src={galleryThumb(src, 480)}
                alt=""
                loading="lazy"
                decoding="async"
                className="aspect-[4/3] w-full object-cover"
              />
              {active && sortable && (
                <span
                  draggable
                  title="Drag to change this photo's place in the strip"
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', src)
                    setDragSrc(src)
                  }}
                  onDragEnd={() => {
                    setDragSrc(null)
                    setOverSrc(null)
                  }}
                  className="absolute left-1 top-1 grid size-[18px] cursor-grab place-items-center rounded-full bg-pine text-[9.5px] font-bold text-white shadow-sm active:cursor-grabbing"
                >
                  {index + 1}
                </span>
              )}
              {active && sortable && (
                <span className="absolute bottom-1 right-1 flex gap-0.5">
                  {[
                    { delta: -1, label: 'Move this photo earlier', glyph: '↑' },
                    { delta: 1, label: 'Move this photo later', glyph: '↓' },
                  ].map(({ delta, label, glyph }) => {
                    const blocked = index + delta < 0 || index + delta >= selected.length
                    return (
                      <span
                        key={delta}
                        role="button"
                        tabIndex={blocked ? -1 : 0}
                        aria-label={label}
                        aria-disabled={blocked}
                        title={label}
                        onClick={(e) => {
                          e.stopPropagation()
                          nudge(src, delta)
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter' && e.key !== ' ') return
                          e.preventDefault()
                          e.stopPropagation()
                          nudge(src, delta)
                        }}
                        className={cx(
                          'grid size-[16px] place-items-center rounded-full bg-pine text-[10px] font-bold leading-none text-white shadow-sm transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-pine',
                          blocked ? 'cursor-default opacity-30' : 'cursor-pointer hover:bg-pine/80',
                        )}
                      >
                        {glyph}
                      </span>
                    )
                  })}
                </span>
              )}
              {active && !sortable && (
                <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-pine text-[9px] font-bold text-white">
                  ✓
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function PhotoGrid({ value, busy, onPick }: { value: string | null; busy: boolean; onPick: (src: string) => void }) {
  return (
    <div className="mt-2 grid max-h-[200px] grid-cols-4 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-6">
      {GALLERY.map((src) => (
        <button
          key={src}
          type="button"
          aria-pressed={value === src}
          aria-label="Use this gallery photo"
          disabled={busy}
          onClick={() => onPick(src)}
          className={cx(
            'overflow-hidden rounded-tile border transition-colors',
            value === src ? 'border-pine ring-2 ring-pine' : 'border-line opacity-70 hover:opacity-100',
          )}
        >
          <img
            src={galleryThumb(src, 480)}
            alt=""
            loading="lazy"
            decoding="async"
            className="aspect-[4/3] w-full object-cover"
          />
        </button>
      ))}
    </div>
  )
}

export function Settings({ onlyBranding = false }: { onlyBranding?: boolean } = {}) {
  const { data: me } = useMe()
  const { data: site } = useSiteContent()
  const location = useLocation()
  const toast = useToast()
  const client = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)
  const [form, setForm] = useState<ProfileForm | null>(null)
  const [safety, setSafety] = useState<SafetyForm | null>(null)
  // A reminder elsewhere can link straight to the gender field; the settings
  // page is lazy-loaded, so the browser cannot land on the hash by itself.
  useEffect(() => {
    if (!location.hash) return
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)))
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [location.hash])

  const [undertakingOpen, setUndertakingOpen] = useState(false)
  const [undertakingTicked, setUndertakingTicked] = useState(false)
  const [confirm, setConfirm] = useState<'restore' | 'clear' | 'demo' | null>(null)
  const { data: brand } = useBrand()
  const invalidate = useInvalidate()
  const heroInput = useRef<HTMLInputElement>(null)
  const [heroBusy, setHeroBusy] = useState(false)
  const [galleryBusy, setGalleryBusy] = useState(false)
  const [homePhotosBusy, setHomePhotosBusy] = useState(false)
  const [tilePicker, setTilePicker] = useState<string | null>(null)
  const [lockupBusy, setLockupBusy] = useState(false)
  const [sizeDraft, setSizeDraft] = useState<number | null>(null)
  const [taglineDraft, setTaglineDraft] = useState<string | null>(null)
  const [heroEdit, setHeroEdit] = useState<HeroEdit | null>(null)
  const [avatarEdit, setAvatarEdit] = useState<HeroEdit | null>(null)
  const whatsappTest = useMutation({
    mutationFn: sendWhatsAppTest,
    onSuccess: () => toast('Test alert sent — check the admin phone.'),
    onError: (e: Error) => toast(e.message, 'danger'),
  })
  const save = useApiMutation(
    (input: ProfileForm) => api('/me', { method: 'PATCH', json: input }),
    ['me', 'hikers', 'hiker'],
    {
      onSuccess: () => {
        toast('Profile saved')
        setForm(null)
      }
    }
  )

  const saveSafety = useApiMutation(
    // Saving safety details never completes registration: that step belongs to
    // the registration page, where the undertaking is accepted alongside it.
    (input: SafetyForm) => api('/me', { method: 'PATCH', json: input }),
    ['me', 'hikers', 'hiker'],
    {
      onSuccess: () => {
        toast('Safety & emergency details saved')
        setSafety(null)
      },
    },
  )

  // Members who registered before acceptances were recorded have nothing on file
  // for the current wording. This writes the version and the moment it was
  // accepted, which is what an admin sees on the member's record.
  const acceptUndertaking = useApiMutation(
    () => api<{ hiker: Hiker }>('/me', { method: 'PATCH', json: { acceptUndertaking: true } }),
    ['me', 'hikers', 'hiker'],
    {
      onSuccess: (result) => {
        setUndertakingTicked(false)
        const at = result.hiker.undertakingAcceptedAt
        toast(
          at
            ? `Undertaking v${result.hiker.undertakingVersion} recorded · ${recordedOn(at)}`
            : `Undertaking v${DISCLAIMER_VERSION} recorded`,
        )
      },
    },
  )

  const juniorMine = useJuniorMine(Boolean(me))
  const withdrawJunior = useApiMutation(
    (hikerSub: string) => api<{ ok: boolean; status: string }>('/junior/withdraw', { method: 'POST', json: { hikerSub } }),
    ['me', 'junior', 'trips', 'trip'],
    {
      onSuccess: () => toast('Consent withdrawn. Future hike places were cancelled.'),
    },
  )
  const [consentLink, setConsentLink] = useState<{ sub: string; link: string } | null>(null)
  const resendJunior = useApiMutation(
    (hikerSub: string) => resendJuniorApproval(hikerSub),
    ['junior'],
    {
      onSuccess: (result, hikerSub) => {
        if (result.link) setConsentLink({ sub: hikerSub, link: result.link })
        else toast(result.sent ? 'A new approval link was sent to the parent/guardian email.' : 'No email was sent. Ask an organiser for the link.')
      },
    },
  )

  const upload = useMutation({
    mutationFn: uploadAvatar,
    onSuccess: async () => {
      toast('Photo updated')
      await client.invalidateQueries()
    },
    onError: (error: Error) => toast(error.message, 'danger'),
  })

  const removePhoto = useApiMutation(() => api('/me/avatar', { method: 'DELETE' }), ['me', 'hikers', 'hiker'], {
    onSuccess: () => toast('Photo removed'),
  })

  const sample = useApiMutation(
    (kind: 'restore' | 'clear') => api('/community/sample-data', { method: kind === 'restore' ? 'POST' : 'DELETE' }),
    [],
    {
      onSuccess: async (_result, kind) => {
        setConfirm(null)
        await client.invalidateQueries()
        toast(kind === 'restore' ? 'Starter community restored' : 'Starter community removed')
      },
    },
  )

  // Narrower than the starter-content clear: only the seeded demo profiles and
  // the hike history entries/RSVPs that belong to them. The response says what went
  // and what was deliberately kept.
  const demoProfiles = useApiMutation(
    () => removeDemoProfiles(),
    [],
    {
      onSuccess: async (result) => {
        setConfirm(null)
        await client.invalidateQueries()
        const kept = result.skipped.length
          ? ` ${result.skipped.length} kept because they own trails.`
          : ''
        toast(
          result.removed === 0
            ? `No demo profiles left to remove.${kept}`
            : `Removed ${result.removed} demo profile${result.removed === 1 ? '' : 's'} and ${result.logsRemoved} hike history entr${result.logsRemoved === 1 ? 'y' : 'ies'}.${kept}`,
        )
      },
    },
  )


  function onHeroUpload(files: FileList | null) {
    const file = files?.[0]
    if (!file) return
    setHeroEdit({ src: URL.createObjectURL(file), name: file.name, revoke: true })
    if (heroInput.current) heroInput.current.value = ''
  }
  async function onToggleGalleryPhoto(which: 'photoBand' | 'aboutGallery', src: string) {
    const current = which === 'photoBand' ? brand?.photoBand ?? DEFAULT_PHOTO_BAND : brand?.aboutGallery ?? GALLERY
    const next = current.includes(src) ? current.filter((item) => item !== src) : [...current, src]
    const value = next.length > 0 ? next : null
    setGalleryBusy(true)
    try {
      await saveGalleries(which === 'photoBand' ? { photoBand: value } : { aboutGallery: value })
      await invalidate('brand')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the photo selection', 'danger')
    } finally {
      setGalleryBusy(false)
    }
  }

  async function onSaveLockup(input: { homeLockup?: 'both' | 'wordmark' | 'logo'; homeWordmarkSize?: number; homeShowTagline?: boolean }) {
    setLockupBusy(true)
    try {
      await saveHomeLockup(input)
      await invalidate('brand')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the homepage lockup', 'danger')
    } finally {
      setLockupBusy(false)
    }
  }

  async function persistHomePhotos(input: {
    categoryTiles?: { key: string; photo: string }[]
    featuredPhoto?: string | null
  }) {
    setHomePhotosBusy(true)
    try {
      await saveHomePhotos(input)
      await invalidate('brand')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the homepage photos', 'danger')
    } finally {
      setHomePhotosBusy(false)
    }
  }

  function onPickTilePhoto(key: string, src: string) {
    void persistHomePhotos({
      categoryTiles: categoryTiles.map((tile) => (tile.key === key ? { ...tile, photo: src } : tile)),
    })
  }

  function onMoveTile(index: number, delta: number) {
    const to = index + delta
    if (to < 0 || to >= categoryTiles.length) return
    const next = [...categoryTiles]
    const [moved] = next.splice(index, 1)
    next.splice(to, 0, moved)
    void persistHomePhotos({ categoryTiles: next })
  }

  function onPickFeaturedPhoto(src: string | null) {
    void persistHomePhotos({ featuredPhoto: src })
  }

  async function onReorderBandPhotos(next: string[]) {
    setGalleryBusy(true)
    try {
      await saveGalleries({ photoBand: next })
      await invalidate('brand')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the photo order', 'danger')
    } finally {
      setGalleryBusy(false)
    }
  }

  async function onChooseHeroPhoto(src: string | null) {
    if (src === null) {
      setHeroBusy(true)
      try {
        await setHeroPhoto(null)
        await invalidate('brand')
        toast('Default homepage photo restored')
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Could not change the homepage image', 'danger')
      } finally {
        setHeroBusy(false)
      }
      return
    }
    setHeroEdit({ src, name: 'gallery-photo' })
  }

  function onHeroCropCancel() {
    if (heroEdit?.revoke) URL.revokeObjectURL(heroEdit.src)
    setHeroEdit(null)
  }

  function onAvatarCropCancel() {
    if (avatarEdit?.revoke) URL.revokeObjectURL(avatarEdit.src)
    setAvatarEdit(null)
  }

  async function onAvatarCropConfirm(file: File) {
    try {
      await upload.mutateAsync(file)
      if (avatarEdit?.revoke) URL.revokeObjectURL(avatarEdit.src)
      setAvatarEdit(null)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update the photo', 'danger')
    }
  }

  async function onHeroCropConfirm(file: File) {
    setHeroBusy(true)
    try {
      await uploadHeroImage(file)
      await invalidate('brand')
      toast('Homepage image updated')
      if (heroEdit?.revoke) URL.revokeObjectURL(heroEdit.src)
      setHeroEdit(null)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update the homepage image', 'danger')
    } finally {
      setHeroBusy(false)
    }
  }

  async function onHeroRemove() {
    if (!window.confirm('Remove the custom homepage image and use the default photo?')) return
    setHeroBusy(true)
    try {
      await removeHeroImage()
      await invalidate('brand')
      toast('Homepage image removed — default photo restored')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove the homepage image', 'danger')
    } finally {
      setHeroBusy(false)
    }
  }

  if (!me) return null

  // A nationality the list has renamed (the old 'Congo') edits as its current
  // entry, so the picker, the unsaved-changes check and the save agree on one
  // name instead of the form quietly rewriting it on the next save.
  const savedNationality = canonicalCountry(me.hiker.nationality ?? '')

  const { data: publishedForm } = useRegistrationForm()
  const customFieldsEnabled = (publishedForm?.fields ?? []).filter((f) => f.enabled && !f.core)
  const value: ProfileForm = form ?? {
    name: me.hiker.name,
    bio: me.hiker.bio ?? '',
    homeBase: me.hiker.homeBase ?? '',
    level: me.hiker.level,
    hikingYears: hikingYearsOptionForStored(me.hiker.hikingYears),
    dateOfBirth: me.hiker.dateOfBirth ?? '',
    gender: me.hiker.gender ?? '',
    email: me.hiker.email ?? me.user.email ?? '',
    nationality: savedNationality,
    whatsappOptIn: me.hiker.whatsappOptIn,
    customFields: { ...((me.hiker.customFields ?? {}) as Record<string, string | number | boolean | string[] | null>) },
  }
  const customValues: RegistrationValues = {
    ...((me.hiker.customFields ?? {}) as RegistrationValues),
    ...value.customFields,
  }
  const missingCustom = customFieldsEnabled
    .filter((f) => f.required && (customValues[f.key] === null || customValues[f.key] === undefined || customValues[f.key] === '' || (Array.isArray(customValues[f.key]) && (customValues[f.key] as string[]).length === 0)))
  const setCustomValue = (key: string, next: RegistrationValues[string]) => {
    setForm({ ...value, customFields: { ...value.customFields, [key]: next ?? null } })
  }
  const safetyValue = safety ?? safetyFrom(me.hiker)
  const photo = avatarUrl(me.hiker) ?? me.hiker.picture
  const heroPreview = brand?.heroUrl || brand?.heroPhoto || null
  const categoryTiles = brand?.categoryTiles ?? DEFAULT_CATEGORY_TILES
  const homeLockup = brand?.homeLockup ?? 'wordmark'
  const lockupSize = sizeDraft ?? brand?.homeWordmarkSize ?? 60
  const showTagline = brand?.homeShowTagline !== false
  const taglineValue = taglineDraft ?? site?.tagline ?? ''
  const dirty = Boolean(form) && (form?.name !== me.hiker.name || form?.bio !== (me.hiker.bio ?? '') || form?.homeBase !== (me.hiker.homeBase ?? '') || form?.level !== me.hiker.level || form?.hikingYears !== hikingYearsOptionForStored(me.hiker.hikingYears) || form?.dateOfBirth !== (me.hiker.dateOfBirth ?? '') || form?.gender !== (me.hiker.gender ?? '') || form?.email !== (me.hiker.email ?? me.user.email ?? '') || form?.nationality !== savedNationality || form?.whatsappOptIn !== me.hiker.whatsappOptIn || JSON.stringify(form?.customFields ?? {}) !== JSON.stringify((me.hiker.customFields ?? {}) as Record<string, string | number | boolean | string[] | null>))

  // Branding controls, shared by the Settings page and the Admin Panel's
  // Website & Customisation tab so both places edit the same settings.
  const brandingSections = (
    <>
      {me.user.isAdmin && (
        <section className="mt-7">
          <h2 className="text-[14px] font-semibold">Site branding</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Manage the logo and the homepage hero image (admin only).
          </p>
          {me.user.isMasterAdmin && (
            <p className="mt-3 text-[12.5px] text-muted">
              Logos are managed in <a href="#logo-branding" className="font-medium text-pine underline">Logo &amp; Branding</a> below — master admin only.
            </p>
          )}

          <div className="mt-2.5 rounded-card bg-surface p-4 shadow-card">
            <div className="flex flex-wrap items-center gap-4">
              <div className="h-[64px] w-[120px] overflow-hidden rounded-tile border border-line bg-surface-2">
                {heroPreview ? (
                  <img src={heroPreview} alt="Current homepage hero" className="h-full w-full object-cover" />
                ) : (
                  <span className="grid h-full place-items-center text-[12px] text-faint">Default photo</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-medium">Homepage hero image</p>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  The big photo at the top of the home page. A landscape shot works best (JPG, PNG, WebP, max 8 MB).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input ref={heroInput} type="file" accept="image/*" className="hidden" onChange={(e) => onHeroUpload(e.target.files)} />
                <Button type="button" variant="secondary" className="gap-1.5" disabled={heroBusy} onClick={() => heroInput.current?.click()}>
                  <ImagePlus className="size-4" /> {heroBusy ? 'Working…' : brand?.heroUrl ? 'Replace' : 'Add image'}
                </Button>
                {brand?.heroUrl && (
                  <Button type="button" variant="danger" className="gap-1.5" disabled={heroBusy} onClick={onHeroRemove}>
                    <Trash2 className="size-4" /> Remove
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-3 border-t border-line pt-3">
              <p className="text-[13.5px] font-medium">Or pick one of the group's photos</p>
              <p className="mt-0.5 text-[12.5px] text-muted">
                Bundled gallery shots, no upload needed. Picking one here replaces any uploaded hero image; use Default to clear the gallery choice.
              </p>
              <div className="mt-2 grid max-h-[228px] grid-cols-4 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-6">
                <button
                  type="button"
                  onClick={() => onChooseHeroPhoto(null)}
                  disabled={heroBusy}
                  className={cx(
                    'grid aspect-[4/3] place-items-center rounded-tile border text-[10.5px] font-medium transition-colors',
                    !heroPreview ? 'border-pine bg-pine/10 text-pine' : 'border-line-strong bg-surface-2 text-muted hover:text-fg',
                  )}
                >
                  Default
                </button>
                {GALLERY.map((src) => {
                  const active = brand?.heroPhoto === src && !brand?.heroUrl
                  return (
                    <button
                      key={src}
                      type="button"
                      aria-label="Use this gallery photo as the homepage hero"
                      aria-pressed={active}
                      disabled={heroBusy}
                      onClick={() => onChooseHeroPhoto(src)}
                      className={cx(
                        'overflow-hidden rounded-tile border transition-colors',
                        active ? 'border-pine ring-2 ring-pine' : 'border-line hover:border-line-strong',
                      )}
                    >
                      <img
                        src={galleryThumb(src, 480)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="aspect-[4/3] w-full object-cover"
                      />
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <PhotoPicker
            title="Homepage photo band"
            hint="The photo strip above the closing section of the home page. Pick up to 8, then drag a numbered photo or use its ↑ ↓ buttons to set the order; clearing every photo restores the shipped four."
            selected={brand?.photoBand ?? DEFAULT_PHOTO_BAND}
            busy={galleryBusy}
            onToggle={(src) => onToggleGalleryPhoto('photoBand', src)}
            sortable
            onReorder={onReorderBandPhotos}
          />
          <PhotoPicker
            title="About page gallery"
            hint="The “From our hikes” grid on the About page. Every bundled photo shows until you pick a set; clearing the selection restores them all."
            selected={brand?.aboutGallery ?? GALLERY}
            busy={galleryBusy}
            onToggle={(src) => onToggleGalleryPhoto('aboutGallery', src)}
          />

          <div className="mt-2.5 rounded-card bg-surface p-4 shadow-card">
            <p className="text-[13.5px] font-medium">Homepage adventure tiles</p>
            <p className="mt-0.5 text-[12.5px] text-muted">
              The three cards under “What we do”. Choose each card's photo, and use ↑ ↓ to change the order they appear in.
            </p>
            <ul className="mt-2 space-y-1.5">
              {categoryTiles.map((tile, index) => {
                const meta = ADVENTURES.find((adventure) => adventure.key === tile.key)
                const title = meta?.title ?? tile.key
                const open = tilePicker === tile.key
                return (
                  <li key={tile.key} className="rounded-tile border border-line bg-surface-2 p-1.5">
                    <div className="flex items-center gap-2">
                      <img
                        src={galleryThumb(tile.photo, 480)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-10 w-16 shrink-0 rounded-[6px] object-cover"
                      />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
                        <span aria-hidden>{meta?.emoji}</span> {title}
                      </span>
                      <span className="flex gap-1">
                        {[-1, 1].map((delta) => {
                          const blocked = index + delta < 0 || index + delta >= categoryTiles.length
                          return (
                            <button
                              key={delta}
                              type="button"
                              disabled={blocked || homePhotosBusy}
                              aria-label={delta < 0 ? `Move ${title} earlier` : `Move ${title} later`}
                              onClick={() => onMoveTile(index, delta)}
                              className={cx(
                                'grid size-6 place-items-center rounded-control border border-line text-[11px] transition-colors',
                                blocked ? 'opacity-30' : 'hover:border-line-strong',
                              )}
                            >
                              {delta < 0 ? '↑' : '↓'}
                            </button>
                          )
                        })}
                      </span>
                      <button
                        type="button"
                        disabled={homePhotosBusy}
                        aria-expanded={open}
                        onClick={() => setTilePicker(open ? null : tile.key)}
                        className="rounded-control border border-line px-2 py-1 text-[11.5px] font-medium transition-colors hover:border-line-strong"
                      >
                        {open ? 'Close' : 'Photo'}
                      </button>
                    </div>
                    {open && (
                      <PhotoGrid value={tile.photo} busy={homePhotosBusy} onPick={(src) => onPickTilePhoto(tile.key, src)} />
                    )}
                  </li>
                )
              })}
            </ul>

            <div className="mt-3 border-t border-line pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 text-[13px] font-medium">Featured trip card image</p>
                <button
                  type="button"
                  disabled={homePhotosBusy}
                  aria-expanded={tilePicker === 'featured'}
                  onClick={() => setTilePicker(tilePicker === 'featured' ? null : 'featured')}
                  className="rounded-control border border-line px-2 py-1 text-[11.5px] font-medium transition-colors hover:border-line-strong"
                >
                  {tilePicker === 'featured' ? 'Close' : brand?.featuredPhoto ? 'Change photo' : 'Choose photo'}
                </button>
              </div>
              <p className="mt-0.5 text-[12.5px] text-muted">
                The photo beside the next trip. Until you choose one it matches the trip's category.
              </p>
              {tilePicker === 'featured' && (
                <>
                  <PhotoGrid
                    value={brand?.featuredPhoto ?? null}
                    busy={homePhotosBusy}
                    onPick={(src) => onPickFeaturedPhoto(src)}
                  />
                  {brand?.featuredPhoto && (
                    <button
                      type="button"
                      disabled={homePhotosBusy}
                      onClick={() => onPickFeaturedPhoto(null)}
                      className="mt-2 text-[11.5px] font-medium text-accent hover:underline"
                    >
                      Reset to automatic
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="mt-2.5 rounded-card bg-surface p-4 shadow-card">
            <p className="text-[13.5px] font-medium">Homepage lockup</p>
            <p className="mt-0.5 text-[12.5px] text-muted">
              What sits at the top centre of the home page, and how large the name is.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {([
                { value: 'both', label: 'Logo + name' },
                { value: 'wordmark', label: 'Name only' },
                { value: 'logo', label: 'Logo only' },
              ] as const).map((option) => {
                const active = homeLockup === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    disabled={lockupBusy}
                    onClick={() => onSaveLockup({ homeLockup: option.value })}
                    className={cx(
                      'rounded-control border px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                      active ? 'border-pine bg-pine/10 text-pine' : 'border-line hover:border-line-strong',
                    )}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
            <label className={cx('mt-3 flex items-center gap-3', homeLockup === 'logo' && 'opacity-50')}>
              <span className="text-[12px] font-medium text-muted">Name size</span>
              <input
                type="range"
                min={30}
                max={96}
                step={2}
                value={lockupSize}
                disabled={lockupBusy || homeLockup === 'logo'}
                aria-label="Homepage name size in pixels"
                onChange={(e) => setSizeDraft(Number(e.target.value))}
                onPointerUp={() => onSaveLockup({ homeWordmarkSize: lockupSize })}
                onKeyUp={() => onSaveLockup({ homeWordmarkSize: lockupSize })}
                className="min-w-0 flex-1 accent-pine"
              />
              <span className="w-11 text-right text-[12px] tabular-nums text-faint">{lockupSize}px</span>
            </label>
            <p className="mt-1 text-[11.5px] text-faint">
              The name scales down on narrow screens, so the size is the largest it will reach.
            </p>

            <div className="mt-3 border-t border-line pt-3">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={showTagline}
                  disabled={lockupBusy}
                  onChange={(e) => onSaveLockup({ homeShowTagline: e.target.checked })}
                  className="size-4 rounded border-line-strong accent-pine"
                />
                <span className="text-[12.5px] font-medium">Show tagline under the lockup</span>
              </label>
              <div className={cx('mt-2', !showTagline && 'opacity-50')}>
                <Field label="Tagline text" hint="Shown in the rule beneath the home page lockup.">
                  <Input
                    value={taglineValue}
                    disabled={lockupBusy || !showTagline}
                    maxLength={80}
                    placeholder="e.g. Live • Love • Hike"
                    onChange={(e) => setTaglineDraft(e.target.value)}
                    onBlur={async () => {
                      if (!site || taglineDraft === null || taglineDraft === site.tagline) {
                        setTaglineDraft(null)
                        return
                      }
                      setLockupBusy(true)
                      try {
                        await saveSiteContent({ ...site, tagline: taglineDraft })
                        await invalidate('site-content')
                        setTaglineDraft(null)
                      } catch (e) {
                        toast(e instanceof Error ? e.message : 'Could not save the tagline', 'danger')
                      } finally {
                        setLockupBusy(false)
                      }
                    }}
                  />
                </Field>
              </div>
            </div>
          </div>
        </section>
      )}

      {me.user.isMasterAdmin && (
        <section className="mt-7 scroll-mt-4" id="logo-branding">
          <h2 className="text-[14px] font-semibold">Logo &amp; Branding</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Master admin only. Upload a logo, check the preview, then publish. The live logo does not change until you
            publish, and the logo it replaces is kept so you can restore it.
          </p>
          <div className="mt-3">
            <LogoManager />
          </div>
        </section>
      )}
    </>
  )

  if (onlyBranding) {
    return (
      <div className="space-y-6">
        {brandingSections}
        {heroEdit && (
          <HeroCropDialog
            edit={heroEdit}
            busy={heroBusy}
            onCancel={onHeroCropCancel}
            onConfirm={(file) => void onHeroCropConfirm(file)}
          />
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[720px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader title="Settings" subtitle="Your hiker profile is what the rest of the community sees." />

      {(juniorMine.data?.self || (juniorMine.data?.children.length ?? 0) > 0) && (
        <section className="mt-7">
          <h2 className="text-[14px] font-semibold">Junior Hiker consent</h2>
          <div className="mt-3 space-y-3 rounded-card border border-line p-4 sm:p-5">
            {juniorMine.data?.self && (
              <JuniorCard record={juniorMine.data.self} isSelf onWithdraw={(sub) => withdrawJunior.mutate(sub)} onResend={(sub) => resendJunior.mutate(sub)} busy={withdrawJunior.isPending || resendJunior.isPending} />
            )}
            {(juniorMine.data?.children ?? []).map((child) => (
              <JuniorCard key={child.sub} record={child} isParent onWithdraw={(sub) => withdrawJunior.mutate(sub)} onResend={(sub) => resendJunior.mutate(sub)} busy={withdrawJunior.isPending || resendJunior.isPending} />
            ))}
            {consentLink && <ConsentLinkBox link={consentLink.link} onClose={() => setConsentLink(null)} />}
            <p className="text-[12px] leading-relaxed text-muted">
              Only an Approved Junior Hiker with signed consent can join eligible hikes. Withdrawing consent cancels future places at once.
            </p>
          </div>
        </section>
      )}

      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Profile</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (value.name.trim()) save.mutate({ ...value, hikingYears: storedNumberForPickedRange(value.hikingYears, me.hiker.hikingYears) } as any)
          }}
          className="mt-3 rounded-card border border-line p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center gap-4">
            <Avatar name={me.hiker.name} hue={me.hiker.hue} src={photo} size={56} />
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-medium">Profile photo</p>
              <p className="text-[12px] text-muted">
                {me.capabilities.files ? 'A square photo works best. PNG, JPEG or WebP up to 4 MB.' : 'Photo uploads need R2 storage attached.'}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!me.capabilities.files || upload.isPending}
                  loading={upload.isPending}
                  onClick={() => fileInput.current?.click()}
                >
                  <Camera /> {photo ? 'Replace photo' : 'Upload a photo'}
                </Button>
                {(me.hiker.avatarKey || me.hiker.picture) && (
                  <Button size="sm" variant="ghost" disabled={!me.hiker.avatarKey || removePhoto.isPending} onClick={() => removePhoto.mutate(undefined)}>
                    <Trash2 /> Remove
                  </Button>
                )}
              </div>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) setAvatarEdit({ src: URL.createObjectURL(file), name: file.name, revoke: true })
                  e.target.value = ''
                }}
              />
            </div>
          </div>

          <div className="mt-5 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
            <Field label="Name">
              <Input
                value={value.name}
                maxLength={80}
                onChange={(e) => setForm({ ...value, name: formatHikerNameLive(e.target.value) })}
                onBlur={(e) => setForm({ ...value, name: formatHikerName(e.target.value) })}
              />
            </Field>
            <Field label="Home base">
              <Select value={value.homeBase} onChange={(e) => setForm({ ...value, homeBase: e.target.value })}>
                <option value="">Select your emirate</option>
                {optionsWith(value.homeBase, UAE_EMIRATES).map((emirate) => (
                  <option key={emirate} value={emirate}>
                    {emirate}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Years of Hiking Experience" hint="Optional. Choose how long you have been hiking.">
              <Select value={value.hikingYears} onChange={(e) => setForm({ ...value, hikingYears: e.target.value })}>
                <option value="">Select years of experience</option>
                {HIKING_YEAR_LABELS.map((label) => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Nationality">
              <CountrySelect value={value.nationality} onChange={(nationality) => setForm({ ...value, nationality })} />
            </Field>
            <Field label="Date of birth" hint="Shown only on your own profile. Date format: DD/MM/YYYY (Day/Month/Year).">
              <DateInput value={value.dateOfBirth} onChange={(next) => setForm({ ...value, dateOfBirth: next })} />
            </Field>
            <div id="profile-gender" className="scroll-mt-4">
              <Field label="Gender" hint="Optional. Visible only to the master admin on a hike manifest.">
                <Select value={value.gender} onChange={(e) => setForm({ ...value, gender: e.target.value })}>
                  <option value="">Prefer not to say</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                </Select>
              </Field>
            </div>
            <Field label="Contact email" hint="Shown only on your own profile.">
              <Input type="email" value={value.email} maxLength={160} placeholder="name@example.com" onChange={(e) => setForm({ ...value, email: e.target.value })} />
            </Field>
          </div>
          <div className="mt-3">
            <Field label="About you" hint="What do you like walking, and what should a hiking partner know?">
              <Textarea value={value.bio} rows={4} maxLength={600} onChange={(e) => setForm({ ...value, bio: e.target.value })} />
            </Field>
          </div>
          <div className="mt-3 rounded-tile border border-line bg-surface-2/60 p-3">
            <label className="flex items-start gap-2.5 text-[13px]">
              <input
                type="checkbox"
                checked={value.whatsappOptIn}
                onChange={(e) => setForm({ ...value, whatsappOptIn: e.target.checked })}
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                <span className="block font-medium">WhatsApp reminders and hike updates</span>
                <span className="mt-0.5 block text-[12px] text-muted">
                  Allow Adventur Next to send safety reminders and hike updates to your phone on WhatsApp, including waitlist places, cancellations, changes to a hike you joined, and heat warnings. You can turn this off here at any time, and replying STOP opts you out too.
                </span>
              </span>
            </label>
            {(me.hiker.whatsappConsentHistory?.length ?? 0) > 0 && (
              <div className="mt-2.5 border-t border-line pt-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Consent history</p>
                <ul className="mt-1 space-y-0.5">
                  {me.hiker.whatsappConsentHistory!.slice(0, 5).map((event) => (
                    <li key={`${event.createdAt}-${event.granted}-${event.source}`} className="text-[11.5px] text-muted">
                      {event.granted ? 'Opted in' : 'Opted out'} ·{' '}
                      {event.source === 'registration' ? 'Registration' : 'Settings'} · {recordedOn(event.createdAt)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {missingCustom.length > 0 && (
            <p className="mt-4 rounded-tile border border-warning/40 bg-warning-soft px-3 py-2 text-[12.5px] leading-relaxed">
              New member question{missingCustom.length === 1 ? '' : 's'} to complete: {missingCustom.map((f) => f.label).join(', ')}. Your account stays open — please fill these when you can.
            </p>
          )}
          {customFieldsEnabled.length > 0 && (
            <div className="mt-4 border-t border-line pt-4">
              <h3 className="text-[13px] font-semibold">Additional registration questions</h3>
              <div className="mt-3">
                <DynamicRegistrationFields
                  fields={customFieldsEnabled}
                  values={customValues}
                  onChange={setCustomValue}
                  renderCore={(field) => {
                    if (field.type !== 'file' && field.type !== 'photo') return null
                    const stored = typeof customValues[field.key] === 'string' ? String(customValues[field.key]) : ''
                    return (
                      <Field label={`${field.label}${field.required ? ' *' : ''}`} hint={field.help || `Allowed files up to ${field.maxSizeMb} MB.`}>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button size="sm" variant="secondary" disabled={!me.capabilities.files} onClick={() => {
                            const input = document.createElement('input')
                            input.type = 'file'
                            input.accept = field.accept || (field.type === 'photo' ? 'image/png,image/jpeg,image/webp,image/gif' : '')
                            input.onchange = async () => {
                              const file = input.files?.[0]
                              if (!file) return
                              try {
                                const key = await uploadRegistrationFile(field.key, file)
                                setCustomValue(field.key, key)
                              } catch (e) {
                                toast(e instanceof Error ? e.message : 'Upload failed.', 'danger')
                              }
                            }
                            input.click()
                          }}>
                            <Camera /> {stored ? 'Replace file' : 'Upload file'}
                          </Button>
                          {stored && <span className="text-[12px] text-muted">File saved on your record.</span>}
                        </div>
                      </Field>
                    )
                  }}
                />
              </div>
            </div>
          )}

          <div className="mt-4 flex items-center justify-end gap-2">
            {form && (
              <Button variant="ghost" onClick={() => setForm(null)}>
                Reset
              </Button>
            )}
            <Button variant="primary" type="submit" loading={save.isPending} disabled={!value.name.trim() || !dirty}>
              Save profile
            </Button>
          </div>
          {save.error && <p className="mt-2 text-[12.5px] text-danger">{save.error.message}</p>}
        </form>
      </section>

      <section className="mt-7 scroll-mt-4" id="pre-hike-requirements">
        <h2 className="text-[14px] font-semibold">Safety & emergency contacts</h2>
        <p className="mt-0.5 text-[12.5px] text-muted">
          Everything a hike leader needs in an emergency, in one save. An emergency contact is required. Only you and the
          site admin can see these details.
        </p>
        <form
          id="safety-form"
          className="mt-3 rounded-card border border-line p-4 sm:p-5"
          onSubmit={(e) => {
            e.preventDefault()
            saveSafety.mutate(safetyValue)
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Mobile number *" hint="Choose a country code, then enter the number without spaces.">
              <InternationalPhoneInput
                required
                value={safetyValue.mobileNumber}
                onChange={(value) => setSafety({ ...safetyValue, mobileNumber: value })}
              />
            </Field>
            <Field label="WhatsApp number *" hint="Choose a country code, then enter the number without spaces.">
              <InternationalPhoneInput
                required
                value={safetyValue.whatsappNumber}
                onChange={(value) => setSafety({ ...safetyValue, whatsappNumber: value })}
              />
            </Field>
            <Field label="Home base / emirate *">
              <Select
                required
                value={safetyValue.homeBase}
                onChange={(e) => setSafety({ ...safetyValue, homeBase: e.target.value })}
              >
                <option value="">Select your emirate</option>
                {optionsWith(safetyValue.homeBase, UAE_EMIRATES).map((emirate) => (
                  <option key={emirate} value={emirate}>
                    {emirate}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="mt-4 rounded-tile border border-line bg-surface-2/60 p-3">
            <p className="text-[12.5px] font-semibold">Emergency contact *</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <Field label="Name">
                <Input
                  required
                  value={safetyValue.emergencyName}
                  maxLength={80}
                  onChange={(e) => setSafety({ ...safetyValue, emergencyName: e.target.value })}
                />
              </Field>
              <Field label="Relationship">
                <Select
                  value={safetyValue.emergencyRelation}
                  onChange={(e) => setSafety({ ...safetyValue, emergencyRelation: e.target.value })}
                >
                  <option value="">Select Relationship</option>
                  {optionsWith(safetyValue.emergencyRelation, RELATIONSHIPS).map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Phone" hint="Choose a country code, then enter the number without spaces.">
                <InternationalPhoneInput
                  required
                  value={safetyValue.emergencyPhone}
                  onChange={(value) => setSafety({ ...safetyValue, emergencyPhone: value })}
                />
              </Field>
            </div>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label="Blood group">
              <Select value={safetyValue.bloodType} onChange={(e) => setSafety({ ...safetyValue, bloodType: e.target.value })}>
                <option value="">Select Blood Group</option>
                {optionsWith(safetyValue.bloodType, BLOOD_TYPES).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Allergies">
              <Input
                value={safetyValue.allergies}
                maxLength={400}
                placeholder="Peanuts, bee stings…"
                onChange={(e) => setSafety({ ...safetyValue, allergies: e.target.value })}
              />
            </Field>
            <Field label="Insurance provider">
              <Input
                value={safetyValue.insuranceProvider}
                maxLength={120}
                onChange={(e) => setSafety({ ...safetyValue, insuranceProvider: e.target.value })}
              />
            </Field>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Policy / member number">
              <Input
                value={safetyValue.insurancePolicy}
                maxLength={120}
                onChange={(e) => setSafety({ ...safetyValue, insurancePolicy: e.target.value })}
              />
            </Field>
            <Field label="Fitness & hiking notes">
              <Input
                value={safetyValue.fitnessNotes}
                maxLength={600}
                placeholder="Recent hikes, pace, injuries to be aware of"
                onChange={(e) => setSafety({ ...safetyValue, fitnessNotes: e.target.value })}
              />
            </Field>
          </div>
          <div className="mt-3">
            <Field label="Regular medications">
              <Textarea
                value={safetyValue.medications}
                rows={2}
                maxLength={400}
                onChange={(e) => setSafety({ ...safetyValue, medications: e.target.value })}
              />
            </Field>
          </div>
          <div className="mt-3">
            <Field label="Medical conditions or notes *" hint="Write “None” if there are none.">
              <Textarea
                required
                value={safetyValue.medicalNotes}
                rows={3}
                maxLength={1000}
                onChange={(e) => setSafety({ ...safetyValue, medicalNotes: e.target.value })}
              />
            </Field>
          </div>
          <div className="mt-4 flex items-center justify-end gap-2">
            {safety && (
              <Button variant="ghost" type="button" onClick={() => setSafety(null)}>
                Reset
              </Button>
            )}
            <Button variant="primary" type="submit" loading={saveSafety.isPending} disabled={!safety}>
              Save safety details
            </Button>
          </div>
          {saveSafety.error && <p className="mt-2 text-[12.5px] text-danger">{saveSafety.error.message}</p>}
        </form>
      </section>

      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Member registration & safety</h2>
        <div className="mt-3 flex items-center gap-3 rounded-card border border-line p-4">
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-medium">
              {me.hiker.registrationComplete ? 'Registration complete' : 'Registration incomplete'}
            </span>
            <span className="block text-[12.5px] text-muted">
              Update your contact, emergency and medical details, or your profile photo.
            </span>
            <span className="mt-1 block text-[12px] text-faint">
              {me.hiker.undertakingVersion
                ? `Undertaking v${me.hiker.undertakingVersion} accepted${
                    me.hiker.undertakingAcceptedAt ? ` on ${recordedOn(me.hiker.undertakingAcceptedAt)}` : ''
                  }${me.hiker.undertakingVersion === DISCLAIMER_VERSION ? '' : ` · now v${DISCLAIMER_VERSION}, please accept the update`}`
                : 'No undertaking acceptance recorded yet.'}
            </span>
          </span>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link to="/register">
              <Button>{me.hiker.registrationComplete ? 'Review details' : 'Complete now'}</Button>
            </Link>
          </div>
        </div>

        {/* Existing members registered before acceptances were recorded: the wording
            reads here and one tick writes the version and its moment to their record. */}
        {me.hiker.registrationComplete && me.hiker.undertakingVersion !== DISCLAIMER_VERSION && (
          <div className="mt-3 scroll-mt-4 rounded-card border border-line p-4" id="pre-hike-undertaking">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[13.5px] font-medium">Participant undertaking</h3>
              <span className="text-[11.5px] text-faint">
                Version {DISCLAIMER_VERSION} · {DISCLAIMER_SECTIONS.length} clauses
              </span>
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
              {me.hiker.undertakingVersion
                ? `Your record holds version ${me.hiker.undertakingVersion}. Read the wording now in force and accept it to bring the record up to date.`
                : 'Your record has no acceptance yet. Read the undertaking below and accept it, so the group can point to your informed consent for the hikes you join.'}
            </p>
            <div className="scrollbar-thin mt-3 max-h-[220px] overflow-y-auto rounded-tile border border-line bg-surface p-3">
              <UndertakingSections compact />
            </div>
            <label className="mt-3 flex items-start gap-2 text-[12.5px] leading-relaxed">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-pine"
                checked={undertakingTicked}
                onChange={(e) => setUndertakingTicked(e.target.checked)}
              />
              <span>
                I have read and understood version {DISCLAIMER_VERSION}, and I accept it as the version in force for the hikes
                I join.
              </span>
            </label>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                loading={acceptUndertaking.isPending}
                disabled={!undertakingTicked}
                onClick={() => acceptUndertaking.mutate()}
              >
                Record acceptance
              </Button>
              <Button type="button" onClick={() => setUndertakingOpen(true)}>
                Read the full text
              </Button>
            </div>
            {acceptUndertaking.error && (
              <p className="mt-2 text-[12.5px] text-danger">{acceptUndertaking.error.message}</p>
            )}
          </div>
        )}
        <UndertakingDialog open={undertakingOpen} onClose={() => setUndertakingOpen(false)} readOnly />
      </section>

      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Account</h2>
        <div className="mt-3 flex items-center gap-4 rounded-card border border-line p-4">
          <Avatar name={me.user.name ?? 'You'} hue={me.hiker.hue} src={me.user.picture} size={40} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="truncate text-[13.5px] font-medium">{me.user.name ?? 'Signed in'}</p>
              {me.user.isMasterAdmin && <Badge tone="accent">Master admin</Badge>}
              {me.user.isAdmin && <Badge tone="accent">Admin</Badge>}
            </div>
            {/* Wraps rather than truncates: on a phone an ellipsis hides the domain,
                which is the part that tells you which account you are signed into. */}
            {me.user.email && <p className="break-all text-[12.5px] text-muted">{me.user.email}</p>}
          </div>
          {me.capabilities.auth === 'freebuff' || me.capabilities.auth === 'local' ? (
            <form method="post" action={me.capabilities.auth === 'local' ? '/auth/local/signout' : '/auth/freebuff/signout'}>
              <input type="hidden" name="returnTo" value="/" />
              <Button type="submit">Sign out</Button>
            </form>
          ) : (
            <Badge tone="warning">Development user</Badge>
          )}
        </div>
        {me.capabilities.auth === 'development' && (
          <p className="mt-2 text-[12px] text-faint">
            Sign in with Freebuff is not configured on this local server. Everything works as a single development hiker.
          </p>
        )}

      </section>

      {brandingSections}

      {me.user.isAdmin && (
        <section className="mt-7">
          <h2 className="text-[14px] font-semibold">Starter community</h2>
          <div className="mt-3 divide-y divide-line rounded-card border border-line">
            <div className="flex items-center gap-3 p-4">
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium">Restore starter content</span>
                <span className="block text-[12.5px] text-muted">
                  Adds the sample trails, members, hike history entries and scheduled hikes back. Your own records are kept.
                </span>
              </span>
              <Button onClick={() => setConfirm('restore')}>Restore</Button>
            </div>
            <div className="flex items-center gap-3 p-4">
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium">Remove starter content</span>
                <span className="block text-[12.5px] text-muted">
                  Deletes the sample trails, members and their hikes. Your profile, hike history and events are kept.
                </span>
              </span>
              <Button variant="danger" onClick={() => setConfirm('clear')}>
                Remove
              </Button>
            </div>
          </div>
        </section>
      )}
      {me.user.isAdmin && (
        <section className="mt-7">
          <h2 className="text-[14px] font-semibold">Website &amp; Customisation</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">Edit the site name, homepage copy, contact details and menu — no code, no redeploy (admin only).</p>
          <Link
            to="/admin?tab=website"
            className="mt-3 flex items-center gap-3 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-pine/25"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-tile bg-[#f2e3bd]/45 text-pine">
              <Settings2 className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium">Open in Admin Panel</span>
              <span className="block text-[12.5px] text-muted">Hero text, page copy, contact links and which pages appear in the menu.</span>
            </span>
            <span className="text-[12.5px] font-semibold text-accent">Open</span>
          </Link>
        </section>
      )}
      {me.user.isMasterAdmin && (
        <section className="mt-7">
          <h2 className="text-[14px] font-semibold">Demo content</h2>
          <div className="mt-3 divide-y divide-line rounded-card border border-line">
            <div className="flex items-center gap-3 p-4">
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium">Remove demo profiles</span>
                <span className="block text-[12.5px] text-muted">
                  Deletes the seeded demo members and their hike history entries, RSVPs and photo credits in one go. Real
                  members, your profile and the group's trails are never touched.
                </span>
              </span>
              <Button variant="danger" onClick={() => setConfirm('demo')}>
                Remove
              </Button>
            </div>
          </div>
        </section>
      )}
      {me.user.isMasterAdmin && (
        <section className="mt-7">
          <h2 className="text-[14px] font-semibold">Master Administration</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">Platform-wide analytics and hiker/hike management.</p>
          <Link
            to="/admin"
            className="mt-3 flex items-center gap-3 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-pine/25"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-tile bg-[#f2e3bd]/45 text-pine">
              <BarChart3 className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium">Open Admin Panel</span>
              <span className="block text-[12.5px] text-muted">Manage hikers, hikes, analytics and platform settings.</span>
            </span>
            <span className="text-[12.5px] font-semibold text-accent">Open</span>
          </Link>
          <Link
            to="/admin?tab=reports"
            className="mt-3 flex items-center gap-3 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-pine/25"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-tile bg-[#f2e3bd]/45 text-pine">
              <FileSpreadsheet className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium">Hikes import and export</span>
              <span className="block text-[12.5px] text-muted">Add many hikes from a CSV file, or download the whole schedule.</span>
            </span>
            <span className="text-[12.5px] font-semibold text-accent">Open</span>
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-4 shadow-card">
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium">Test WhatsApp alerts</span>
              <span className="block text-[12.5px] text-muted">
                Sends one test message to the configured admin number, so you can verify the Sent API key, template and
                phone number without changing anything on the site.
              </span>
            </span>
            <Button size="sm" loading={whatsappTest.isPending} onClick={() => whatsappTest.mutate()}>
              Send test
            </Button>
          </div>
        </section>
      )}
      <ConfirmDialog
        open={confirm === 'restore'}
        onClose={() => setConfirm(null)}
        onConfirm={() => sample.mutate('restore')}
        loading={sample.isPending}
        title="Restore starter content?"
        description="The sample trails, members and scheduled hikes are added back. Anything you have already added stays."
        confirmLabel="Restore"
      />
      <ConfirmDialog
        open={confirm === 'demo'}
        onClose={() => setConfirm(null)}
        onConfirm={() => demoProfiles.mutate()}
        loading={demoProfiles.isPending}
        title="Remove demo profiles?"
        description="The seeded demo members go, along with their hike history entries and RSVPs. Real members and the group's trails stay. Scheduled hikes they organised are handed to the group profile."
        confirmLabel="Remove demo profiles"
      />
      <ConfirmDialog
        open={confirm === 'clear'}
        onClose={() => setConfirm(null)}
        onConfirm={() => sample.mutate('clear')}
        loading={sample.isPending}
        title="Remove starter content?"
        description="Sample trails, members and their scheduled hikes are deleted. Your own hike history entries keep the trail names they were logged with."
        confirmLabel="Remove sample data"
      />

      {heroEdit && (
        <HeroCropDialog
          edit={heroEdit}
          busy={heroBusy}
          onCancel={onHeroCropCancel}
          onConfirm={(file) => void onHeroCropConfirm(file)}
        />
      )}

      {avatarEdit && (
        <HeroCropDialog
          edit={avatarEdit}
          busy={upload.isPending}
          onCancel={onAvatarCropCancel}
          onConfirm={(file) => void onAvatarCropConfirm(file)}
          aspects={[{ key: '1:1', label: 'Square', value: 1 }]}
          title="Adjust profile photo"
          subtitle="Drag to position and zoom to frame your profile photo."
        />
      )}
    </div>
  )
}


function JuniorCard({
  record,
  isSelf,
  isParent,
  onWithdraw,
  onResend,
  busy,
}: {
  record: JuniorRecord
  isSelf?: boolean
  isParent?: boolean
  onWithdraw: (sub: string) => void
  onResend: (sub: string) => void
  busy: boolean
}) {
  const [confirmWithdraw, setConfirmWithdraw] = useState(false)
  const pending = record.status === 'pending_parent_approval' || record.status === 'pending_verification'
  return (
    <div className="rounded-tile border border-line bg-surface-2/50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[13.5px] font-semibold">
            {record.name}{' '}
            <span className="ml-1 inline-flex rounded-full bg-surface px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted ring-1 ring-line">
              {record.statusLabel}
            </span>
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            {record.age !== null ? `Age ${record.age} · ` : ''}
            {record.dateOfBirth ? `Date of birth ${record.dateOfBirth} · ` : ''}
            {record.guardianName ? `Guardian ${record.guardianName}` : ''}
            {record.approvedAt ? ` · Approved ${formatDmyDate(record.approvedAt)}` : ''}
            {record.withdrawnAt ? ` · Consent withdrawn ${formatDmyDate(record.withdrawnAt)}` : ''}
          </p>
          {pending && <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{JUNIOR_NOT_APPROVED_MESSAGE}</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {pending && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onResend(record.sub)}>
            Resend approval link
          </Button>
        )}
        {record.hasConsent && record.status === 'approved' && (isSelf || isParent) && (
          <>
            {!confirmWithdraw ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmWithdraw(true)}>
                Withdraw consent
              </Button>
            ) : (
              <>
                <Button size="sm" variant="danger" disabled={busy} onClick={() => onWithdraw(record.sub)}>
                  Confirm withdrawal — cancel future hikes
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmWithdraw(false)}>
                  Keep consent
                </Button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
