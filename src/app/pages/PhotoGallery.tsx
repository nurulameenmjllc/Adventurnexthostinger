import { Camera, ChevronLeft, ChevronRight, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { Button, Card, EmptyState, PageHeader, Skeleton, useToast } from '../components/ui'
import { removeGalleryPhoto, restoreGalleryPhoto, uploadGalleryPhotos, useGallery, useInvalidate, useMe, useSiteContent } from '../lib/api'
import { DEFAULT_SITE_CONTENT } from '../../shared/site-content'
import { gallerySrcset, galleryThumb } from '../lib/images'
import type { GalleryPhoto } from '../../shared/types'

function Lightbox({
  items,
  index,
  onClose,
  onNav,
  onRemove,
}: {
  items: GalleryPhoto[]
  index: number
  onClose: () => void
  onNav: (i: number) => void
  onRemove?: (item: GalleryPhoto) => void
}) {
  const item = items[index]
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft') onNav((index - 1 + items.length) % items.length)
      if (e.key === 'ArrowRight') onNav((index + 1) % items.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, items.length, onClose, onNav])
  if (!item) return null
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 p-3 sm:p-6" role="dialog" aria-modal="true">
      <div className="absolute right-3 top-3 flex items-center gap-2">
        {onRemove && (
          <button
            type="button"
            className="grid size-10 place-items-center rounded-control bg-white/10 text-white hover:bg-danger"
            onClick={() => onRemove(item)}
            aria-label="Remove photo"
            title="Remove photo (admin)"
          >
            <Trash2 className="size-5" />
          </button>
        )}
        <button type="button" className="grid size-10 place-items-center rounded-control bg-white/10 text-white hover:bg-white/20" onClick={onClose} aria-label="Close">
          <X className="size-5" />
        </button>
      </div>
      {items.length > 1 && (
        <>
          <button type="button" className="absolute left-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-control bg-white/10 text-white hover:bg-white/20 sm:left-4" onClick={() => onNav((index - 1 + items.length) % items.length)} aria-label="Previous photo">
            <ChevronLeft className="size-6" />
          </button>
          <button type="button" className="absolute right-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-control bg-white/10 text-white hover:bg-white/20 sm:right-4" onClick={() => onNav((index + 1) % items.length)} aria-label="Next photo">
            <ChevronRight className="size-6" />
          </button>
        </>
      )}
      <div className="max-h-full max-w-[min(1100px,100%)]">
        <img src={item.src} alt={item.caption || 'Adventur Next photo'} className="max-h-[78vh] w-auto max-w-full rounded-tile object-contain shadow-xl" />
        <div className="mt-3 text-center text-[13px] text-white/85">
          {item.caption && <p className="font-medium text-white">{item.caption}</p>}
          {item.tripTitle && item.tripId && (
            <p className="mt-0.5">
              From{' '}
              <Link to={`/schedule/${item.tripId}`} className="text-fern underline-offset-2 hover:underline" onClick={onClose}>
                {item.tripTitle}
              </Link>
            </p>
          )}
          <p className="mt-0.5 text-[12px] text-white/55">{index + 1} / {items.length}</p>
        </div>
      </div>
    </div>
  )
}

export function PhotoGallery() {
  const { data, isLoading } = useGallery()
  const { data: me } = useMe()
  const { data: site } = useSiteContent()
  const c = site ?? DEFAULT_SITE_CONTENT
  const invalidate = useInvalidate()
  const toast = useToast()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<number | null>(null)

  const canManage = Boolean(data?.canManage || me?.user.isAdmin)
  const items = data?.items ?? []
  const hidden = data?.hidden ?? []

  async function onAdd(files: FileList | null) {
    const allFiles = files ?? [];
    if (allFiles.length === 0) return;
    setBusy(true);
    try {
      const fileArray: File[] = [...allFiles] as File[];
      const result = await uploadGalleryPhotos(fileArray);
      if (result.ok) {
        await invalidate('gallery');
        toast(result.photos.length === 1 ? 'Photo added to the gallery.' : `${result.photos.length} photos added to the gallery.`);
      } else {
        toast(result.error ?? 'Could not add photos.');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add photos.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function onRemove(item: GalleryPhoto) {
    const message = item.static
      ? 'Remove this photo from the gallery? It will be hidden from the site and you can restore it from the removed list below.'
      : 'Remove this photo from the website? This cannot be undone.'
    if (!window.confirm(message)) return
    setBusy(true)
    try {
      await removeGalleryPhoto(item.id)
      await invalidate('gallery')
      setView(null)
      toast(item.static ? 'Photo removed — you can restore it below.' : 'Photo removed.')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not remove photo.')
    } finally {
      setBusy(false)
    }
  }

  async function onRestore(id: string) {
    setBusy(true)
    try {
      await restoreGalleryPhoto(id)
      await invalidate('gallery')
      toast('Photo restored to the gallery.')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not restore photo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title={c.galleryPageTitle}
        subtitle={c.galleryPageSubtitle}
        actions={
          <>
            <span className="rounded-full bg-accent-soft px-3 py-1 text-[12px] font-semibold text-accent">
              {items.length || 0} photos
            </span>
            {canManage && (
              <>
                <input
                  ref={inputRef}
                  type="file" multiple
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => onAdd(e.target.files)}
                />
                <Button
                  type="button"
                  variant="primary"
                  className="gap-1.5"
                  disabled={busy}
                  onClick={() => inputRef.current?.click()}
                >
                  <Plus className="size-4" /> {busy ? 'Working…' : 'Add photo'}
                </Button>
              </>
            )}
          </>
        }
      />

      {canManage && (
        <p className="mt-2 text-[12px] text-faint">
          Admin: you can add photos and remove any photo from the gallery, including the bundled ones. Removed bundled photos can be put back below.
          Hike participants add photos from the hike page; only admins can delete photos once uploaded.
        </p>
      )}

      {isLoading ? (
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[4/3] rounded-tile" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={<Camera />} title={c.galleryEmptyTitle} description={c.galleryEmptyBody} />
      ) : (
        <Card className="mt-5 overflow-hidden p-3 sm:p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {items.map((item, i) => (
              <div key={item.id} className="group relative overflow-hidden rounded-tile bg-raised">
                <button type="button" className="block w-full text-left" onClick={() => setView(i)} aria-label={`View photo ${i + 1}`}>
                  <img
                    src={galleryThumb(item.src)}
                    srcSet={gallerySrcset(item.src)}
                    sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                    alt={item.caption || `Adventur Next photo ${i + 1}`}
                    loading={i < 4 ? 'eager' : 'lazy'}
                    decoding="async"
                    className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                  />
                </button>
                {canManage && (
                  <button
                    type="button"
                    aria-label="Remove photo"
                    title="Remove photo (admin)"
                    disabled={busy}
                    onClick={() => onRemove(item)}
                    className="absolute right-1.5 top-1.5 z-[1] grid size-8 place-items-center rounded-control bg-black/55 text-white shadow-sm transition-opacity hover:bg-danger focus-visible:opacity-100 disabled:opacity-40 sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {canManage && Boolean(hidden.length) && (
        <Card className="mt-3 p-3 sm:p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[12.5px] font-semibold">Removed photos</p>
              <p className="mt-0.5 text-[11.5px] text-muted">Hidden from the gallery. Restore any of them at any time.</p>
            </div>
            <span className="rounded-full bg-raised px-2.5 py-1 text-[11.5px] font-semibold text-muted">{hidden.length}</span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {hidden.map((item) => (
              <div key={item.id} className="w-[86px]">
                <img
                  src={galleryThumb(item.src)}
                  srcSet={gallerySrcset(item.src)}
                  alt="Removed gallery photo"
                  loading="lazy"
                  decoding="async"
                  className="aspect-[4/3] w-full rounded-tile object-cover opacity-60"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRestore(item.id)}
                  className="mt-1 inline-flex w-full items-center justify-center gap-1 rounded-control border border-line bg-surface px-1.5 py-1 text-[10.5px] font-semibold text-muted transition-colors hover:border-pine/40 hover:text-fg disabled:opacity-50"
                >
                  <RotateCcw className="size-3" /> Restore
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {view !== null && items[view] && (
        <Lightbox
          items={items}
          index={view}
          onClose={() => setView(null)}
          onNav={setView}
          onRemove={canManage ? onRemove : undefined}
        />
      )}
    </div>
  )
}
