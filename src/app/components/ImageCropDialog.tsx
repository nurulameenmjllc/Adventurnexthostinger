import { useRef, useState, useEffect, useCallback, type PointerEvent } from 'react'

import { Button } from './ui'
import { cx } from '../lib/cx'

export type ImageEdit = { src: string; name: string; revoke?: boolean }

export type ImageCropDialogProps = {
  edit: ImageEdit
  busy: boolean
  onCancel: () => void
  onConfirm: (file: File) => void
  aspects?: readonly { key: string; label: string; value: number }[]
  title?: string
  subtitle?: string
  /** Output format. Defaults to 'webp' (better compression), falls back to 'jpeg'. */
  outputFormat?: 'webp' | 'jpeg'
  /** Quality for the output image (0–1). Defaults to 0.92. */
  outputQuality?: number
  /** Maximum output width in pixels. Defaults to 1600. */
  maxWidth?: number
  /** Label for the confirm button. Defaults to 'Use this photo'. */
  confirmLabel?: string
  /** Preview mode. 'avatar' shows a circular preview (default). 'homepage' shows a hero-header preview. */
  previewMode?: 'avatar' | 'homepage'
}

const DEFAULT_ASPECTS = [{ key: '1:1', label: 'Square', value: 1 }] as const

export function ImageCropDialog({
  edit,
  busy,
  onCancel,
  onConfirm,
  aspects = DEFAULT_ASPECTS,
  title = 'Adjust photo',
  subtitle = 'Drag to position and zoom to frame your photo.',
  outputFormat = 'webp',
  outputQuality = 0.92,
  maxWidth = 1600,
  confirmLabel = 'Use this photo',
  previewMode = 'avatar',
}: ImageCropDialogProps) {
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
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map())
  const gesture = useRef<{
    initialDistance: number
    initialZoom: number
    initialOffset: { x: number; y: number }
    initialCenter: { x: number; y: number }
  } | null>(null)
  const rafRef = useRef<number | null>(null)

  const clamp = useCallback(
    (ox: number, oy: number, z = zoom, fw = frameSize.w, fh = frameSize.h, iw = imgSize.w, ih = imgSize.h) => {
      if (!fw || !fh || !iw || !ih) return { x: ox, y: oy }
      const base = Math.max(fw / iw, fh / ih)
      const dw = iw * base * z
      const dh = ih * base * z
      const maxX = Math.max(0, (dw - fw) / 2)
      const maxY = Math.max(0, (dh - fh) / 2)
      return { x: Math.min(maxX, Math.max(-maxX, ox)), y: Math.min(maxY, Math.max(-maxY, oy)) }
    },
    [zoom, frameSize.w, frameSize.h, imgSize.w, imgSize.h],
  )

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
  }, [zoom, imgSize.w, imgSize.h, clamp])

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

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

  function pointerDistance(a: { x: number; y: number }, b: { x: number; y: number }) {
    return Math.hypot(a.x - b.x, a.y - b.y)
  }

  function pointerCenter(a: { x: number; y: number }, b: { x: number; y: number }) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (busy) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)

    if (pointers.current.size === 1) {
      drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y }
      gesture.current = null
    } else if (pointers.current.size === 2) {
      // Switch to pinch gesture
      drag.current = null
      const pts = Array.from(pointers.current.values())
      const dist = pointerDistance(pts[0], pts[1])
      const center = pointerCenter(pts[0], pts[1])
      gesture.current = {
        initialDistance: dist,
        initialZoom: zoom,
        initialOffset: { x: offset.x, y: offset.y },
        initialCenter: center,
      }
    }
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (busy) return
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pointers.current.size === 1 && drag.current) {
      setOffset(clamp(drag.current.ox + e.clientX - drag.current.x, drag.current.oy + e.clientY - drag.current.y))
    } else if (pointers.current.size === 2 && gesture.current) {
      const pts = Array.from(pointers.current.values())
      const dist = pointerDistance(pts[0], pts[1])
      const center = pointerCenter(pts[0], pts[1])
      const g = gesture.current
      // Zoom based on distance change
      const scale = dist / g.initialDistance
      const newZoom = Math.min(3, Math.max(1, g.initialZoom * scale))
      // Pan based on center movement
      const dx = center.x - g.initialCenter.x
      const dy = center.y - g.initialCenter.y
      const newOffset = clamp(g.initialOffset.x + dx, g.initialOffset.y + dy, newZoom)
      setZoom(newZoom)
      setOffset(newOffset)
    }
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId)
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {}

    if (pointers.current.size === 0) {
      drag.current = null
      gesture.current = null
    } else if (pointers.current.size === 1) {
      // Transition from pinch to single drag
      gesture.current = null
      const remaining = Array.from(pointers.current.entries())[0]
      const pt = remaining[1]
      drag.current = { x: pt.x, y: pt.y, ox: offset.x, oy: offset.y }
    }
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

  // Optimised canvas rendering: batch redraws via requestAnimationFrame.
  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      const canvas = previewRef.current
      const img = imgRef.current
      const crop = getCropRect()
      if (!canvas || !img || !crop) return
      // Preview at a fixed 640px width. The crop rect (getCropRect) is identical
      // to what confirm() uses, so the preview shows the exact same region.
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
    })
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [zoom, offset.x, offset.y, imgSize.w, imgSize.h, frameSize.w, frameSize.h, aspect.value])

  function changeZoom(next: number) {
    const z = Math.min(3, Math.max(1, Math.round(next * 100) / 100))
    setZoom(z)
    setOffset((o) => clamp(o.x, o.y, z))
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    const PAN_STEP = 10
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault()
        setOffset((o) => clamp(o.x, o.y - PAN_STEP))
        break
      case 'ArrowDown':
        e.preventDefault()
        setOffset((o) => clamp(o.x, o.y + PAN_STEP))
        break
      case 'ArrowLeft':
        e.preventDefault()
        setOffset((o) => clamp(o.x - PAN_STEP, o.y))
        break
      case 'ArrowRight':
        e.preventDefault()
        setOffset((o) => clamp(o.x + PAN_STEP, o.y))
        break
      case '+':
      case '=':
        e.preventDefault()
        changeZoom(zoom + 0.1)
        break
      case '-':
      case '_':
        e.preventDefault()
        changeZoom(zoom - 0.1)
        break
      case 'Enter':
        e.preventDefault()
        if (!busy) void confirm()
        break
      case 'Escape':
        e.preventDefault()
        if (!busy) onCancel()
        break
      case 'Home':
        e.preventDefault()
        setZoom(1)
        setOffset({ x: 0, y: 0 })
        break
    }
  }

  async function confirm() {
    const img = imgRef.current
    const fw = frameSize.w
    const fh = frameSize.h
    const crop = getCropRect()
    if (!img || !fw || !fh || !img.naturalWidth || !crop) return
    const outW = Math.max(1, Math.min(maxWidth, Math.round(crop.sw)))
    const outH = Math.max(1, Math.round(outW * (fh / fw)))
    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH)
    const mime = outputFormat === 'webp' ? 'image/webp' : 'image/jpeg'
    const ext = outputFormat === 'webp' ? 'webp' : 'jpg'
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, outputQuality))
    if (!blob) {
      // If canvas encoding fails, the image may be corrupt or unsupported
      return
    }
    onConfirm(new File([blob], `profile-photo.${ext}`, { type: mime }))
  }

  const base = imgSize.w ? Math.max(frameSize.w / imgSize.w, frameSize.h / imgSize.h) : 1
  const scale = base * zoom

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-[720px] max-h-[90vh] overflow-y-auto rounded-t-card border border-line bg-surface shadow-dialog sm:rounded-card">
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
            className="relative mx-auto w-full max-w-[640px] overflow-hidden rounded-tile bg-raised touch-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine"
            style={{ aspectRatio: `${aspect.value}` }}
            tabIndex={0}
            autoFocus
            role="application"
            aria-label="Photo crop area. Use arrow keys to pan, plus and minus to zoom, Enter to confirm, Escape to cancel."
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={handleKeyDown}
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
                This file is not a valid image or is corrupt. Close this dialog and pick a different photo.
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
            <span className="w-12 text-right text-[12px] tabular-nums text-muted" aria-hidden>{Math.round(zoom * 100)}%</span>
            <span className="sr-only" aria-live="polite" aria-atomic="true">Zoom {Math.round(zoom * 100)} percent</span>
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
            {previewMode === 'homepage' ? (
              <>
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
              </>
            ) : (
              <>
                <p className="mb-1.5 text-[12.5px] font-medium text-muted">Live preview</p>
                <div className="relative isolate h-[120px] w-[120px] mx-auto overflow-hidden rounded-full bg-raised">
                  <canvas ref={previewRef} className="absolute inset-0 h-full w-full object-cover object-center" aria-hidden />
                </div>
                <p className="mt-2 text-center text-[11px] text-muted">
                  The preview shows the exact crop that will be saved. Below is how it looks at list size.
                </p>
                <div className="mt-2 flex justify-center">
                  <div className="relative isolate h-[64px] w-[64px] overflow-hidden rounded-full bg-raised">
                    <canvas
                      ref={(el) => {
                        if (!el) return
                        const ctx = el.getContext('2d')
                        const img = imgRef.current
                        const crop = getCropRect()
                        if (!ctx || !img || !crop) return
                        el.width = 64
                        el.height = 64
                        ctx.clearRect(0, 0, 64, 64)
                        ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, 64, 64)
                      }}
                      className="absolute inset-0 h-full w-full object-cover object-center"
                      aria-hidden
                    />
                  </div>
                </div>
                <p className="mt-1 text-center text-[10.5px] text-muted">
                  In headers and lists the photo appears at 26–78 px.
                </p>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel} aria-label="Cancel photo crop">Cancel</Button>
          <Button type="button" variant="primary" disabled={busy || !imgSize.w || loadError} loading={busy} onClick={() => void confirm()}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  )
}
