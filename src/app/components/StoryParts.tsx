import { Award, Flag, Heart, MapPin, MessageCircle, Share2, Star } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'

import { cx } from '../lib/cx'
import { relativeTime, dateTime } from '../lib/format'
import { useQueryClient } from '@tanstack/react-query'
import {
  addAchievementComment,
  deleteAchievementComment,
  editAchievementComment,
  likeAchievementComment,
  reportStory,
  setAchievementReaction,
  toggleAchievementBookmark,
  useMe,
} from '../lib/api'

/** The slice of the session the story components need. */
export type StorySession = ReturnType<typeof useMe>
import { Avatar, Badge, Button, Dialog, Field, Select, Textarea, useToast } from './ui'
import { storyCategoryLabel, STORY_REPORT_REASONS } from '../../shared/stories'

// Shared pieces of the Adventure Stories feed: post cards, the comment
// thread, and the report dialog. Used by the feed page, the detail view and
// the hike albums.

export type StoryPost = {
  id: string
  title: string
  body: string
  category: string
  authorSub?: string
  authorName: string
  authorAvatar?: string | null
  authorPicture?: string | null
  authorHue?: number | null
  createdAt: number
  updatedAt?: number
  status?: string
  featured?: boolean
  commentsDisabled?: boolean
  hiddenAt?: number | null
  moderationReason?: string | null
  tripId?: string | null
  trip?: { id: string | null; title: string; meetAt: number | null; region: string | null } | null
  likeCount?: number
  commentCount?: number
  likedByMe?: boolean
  bookmarkedByMe?: boolean
  mine?: string | null
  media: { id: string; src: string | null; url?: string | null; caption?: string | null }[]
  linkPreview?: { url: string; title?: string; description?: string; image?: string } | null
}

export function storyMediaSrc(item: StoryPost['media'][number]): string | null {
  return item.src ?? item.url ?? null
}

export function shareStory(post: StoryPost) {
  const url = `${window.location.origin}/achievements/${post.id}`
  const text = `${post.title} — an ADVENTUR NEXT member story`
  if (navigator.share) {
    navigator.share({ title: post.title, text, url }).catch(() => undefined)
    return
  }
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).catch(() => undefined)
    window.dispatchEvent(new CustomEvent('story:copied'))
  }
}

export function StoryPhotoGrid({ media, title }: { media: StoryPost['media']; title: string }) {
  const [lightbox, setLightbox] = useState<number | null>(null)
  const photos = media.map((item) => ({ item, src: storyMediaSrc(item) })).filter((p) => p.src)
  if (photos.length === 0) return null
  const layout =
    photos.length === 1
      ? 'grid-cols-1'
      : photos.length === 2
        ? 'grid-cols-2'
        : photos.length === 3
          ? 'grid-cols-3'
          : 'grid-cols-2 sm:grid-cols-3'
  return (
    <>
      <div className={cx('grid gap-1.5', layout)}>
        {photos.slice(0, 6).map((photo, index) => (
          <button
            key={photo.item.id}
            type="button"
            onClick={() => setLightbox(index)}
            className={cx(
              'relative overflow-hidden rounded-tile bg-surface-2',
              photos.length === 1 ? 'aspect-[16/10]' : photos.length === 2 ? 'aspect-[4/3]' : 'aspect-square',
            )}
            aria-label={`Open photograph ${index + 1} of ${title}`}
          >
            <img src={photo.src!} alt={photo.item.caption ?? title} className="size-full object-cover" loading="lazy" decoding="async" />
            {index === 5 && photos.length > 6 && (
              <span className="absolute inset-0 grid place-items-center bg-fg/55 text-[15px] font-semibold text-white">
                +{photos.length - 6} more
              </span>
            )}
          </button>
        ))}
      </div>
      {lightbox !== null && photos[lightbox] && (
        <Dialog
          open
          onClose={() => setLightbox(null)}
          title={title}
          description={photos[lightbox].item.caption ?? undefined}
          width={880}
          footer={
            <>
              <span className="mr-auto text-[12.5px] text-muted">
                {lightbox + 1} of {photos.length}
              </span>
              <Button disabled={lightbox === 0} onClick={() => setLightbox((v) => Math.max(0, (v ?? 1) - 1))}>Previous</Button>
              <Button disabled={lightbox >= photos.length - 1} onClick={() => setLightbox((v) => Math.min(photos.length - 1, (v ?? 0) + 1))}>Next</Button>
            </>
          }
        >
          <img src={photos[lightbox].src!} alt={photos[lightbox].item.caption ?? title} className="max-h-[65vh] w-full rounded-tile object-contain" />
        </Dialog>
      )}
    </>
  )
}

export function useStoryLike(post: StoryPost, session: StorySession) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const like = async () => {
    if (pending || !session.data?.user) return
    setPending(true)
    try {
      const wasLiked = Boolean(post.mine === 'like' || post.likedByMe)
      const result = await setAchievementReaction(post.id, wasLiked ? null : 'like')
      if (result.mine === 'like') toast('You liked this story')
      void queryClient.invalidateQueries({ queryKey: ['achievements'] })
      void queryClient.invalidateQueries({ queryKey: ['achievement', post.id] })
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not update your like.', 'danger')
    } finally {
      setPending(false)
    }
  }
  return { like, pending }
}

export function StoryByline({ post }: { post: StoryPost }) {
  const hue = post.authorHue ?? 150
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Avatar name={post.authorName} hue={hue} src={post.authorPicture ?? post.authorAvatar ?? null} size={38} />
      <div className="min-w-0">
        <p className="truncate text-[13.5px] font-semibold text-fg">{post.authorName}</p>
        <p className="truncate text-[12px] text-muted" title={dateTime(post.createdAt)}>
          {relativeTime(post.createdAt)} · {dateTime(post.createdAt)}
        </p>
      </div>
    </div>
  )
}

export function StoryCard({
  post,
  session,
  onChanged,
  onOpenReport,
  compact = false,
}: {
  post: StoryPost
  session: StorySession
  onChanged?: () => void
  onOpenReport?: (target: { type: 'post' | 'photo'; id: string }) => void
  compact?: boolean
}) {
  const toast = useToast()
  const { like, pending } = useStoryLike(post, session)
  const liked = post.mine === 'like' || post.likedByMe
  const [bookmarkBusy, setBookmarkBusy] = useState(false)

  const bookmark = async () => {
    if (bookmarkBusy) return
    setBookmarkBusy(true)
    try {
      await toggleAchievementBookmark(post.id)
      onChanged?.()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save this story.', 'danger')
    } finally {
      setBookmarkBusy(false)
    }
  }

  return (
    <article className="overflow-hidden rounded-card bg-surface shadow-card">
      <div className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <StoryByline post={post} />
        <div className="flex shrink-0 items-center gap-1.5">
          {post.featured && (
            <Badge tone="warning">
              <Star className="size-3.5" /> Featured
            </Badge>
          )}
          <button
            type="button"
            onClick={() => onOpenReport?.({ type: 'post', id: post.id })}
            className="grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            aria-label="Report this story"
            title="Report this story"
          >
            <Flag className="size-4" />
          </button>
        </div>
      </div>

      <div className="px-4 pt-3 sm:px-5">
        <Link to={`/achievements/${post.id}`} className="group">
          <h3 className="text-[16px] font-semibold leading-snug text-fg group-hover:text-accent">{post.title}</h3>
        </Link>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">{storyCategoryLabel(post.category)}</Badge>
          {post.trip && (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-surface-2 px-2.5 text-[11.5px] font-medium text-muted">
              <MapPin className="size-3.5" />
              {post.trip.title}
              {post.trip.meetAt ? ` · ${relativeTime(post.trip.meetAt)}` : ''}
            </span>
          )}
          {post.status && post.status !== 'published' && <Badge tone="warning">{post.status === 'pending' ? 'Waiting for approval' : 'Not published'}</Badge>}
          {post.hiddenAt ? <Badge tone="danger">Hidden by a moderator</Badge> : null}
          {post.commentsDisabled && <Badge tone="neutral">Comments off</Badge>}
        </div>
        {!compact && <p className="mt-2.5 line-clamp-4 whitespace-pre-line text-[14px] leading-relaxed text-fg/85">{post.body}</p>}
      </div>

      <div className="px-4 pt-3 sm:px-5">
        <StoryPhotoGrid media={post.media} title={post.title} />
      </div>

      {post.linkPreview?.url && (
        <div className="px-4 pt-3 sm:px-5">
          <a
            href={post.linkPreview.url}
            target="_blank"
            rel="noreferrer noopener"
            className="flex items-center gap-3 overflow-hidden rounded-tile border border-line bg-surface-2/60 p-3 transition-colors hover:bg-surface-2"
          >
            {post.linkPreview.image && <img src={post.linkPreview.image} alt="" className="size-12 shrink-0 rounded-tile object-cover" loading="lazy" />}
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold text-fg">{post.linkPreview.title ?? post.linkPreview.url}</span>
              <span className="block truncate text-[12px] text-muted">{post.linkPreview.description ?? post.linkPreview.url}</span>
            </span>
          </a>
        </div>
      )}

      <div className="mt-3 flex items-center gap-1 border-t border-line px-3 py-2 sm:px-4">
        <button
          type="button"
          onClick={like}
          disabled={pending || !session.data?.user}
          aria-pressed={liked}
          className={cx(
            'inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors',
            liked ? 'bg-danger-soft text-danger' : 'text-muted hover:bg-surface-2 hover:text-fg',
          )}
        >
          <Heart className={cx('size-4.5', liked && 'fill-current')} />
          {post.likeCount ?? 0}
          <span className="hidden sm:inline">{liked ? 'Liked' : 'Like'}</span>
        </button>
        <Link
          to={`/achievements/${post.id}#comments`}
          className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <MessageCircle className="size-4.5" />
          {post.commentCount ?? 0}
          <span className="hidden sm:inline">Comments</span>
        </Link>
        <button
          type="button"
          onClick={() => {
            shareStory(post)
            toast('Link ready to share')
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <Share2 className="size-4.5" />
          <span className="hidden sm:inline">Share</span>
        </button>
        <button
          type="button"
          onClick={bookmark}
          disabled={bookmarkBusy}
          className={cx(
            'ml-auto inline-flex h-9 items-center rounded-full px-3 text-[13px] font-medium transition-colors',
            post.bookmarkedByMe ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg',
          )}
        >
          {post.bookmarkedByMe ? 'Saved' : 'Save'}
        </button>
      </div>
    </article>
  )
}

export type StoryComment = {
  id: string
  body: string
  parentId: string | null
  createdAt: number
  authorSub?: string
  authorName: string
  authorAvatar?: string | null
  authorHue?: number | null
  likeCount?: number
  likedByMe?: boolean
  edits?: number
}

export function StoryCommentThread({
  post,
  comments,
  session,
  isAdmin,
  onChanged,
  onOpenReport,
}: {
  post: StoryPost
  comments: StoryComment[]
  session: StorySession
  isAdmin: boolean
  onChanged?: () => void
  onOpenReport?: (target: { type: 'comment'; id: string }) => void
}) {
  const toast = useToast()
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [replyDraft, setReplyDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')

  const me = session.data?.user?.sub
  const roots = useMemo(() => comments.filter((c) => !c.parentId), [comments])
  const repliesOf = (parentId: string) => comments.filter((c) => c.parentId === parentId)

  const submit = async (parentId: string | null, text: string) => {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    try {
      await addAchievementComment(post.id, body, parentId ?? undefined)
      setDraft('')
      setReplyDraft('')
      setReplyTo(null)
      onChanged?.()
      toast(parentId ? 'Reply posted' : 'Comment posted')
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not post that.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const saveEdit = async (commentId: string) => {
    const body = editDraft.trim()
    if (!body || busy) return
    setBusy(true)
    try {
      await editAchievementComment(post.id, commentId, body)
      setEditingId(null)
      onChanged?.()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save your edit.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (commentId: string) => {
    if (busy) return
    setBusy(true)
    try {
      await deleteAchievementComment(post.id, commentId)
      onChanged?.()
      toast('Comment removed')
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not remove that comment.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const toggleLike = async (comment: StoryComment) => {
    try {
      await likeAchievementComment(post.id, comment.id)
      onChanged?.()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not update that like.', 'danger')
    }
  }

  const renderComment = (comment: StoryComment, depth = 0): ReactNode => {
    const mine = Boolean(me && comment.authorSub === me)
    const replies = repliesOf(comment.id)
    return (
      <li key={comment.id} className={depth > 0 ? 'ml-8 border-l border-line pl-3 sm:ml-10' : undefined}>
        <div className="flex gap-2.5">
          <Avatar name={comment.authorName} hue={comment.authorHue ?? 150} size={30} />
          <div className="min-w-0 flex-1">
            <div className="rounded-tile bg-surface-2/70 px-3 py-2">
              <p className="text-[12.5px] font-semibold text-fg">{comment.authorName}</p>
              {editingId === comment.id ? (
                <Textarea value={editDraft} onChange={(e) => setEditDraft(e.target.value)} rows={2} aria-label="Edit your comment" />
              ) : (
                <p className="whitespace-pre-line text-[13.5px] leading-relaxed text-fg/90">{comment.body}</p>
              )}
              <p className="mt-1 text-[11px] text-faint">{relativeTime(comment.createdAt)}</p>
            </div>
            {editingId === comment.id ? (
              <div className="mt-1.5 flex gap-1.5">
                <Button size="sm" variant="primary" loading={busy} onClick={() => void saveEdit(comment.id)}>Save</Button>
                <Button size="sm" onClick={() => setEditingId(null)}>Cancel</Button>
              </div>
            ) : (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => void toggleLike(comment)}
                  className={cx(
                    'inline-flex h-7 items-center gap-1 rounded-full px-2 text-[12px] font-medium',
                    comment.likedByMe ? 'bg-danger-soft text-danger' : 'text-muted hover:bg-surface-2 hover:text-fg',
                  )}
                  aria-pressed={comment.likedByMe ?? false}
                >
                  <Heart className={cx('size-3.5', comment.likedByMe && 'fill-current')} />
                  {comment.likeCount ?? 0}
                </button>
                {!post.commentsDisabled && depth === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTo(comment.id)
                      setReplyDraft('')
                    }}
                    className="inline-flex h-7 items-center rounded-full px-2 text-[12px] font-medium text-muted hover:bg-surface-2 hover:text-fg"
                  >
                    Reply
                  </button>
                )}
                {mine && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(comment.id)
                        setEditDraft(comment.body)
                      }}
                      className="inline-flex h-7 items-center rounded-full px-2 text-[12px] font-medium text-muted hover:bg-surface-2 hover:text-fg"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(comment.id)}
                      className="inline-flex h-7 items-center rounded-full px-2 text-[12px] font-medium text-danger hover:bg-danger-soft"
                    >
                      Delete
                    </button>
                  </>
                )}
                {!mine && (
                  <button
                    type="button"
                    onClick={() => onOpenReport?.({ type: 'comment', id: comment.id })}
                    className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-[12px] font-medium text-muted hover:bg-surface-2 hover:text-fg"
                  >
                    <Flag className="size-3.5" /> Report
                  </button>
                )}
              </div>
            )}
            {replyTo === comment.id && (
              <div className="mt-2 flex items-start gap-2">
                <Textarea
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  placeholder="Write a reply…"
                  rows={2}
                  aria-label="Write a reply"
                />
                <Button variant="primary" loading={busy} onClick={() => void submit(comment.id, replyDraft)}>Reply</Button>
              </div>
            )}
          </div>
        </div>
        {replies.length > 0 && <ul className="mt-3 flex flex-col gap-3">{replies.map((reply) => renderComment(reply, depth + 1))}</ul>}
      </li>
    )
  }

  if (!session.data?.user) return null

  return (
    <section aria-label="Comments" className="mt-5">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold text-fg">
        <MessageCircle className="size-4.5 text-muted" /> Comments ({comments.length})
      </h3>
      {post.commentsDisabled ? (
        <p className="mt-3 rounded-tile bg-surface-2 px-3.5 py-3 text-[13px] text-muted">
          <Award className="mr-1.5 inline size-4" />
          Comments are turned off for this story.
        </p>
      ) : (
        <div className="mt-3 flex items-start gap-2.5">
          <Avatar name={session.data.user.name ?? 'You'} hue={150} size={32} />
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <Textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Share a kind word or a memory…"
              rows={2}
              aria-label="Write a comment"
              className="flex-1"
            />
            <Button variant="primary" loading={busy} disabled={!draft.trim()} onClick={() => void submit(null, draft)}>
              Post
            </Button>
          </div>
        </div>
      )}
      {comments.length > 0 ? (
        <ul className="mt-5 flex flex-col gap-4">{roots.map((comment) => renderComment(comment))}</ul>
      ) : (
        <p className="mt-4 text-[13px] text-muted">No comments yet — be the first to share a memory.</p>
      )}
      {isAdmin && <p className="mt-4 text-[11.5px] text-faint">Admins can hide or remove comments from Community Management in the admin area.</p>}
    </section>
  )
}

export function StoryReportDialog({
  postId,
  target,
  onClose,
}: {
  postId: string
  target: { type: 'post' | 'comment' | 'photo'; id: string } | null
  onClose: () => void
}) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  useEffect(() => {
    if (target) {
      setReason('')
      setDetails('')
      setSent(false)
    }
  }, [target])

  const submit = async () => {
    if (!target || !reason || busy) return
    setBusy(true)
    try {
      const result = await reportStory(postId, { targetType: target.type, targetId: target.id, reason, details: details.trim() || undefined })
      setSent(true)
      toast(result.already ? 'You already reported this — thank you.' : 'Thank you. An admin will review this.')
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not send that report.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  if (!target) return null
  const label = target.type === 'post' ? 'this story' : target.type === 'comment' ? 'this comment' : 'this photo'

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Report ${label}`}
      description="Reports go to the Community Management team. The member will not see your name."
      width={440}
      footer={
        sent ? (
          <Button variant="primary" onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!reason} onClick={() => void submit()}>
              Send report
            </Button>
          </>
        )
      }
    >
      {sent ? (
        <p className="text-[13.5px] leading-relaxed text-muted">
          Thank you for keeping ADVENTUR NEXT welcoming and safe. An admin will review {label} shortly.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="What is wrong?">
            <Select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Report reason">
              <option value="">Choose a reason…</option>
              {STORY_REPORT_REASONS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </Select>
          </Field>
          <Field label="Anything a moderator should know? (optional)">
            <Textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={3} placeholder="A sentence is plenty — links or timestamps help." />
          </Field>
        </div>
      )}
    </Dialog>
  )
}
