import { Camera, CheckCircle, Edit, ExternalLink, MessageCircle, Share2, Star, Upload } from 'lucide-react'
import { formatIsoDmy } from '../../shared/date'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '../components/ui'
import { Button, Card, Dialog, EmptyState, Field, Input, Textarea, Select, Skeleton } from '../components/ui'
import {
  useAchievements,
  useAchievement,
  useMe,
  createAchievement,
  setAchievementReaction,
  addAchievementComment,
  deleteAchievementComment,
  toggleAchievementBookmark,
  previewAchievementLink,
  approveAchievement,
  featureAchievement,
  deleteAchievement,
  updateAchievement,
  api,
} from '../lib/api'

type Category = 'hiking' | 'running' | 'cycling' | 'mountaineering' | 'fitness' | 'special'
type Reaction = 'like' | 'congratulations' | 'amazing' | 'inspirational' | 'respect' | 'keep_going'

const CATEGORY_LABELS: Record<Category, string> = {
  hiking: 'Hiking & Trekking',
  running: 'Running & Trail Running',
  cycling: 'Cycling',
  mountaineering: 'Mountaineering & Adventure',
  fitness: 'Fitness & Personal Goals',
  special: 'Special Recognition',
}

const REACTIONS: { key: Reaction; label: string; icon: string }[] = [
  { key: 'like', label: 'Like', icon: '👍' },
  { key: 'congratulations', label: 'Congratulations', icon: '🎉' },
  { key: 'amazing', label: 'Amazing', icon: '🤩' },
  { key: 'inspirational', label: 'Inspirational', icon: '💪' },
  { key: 'respect', label: 'Respect', icon: '🫡' },
  { key: 'keep_going', label: 'Keep Going', icon: '🔥' },
]

function socialDate(ts: number | null | undefined): string {
  if (!ts) return ''
  const date = new Date(ts)
  const diff = Date.now() - date.getTime()
  const dayDiff = Math.floor(diff / 86400000)
  if (dayDiff < 1) return 'Today'
  if (dayDiff < 7) return `${dayDiff} days ago`
  if (dayDiff < 30) return `${Math.floor(dayDiff / 7)} weeks ago`
  if (dayDiff < 365) return `${Math.floor(dayDiff / 30)} months ago`
  return `${Math.floor(dayDiff / 365)} years ago`
}

function formatDuration(min: number | null): string {
  if (!min) return ''
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

function ReactionBar({
  reactions,
  mine,
  onReact,
  disabled,
}: {
  reactions: Record<string, number>
  mine: string | null
  onReact: (r: Reaction) => void
  disabled?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {REACTIONS.map((r) => {
        const count = reactions[r.key] ?? 0
        const active = mine === r.key
        return (
          <button
            key={r.key}
            type="button"
            title={r.label}
            disabled={disabled}
            onClick={() => onReact(r.key)}
            className={`inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[11.5px] transition-colors disabled:opacity-50 ${active ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-fg'}`}
          >
            <span aria-hidden>{r.icon}</span>
            {count > 0 && <span className="font-medium">{count}</span>}
          </button>
        )
      })}
    </div>
  )
}

// Photo upload helper - capture from URL (extract og:image or first <img>)
async function capturePhotoFromUrl(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    })
    if (!response.ok) return null
    const html = await response.text()
    const ogImage = html.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/) 
    if (ogImage && ogImage[1]) return ogImage[1]
    const firstImg = html.match(/<img[^>]+src=["']([^"']+)["'][^>]*>/)
    if (firstImg && firstImg[1]) return firstImg[1]
    return null
  } catch (err) {
    console.error('Failed to capture photo from URL:', err)
    return null
  }
}

// Handle photo upload from device — POSTs to /achievements/photo and returns the URL
async function handlePhotoUpload(file: File, achievementId: string): Promise<string | null> {
  try {
    const form = new FormData()
    form.set('file', file)
    form.set('achievementId', achievementId)
    const result = await api<{ url: string }>('/achievements/photo', { method: 'POST', body: form })
    return result.url
  } catch (err) {
    console.error('Failed to upload photo:', err)
    return null
  }
}

// End photo upload helper

function ShareButtons({ url, title }: { url: string; title: string }) {
  const toast = useToast()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      toast('Link copied')
    } catch {
      toast('Could not copy the link')
    }
  }
  const enc = encodeURIComponent(url)
  const text = encodeURIComponent(title)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" onClick={copy} className="inline-flex h-7 items-center gap-1 rounded-full border border-line px-2 text-[11.5px] text-muted hover:text-fg">
        <Share2 className="size-3.5" /> Copy link
      </button>
      <a href={`https://wa.me/?text=${text}%20${enc}`} target="_blank" rel="noreferrer noopener" className="inline-flex h-7 items-center rounded-full border border-line px-2 text-[11.5px] text-muted hover:text-fg">
        WhatsApp
      </a>
      <a href={`https://www.facebook.com/sharer/sharer.php?u=${enc}`} target="_blank" rel="noreferrer noopener" className="inline-flex h-7 items-center rounded-full border border-line px-2 text-[11.5px] text-muted hover:text-fg">
        Facebook
      </a>
      <a href={`https://t.me/share/url?url=${enc}&text=${text}`} target="_blank" rel="noreferrer noopener" className="inline-flex h-7 items-center rounded-full border border-line px-2 text-[11.5px] text-muted hover:text-fg">
        Telegram
      </a>
      <a href={`mailto:?subject=${text}&body=${enc}`} className="inline-flex h-7 items-center rounded-full border border-line px-2 text-[11.5px] text-muted hover:text-fg">
        Email
      </a>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Edit Achievement Dialog (top-level component)
// ---------------------------------------------------------------------------
function EditAchievementDialog({ achievementId, achievement, onClose }: { achievementId: string; achievement: any; onClose: () => void }) {
  const toast = useToast()
  const queryClient = useQueryClient()

  const [form, setForm] = useState({
    title: achievement ? achievement.title : '',
    category: achievement ? (achievement.category as Category) : 'hiking' as Category,
    description: achievement ? (achievement.description || '') : '',
    achievedOn: achievement ? (achievement.achievedOn || '') : '',
    location: achievement ? (achievement.location || '') : '',
    country: achievement ? (achievement.country || '') : '',
    sourceUrl: achievement ? (achievement.sourceUrl || '') : '',
    sourcePlatform: achievement ? (achievement.sourcePlatform || '') : '',
    distanceKm: achievement ? achievement.distanceKm : undefined,
    elevationM: achievement ? achievement.elevationM : undefined,
    durationMin: achievement ? achievement.durationMin : undefined,
    extraStats: achievement ? achievement.extraStats : undefined,
  })

  const [submitting, setSubmitting] = useState(false)

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) {
      toast('Give your achievement a title')
      return
    }
    setSubmitting(true)
    try {
      await updateAchievement(achievementId, {
        title: form.title,
        category: form.category,
        description: form.description,
        achievedOn: form.achievedOn,
        location: form.location,
        country: form.country,
        sourceUrl: form.sourceUrl,
        sourcePlatform: form.sourcePlatform,
        distanceKm: form.distanceKm ?? undefined,
        elevationM: form.elevationM ?? undefined,
        durationMin: form.durationMin ?? undefined,
        extraStats: form.extraStats,
      })
      toast('Updated')
      queryClient.invalidateQueries({ queryKey: ['achievement', achievementId] })
      onClose()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update achievement')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onClose={onClose} title="Edit Achievement" width={820}>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-control border border-line bg-surface-2/50 p-3">
          <Field label="Title"><Input value={form.title} onChange={set('title')} placeholder="e.g. First 100 km cycling challenge" required /></Field>
          <Field label="Category">
            <Select value={form.category} onChange={set('category')}>
              {Object.entries(CATEGORY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Description"><Textarea value={form.description} onChange={set('description')} rows={3} placeholder="Tell your story…" /></Field>
          <Field label="Achievement date" hint="Day/Month/Year (DD/MM/YYYY)."><Input type="date" lang="en-GB" value={form.achievedOn} onChange={set('achievedOn')} /></Field>
          <Field label="Location"><Input value={form.location} onChange={set('location')} placeholder="Trail, city…" /></Field>
          <Field label="Country"><Input value={form.country} onChange={set('country')} placeholder="Country" /></Field>
          <Field label="Distance (km)"><Input type="number" min="0" value={form.distanceKm ?? ''} onChange={set('distanceKm')} /></Field>
          <Field label="Elevation gain (m)"><Input type="number" min="0" value={form.elevationM ?? ''} onChange={set('elevationM')} /></Field>
          <Field label="Duration (min)"><Input type="number" min="0" value={form.durationMin ?? ''} onChange={set('durationMin')} /></Field>
          <Field label="Extra stats"><Input value={form.extraStats ?? ''} onChange={set('extraStats')} placeholder="e.g. 50th hike, PB" /></Field>
        </div>

        <div className="flex gap-2">
          <Button type="submit" variant="primary" className="flex-1" loading={submitting}>Save changes</Button>
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  )
}

export function Achievements() {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()
  const me = useMe()
  const signedIn = Boolean(me.data?.user)
  const isAdmin = Boolean(me.data?.user?.isAdmin)
  const toast = useToast()
  const queryClient = useQueryClient()

  // Track which comment is being replied to (comment id, or null)
  const [replyingTo, setReplyingTo] = useState<string | null>(null)
  const [openDialog, setOpenDialog] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [filterCategory, setFilterCategory] = useState('')
  const [filterSearch, setFilterSearch] = useState('')
  const [viewMode, setViewMode] = useState<'feed' | 'gallery'>('feed')

  const detail = useAchievement(params.id)
  const list = useAchievements({ category: filterCategory || undefined, search: filterSearch || undefined })

  // ---------------------------------------------------------------------------
  // Detail view (single achievement)
  // ---------------------------------------------------------------------------
  if (params.id) {
    const a = detail.data?.achievement
    if (detail.isLoading) {
      return (
        <div className="mx-auto w-full max-w-[1120px] px-4 py-10 sm:px-6">
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="mt-4 h-64 w-full" />
        </div>
      )
    }
    if (!a) {
      return (
        <div className="mx-auto w-full max-w-[1120px] px-4 py-10 sm:px-6">
          <EmptyState title="Achievement not found" description="It may have been removed." action={<Button variant="secondary" onClick={() => navigate('/achievements')}>Back to the wall</Button>} />
        </div>
      )
    }
    const pageUrl = `${window.location.origin}/achievements/${a.id}`
    const allMedia = [...(a.media ?? [])]
    if (a.previewImage && !allMedia.some((m: any) => m.srcUrl === a.previewImage)) {
      allMedia.unshift({ id: 'preview', srcUrl: a.previewImage, src: a.previewImage, mediaType: 'image' })
    }
    const mineReaction = (a.mine ?? null) as string | null
    const canEdit = signedIn && (isAdmin || a.authorSub === me.data?.user?.sub)

    return (
      <div className="mx-auto w-full max-w-[1120px] px-4 pb-14 sm:px-6">
        <div className="mb-5 mt-4">
          <Link to="/achievements" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-fg">
            ← Back to the wall
          </Link>
        </div>
        <article className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
          <div className="flex items-center gap-3 p-4">
            <Link to={`/hikers/${a.authorSub}`} className="shrink-0">
              {a.author?.picture ? (
                <img src={a.author.picture} alt={a.author.name} className="size-10 rounded-full object-cover" />
              ) : (
                <span className="grid size-10 place-items-center rounded-full bg-accent-soft text-[15px] font-semibold text-accent">
                  {(a.author?.name ?? 'A').charAt(0)}
                </span>
              )}
            </Link>
            <div className="min-w-0 flex-1">
              <Link to={`/hikers/${a.authorSub}`} className="text-[14px] font-semibold hover:underline">{a.author?.name ?? 'A hiker'}</Link>
              <p className="text-[11.5px] text-muted">{CATEGORY_LABELS[a.category as Category] ?? a.category} · {socialDate(a.createdAt)}</p>
            </div>
            {a.featured && <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-1 text-[10.5px] font-semibold text-accent"><Star className="size-3" /> Featured</span>}
          </div>

          <div className="px-4">
            <h1 className="text-[20px] font-semibold leading-tight">{a.title}</h1>
            {a.description && <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-muted">{a.description}</p>}
            <div className="mt-3 flex flex-wrap gap-2 text-[12px] text-muted">
              {a.achievedOn && <span>📅 {formatIsoDmy(a.achievedOn)}</span>}
              {(a.location || a.country) && <span>📍 {[a.location, a.country].filter(Boolean).join(', ')}</span>}
              {a.distanceKm ? <span>🥾 {a.distanceKm} km</span> : null}
              {a.elevationM ? <span>⛰ +{a.elevationM} m</span> : null}
              {a.durationMin ? <span>⏱ {formatDuration(a.durationMin)}</span> : null}
            </div>
            {a.extraStats && <p className="mt-2 text-[12px] text-muted">{a.extraStats}</p>}
            {a.sourceUrl && (
              <a href={a.sourceUrl} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[12px] font-medium text-accent hover:bg-accent-soft">
                <ExternalLink className="size-3.5" /> {a.sourcePlatform ?? 'View original'}
              </a>
            )}
          </div>

          {allMedia.length > 0 && (
            <div className="mt-4 grid gap-1 sm:grid-cols-2">
              {allMedia.map((m: any) => (
                <img key={m.id} src={m.srcUrl ?? m.src} alt={m.caption ?? a.title} loading="lazy" className="w-full object-cover" />
              ))}
            </div>
          )}

          {/* Photo upload section for achievement owner or admin */}
          {signedIn && (isAdmin || a.authorSub === me.data?.user?.sub) && (
            <div className="mt-4 p-3 bg-surface-2/50 rounded-card border border-line">
              <h3 className="text-[12px] font-semibold mb-2">Add Photo</h3>
              <p className="text-[11px] text-muted mb-3">
                Upload a photo from your device, or capture a screenshot from a linked page (Strava, Wikiloc, Garmin, Komoot, AllTrails, race results)
              </p>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = (e.target as HTMLInputElement).files?.[0]
                  if (file) {
                    const previewUrl = await handlePhotoUpload(file, a.id)
                    if (previewUrl) {
                      toast('Photo uploaded successfully')
                      // Refresh the achievement to show the new photo
                      queryClient.invalidateQueries({ queryKey: ['achievement', a.id] })
                    } else {
                      toast('Could not upload photo')
                    }
                  }
                }}
              />
              <Button
                type="button"
                variant="primary"
                onClick={() => (document.querySelector('input[type="file"]') as HTMLInputElement).click()}
                className="inline-flex h-10 items-center gap-2 rounded-control bg-white px-4 text-[13px] font-medium text-pine transition-transform hover:-translate-y-0.5">
                <Upload className="size-4" /> From Device
              </Button>
              {a.sourceUrl && (
                <div className="mt-3">
                  <p className="text-[11px] text-muted mb-1">Linked page:</p>
                  <p className="text-[12px] font-medium break-all">{a.sourceUrl}</p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      const captured = await capturePhotoFromUrl(a.sourceUrl)
                      if (captured) {
                        toast('Screenshot captured from linked page')
                        // In full impl: add captured image to media
                      } else {
                        toast('Could not capture screenshot. Please upload from device instead.')
                      }
                    }}
                    className="inline-flex h-9 items-center gap-2 rounded-control border border-line-strong bg-surface px-4 text-[12px] font-medium text-pine"
                  >
                    <Camera className="size-3.5" /> Capture Screenshot
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="space-y-3 p-4">
            <ReactionBar reactions={a.reactions ?? {}} mine={mineReaction} onReact={(r) => handleReact(a.id, r, mineReaction)} />
            <div className="flex items-center justify-between border-t border-line pt-3">
              <ShareButtons url={pageUrl} title={a.title} />
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setEditOpen(true)}
                  className={`inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[11.5px] ${editOpen ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-fg'}`}
                >
                  <Edit className="size-3.5" /> Edit
                </button>
              )}
              <button
                type="button"
                onClick={() => handleBookmark(a.id)}
                className={`inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[11.5px] ${a.bookmarked ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-fg'}`}
              >
                <CheckCircle className="size-3.5" /> {a.bookmarked ? 'Saved' : 'Save'}
              </button>
            </div>

            <div className="border-t border-line pt-3">
              <h2 className="text-[13px] font-semibold">Comments ({a.commentCount ?? a.comments?.length ?? 0})</h2>
              <div className="mt-2 space-y-3">
                {(a.comments ?? []).map((c: any) => (
                  <div key={c.id} className="space-y-2">
                    <div className="flex gap-2">
                      {c.author?.picture ? (
                        <img src={c.author.picture} alt={c.author.name} className="mt-0.5 size-7 shrink-0 rounded-full object-cover" />
                      ) : (
                        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] font-medium">
                          {(c.author?.name ?? 'A').charAt(0)}
                        </span>
                      )}
                      <div className="min-w-0 flex-1 rounded-control bg-surface-2 px-2.5 py-1.5">
                        <p className="text-[12px] font-medium">{c.author?.name ?? 'A hiker'}</p>
                        <p className="text-[12.5px] leading-relaxed text-fg/90">{c.body}</p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {signedIn && (
                          <button type="button" onClick={() => setReplyingTo(replyingTo === c.id ? null : c.id)} className="text-[11px] text-muted hover:text-fg">
                            Reply
                          </button>
                        )}
                        {(isAdmin || c.author?.sub === me.data?.user?.sub) && (
                          <button type="button" onClick={() => handleDeleteComment(a.id, c.id)} className="text-[11px] text-muted hover:text-danger">
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                    {replyingTo === c.id && signedIn && (
                      <form
                        className="ml-9 flex gap-2"
                        onSubmit={async (e) => {
                          e.preventDefault()
                          const form = e.target as HTMLFormElement
                          const input = form.elements.namedItem('body') as HTMLInputElement
                          const body = input.value.trim()
                          if (!body) return
                          try {
                            await addAchievementComment(a.id, body, c.id)
                            input.value = ''
                            setReplyingTo(null)
                            queryClient.invalidateQueries({ queryKey: ['achievement', a.id] })
                          } catch (err) {
                            toast(err instanceof Error ? err.message : 'Could not post comment')
                          }
                        }}
                      >
                        <input name="body" placeholder="Reply…" maxLength={2000} className="h-9 flex-1 rounded-control border border-line bg-surface px-3 text-[13px]" />
                        <Button type="submit" variant="primary" size="sm">Post</Button>
                      </form>
                    )}
                  </div>
                ))}
              </div>
              {signedIn ? (
                <form
                  className="mt-3 flex gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    const form = e.target as HTMLFormElement
                    const input = form.elements.namedItem('body') as HTMLInputElement
                    const body = input.value.trim()
                    if (!body) return
                    try {
                      await addAchievementComment(a.id, body)
                      input.value = ''
                      queryClient.invalidateQueries({ queryKey: ['achievement', a.id] })
                    } catch (err) {
                      toast(err instanceof Error ? err.message : 'Could not post comment')
                    }
                  }}
                >
                  <input name="body" placeholder="Write a comment…" maxLength={2000} className="h-9 flex-1 rounded-control border border-line bg-surface px-3 text-[13px]" />
                  <Button type="submit" variant="primary" size="sm">Post</Button>
                </form>
              ) : (
                <p className="mt-3 text-[12px] text-muted">
                  <Link to="/signin" className="font-medium text-accent hover:underline">Sign in</Link> to react and comment.
                </p>
              )}
            </div>
          </div>
        </article>
        {editOpen && params.id && (
          <EditAchievementDialog achievementId={params.id!} achievement={a} onClose={() => setEditOpen(false)} />
        )}
      </div>
    )
  }

  // ---------------------------------------------------------------------------
  // Wall (feed + gallery)
  // ---------------------------------------------------------------------------
  const achievements = list.data?.achievements ?? []
  const total = list.data?.total ?? 0

  async function handleReact(id: string, reaction: Reaction, mine: string | null) {
    if (!signedIn) {
      toast('Sign in to react')
      return
    }
    try {
      // Tapping the reaction you already gave clears it; tapping another swaps it.
      await setAchievementReaction(id, mine === reaction ? null : reaction)
      queryClient.invalidateQueries({ queryKey: ['achievements'] })
      queryClient.invalidateQueries({ queryKey: ['achievement', id] })
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not react')
    }
  }

  async function handleBookmark(id: string) {
    if (!signedIn) {
      toast('Sign in to save achievements')
      return
    }
    try {
      await toggleAchievementBookmark(id)
      queryClient.invalidateQueries({ queryKey: ['achievements'] })
      queryClient.invalidateQueries({ queryKey: ['achievement', id] })
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save')
    }
  }

  async function handleDeleteComment(achievementId: string, commentId: string) {
    try {
      await deleteAchievementComment(achievementId, commentId)
      queryClient.invalidateQueries({ queryKey: ['achievement', achievementId] })
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete comment')
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 pb-14 sm:px-6">
      <section className="relative mt-4 overflow-hidden rounded-[22px] bg-pine px-5 py-10 text-white sm:px-10 sm:py-14">
        <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-accent/25 blur-3xl" />
        <div className="relative max-w-[680px]">
          <p className="text-[11.5px] font-semibold uppercase tracking-[0.18em] text-white/70">COMMUNITY</p>
          <h1 className="mt-2 text-[30px] font-semibold leading-tight sm:text-[42px]">Hikers' Achievements</h1>
          <p className="mt-3 max-w-[560px] text-[14px] leading-relaxed text-white/85 sm:text-[15px]">
            Every journey has a story, and every achievement deserves to be celebrated. Share yours with the community.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => (signedIn ? setOpenDialog(true) : navigate('/signin'))}
              className="inline-flex h-10 items-center gap-2 rounded-control bg-white px-4 text-[13.5px] font-semibold text-pine transition-transform hover:-translate-y-0.5"
            >
              <Upload className="size-4" /> Share Your Achievement
            </button>
            <Link to="/gallery" className="inline-flex h-10 items-center gap-2 rounded-control border border-white/25 bg-white/10 px-4 text-[13.5px] font-medium text-white backdrop-blur hover:bg-white/20">
              <Camera className="size-4" /> Photo Gallery
            </Link>
          </div>
        </div>
      </section>

      {isAdmin && <AdminQueue />}

      <section className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="h-9 flex-1 rounded-control border border-line-strong bg-surface px-3 text-[13.5px]">
          <option value="">All categories</option>
          {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
        <input
          type="text"
          value={filterSearch}
          onChange={(e) => setFilterSearch(e.target.value)}
          placeholder="Search by hiker name or title…"
          className="h-9 flex-1 rounded-control border border-line-strong bg-surface px-3 text-[13.5px]"
        />
        <div className="flex gap-2">
          <button type="button" onClick={() => setViewMode('feed')} className={`inline-flex h-9 items-center rounded-control px-3 text-[12.5px] font-medium ${viewMode === 'feed' ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg'}`}>Feed</button>
          <button type="button" onClick={() => setViewMode('gallery')} className={`inline-flex h-9 items-center rounded-control px-3 text-[12.5px] font-medium ${viewMode === 'gallery' ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg'}`}>Gallery</button>
        </div>
      </section>

      {list.isLoading && (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-64 w-full rounded-card" />)}
        </div>
      )}

      {list.isError && <div className="mt-6"><EmptyState title="Could not load achievements" description="Please try again later." action={<Button variant="secondary" onClick={() => list.refetch()}>Retry</Button>} /></div>}

      {!list.isLoading && !list.isError && achievements.length === 0 && (
        <div className="mt-6">
          <EmptyState icon={<Camera className="size-6" />} title="No achievements yet" description="Be the first to share your journey!" action={signedIn ? <Button variant="primary" onClick={() => setOpenDialog(true)}>Share Your Achievement</Button> : undefined} />
        </div>
      )}

      {viewMode === 'feed' && achievements.length > 0 && (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {achievements.map((a: any) => {
            const cover = a.media?.[0]?.srcUrl ?? a.media?.[0]?.src ?? a.previewImage ?? a.author?.picture
            return (
              <Card key={a.id} className="flex flex-col overflow-hidden">
                <Link to={`/achievements/${a.id}`} className="relative block">
                  {cover ? (
                    <img src={cover} alt={a.title} loading="lazy" className="aspect-[4/3] w-full object-cover" />
                  ) : (
                    <div className="grid aspect-[4/3] w-full place-items-center bg-pine/10"><Camera className="size-6 text-pine" /></div>
                  )}
                  {a.featured && <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-1 text-[10px] font-semibold text-accent"><Star className="size-3" /> Featured</span>}
                  {a.status === 'pending' && <span className="absolute left-2.5 top-2.5 rounded-full bg-warning px-2 py-1 text-[10px] font-semibold text-warning-ink">Pending</span>}
                </Link>
                <div className="flex flex-1 flex-col p-3.5">
                  <Link to={`/achievements/${a.id}`} className="text-[14px] font-semibold leading-tight hover:underline">{a.title}</Link>
                  <p className="mt-0.5 text-[11px] text-muted">{CATEGORY_LABELS[a.category as Category] ?? a.category} · {socialDate(a.createdAt)}</p>
                  <div className="mt-2 flex items-center gap-2 text-[11.5px] text-muted">
                    <Link to={`/hikers/${a.authorSub}`} className="font-medium hover:underline">{a.author?.name ?? 'A hiker'}</Link>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted">
                    {a.distanceKm ? <span>{a.distanceKm} km</span> : null}
                    {a.elevationM ? <span>+{a.elevationM} m</span> : null}
                    {a.location && <span>{a.location}</span>}
                  </div>
                  <div className="mt-auto pt-3">
                    <ReactionBar reactions={a.reactions ?? {}} mine={(a.mine ?? null) as string | null} onReact={(r) => handleReact(a.id, r, (a.mine ?? null) as string | null)} />
                    <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                      <Link to={`/achievements/${a.id}`} className="inline-flex items-center gap-1 text-[11.5px] text-muted hover:text-fg"><MessageCircle className="size-3.5" /> {a.commentCount ?? 0}</Link>
                      <button type="button" onClick={() => handleBookmark(a.id)} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${a.bookmarked ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-fg'}`}>
                        <CheckCircle className="size-3" /> {a.bookmarked ? 'Saved' : 'Save'}
                      </button>
                    </div>
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {viewMode === 'gallery' && achievements.length > 0 && (
        <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {achievements.map((a: any) => {
            const cover = a.media?.[0]?.srcUrl ?? a.media?.[0]?.src ?? a.previewImage ?? a.author?.picture
            return (
              <Link key={a.id} to={`/achievements/${a.id}`} className="group relative overflow-hidden rounded-lg border border-line bg-surface">
                {cover ? (
                  <img src={cover} alt={a.title} loading="lazy" className="aspect-square w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
                ) : (
                  <div className="grid aspect-square w-full place-items-center bg-pine/10"><Camera className="size-6 text-pine" /></div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-2">
                  <p className="line-clamp-1 text-[11px] font-medium text-white">{a.title}</p>
                  <p className="text-[10px] text-white/80">{a.distanceKm ? `${a.distanceKm} km · ` : ''}{socialDate(a.createdAt)}</p>
                </div>
              </Link>
            )
          })}
        </div>
      )}

      <section className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-3">
        <div className="rounded-card border border-line bg-surface p-4">
          <p className="text-[12px] text-muted">Total achievements</p>
          <p className="mt-1 text-[24px] font-bold text-fg">{total}</p>
        </div>
        <div className="rounded-card border border-line bg-surface p-4">
          <p className="text-[12px] text-muted">Featured</p>
          <p className="mt-1 text-[24px] font-bold text-fg">{achievements.filter((a: any) => a.featured).length}</p>
        </div>
        <div className="rounded-card border border-line bg-surface p-4">
          <p className="text-[12px] text-muted">Categories</p>
          <p className="mt-1 text-[24px] font-bold text-fg">{new Set(achievements.map((a: any) => a.category)).size}</p>
        </div>
      </section>

      {openDialog && <SubmitDialog onClose={() => { setOpenDialog(false); list.refetch() }} />}
    </div>
  )
}

function SubmitDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast()
  const [preview, setPreview] = useState<{ title?: string; description?: string; image?: string; site?: string; ok?: boolean } | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [previewing, setPreviewing] = useState(false)
  const [form, setForm] = useState({
    title: '',
    category: 'hiking' as Category,
    description: '',
    achievedOn: '',
    location: '',
    country: '',
    sourceUrl: '',
    sourcePlatform: '',
    distanceKm: '',
    elevationM: '',
    durationMin: '',
    extraStats: '',
  })
  const [submitting, setSubmitting] = useState(false)

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }))

  const runPreview = async () => {
    if (!previewUrl.trim()) return
    setPreviewing(true)
    try {
      const result = await previewAchievementLink(previewUrl.trim())
      setPreview(result.preview)
      if (result.preview.ok) {
        setForm((prev) => ({
          ...prev,
          title: prev.title || result.preview.title || '',
          description: prev.description || result.preview.description || '',
          sourceUrl: previewUrl.trim(),
          sourcePlatform: prev.sourcePlatform || result.preview.site || '',
        }))
      } else {
        toast('Could not read that link — please add the details manually')
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not preview that link')
    } finally {
      setPreviewing(false)
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) {
      toast('Give your achievement a title')
      return
    }
    setSubmitting(true)
    try {
      await createAchievement({
        ...form,
        distanceKm: form.distanceKm ? Number(form.distanceKm) : undefined,
        elevationM: form.elevationM ? Number(form.elevationM) : undefined,
        durationMin: form.durationMin ? Number(form.durationMin) : undefined,
        previewTitle: preview?.title,
        previewImage: preview?.image,
        previewSite: preview?.site,
      })
      toast('Submitted — an admin will review it shortly')
      onClose()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not submit achievement')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onClose={onClose} title="Share Your Achievement" width={820}>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-control border border-line bg-surface-2/50 p-3">
          <Field label="Paste a link (Strava, Wikiloc, Garmin, Komoot, AllTrails, race results…)">
            <div className="flex gap-2">
              <input
                value={previewUrl}
                onChange={(e) => setPreviewUrl(e.target.value)}
                placeholder="https://…"
                className="h-9 flex-1 rounded-control border border-line bg-surface px-3 text-[13px]"
              />
              <Button type="button" variant="secondary" size="sm" loading={previewing} onClick={() => void runPreview()}>
                Fetch
              </Button>
            </div>
          </Field>
          {preview?.ok && (
            <div className="mt-2 flex gap-3 rounded-control border border-line bg-surface p-2">
              {preview.image && <img src={preview.image} alt="" className="size-16 rounded object-cover" />}
              <div className="min-w-0">
                <p className="line-clamp-2 text-[12.5px] font-medium">{preview.title}</p>
                <p className="line-clamp-2 text-[11.5px] text-muted">{preview.description}</p>
                <p className="text-[11px] text-faint">{preview.site}</p>
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Title"><Input value={form.title} onChange={set('title')} placeholder="e.g. First 100 km cycling challenge" required /></Field>
          <Field label="Category">
            <Select value={form.category} onChange={set('category')}>
              {Object.entries(CATEGORY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Description"><Textarea value={form.description} onChange={set('description')} rows={4} placeholder="Tell your story…" /></Field>
          <Field label="Achievement date" hint="Day/Month/Year (DD/MM/YYYY)."><Input type="date" lang="en-GB" value={form.achievedOn} onChange={set('achievedOn')} /></Field>
          <Field label="Location"><Input value={form.location} onChange={set('location')} placeholder="Trail, city…" /></Field>
          <Field label="Country"><Input value={form.country} onChange={set('country')} placeholder="Country" /></Field>
          <Field label="Distance (km)"><Input type="number" min="0" value={form.distanceKm} onChange={set('distanceKm')} /></Field>
          <Field label="Elevation gain (m)"><Input type="number" min="0" value={form.elevationM} onChange={set('elevationM')} /></Field>
          <Field label="Duration (min)"><Input type="number" min="0" value={form.durationMin} onChange={set('durationMin')} /></Field>
          <Field label="Extra stats"><Input value={form.extraStats} onChange={set('extraStats')} placeholder="e.g. 50th hike, PB" /></Field>
        </div>

        <div className="flex gap-2">
          <Button type="submit" variant="primary" className="flex-1" loading={submitting}>Submit for review</Button>
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  )
}

function AdminQueue() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const pending = useAchievements({ status: 'pending', limit: 20 })
  const [busy, setBusy] = useState<string | null>(null)
  const items = pending.data?.achievements ?? []
  if (items.length === 0) return null
  return (
    <section className="mt-6 rounded-card border border-warning/40 bg-warning/5 p-4">
      <h2 className="text-[14px] font-semibold text-fg">Pending review ({items.length})</h2>
      <div className="mt-3 space-y-2">
        {items.map((a: any) => (
          <div key={a.id} className="flex items-center gap-3 rounded-control bg-surface p-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">{a.title}</p>
              <p className="text-[11.5px] text-muted">{a.author?.name ?? 'A hiker'} · {a.category}</p>
            </div>
            <button
              type="button"
              disabled={busy === a.id}
              onClick={async () => {
                setBusy(a.id)
                try {
                  await approveAchievement(a.id, true)
                  queryClient.invalidateQueries({ queryKey: ['achievements'] })
                  toast('Approved')
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Could not approve')
                } finally {
                  setBusy(null)
                }
              }}
              className="inline-flex h-7 items-center rounded-control bg-pine px-2.5 text-[11.5px] font-medium text-white disabled:opacity-50"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busy === a.id}
              onClick={async () => {
                setBusy(a.id)
                try {
                  await featureAchievement(a.id, true)
                  queryClient.invalidateQueries({ queryKey: ['achievements'] })
                  toast('Featured')
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Could not feature')
                } finally {
                  setBusy(null)
                }
              }}
              className="inline-flex h-7 items-center rounded-control border border-accent bg-accent-soft px-2.5 text-[11.5px] font-medium text-accent disabled:opacity-50"
            >
              Feature
            </button>
            <button
              type="button"
              disabled={busy === a.id}
              onClick={async () => {
                setBusy(a.id)
                try {
                  await deleteAchievement(a.id)
                  queryClient.invalidateQueries({ queryKey: ['achievements'] })
                  toast('Removed')
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Could not remove')
                } finally {
                  setBusy(null)
                }
              }}
              className="inline-flex h-7 items-center rounded-control border border-line px-2.5 text-[11.5px] text-danger disabled:opacity-50"
            >
              Reject
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

export default Achievements