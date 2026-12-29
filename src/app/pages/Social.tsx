import {
  ArrowUpRight,
  Camera,
  ExternalLink,
  MessageCircle,
  Music2,
  Pin,
  Play,
  RefreshCw,
  Settings2,
  Share2,
  Star,
  Check,
  EyeOff,
  Video,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  Skeleton,
  useToast,
} from '../components/ui'
import {
  useCurateSocialPost,
  useGallery,
  useMe,
  usePublicSchedule,
  useSaveSiteContent,
  useSiteContent,
  useSocialAdmin,
  useSocialFeed,
  useSyncSocial,
} from '../lib/api'
import { galleryThumb } from '../lib/images'
import {
  SOCIAL_CATEGORIES,
  SOCIAL_PLATFORMS,
  excerpt,
  instagramEmbedUrl,
  socialDate,
  type SocialPlatform,
  type SocialPost,
} from '../../shared/social'

// Lucide no longer ships brand marks, so each platform is represented by the
// action it holds: a camera for photos, a share glyph for the page, video for
// the channel. The label always sits beside the icon, so the meaning is never
// carried by the glyph alone.
const PLATFORM_ICON: Record<SocialPlatform, typeof Camera> = {
  instagram: Camera,
  facebook: Share2,
  youtube: Video,
  tiktok: Music2,
  whatsapp: MessageCircle,
}

const KIND_LABEL: Record<SocialPost['kind'], string> = {
  photo: 'Photo',
  video: 'Video',
  reel: 'Reel',
  album: 'Carousel',
}

const count = (value: number | null | undefined) =>
  typeof value === 'number' ? new Intl.NumberFormat(undefined, { notation: 'compact' }).format(value) : null

/** A media URL that has expired must not leave a hole in the gallery. */
function PostMedia({ post, tall }: { post: SocialPost; tall?: boolean }) {
  const [broken, setBroken] = useState(false)
  const src = post.thumbnailUrl ?? post.imageUrl
  const frame = tall ? 'aspect-[4/5]' : 'aspect-[4/3]'
  const Icon = PLATFORM_ICON[post.platform]
  if (!src || broken) {
    return (
      <div className={`${frame} grid place-items-center bg-pine/90 px-4 text-center`}>
        <div>
          <Icon className="mx-auto size-6 text-white/70" />
          <p className="mt-2 line-clamp-3 text-[12.5px] leading-snug text-white/85">{excerpt(post.caption, 90) || KIND_LABEL[post.kind]}</p>
        </div>
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={excerpt(post.caption, 120) || `${KIND_LABEL[post.kind]} on ${post.platform}`}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
      className={`${frame} w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]`}
    />
  )
}

function PostDialog({ post, onClose }: { post: SocialPost | null; onClose: () => void }) {
  if (!post) return null
  const embed = post.platform === 'instagram' ? instagramEmbedUrl(post.permalink, post.kind) : null
  const youtubeId = post.platform === 'youtube' ? post.permalink.match(/[?&]v=([A-Za-z0-9_-]{6,})/)?.[1] : null
  const platformName = post.platform === 'youtube' ? 'YouTube' : 'Instagram'
  const [loaded, setLoaded] = useState(false)
  const [timedOut, setTimedOut] = useState(false)
  const loadedRef = useRef(false)
  useEffect(() => {
    setLoaded(false)
    setTimedOut(false)
    loadedRef.current = false
    const timer = setTimeout(() => {
      if (!loadedRef.current) setTimedOut(true)
    }, 5000)
    return () => clearTimeout(timer)
  }, [post])
  return (
    <Dialog
      open
      onClose={onClose}
      title={post.caption ? excerpt(post.caption, 70) : `${KIND_LABEL[post.kind]} on ${post.platform}`}
      description={`${socialDate(post.postedAt)} · ${SOCIAL_CATEGORIES.find((entry) => entry.key === post.category)?.label ?? 'Hiking'}`}
      width={860}
      footer={
        <a
          href={post.permalink}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex h-9 items-center gap-1.5 rounded-control bg-pine px-3.5 text-[13px] font-medium text-white"
        >
          Open on {post.platform === 'youtube' ? 'YouTube' : 'Instagram'} <ArrowUpRight className="size-4" />
        </a>
      }
    >
      <div className="overflow-hidden rounded-control border border-line bg-black/90">
        {timedOut && !loaded ? (
          <div className="grid place-items-center bg-surface-2 p-6">
            <p className="text-center text-[13px] text-muted">The embed could not be loaded. <a href={post.permalink} target="_blank" rel="noreferrer noopener" className="text-[13px] font-medium text-white underline underline-offset-2 hover:no-underline">Open on {platformName}</a> instead.</p>
          </div>
        ) : embed ? (
          <iframe
            src={embed}
            title={excerpt(post.caption, 60) || 'Instagram post'}
            className="h-[62vh] max-h-[640px] w-full"
            loading="lazy"
            allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
            allowFullScreen
            onLoad={() => { loadedRef.current = true; setLoaded(true) }}
          />
        ) : youtubeId ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${youtubeId}`}
            title={excerpt(post.caption, 60) || 'YouTube video'}
            className="aspect-video w-full"
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            onLoad={() => { loadedRef.current = true; setLoaded(true) }}
          />
        ) : (
          <div className="grid place-items-center bg-surface-2 p-6">
            <p className="text-center text-[13px] text-muted">This post opens on {post.platform}.</p>
          </div>
        )}
      </div>
      {post.caption && <p className="mt-3 whitespace-pre-line text-[13.5px] leading-relaxed text-muted">{post.caption}</p>}
    </Dialog>
  )
}

function PostCard({
  post,
  admin,
  onOpen,
  onCurate,
}: {
  post: SocialPost
  admin: boolean
  onOpen: () => void
  onCurate: (patch: Record<string, unknown>) => void
}) {
  const Icon = PLATFORM_ICON[post.platform]
  return (
    <article className="group mb-4 break-inside-avoid overflow-hidden rounded-card border border-line bg-surface shadow-card">
      <button type="button" onClick={onOpen} className="relative block w-full text-left" aria-label={`Open ${post.caption ? excerpt(post.caption, 50) : KIND_LABEL[post.kind]}`}>
        <PostMedia post={post} tall={post.kind === 'reel' || post.kind === 'video'} />
        <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-white backdrop-blur">
          <Icon className="size-3" />
          {KIND_LABEL[post.kind]}
        </span>
        {(post.kind === 'reel' || post.kind === 'video') && (
          <span className="absolute inset-0 grid place-items-center">
            <span className="grid size-12 place-items-center rounded-full bg-white/20 backdrop-blur transition-transform duration-300 group-hover:scale-105">
              <Play className="size-5 translate-x-[1px] fill-white text-white" />
            </span>
          </span>
        )}
        {post.pinned && (
          <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-warning px-2 py-1 text-[10.5px] font-semibold text-warning-ink">
            <Pin className="size-3" /> Pinned
          </span>
        )}
        {!post.pinned && post.featured && (
          <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-1 text-[10.5px] font-semibold text-accent">
            <Star className="size-3" /> Featured
          </span>
        )}
      </button>
      <div className="space-y-2 p-3.5">
        {post.caption && <p className="line-clamp-3 text-[13px] leading-relaxed text-muted">{excerpt(post.caption, 150)}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11.5px] text-faint">{socialDate(post.postedAt)}</span>
          <Badge tone="neutral">{SOCIAL_CATEGORIES.find((entry) => entry.key === post.category)?.label ?? 'Hiking'}</Badge>
        </div>
        {admin && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2">
            <button
              type="button"
              onClick={() => onCurate({ pinned: !post.pinned })}
              className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-surface-2 px-2 text-[11.5px] font-medium text-muted hover:text-fg"
            >
              <Pin className="size-3.5" /> {post.pinned ? 'Unpin' : 'Pin'}
            </button>
            <button
              type="button"
              onClick={() => onCurate({ featured: !post.featured })}
              className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-surface-2 px-2 text-[11.5px] font-medium text-muted hover:text-fg"
            >
              <Star className="size-3.5" /> {post.featured ? 'Unfeature' : 'Feature'}
            </button>
            <button
              type="button"
              onClick={() => onCurate({ hidden: true })}
              className="inline-flex h-7 items-center gap-1 rounded-[8px] bg-surface-2 px-2 text-[11.5px] font-medium text-muted hover:text-danger"
            >
              <EyeOff className="size-3.5" /> Hide
            </button>
            <select
              aria-label="Category"
              value={post.category}
              onChange={(event) => onCurate({ category: event.target.value })}
              className="h-7 rounded-[8px] border border-line bg-surface px-1.5 text-[11.5px] text-muted"
            >
              {SOCIAL_CATEGORIES.map((category) => (
                <option key={category.key} value={category.key}>
                  {category.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </article>
  )
}

/** The connection card: what is missing, when it last worked, and why it did not. */
function AdminPanel({
  onStatus,
}: {
  onStatus: ReturnType<typeof useSocialAdmin>['data']
}) {
  const site: Record<string, string> = useSiteContent().data ?? {}
  const save = useSaveSiteContent()
  const sync = useSyncSocial()
  const toast = useToast()

  const [draft, setDraft] = useState<Record<string, string>>({})
  const value = (key: string) => draft[key] ?? site?.[key] ?? ''
  const set = (key: string) => (event: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, [key]: event.target.value })
  const fields: { key: string; label: string; placeholder: string }[] = [
    { key: 'instagramUrl', label: 'Instagram link', placeholder: 'https://instagram.com/adventurnext' },
    { key: 'socialInstagramHandle', label: 'Instagram handle', placeholder: '@adventurnext' },
    { key: 'socialFacebookUrl', label: 'Facebook link', placeholder: 'https://facebook.com/...' },
    { key: 'socialFacebookHandle', label: 'Facebook name', placeholder: 'Adventur Next' },
    { key: 'socialYouTubeUrl', label: 'YouTube link', placeholder: 'https://youtube.com/@...' },
    { key: 'socialYouTubeHandle', label: 'YouTube handle', placeholder: '@adventurnext' },
    { key: 'socialTikTokUrl', label: 'TikTok link', placeholder: 'https://tiktok.com/@...' },
    { key: 'socialTikTokHandle', label: 'TikTok handle', placeholder: '@adventurnext' },
    { key: 'socialWhatsappUrl', label: 'WhatsApp community link', placeholder: 'https://chat.whatsapp.com/...' },
  ]

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Settings2 className="size-4 text-accent" /> Social connections
          </h2>
          <p className="mt-0.5 text-[12.5px] text-muted">Only admins see this panel. Visitors see the published posts and links.</p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          loading={sync.isPending}
          onClick={() =>
            sync.mutate(undefined, {
              onSuccess: (result) => {
                const failed = result.results.filter((entry) => !entry.ok)
                toast(
                  failed.length === 0
                    ? `Synced ${result.results.reduce((sum, entry) => sum + entry.posts, 0)} posts.`
                    : failed[0].error ?? 'Some platforms could not be refreshed.',
                )
              },
              onError: (error) => toast(error instanceof Error ? error.message : 'Could not sync.'),
            })
          }
        >
          <RefreshCw className="size-3.5" /> Sync now
        </Button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-control border border-line bg-surface-2/60 p-3">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-faint">Instagram</p>
          {onStatus?.configured.instagram ? (
            <p className="mt-1 inline-flex items-center gap-1.5 text-[13px] text-accent">
              <Check className="size-4" /> Connected
            </p>
          ) : (
            <p className="mt-1 text-[13px] text-muted">Not connected — {onStatus?.missing.join(' and ') || 'token missing'}</p>
          )}
          <p className="mt-1 text-[12px] text-faint">
            {onStatus?.platforms.find((platform) => platform.key === 'instagram')?.lastSuccessAt
              ? `Last read ${socialDate(Number(onStatus.platforms.find((platform) => platform.key === 'instagram')?.lastSuccessAt))}`
              : 'No successful read yet'}
          </p>
          {onStatus?.platforms.find((platform) => platform.key === 'instagram')?.lastError && (
            <p className="mt-1 text-[12px] text-danger">{onStatus.platforms.find((platform) => platform.key === 'instagram')?.lastError}</p>
          )}
        </div>
        <div className="rounded-control border border-line bg-surface-2/60 p-3">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-faint">YouTube</p>
          {onStatus?.configured.youtube ? (
            <p className="mt-1 inline-flex items-center gap-1.5 text-[13px] text-accent">
              <Check className="size-4" /> Connected
            </p>
          ) : (
            <p className="mt-1 text-[13px] text-muted">Not connected — YOUTUBE_CHANNEL_ID</p>
          )}
          <p className="mt-1 text-[12px] text-faint">{onStatus?.stored ?? 0} posts cached · {onStatus?.hidden ?? 0} hidden</p>
        </div>
      </div>

      <details className="mt-3 rounded-control border border-line bg-surface-2/40 p-3">
        <summary className="cursor-pointer text-[13px] font-medium">How to connect Instagram (one-time setup)</summary>
        <ol className="mt-2 grid gap-2 text-[12.5px] leading-relaxed text-muted">
          <li>
            <strong className="text-fg">1.</strong> The account must be an Instagram <em>professional</em> (Business or Creator) account, and you must be an admin of the Facebook app that owns it.
          </li>
          <li>
            <strong className="text-fg">2.</strong> In Meta for Developers, create an app with the Instagram product and the <code>instagram_business_basic</code> permission, then generate a long-lived access token for the account.
          </li>
          <li>
            <strong className="text-fg">3.</strong> In this project's hosting panel (Sites → Secrets), set <code>INSTAGRAM_USER_ID</code> (the numeric Instagram user id) and <code>INSTAGRAM_ACCESS_TOKEN</code>. Optionally set <code>INSTAGRAM_API_VERSION</code> (default v21.0) and <code>YOUTUBE_CHANNEL_ID</code> for the channel feed.
          </li>
          <li>
            <strong className="text-fg">4.</strong> Redeploy, then press <em>Sync now</em>. The token lasts about 60 days: when Instagram answers “expired or revoked”, generate a new one and replace the secret.
          </li>
        </ol>
        <p className="mt-2 text-[12px] text-faint">
          Tokens never reach the browser. Nothing is scraped: the hub reads the official Graph API for the account's own posts, and embeds each post with Instagram's own player.
        </p>
      </details>

      <div className="mt-4">
        <p className="text-[13px] font-semibold">Links & handles</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {fields.map((field) => (
            <Field key={field.key} label={field.label}>
              <input
                value={value(field.key)}
                onChange={set(field.key)}
                placeholder={field.placeholder}
                className="h-9 w-full rounded-control border border-line bg-surface px-2.5 text-[13px]"
              />
            </Field>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            loading={save.isPending}
            onClick={() => {
              // Empty fields are saved too: clearing a link removes it from the
              // hub, which is how an admin disconnects a platform.
              save.mutate(draft, {
                onSuccess: () => {
                  setDraft({})
                  toast('Social links saved')
                },
                onError: (error) => toast(error instanceof Error ? error.message : 'Could not save those links.'),
              })
            }}
          >
            Save links
          </Button>
          <span className="text-[12px] text-faint">Leave a field empty to hide that platform's button.</span>
        </div>
      </div>
    </Card>
  )
}

export function Social() {
  const me = useMe()
  const admin = Boolean(me.data?.user.isAdmin)
  const site: Record<string, string> = useSiteContent().data ?? {}
  const [category, setCategory] = useState<string>('')
  const [platform, setPlatform] = useState<string>('')
  const [openPost, setOpenPost] = useState<SocialPost | null>(null)
  const toast = useToast()

  const feed = useSocialFeed({ category: category || undefined, platform: platform || undefined })
  const adminStatus = useSocialAdmin(admin)
  const curate = useCurateSocialPost()
  // The gallery strip is the public wall: a visitor without a session sees the
  // same photographs as a member.
  const gallery = useGallery(6)
  const upcoming = usePublicSchedule({ scope: 'upcoming', category: 'hike', page: 1 })

  const pages = feed.data?.pages ?? []
  const posts = pages.flatMap((page) => page.posts)
  const summary = pages[0]
  const profile = summary?.profile ?? null
  const accounts = summary?.accounts ?? []
  const categories = summary?.categories ?? []
  const configured = Boolean(summary?.configured)
  const accountsByKey = new Map(accounts.map((account) => [account.key, account]))
  const links: Record<SocialPlatform, { url: string; handle: string }> = {
    instagram: { url: site.instagramUrl, handle: site.socialInstagramHandle },
    facebook: { url: site.socialFacebookUrl, handle: site.socialFacebookHandle },
    youtube: { url: site.socialYouTubeUrl, handle: site.socialYouTubeHandle },
    tiktok: { url: site.socialTikTokUrl, handle: site.socialTikTokHandle },
    whatsapp: { url: site.socialWhatsappUrl, handle: '' },
  }
  const upcomingTrips = (upcoming.data?.items ?? []).slice(0, 3)

  const curatePost = (post: SocialPost, patch: Record<string, unknown>) => {
    curate.mutate(
      { id: post.id, patch },
      {
        onSuccess: () => toast(patch.hidden ? 'Hidden from the page' : 'Post updated'),
        onError: (error) => toast(error instanceof Error ? error.message : 'Could not update that post.'),
      },
    )
  }

  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 pb-14 sm:px-6">
      {/* Hero */}
      <section className="relative mt-4 overflow-hidden rounded-[22px] bg-pine px-5 py-10 text-white sm:px-10 sm:py-14">
        <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-accent/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 left-1/3 size-72 rounded-full bg-warning/20 blur-3xl" />
        <div className="relative max-w-[680px]">
          <p className="text-[11.5px] font-semibold uppercase tracking-[0.18em] text-white/70">{site.tagline || 'LIVE . LOVE . HIKE'}</p>
          <h1 className="mt-2 text-[30px] font-semibold leading-tight sm:text-[42px]">{site.socialTitle || 'Social media & updates'}</h1>
          <p className="mt-3 max-w-[560px] text-[14px] leading-relaxed text-white/85 sm:text-[15px]">{site.socialIntro}</p>
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            {links.instagram.url && (
              <a
                href={links.instagram.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex h-10 items-center gap-2 rounded-control bg-white px-4 text-[13.5px] font-semibold text-pine transition-transform hover:-translate-y-0.5"
              >
                <Camera className="size-4" /> Follow us on Instagram
              </a>
            )}
            <Link
              to="/gallery"
              className="inline-flex h-10 items-center gap-2 rounded-control border border-white/25 bg-white/10 px-4 text-[13.5px] font-medium text-white backdrop-blur transition-colors hover:bg-white/20"
            >
              <Camera className="size-4" /> Club photo gallery
            </Link>
          </div>
        </div>
      </section>

      {/* Accounts */}
      <section className="mt-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {SOCIAL_PLATFORMS.map((entry) => {
            const Icon = PLATFORM_ICON[entry.key]
            const link = links[entry.key]
            const state = accountsByKey.get(entry.key)
            const body = (
              <>
                <span className="flex items-center justify-between">
                  <span className="grid size-9 place-items-center rounded-full bg-surface-2 text-fg">
                    <Icon className="size-4.5" />
                  </span>
                  {state?.connected && state.syncable ? (
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-accent">
                      <span className="size-1.5 rounded-full bg-accent" /> Live
                    </span>
                  ) : link.url ? (
                    <ExternalLink className="size-3.5 text-faint" />
                  ) : null}
                </span>
                <span className="mt-3 block text-[13.5px] font-semibold">{entry.label}</span>
                <span className="mt-0.5 block truncate text-[12px] text-muted">{link.handle || (link.url ? 'Visit profile' : 'Link not added yet')}</span>
              </>
            )
            return link.url ? (
              <a
                key={entry.key}
                href={link.url}
                target="_blank"
                rel="noreferrer noopener"
                className="rounded-card border border-line bg-surface p-3.5 shadow-card transition-transform hover:-translate-y-0.5"
              >
                {body}
              </a>
            ) : (
              <div key={entry.key} className="rounded-card border border-dashed border-line bg-surface/60 p-3.5">
                {body}
              </div>
            )
          })}
        </div>
      </section>

      {/* Instagram profile card */}
      {profile && (
        <section className="mt-6 flex flex-wrap items-center gap-4 rounded-card border border-line bg-surface p-4 shadow-card">
          {profile.profilePictureUrl ? (
            <img src={profile.profilePictureUrl} alt={`${profile.username} on Instagram`} loading="lazy" className="size-14 rounded-full object-cover" />
          ) : (
            <span className="grid size-14 place-items-center rounded-full bg-accent-soft text-accent">
              <Camera className="size-6" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold">@{profile.username || 'adventurnext'}</p>
            {profile.biography && <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-relaxed text-muted">{profile.biography}</p>}
          </div>
          <div className="flex items-center gap-5">
            {profile.followersCount !== null && (
              <div className="text-center">
                <p className="text-[16px] font-semibold leading-none">{count(profile.followersCount)}</p>
                <p className="mt-1 text-[11px] uppercase tracking-wide text-faint">Followers</p>
              </div>
            )}
            {profile.mediaCount !== null && (
              <div className="text-center">
                <p className="text-[16px] font-semibold leading-none">{count(profile.mediaCount)}</p>
                <p className="mt-1 text-[11px] uppercase tracking-wide text-faint">Posts</p>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Gallery */}
      <section className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-semibold">Latest from the club</h2>
            <p className="mt-0.5 text-[12.5px] text-muted">
              Posts, reels and videos as they are published. Reels play in Instagram's own player.
            </p>
          </div>
          {summary?.lastSuccessAt && (
            <p className="text-[11.5px] text-faint">Updated {socialDate(summary.lastSuccessAt)}</p>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCategory('')}
            className={`inline-flex h-8 items-center rounded-control px-3 text-[12.5px] font-medium transition-colors ${
              category === '' ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg'
            }`}
          >
            All
          </button>
          {categories.map((entry) => (
            <button
              key={entry.key}
              type="button"
              disabled={entry.count === 0}
              onClick={() => setCategory(entry.key)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-[12.5px] font-medium transition-colors disabled:opacity-40 ${
                category === entry.key ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg'
              }`}
            >
              {entry.label}
              <span className={category === entry.key ? 'text-white/70' : 'text-muted'}>{entry.count}</span>
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-line" />
          <button
            type="button"
            onClick={() => setPlatform('')}
            className={`inline-flex h-8 items-center rounded-control px-3 text-[12.5px] font-medium ${
              platform === '' ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg'
            }`}
          >
            Every platform
          </button>
          {SOCIAL_PLATFORMS.filter((entry) => entry.adapters).map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setPlatform(entry.key)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-[12.5px] font-medium ${
                platform === entry.key ? 'bg-pine text-white' : 'bg-surface-2 text-muted hover:text-fg'
              }`}
            >
              {(() => {
                const Icon = PLATFORM_ICON[entry.key]
                return <Icon className="size-3.5" />
              })()}
              {entry.label}
            </button>
          ))}
        </div>

        <div className="mt-5">
          {feed.isLoading ? (
            <div className="columns-1 gap-4 sm:columns-2 xl:columns-3">
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <Skeleton key={index} className="mb-4 h-64 w-full break-inside-avoid rounded-card" />
              ))}
            </div>
          ) : feed.isError ? (
            <EmptyState
              title="The feed did not load"
              description="Instagram may be unreachable right now. The cached posts return with the next successful read."
              action={
                <Button variant="secondary" onClick={() => void feed.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : posts.length === 0 ? (
            <EmptyState
              icon={<Camera className="size-6" />}
              title={configured ? 'No posts cached yet' : 'Instagram is not connected yet'}
              description={
                configured
                  ? 'The account is connected but nothing has been read yet. Press Sync now below, or wait for the next automatic refresh.'
                  : admin
                    ? 'Add INSTAGRAM_USER_ID and INSTAGRAM_ACCESS_TOKEN in Sites → Secrets, then redeploy and press Sync now in the panel below.'
                    : 'The club’s Instagram posts appear here as soon as the account is linked. In the meantime, the profile links above open the posts directly.'
              }
              action={
                links.instagram.url ? (
                  <a
                    href={links.instagram.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex h-9 items-center gap-1.5 rounded-control bg-pine px-3.5 text-[13px] font-medium text-white"
                  >
                    <Camera className="size-4" /> Open Instagram
                  </a>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="columns-1 gap-4 sm:columns-2 xl:columns-3">
                {posts.map((post) => (
                  <PostCard key={post.id} post={post} admin={admin} onOpen={() => setOpenPost(post)} onCurate={(patch) => curatePost(post, patch)} />
                ))}
              </div>
              {feed.hasNextPage && (
                <div className="mt-2 flex justify-center">
                  <Button variant="secondary" loading={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
                    Load more posts
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* Community updates */}
      <section className="mt-12 grid gap-5 lg:grid-cols-[1.15fr_1fr]">
        <Card className="p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-semibold">Upcoming hikes</h2>
            <Link to="/schedule" className="text-[12.5px] font-medium text-accent hover:underline">
              Full schedule
            </Link>
          </div>
          {upcomingTrips.length === 0 ? (
            <p className="mt-3 text-[13px] text-muted">No hikes are on the calendar right now. The next one appears here as soon as it is planned.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {upcomingTrips.map((trip) => (
                <li key={trip.id} className="py-3 first:pt-0 last:pb-0">
                  <Link to={`/schedule/${trip.id}`} className="group flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-medium group-hover:underline">{trip.title}</p>
                      <p className="mt-0.5 text-[12px] text-muted">
                        {socialDate(trip.meetAt)}
                        {trip.trail ? ` · ${trip.trail.name}` : ''}
                      </p>
                    </div>
                    <ArrowUpRight className="mt-0.5 size-4 shrink-0 text-faint transition-colors group-hover:text-accent" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-semibold">Recent photographs</h2>
            <Link to="/gallery" className="text-[12.5px] font-medium text-accent hover:underline">
              Gallery
            </Link>
          </div>
          {(gallery.data?.items ?? []).length === 0 ? (
            <p className="mt-3 text-[13px] text-muted">Photos from the club's hikes will appear here.</p>
          ) : (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {(gallery.data?.items ?? []).slice(0, 6).map((photo) => (
                <Link key={photo.id} to="/gallery" className="group overflow-hidden rounded-[10px]">
                  <img
                    src={galleryThumb(photo.src, 480)}
                    alt={photo.caption ?? 'Club photograph'}
                    loading="lazy"
                    className="aspect-square w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                </Link>
              ))}
            </div>
          )}
        </Card>
      </section>

      {admin && (
        <section className="mt-8">
          <AdminPanel onStatus={adminStatus.data} />
        </section>
      )}

      <PostDialog post={openPost} onClose={() => setOpenPost(null)} />
    </div>
  )
}
