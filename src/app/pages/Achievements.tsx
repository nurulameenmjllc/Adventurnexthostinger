import { Camera, ChevronLeft, ChevronRight, ExternalLink, Flag, Heart, Images, MapPin, MessageCircle, Pencil, Search, Share2, ShieldCheck, Star, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '../components/ui'
import { Avatar, Badge, Button, Checkbox, Dialog, EmptyState, Field, Input, Select, Skeleton, Textarea } from '../components/ui'
import {
  approveAchievement,
  compressStoryPhoto,
  createAchievement,
  deleteAchievement,
  featureAchievement,
  moderateStory,
  previewAchievementLink,
  rejectAchievement,
  saveStoryPrefs,
  searchStoryMembers,
  setAchievementReaction,
  updateAchievement,
  uploadStoryPhoto,
  useAchievement,
  useAchievements,
  useHikeAlbum,
  useMe,
  useMyCompletedHikes,
  useStoryPrefs,
} from '../lib/api'
import type { Me } from '../../shared/types'
import { cx } from '../lib/cx'
import { dateTime, formatDateDMY, relativeTime } from '../lib/format'
import { StoryCard, StoryCommentThread, StoryPhotoGrid, StoryReportDialog, shareStory, type StoryComment, type StoryPost } from '../components/StoryParts'
import {
  STORY_CATEGORIES,
  STORY_FILTERS,
  STORY_JUNIOR_CONFIRMATION,
  STORY_LIVE_LOCATION_WARNING,
  STORY_MAX_PHOTOS,
  STORY_MAX_PHOTO_BYTES,
  STORY_ACCEPTED_TYPES,
  STORY_PRIVACY_NOTE,
  storyCategoryLabel,
} from '../../shared/stories'

// ---------------------------------------------------------------------------
// ADVENTURE STORIES — the community feed, the share dialog, the story detail
// view. Photo of the Month is a separate page, linked from here. Posts are the existing achievement records;
// the categories, likes, comments, reports and moderation live in
// routes/achievements.ts and shared/stories.ts.
// ---------------------------------------------------------------------------

const PAGE_SIZE = 12

function toStoryPost(raw: any): StoryPost {
  return {
    id: raw.id,
    title: raw.title ?? '',
    body: raw.body ?? '',
    category: raw.category ?? 'hiking_memories',
    authorSub: raw.authorSub ?? raw.author_sub,
    authorName: raw.authorName ?? 'A member',
    authorAvatar: raw.authorAvatar ?? null,
    authorPicture: raw.authorPicture ?? null,
    authorHue: raw.authorHue ?? null,
    createdAt: Number(raw.createdAt ?? 0),
    updatedAt: raw.updatedAt ? Number(raw.updatedAt) : undefined,
    status: raw.status,
    featured: Boolean(raw.featured),
    commentsDisabled: Boolean(raw.commentsDisabled),
    hiddenAt: raw.hiddenAt ?? null,
    moderationReason: raw.moderationReason ?? null,
    tripId: raw.tripId ?? null,
    trip: raw.trip ?? null,
    likeCount: Number(raw.likeCount ?? 0),
    commentCount: Number(raw.commentCount ?? 0),
    likedByMe: Boolean(raw.likedByMe),
    bookmarkedByMe: Boolean(raw.bookmarkedByMe),
    mine: raw.mine ?? null,
    media: (raw.media ?? []).map((m: any) => ({ id: m.id, src: m.src ?? null, url: m.url ?? null, caption: m.caption ?? null })),
    linkPreview: raw.linkPreview ?? null,
  }
}

function toStoryComment(raw: any): StoryComment {
  return {
    id: raw.id,
    body: raw.body ?? '',
    parentId: raw.parentId ?? null,
    createdAt: Number(raw.createdAt ?? 0),
    authorSub: raw.authorSub ?? raw.author?.sub ?? raw.author_sub,
    authorName: raw.authorName ?? raw.author?.name ?? 'A member',
    authorAvatar: raw.authorAvatar ?? raw.author?.avatarKey ?? null,
    authorHue: raw.authorHue ?? raw.author?.hue ?? null,
    likeCount: Number(raw.likeCount ?? 0),
    likedByMe: Boolean(raw.likedByMe),
  }
}

// ---------------------------------------------------------------------------
// Share Your Adventure dialog: write, attach photos, mention members, link a
// hike, preview, then publish. New stories wait for an admin to approve.
// ---------------------------------------------------------------------------

type DraftMedia = { file: File; previewUrl: string; caption: string }

function fileError(file: File): string | null {
  if (!(STORY_ACCEPTED_TYPES as readonly string[]).includes(file.type)) return 'Only JPEG, PNG, WebP, GIF or AVIF images can be uploaded.'
  if (file.size > STORY_MAX_PHOTO_BYTES) return `"${file.name}" is larger than 12 MB.`
  return null
}

function ShareDialog({
  open,
  post,
  onClose,
  onDone,
  me,
}: {
  open: boolean
  post?: StoryPost | null
  onClose: () => void
  onDone: () => void
  me: Me | undefined
}) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const hikes = useMyCompletedHikes()
  const isEdit = Boolean(post)
  const isJunior = isJuniorMember(me)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [category, setCategory] = useState<string>('hiking_memories')
  const [tripId, setTripId] = useState('')
  const [parentConfirmed, setParentConfirmed] = useState(false)
  const [photos, setPhotos] = useState<DraftMedia[]>([])
  const [linkUrl, setLinkUrl] = useState('')
  const [linkPreview, setLinkPreview] = useState<any>(null)
  const [linkBusy, setLinkBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionResults, setMentionResults] = useState<{ sub: string; name: string }[]>([])
  const [mentionBusy, setMentionBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setTitle(post?.title ?? '')
    setBody(post?.body ?? '')
    setCategory(post?.category && STORY_CATEGORIES.some((c) => c.key === post.category) ? post.category : 'hiking_memories')
    setTripId(post?.tripId ?? '')
    setParentConfirmed(false)
    setPhotos([])
    setLinkUrl(post?.linkPreview?.url ?? '')
    setLinkPreview(post?.linkPreview ?? null)
    setPreview(false)
    setError('')
    setMentionQuery('')
    setMentionResults([])
  }, [open, post])

  useEffect(() => {
    const q = mentionQuery.trim()
    if (q.length < 2) {
      setMentionResults([])
      return
    }
    let cancelled = false
    setMentionBusy(true)
    const timer = window.setTimeout(() => {
      searchStoryMembers(q)
        .then((result) => {
          if (!cancelled) setMentionResults(result.members)
        })
        .catch(() => {
          if (!cancelled) setMentionResults([])
        })
        .finally(() => {
          if (!cancelled) setMentionBusy(false)
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [mentionQuery])

  if (!open) return null

  const insertMention = (name: string) => {
    setBody((current) => `${current}${current && !/\s$/.test(current) ? ' ' : ''}@${name} `)
    setMentionQuery('')
    setMentionResults([])
  }

  const addFiles = async (files: FileList | null) => {
    if (!files) return
    const next: DraftMedia[] = []
    for (const file of Array.from(files)) {
      const problem = fileError(file)
      if (problem) {
        toast(problem, 'danger')
        continue
      }
      next.push({ file, previewUrl: URL.createObjectURL(file), caption: '' })
    }
    if (next.length === 0) return
    setPhotos((current) => {
      const room = Math.max(0, STORY_MAX_PHOTOS - current.length)
      const accepted = next.slice(0, room)
      if (next.length > room) toast(`A story can hold up to ${STORY_MAX_PHOTOS} photographs.`, 'danger')
      return [...current, ...accepted]
    })
  }

  const removePhoto = (index: number) => {
    setPhotos((current) => {
      const removed = current[index]
      if (removed) URL.revokeObjectURL(removed.previewUrl)
      return current.filter((_, i) => i !== index)
    })
  }

  const fetchLink = async () => {
    const url = linkUrl.trim()
    if (!url || linkBusy) return
    setLinkBusy(true)
    try {
      const result = await previewAchievementLink(url)
      setLinkPreview(result.preview)
      if (!result.preview.ok) toast('That link could not be read, but you can still share the story itself.', 'danger')
    } catch {
      setLinkPreview(null)
      toast('That link could not be read.', 'danger')
    } finally {
      setLinkBusy(false)
    }
  }

  const publish = async () => {
    if (busy) return
    const cleanTitle = title.trim()
    const cleanBody = body.trim()
    if (cleanTitle.length < 3) {
      setError('Give your story a title — a few words is plenty.')
      return
    }
    if (cleanBody.length < 5) {
      setError('Tell the story in a sentence or two.')
      return
    }
    if (isJunior && photos.length > 0 && !parentConfirmed) {
      setError('Junior Hikers need a parent or guardian to agree before photographs are shared. Tick the confirmation below, or publish without photographs.')
      return
    }
    if (linkUrl.trim() && !linkPreview) {
      setError('Press “Fetch link details” first, or remove the link.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const payload: Record<string, unknown> = {
        title: cleanTitle,
        body: cleanBody,
        category,
        tripId: tripId || null,
        parentConfirmed: isJunior ? parentConfirmed : undefined,
      }
      if (linkUrl.trim()) payload.linkUrl = linkUrl.trim()
      let savedId: string
      if (isEdit && post) {
        await updateAchievement(post.id, payload)
        savedId = post.id
      } else {
        const created = await createAchievement(payload)
        savedId = created.achievement.id
      }
      for (const photo of photos) {
        const prepared = await compressStoryPhoto(photo.file)
        await uploadStoryPhoto(savedId, prepared, photo.caption.trim() || undefined)
      }
      void queryClient.invalidateQueries({ queryKey: ['achievements'] })
      void queryClient.invalidateQueries({ queryKey: ['achievement', savedId] })
      toast(isEdit ? 'Your story has been updated.' : 'Story shared! An admin will approve it shortly.')
      onDone()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That story could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const linkedHike = (hikes.data?.hikes ?? []).find((h) => h.id === tripId)

  return (
    <Dialog
      open
      onClose={onClose}
      title={isEdit ? 'Edit your story' : 'Share Your Adventure'}
      description="Your story is shared with registered ADVENTUR NEXT members and appears after an admin approves it."
      width={720}
      footer={
        preview ? (
          <>
            <Button onClick={() => setPreview(false)}>Back to editing</Button>
            <Button variant="primary" loading={busy} onClick={() => void publish()}>
              {isEdit ? 'Save changes' : 'Publish story'}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button onClick={() => setPreview(true)} disabled={!title.trim() || !body.trim()}>
              Preview
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void publish()}>
              {isEdit ? 'Save changes' : 'Publish story'}
            </Button>
          </>
        )
      }
    >
      {error && (
        <p role="alert" className="mb-4 rounded-tile bg-danger-soft px-3.5 py-2.5 text-[13px] font-medium text-danger">
          {error}
        </p>
      )}
      {preview ? (
        <div className="flex flex-col gap-4">
          <p className="text-[12.5px] text-muted">This is how members will see your story:</p>
          <StoryPreviewCard
            title={title.trim() || 'Untitled story'}
            body={body.trim()}
            category={category}
            authorName={me?.user.name ?? 'You'}
            authorPicture={me?.user.picture}
            tripTitle={linkedHike?.title ?? null}
            tripMeetAt={linkedHike?.meetAt ?? null}
            photos={photos.map((p) => ({ id: p.previewUrl, src: p.previewUrl, caption: p.caption || null }))}
            linkPreview={linkPreview}
          />
          <p className="flex items-start gap-2 rounded-tile bg-surface-2 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-muted">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" />
            {STORY_PRIVACY_NOTE}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="Title">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Sunrise over Jebel Jais with the Friday crew" maxLength={160} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category">
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                {STORY_CATEGORIES.map((option) => (
                  <option key={option.key} value={option.key}>{option.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Link to a completed hike (optional)" hint="Only hikes you took part in are listed.">
              <Select value={tripId} onChange={(e) => setTripId(e.target.value)}>
                <option value="">No linked hike</option>
                {(hikes.data?.hikes ?? []).map((hike) => (
                  <option key={hike.id} value={hike.id}>
                    {hike.title} — {formatDateDMY(hike.meetAt)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Your story" hint="Mention a member with @ and pick their name — only names are shared, never contact details.">
            <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} placeholder="Where you went, who was there, and the moment you will remember…" maxLength={4000} />
          </Field>
          <div>
            <label htmlFor="story-mention-search" className="text-[13px] font-medium text-fg">Mention a member</label>
            <div className="relative mt-1.5">
              <Input
                id="story-mention-search"
                value={mentionQuery}
                onChange={(e) => setMentionQuery(e.target.value)}
                placeholder="Start typing a member's name…"
                aria-describedby="mention-results"
              />
              {(mentionResults.length > 0 || mentionBusy) && (
                <ul id="mention-results" className="absolute inset-x-0 top-full z-10 mt-1 max-h-52 overflow-y-auto rounded-tile border border-line bg-surface p-1 shadow-pop">
                  {mentionBusy && mentionResults.length === 0 && <li className="px-2.5 py-2 text-[12.5px] text-muted">Searching members…</li>}
                  {mentionResults.map((member) => (
                    <li key={member.sub}>
                      <button
                        type="button"
                        className="flex h-9 w-full items-center gap-2 rounded-tile px-2.5 text-left text-[13.5px] text-fg hover:bg-surface-2"
                        onClick={() => insertMention(member.name)}
                      >
                        <Avatar name={member.name} hue={150} size={24} />
                        {member.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div>
            <span className="text-[13px] font-medium text-fg">Photographs</span>
            <p className="mt-0.5 text-[12px] text-muted">Up to {STORY_MAX_PHOTOS} photos, 12 MB each. Large phone photos are gently optimised; the story only goes live once you publish it.</p>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              multiple
              className="hidden"
              aria-label="Choose photographs"
              onChange={(e) => {
                void addFiles(e.target.files)
                e.target.value = ''
              }}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button onClick={() => fileRef.current?.click()}>
                <Camera className="size-4" /> Add photographs
              </Button>
              <span className="text-[12px] text-muted">{photos.length} of {STORY_MAX_PHOTOS} added</span>
            </div>
            {photos.length > 0 && (
              <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {photos.map((photo, index) => (
                  <li key={photo.previewUrl} className="relative overflow-hidden rounded-tile bg-surface-2">
                    <img src={photo.previewUrl} alt={`Photograph ${index + 1}`} className="aspect-square w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removePhoto(index)}
                      className="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-fg/70 text-white hover:bg-fg"
                      aria-label={`Remove photograph ${index + 1}`}
                    >
                      <X className="size-4" />
                    </button>
                    <input
                      value={photo.caption}
                      onChange={(e) =>
                        setPhotos((current) => current.map((item, i) => (i === index ? { ...item, caption: e.target.value } : item)))
                      }
                      placeholder="Caption (optional)"
                      aria-label={`Caption for photograph ${index + 1}`}
                      className="h-8 w-full bg-surface px-2 text-[12px] text-fg placeholder:text-faint focus:outline-none"
                      maxLength={200}
                    />
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 flex items-start gap-1.5 text-[12px] leading-relaxed text-muted">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
              Before you publish: {STORY_LIVE_LOCATION_WARNING} Check that people in your photos are happy to appear.
            </p>
          </div>
          {isJunior && photos.length > 0 && (
            <label className="flex items-start gap-2.5 rounded-tile bg-warning-soft px-3.5 py-3 text-[13px] leading-relaxed text-fg">
              <Checkbox checked={parentConfirmed} onChange={(e) => setParentConfirmed(e.target.checked)} />
              <span>{STORY_JUNIOR_CONFIRMATION}</span>
            </label>
          )}
          <div>
            <span className="text-[13px] font-medium text-fg">Link to share with this story (optional)</span>
            <div className="mt-1.5 flex items-start gap-2">
              <Input value={linkUrl} onChange={(e) => { setLinkUrl(e.target.value); setLinkPreview(null) }} placeholder="https://…" inputMode="url" />
              <Button onClick={() => void fetchLink()} loading={linkBusy} disabled={!linkUrl.trim()}>Fetch link details</Button>
            </div>
            {linkPreview?.ok && (
              <p className="mt-2 flex items-center gap-2 text-[12.5px] text-muted">
                <ExternalLink className="size-3.5" /> {linkPreview.title ?? linkPreview.url}
              </p>
            )}
          </div>
          <p className="rounded-tile bg-surface-2 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-muted">{STORY_PRIVACY_NOTE}</p>
        </div>
      )}
    </Dialog>
  )
}

function isJuniorMember(me: Me | undefined): boolean {
  const hiker = me?.hiker as any
  if (!hiker) return false
  if (hiker.isJunior === true || hiker.juniorConfirmed === true) return true
  const dob = hiker.dateOfBirth ?? hiker.date_of_birth
  if (!dob) return false
  const born = new Date(dob).getTime()
  if (Number.isNaN(born)) return false
  const now = new Date()
  let age = now.getFullYear() - new Date(born).getFullYear()
  const monthDiff = now.getMonth() - new Date(born).getMonth()
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < new Date(born).getDate())) age -= 1
  return age < 18
}

function StoryPreviewCard({
  title,
  body,
  category,
  authorName,
  authorPicture,
  tripTitle,
  tripMeetAt,
  photos,
  linkPreview,
}: {
  title: string
  body: string
  category: string
  authorName: string
  authorPicture?: string | null
  tripTitle: string | null
  tripMeetAt: number | null
  photos: { id: string; src: string; caption: string | null }[]
  linkPreview: any
}) {
  return (
    <article className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
      <div className="flex items-center gap-2.5 px-4 pt-4 sm:px-5">
        <Avatar name={authorName} hue={150} src={authorPicture ?? null} size={38} />
        <div className="min-w-0">
          <p className="truncate text-[13.5px] font-semibold text-fg">{authorName}</p>
          <p className="text-[12px] text-muted">Just now</p>
        </div>
      </div>
      <div className="px-4 pt-3 sm:px-5">
        <h3 className="text-[16px] font-semibold leading-snug text-fg">{title}</h3>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">{storyCategoryLabel(category)}</Badge>
          {tripTitle && (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-surface-2 px-2.5 text-[11.5px] font-medium text-muted">
              <MapPin className="size-3.5" /> {tripTitle}
              {tripMeetAt ? ` · ${relativeTime(tripMeetAt)}` : ''}
            </span>
          )}
        </div>
        <p className="mt-2.5 whitespace-pre-line text-[14px] leading-relaxed text-fg/85">{body}</p>
      </div>
      {photos.length > 0 && (
        <div className="px-4 pt-3 sm:px-5">
          <div className={cx('grid gap-1.5', photos.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}>
            {photos.slice(0, 4).map((photo) => (
              <img key={photo.id} src={photo.src} alt={photo.caption ?? title} className="aspect-[4/3] w-full rounded-tile object-cover" />
            ))}
          </div>
        </div>
      )}
      {linkPreview?.url && (
        <div className="px-4 pt-3 sm:px-5">
          <div className="rounded-tile border border-line bg-surface-2/60 p-3 text-[12.5px] text-muted">{linkPreview.title ?? linkPreview.url}</div>
        </div>
      )}
      <div className="mt-3 flex items-center gap-4 border-t border-line px-4 py-2.5 text-[12.5px] text-muted sm:px-5">
        <span className="inline-flex items-center gap-1.5"><Heart className="size-4" /> 0</span>
        <span className="inline-flex items-center gap-1.5"><MessageCircle className="size-4" /> 0</span>
        <span className="inline-flex items-center gap-1.5"><Share2 className="size-4" /> Share</span>
      </div>
    </article>
  )
}

// ---------------------------------------------------------------------------
// Photo of the Month
// Photo of the Month has its own page and contest system (pages/PhotoOfMonth.tsx,
// routes/photo-month.ts). The feed only links to it, so there is one contest,
// one set of rules and one place to enter or vote.

function PhotoOfMonthLink() {
  return (
    <section className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface px-4 py-4 shadow-card sm:px-5" aria-label="Photo of the Month">
      <div>
        <h2 className="text-[16px] font-semibold text-fg">Photo of the Month</h2>
        <p className="mt-0.5 text-[13px] text-muted">Enter a photograph, vote for your favourite, and see this month's winner.</p>
      </div>
      <Link to="/photo-of-month" className="inline-flex h-10 items-center rounded-full bg-fg px-4 text-[14px] font-medium text-bg">
        Open Photo of the Month
      </Link>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Notification preferences
// ---------------------------------------------------------------------------

const PREF_FIELDS: { key: string; label: string; hint: string }[] = [
  { key: 'notifyLikes', label: 'Likes on my stories', hint: 'When a member likes a story you shared.' },
  { key: 'notifyComments', label: 'Comments on my stories', hint: 'When a member comments on your story.' },
  { key: 'notifyReplies', label: 'Replies to my comments', hint: 'When someone replies to a comment of yours.' },
  { key: 'notifyMentions', label: 'Mentions', hint: 'When a member mentions you by name.' },
  { key: 'notifyModeration', label: 'Moderation updates', hint: 'Approvals, rejections and restriction notices.' },
  { key: 'showLikedBy', label: 'Show who liked my stories', hint: 'Members see the names of people who liked your stories.' },
  { key: 'sharePostsPublicly', label: 'Show my stories on my public profile', hint: 'Your published stories appear on your profile activity.' },
]

function StoryPrefsPanel({ onClose }: { onClose: () => void }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const prefs = useStoryPrefs()
  const [values, setValues] = useState<Record<string, boolean> | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (prefs.data?.prefs) setValues(prefs.data.prefs)
  }, [prefs.data])

  const save = async () => {
    if (!values || busy) return
    setBusy(true)
    try {
      await saveStoryPrefs(values)
      toast('Your story preferences have been saved.')
      void queryClient.invalidateQueries({ queryKey: ['story-prefs'] })
      onClose()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Those preferences could not be saved.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Story preferences"
      description="Choose which in-app notifications you receive. Email, WhatsApp and SMS are never sent by this page."
      width={520}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!values} onClick={() => void save()}>Save preferences</Button>
        </>
      }
    >
      {!values ? (
        <div className="flex flex-col gap-3">{[1, 2, 3].map((n) => <Skeleton key={n} className="h-12" />)}</div>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {PREF_FIELDS.map((field) => (
            <li key={field.key} className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="text-[13.5px] font-medium text-fg">{field.label}</p>
                <p className="text-[12px] text-muted">{field.hint}</p>
              </div>
              <Checkbox checked={Boolean(values[field.key])} onChange={(e) => setValues((current) => (current ? { ...current, [field.key]: e.target.checked } : current))} aria-label={field.label} />
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------------

function filterParams(filter: string, search: string, page: number) {
  const params: Record<string, unknown> = { page, limit: PAGE_SIZE }
  if (search.trim()) params.search = search.trim()
  if (filter.startsWith('sort:')) params.sort = filter.slice(5)
  else if (filter) params.category = filter
  return params as { category?: string; search?: string; sort?: string; page: number; limit: number }
}

export function AchievementsFeed() {
  const me = useMe()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [shareOpen, setShareOpen] = useState(false)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [editPost, setEditPost] = useState<StoryPost | null>(null)
  const [reportTarget, setReportTarget] = useState<{ type: 'post' | 'photo'; id: string } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<StoryPost | null>(null)
  const [likedByPost, setLikedByPost] = useState<StoryPost | null>(null)

  const list = useAchievements(filterParams(filter, search, page))
  const posts = useMemo(() => (list.data?.achievements ?? []).map(toStoryPost), [list.data])
  const mySub = me.data?.user.sub
  const isAdmin = Boolean(me.data?.user?.isAdmin)

  useEffect(() => {
    setPage(1)
  }, [filter, search])

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['achievements'] })

  const removePost = async () => {
    if (!deleteTarget) return
    try {
      await deleteAchievement(deleteTarget.id)
      toast('Your story has been removed.')
      setDeleteTarget(null)
      refresh()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That story could not be removed.', 'danger')
    }
  }

  const totalPages = Math.max(1, Math.ceil((list.data?.total ?? 0) / PAGE_SIZE))

  return (
    <div className="mx-auto w-full max-w-[860px] px-4 pb-16 pt-6 sm:px-6">
      <header className="overflow-hidden rounded-card bg-pine px-5 py-8 text-white sm:px-8 sm:py-10">
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-white/70">ADVENTUR NEXT · Community</p>
        <h1 className="mt-2 text-[30px] font-semibold leading-tight sm:text-[40px]">ADVENTURE STORIES</h1>
        <p className="mt-2 max-w-[560px] text-[14.5px] leading-relaxed text-white/85">
          One adventurous family sharing hikes, photographs, achievements and the moments in between.
        </p>
        <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.22em] text-white/70">LIVE • LOVE • HIKE</p>
        {me.data?.user && (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => setShareOpen(true)}>
              <Camera className="size-4" /> Share Your Adventure
            </Button>
            <Button className="border-white/30 bg-white/10 text-white hover:bg-white/20" onClick={() => setPrefsOpen(true)}>
              Story preferences
            </Button>
          </div>
        )}
      </header>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="scrollbar-thin -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Story filters">
          {STORY_FILTERS.map((option) => (
            <button
              key={option.key || 'latest'}
              type="button"
              role="tab"
              aria-selected={filter === option.key}
              onClick={() => setFilter(option.key)}
              className={cx(
                'h-9 shrink-0 rounded-full px-3.5 text-[13px] font-medium transition-colors',
                filter === option.key ? 'bg-fg text-bg' : 'bg-surface text-muted shadow-card hover:text-fg',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-[260px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search stories, members…" className="pl-9" aria-label="Search stories" />
        </div>
      </div>

      <PhotoOfMonthLink />

      {list.isLoading ? (
        <div className="mt-6 flex flex-col gap-5" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="rounded-card bg-surface p-5 shadow-card">
              <div className="flex items-center gap-3">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex-1"><Skeleton className="h-3.5 w-32" /><Skeleton className="mt-2 h-3 w-24" /></div>
              </div>
              <Skeleton className="mt-4 h-4 w-2/3" />
              <Skeleton className="mt-2 h-4 w-1/2" />
              <Skeleton className="mt-4 aspect-[16/10] w-full" />
            </div>
          ))}
        </div>
      ) : list.isError ? (
        <EmptyState title="Stories could not be loaded" description="Please check your connection and try again." action={<Button onClick={() => void list.refetch()}>Try again</Button>} />
      ) : posts.length === 0 ? (
        <EmptyState
          title="No stories here yet"
          description={search ? 'No stories match that search. Try a member name, a title word, or a category.' : 'Be the first to share a hike, a photograph or a memory with the family.'}
          action={me.data?.user ? <Button variant="primary" onClick={() => setShareOpen(true)}>Share Your Adventure</Button> : undefined}
        />
      ) : (
        <>
          <div className="mt-6 flex flex-col gap-5">
            {posts.map((post) => (
              <div key={post.id} className="flex flex-col gap-2">
                <StoryCard
                  post={post}
                  session={me}
                  onChanged={refresh}
                  onOpenReport={(target) => setReportTarget(target)}
                />
                {(post.authorSub === mySub || isAdmin) && (
                  <div className="flex items-center gap-1.5 px-1">
                    {post.authorSub === mySub && (
                      <>
                        <Button size="sm" onClick={() => setEditPost(post)}>
                          <Pencil className="size-3.5" /> Edit story
                        </Button>
                        <Button size="sm" className="text-danger hover:bg-danger-soft" onClick={() => setDeleteTarget(post)}>
                          <Trash2 className="size-3.5" /> Delete
                        </Button>
                      </>
                    )}
                    {isAdmin && (
                      <>
                        {post.status === 'pending' && (
                          <Button size="sm" variant="primary" onClick={() => void approveAchievement(post.id, true).then(() => { toast('Story approved.'); refresh() }).catch(() => toast('That story could not be approved.', 'danger'))}>
                            Approve
                          </Button>
                        )}
                        <Button size="sm" onClick={() => void featureAchievement(post.id, !post.featured).then(() => { toast(post.featured ? 'Removed from featured.' : 'Story featured.'); refresh() }).catch(() => toast('That could not be updated.', 'danger'))}>
                          <Star className="size-3.5" /> {post.featured ? 'Unfeature' : 'Feature'}
                        </Button>
                      </>
                    )}
                    {(post.likeCount ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => setLikedByPost(post)}
                        className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium text-muted hover:bg-surface-2 hover:text-fg"
                      >
                        <Heart className="size-3.5" /> Who liked this?
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <nav className="mt-8 flex items-center justify-center gap-2" aria-label="Story pages">
              <Button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="Previous page">
                <ChevronLeft className="size-4" /> Prev
              </Button>
              <span className="text-[13px] text-muted">Page {page} of {totalPages}</span>
              <Button disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} aria-label="Next page">
                Next <ChevronRight className="size-4" />
              </Button>
            </nav>
          )}
        </>
      )}

      <p className="mt-8 rounded-card bg-surface px-4 py-3.5 text-center text-[12.5px] leading-relaxed text-muted shadow-card sm:px-6">
        {STORY_PRIVACY_NOTE}
      </p>

      <ShareDialog open={shareOpen} me={me.data} onClose={() => setShareOpen(false)} onDone={() => { setShareOpen(false); refresh() }} />
      <ShareDialog open={Boolean(editPost)} post={editPost} me={me.data} onClose={() => setEditPost(null)} onDone={() => { setEditPost(null); refresh() }} />
      {prefsOpen && <StoryPrefsPanel onClose={() => setPrefsOpen(false)} />}
      {reportTarget && (
        <StoryReportDialog postId={reportTarget.id} target={reportTarget} onClose={() => setReportTarget(null)} />
      )}
      {likedByPost && (
        <LikedByDialog post={likedByPost} onClose={() => setLikedByPost(null)} />
      )}
      {deleteTarget && (
        <Dialog
          open
          onClose={() => setDeleteTarget(null)}
          title="Remove this story?"
          description="Your story, its photographs and comments will be removed. This cannot be undone."
          width={420}
          footer={
            <>
              <Button onClick={() => setDeleteTarget(null)}>Keep it</Button>
              <Button variant="danger" onClick={() => void removePost()}>Remove story</Button>
            </>
          }
        >
          <p className="text-[14px] font-medium text-fg">“{deleteTarget.title}”</p>
        </Dialog>
      )}
    </div>
  )
}

function LikedByDialog({ post, onClose }: { post: StoryPost; onClose: () => void }) {
  const me = useMe()
  const [names, setNames] = useState<string[] | null>(null)
  useEffect(() => {
    let cancelled = false
    // Re-applying the same reaction is a no-op on the server and returns the
    // names the author allows us to see.
    setAchievementReaction(post.id, post.mine === 'like' ? 'like' : post.mine ?? 'like')
      .then((result) => {
        if (!cancelled) setNames((result as { likedBy?: string[] }).likedBy ?? [])
      })
      .catch(() => {
        if (!cancelled) setNames([])
      })
    return () => {
      cancelled = true
    }
  }, [post.id])

  return (
    <Dialog open onClose={onClose} title="Liked by" description={post.title} width={420}>
      {names === null ? (
        <p className="text-[13px] text-muted">Loading…</p>
      ) : names.length === 0 ? (
        <p className="text-[13px] text-muted">
          {me.data?.user?.sub === post.authorSub
            ? 'Names stay private until you allow them in Story preferences (“Show who liked my stories”).'
            : 'The author has chosen not to show who liked this story.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {names.map((name) => (
            <li key={name} className="flex items-center gap-2.5 text-[13.5px] text-fg">
              <Avatar name={name} hue={150} size={28} /> {name}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Story detail
// ---------------------------------------------------------------------------

export function AchievementDetail() {
  const params = useParams<{ id?: string }>()
  const navigate = useNavigate()
  const me = useMe()
  const toast = useToast()
  const queryClient = useQueryClient()
  const detail = useAchievement(params.id)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [reportTarget, setReportTarget] = useState<{ type: 'post' | 'comment' | 'photo'; id: string } | null>(null)
  const [hideReason, setHideReason] = useState('')
  const [rejectReason, setRejectReason] = useState('')

  const post: StoryPost | null = detail.data?.achievement ? toStoryPost(detail.data.achievement) : null
  const comments: StoryComment[] = useMemo(
    () => (detail.data?.achievement?.comments ?? []).map(toStoryComment),
    [detail.data],
  )
  const mySub = me.data?.user.sub
  const isAdmin = Boolean(me.data?.user?.isAdmin)
  const mine = Boolean(post && mySub && post.authorSub === mySub)

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['achievements'] })
    void queryClient.invalidateQueries({ queryKey: ['achievement', params.id] })
  }

  if (detail.isLoading) {
    return (
      <div className="mx-auto w-full max-w-[860px] px-4 pb-16 pt-6 sm:px-6" aria-busy="true">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="mt-6 aspect-[16/9] w-full" />
        <Skeleton className="mt-4 h-4 w-2/3" />
        <Skeleton className="mt-2 h-4 w-1/2" />
      </div>
    )
  }

  if (detail.isError || !post) {
    return (
      <div className="mx-auto w-full max-w-[860px] px-4 pb-16 pt-6 sm:px-6">
        <EmptyState
          title="This story is not available"
          description="It may have been removed, or it is still waiting for an admin to approve it."
          action={<Button onClick={() => navigate('/achievements')}>Back to Adventure Stories</Button>}
        />
      </div>
    )
  }

  const moderate = async (action: string, reason?: string) => {
    try {
      await moderateStory(post.id, action, reason || undefined)
      toast(action === 'remove' ? 'Story removed.' : 'Story updated.')
      refresh()
      if (action === 'remove') navigate('/achievements')
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That could not be updated.', 'danger')
    }
  }


  return (
    <div className="mx-auto w-full max-w-[860px] px-4 pb-16 pt-6 sm:px-6">
      <button type="button" onClick={() => navigate('/achievements')} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-fg">
        <ChevronLeft className="size-4" /> All Adventure Stories
      </button>

      <article className="mt-4 overflow-hidden rounded-card bg-surface shadow-card">
        <div className="px-4 pt-5 sm:px-6">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="accent">{storyCategoryLabel(post.category)}</Badge>
            {post.featured && (
              <Badge tone="warning">
                <Star className="size-3.5" /> Featured
              </Badge>
            )}
            {post.trip && (
              <span className="inline-flex h-6 items-center gap-1 rounded-full bg-surface-2 px-2.5 text-[11.5px] font-medium text-muted">
                <MapPin className="size-3.5" /> {post.trip.title}
                {post.trip.meetAt ? ` · ${formatDateDMY(post.trip.meetAt)}` : ''}
              </span>
            )}
            {post.status && post.status !== 'published' && <Badge tone="warning">{post.status === 'pending' ? 'Waiting for approval' : 'Not published'}</Badge>}
            {post.hiddenAt ? <Badge tone="danger">Hidden by a moderator</Badge> : null}
            {post.commentsDisabled && <Badge tone="neutral">Comments off</Badge>}
          </div>
          <h1 className="mt-3 text-[24px] font-semibold leading-tight text-fg sm:text-[30px]">{post.title}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-2.5">
              <Avatar name={post.authorName} hue={post.authorHue ?? 150} src={post.authorPicture ?? post.authorAvatar ?? null} size={40} />
              <span>
                <span className="block text-[14px] font-semibold text-fg">{post.authorName}</span>
                <span className="block text-[12px] text-muted" title={dateTime(post.createdAt)}>{dateTime(post.createdAt)} · {relativeTime(post.createdAt)}</span>
              </span>
            </span>
            {(mine || isAdmin) && (
              <span className="ml-auto flex items-center gap-1.5">
                <Button size="sm" onClick={() => setEditOpen(true)}>
                  <Pencil className="size-3.5" /> Edit
                </Button>
                <Button size="sm" className="text-danger hover:bg-danger-soft" onClick={() => setDeleteOpen(true)}>
                  <Trash2 className="size-3.5" /> Delete
                </Button>
              </span>
            )}
          </div>
        </div>

        <div className="px-4 pt-4 sm:px-6">
          <p className="whitespace-pre-line text-[15px] leading-relaxed text-fg/90">{post.body}</p>
        </div>

        <div className="px-4 pt-4 sm:px-6">
          <StoryPhotoGrid media={post.media} title={post.title} />
        </div>

        {post.linkPreview?.url && (
          <div className="px-4 pt-4 sm:px-6">
            <a href={post.linkPreview.url} target="_blank" rel="noreferrer noopener" className="flex items-center gap-3 overflow-hidden rounded-tile border border-line bg-surface-2/60 p-3 transition-colors hover:bg-surface-2">
              {post.linkPreview.image && <img src={post.linkPreview.image} alt="" className="size-14 shrink-0 rounded-tile object-cover" loading="lazy" />}
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-semibold text-fg">{post.linkPreview.title ?? post.linkPreview.url}</span>
                <span className="block truncate text-[12.5px] text-muted">{post.linkPreview.description ?? post.linkPreview.url}</span>
              </span>
              <ExternalLink className="ml-auto size-4 shrink-0 text-muted" />
            </a>
          </div>
        )}

        {post.moderationReason && post.hiddenAt && (
          <p className="mx-4 mt-4 rounded-tile bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger sm:mx-6">
            Hidden by a moderator{post.moderationReason ? `: ${post.moderationReason}` : ''}.
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-6">
          <LikeButton post={post} />
          <button
            type="button"
            onClick={() => { shareStory(post); toast('Link ready to share') }}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-surface-2 px-4 text-[14px] font-medium text-muted transition-colors hover:text-fg"
          >
            <Share2 className="size-4.5" /> Share
          </button>
          <button
            type="button"
            onClick={() => setReportTarget({ type: 'post', id: post.id })}
            className="ml-auto inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <Flag className="size-4" /> Report
          </button>
        </div>

        {isAdmin && (
          <div className="border-t border-line bg-surface-2/50 px-4 py-4 sm:px-6">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-fg"><ShieldCheck className="size-4" /> Moderation</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {post.status === 'pending' && (
                <>
                  <Button size="sm" variant="primary" onClick={() => void approveAchievement(post.id, true).then(() => { toast('Story approved.'); refresh() }).catch(() => toast('That story could not be approved.', 'danger'))}>
                    Approve story
                  </Button>
                  <Input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason for not approving (optional)" className="h-8 w-[220px]" aria-label="Rejection reason" />
                  <Button size="sm" onClick={() => void rejectAchievement(post.id, rejectReason).then(() => { toast('Story not approved.'); refresh() }).catch(() => toast('That could not be saved.', 'danger'))}>
                    Do not approve
                  </Button>
                </>
              )}
              <Button size="sm" onClick={() => void featureAchievement(post.id, !post.featured).then(() => { toast(post.featured ? 'Removed from featured.' : 'Story featured.'); refresh() }).catch(() => toast('That could not be updated.', 'danger'))}>
                <Star className="size-3.5" /> {post.featured ? 'Unfeature' : 'Feature'}
              </Button>
              {post.hiddenAt ? (
                <Button size="sm" onClick={() => void moderate('restore')}>Restore story</Button>
              ) : (
                <>
                  <Input value={hideReason} onChange={(e) => setHideReason(e.target.value)} placeholder="Reason for hiding (optional)" className="h-8 w-[220px]" aria-label="Hide reason" />
                  <Button size="sm" onClick={() => void moderate('hide', hideReason)}>Hide story</Button>
                </>
              )}
              <Button size="sm" onClick={() => void moderate(post.commentsDisabled ? 'enable_comments' : 'disable_comments')}>
                {post.commentsDisabled ? 'Enable comments' : 'Turn comments off'}
              </Button>
              <Button size="sm" className="text-danger hover:bg-danger-soft" onClick={() => void moderate('remove')}>Remove story</Button>
            </div>
            <p className="mt-2 text-[12px] text-muted">Full moderation history and reports live in Community Management in the admin area.</p>
          </div>
        )}

        {mine && post.media.length > 0 && (
          <div className="border-t border-line px-4 py-3 sm:px-6">
            <Link to="/photo-of-month" className="inline-flex h-8 items-center rounded-full bg-surface-2 px-3 text-[13px] font-medium text-fg hover:bg-surface">
              Enter a photograph in Photo of the Month
            </Link>
          </div>
        )}

        <div id="comments" className="border-t border-line px-4 py-5 sm:px-6">
          <StoryCommentThread post={post} comments={comments} session={me} isAdmin={isAdmin} onChanged={refresh} onOpenReport={(target) => setReportTarget({ type: 'comment', id: target.id })} />
        </div>
      </article>

      {post.tripId && <HikeAlbumCard tripId={post.tripId} />}

      <ShareDialog open={editOpen} post={post} me={me.data} onClose={() => setEditOpen(false)} onDone={() => { setEditOpen(false); refresh() }} />
      {reportTarget && <StoryReportDialog postId={post.id} target={reportTarget} onClose={() => setReportTarget(null)} />}
      {deleteOpen && (
        <Dialog
          open
          onClose={() => setDeleteOpen(false)}
          title="Remove this story?"
          description="This story, its photographs and comments will be removed. This cannot be undone."
          width={420}
          footer={
            <>
              <Button onClick={() => setDeleteOpen(false)}>Keep it</Button>
              <Button
                variant="danger"
                onClick={async () => {
                  try {
                    await deleteAchievement(post.id)
                    toast('Your story has been removed.')
                    navigate('/achievements')
                  } catch (error) {
                    toast(error instanceof Error ? error.message : 'That story could not be removed.', 'danger')
                  }
                }}
              >
                Remove story
              </Button>
            </>
          }
        >
          <p className="text-[14px] font-medium text-fg">“{post.title}”</p>
        </Dialog>
      )}
    </div>
  )
}

function LikeButton({ post }: { post: StoryPost }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const me = useMe()
  const [busy, setBusy] = useState(false)
  const liked = post.mine === 'like' || post.likedByMe
  const toggle = async () => {
    if (busy || !me.data?.user) return
    setBusy(true)
    try {
      const result = await setAchievementReaction(post.id, liked ? null : 'like')
      if (result.mine === 'like') toast('You liked this story')
      void queryClient.invalidateQueries({ queryKey: ['achievement', post.id] })
      void queryClient.invalidateQueries({ queryKey: ['achievements'] })
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not update your like.', 'danger')
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy || !me.data?.user}
      aria-pressed={liked}
      className={cx('inline-flex h-10 items-center gap-2 rounded-full px-4 text-[14px] font-medium transition-colors', liked ? 'bg-danger-soft text-danger' : 'bg-surface-2 text-muted hover:text-fg')}
    >
      <Heart className={cx('size-4.5', liked && 'fill-current')} />
      {post.likeCount ?? 0} {liked ? 'Liked' : 'Like'}
    </button>
  )
}

function HikeAlbumCard({ tripId }: { tripId: string }) {
  const album = useHikeAlbum(tripId)
  const me = useMe()
  const [reportTarget, setReportTarget] = useState<{ type: 'post' | 'photo'; id: string; postId: string } | null>(null)
  const posts: StoryPost[] = (album.data?.posts ?? []).map(toStoryPost)
  const hike = album.data?.hike
  if (album.isLoading || !hike) return null
  return (
    <section className="mt-6 overflow-hidden rounded-card bg-surface shadow-card" aria-label="Hike photo album">
      <div className="px-4 pt-4 sm:px-5">
        <h2 className="flex items-center gap-2 text-[16px] font-semibold text-fg"><Images className="size-5 text-accent" /> Photo album — {hike.title}</h2>
        <p className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-muted">
          <MapPin className="size-3.5" />
          {formatDateDMY(hike.meetAt)}
          {hike.region ? ` · ${hike.region}` : ''}
          {hike.emirate ? ` · ${hike.emirate}` : ''}
        </p>
        <p className="mt-1.5 text-[12.5px] text-muted">
          Member-submitted photographs from published stories linked to this hike. Photographs only appear here when their owner chooses to share them in Adventure Stories.
        </p>
      </div>
      <div className="flex flex-col gap-5 p-4 sm:p-5">
        {posts.length === 0 ? (
          <p className="text-[13.5px] text-muted">No published story photographs for this hike yet.</p>
        ) : (
          posts.map((post) => (
            <div key={post.id}>
              <StoryCard
                post={post}
                session={me}
                compact={!post.media.length}
                onOpenReport={(target) => setReportTarget({ ...target, postId: post.id })}
              />
              <p className="mt-1.5 px-1 text-[12px] text-muted">
                Photographs by {post.authorName} · {formatDateDMY(post.createdAt)}
              </p>
            </div>
          ))
        )}
      </div>
      {reportTarget && (
        <StoryReportDialog postId={reportTarget.postId} target={{ type: reportTarget.type, id: reportTarget.id }} onClose={() => setReportTarget(null)} />
      )}
    </section>
  )
}

/** Route component kept for the existing /achievements/:id route. */
export function Achievements() {
  const params = useParams<{ id?: string }>()
  if (params.id) return <AchievementDetail />
  return <AchievementsFeed />
}

