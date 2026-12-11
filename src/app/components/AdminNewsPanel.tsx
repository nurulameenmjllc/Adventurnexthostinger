import { useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Rss, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'

import {
  NEWS_CATEGORIES,
  addRssFeed,
  createManualNews,
  deleteManualNews,
  deleteRssFeed,
  refreshRssFeed,
  toggleRssFeed,
  updateManualNews,
  updateRssFeedFilters,
  useManualNews,
  useRssFeedFiltered,
  useRssFeeds,
  type RssFeed,
} from '../lib/api'
import {
  feedNewArticleLabel,
  feedOffersLabel,
  isFeedQuiet,
  isFeedShrinking,
} from '../lib/feed-health'
import { Button, Checkbox, ConfirmDialog, Field, Input, Select, Skeleton, Textarea } from './ui'

const categoryLabel = (value: string) => (value ? value.charAt(0).toUpperCase() + value.slice(1) : 'General')

/** What the admin typed into a keyword box: one entry per comma or new line. */
const splitKeywords = (value: string) =>
  value
    .split(/[,\n]/)
    .map((keyword) => keyword.trim())
    .filter(Boolean)

function seenLabel(ms: number | null): string {
  if (!ms) return 'Never fetched'
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60_000))
  if (minutes < 1) return 'Fetched just now'
  if (minutes < 60) return `Fetched ${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `Fetched ${hours}h ago`
  return `Fetched ${Math.round(hours / 24)}d ago`
}

/**
 * The review half of a keyword rule: the headlines this feed's words dropped,
 * with the word that caught them, so an admin can see the rule working and
 * loosen it when it turns out to be too broad.
 */
function FilteredReview({ feedId }: { feedId: string }) {
  const filtered = useRssFeedFiltered(feedId)

  return (
    <div className="w-full rounded-card border border-line bg-surface p-3">
      <p className="text-[12.5px] font-medium">Filtered by keywords</p>
      <p className="mt-0.5 text-[11.5px] text-muted">
        Headlines kept out of the sidebar, newest first. Edit the keywords above to let one back in.
      </p>
      {filtered.isLoading ? (
        <Skeleton className="mt-2 h-10" />
      ) : filtered.data && filtered.data.items.length > 0 ? (
        <ul className="mt-2 space-y-1.5">
          {filtered.data.items.map((item) => (
            <li key={item.url} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12px]">
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer noopener"
                className="min-w-0 flex-1 truncate hover:underline"
              >
                {item.title}
              </a>
              <span className="text-[11px] text-muted">
                {item.reason === 'exclude' ? `blocked word: ${item.keyword}` : 'no include word matched'}
                {' · '}
                {new Date(item.filteredAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[12px] text-muted">Nothing filtered yet.</p>
      )}
      {filtered.error && <p className="mt-2 text-[12px] text-danger">{filtered.error.message}</p>}
    </div>
  )
}

/**
 * Admin panel for the news strip: RSS feeds (add, pause, refresh, delete) and
 * the manual posts written by an admin. Everything refreshes the public list.
 */
export function AdminNewsPanel() {
  const client = useQueryClient()
  const feeds = useRssFeeds()
  const manual = useManualNews()

  const refreshAll = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['rss-feeds'] }),
      client.invalidateQueries({ queryKey: ['manual-news'] }),
      client.invalidateQueries({ queryKey: ['news'] }),
      client.invalidateQueries({ queryKey: ['rss-filtered'] }),
    ])

  const [feedUrl, setFeedUrl] = useState('')
  const [feedCategory, setFeedCategory] = useState('hiking')
  const [feedToDelete, setFeedToDelete] = useState<RssFeed | null>(null)

  const addFeed = useMutation({
    mutationFn: addRssFeed,
    onSuccess: async () => {
      setFeedUrl('')
      await refreshAll()
    },
  })
  const toggleFeed = useMutation({ mutationFn: toggleRssFeed, onSuccess: refreshAll })
  const removeFeed = useMutation({
    mutationFn: deleteRssFeed,
    onSuccess: async () => {
      setFeedToDelete(null)
      await refreshAll()
    },
  })
  const refreshFeed = useMutation({ mutationFn: refreshRssFeed, onSuccess: refreshAll })

  // The feed whose keyword rules are being edited, and whether its filtered
  // headlines are open for review.
  const [editingFilters, setEditingFilters] = useState<string | null>(null)
  const [reviewing, setReviewing] = useState<string | null>(null)
  const [filterDraft, setFilterDraft] = useState({ include: '', exclude: '' })
  const saveFilters = useMutation({
    mutationFn: ({ id, include, exclude }: { id: string; include: string[]; exclude: string[] }) =>
      updateRssFeedFilters(id, { include, exclude }),
    onSuccess: async (data, variables) => {
      // Show what the new rules caught, so saving reads as a review rather than
      // a blind change to the sidebar.
      if (data.removed > 0) setReviewing(variables.id)
      await refreshAll()
    },
  })

  const [post, setPost] = useState({
    title: '',
    url: '',
    description: '',
    category: 'hiking',
    sourceName: '',
    publishedAt: '',
    featured: false,
  })
  const [postToDelete, setPostToDelete] = useState<string | null>(null)

  const createPost = useMutation({
    mutationFn: createManualNews,
    onSuccess: async () => {
      setPost({ title: '', url: '', description: '', category: 'hiking', sourceName: '', publishedAt: '', featured: false })
      await refreshAll()
    },
  })
  const featurePost = useMutation({
    mutationFn: ({ id, featured }: { id: string; featured: boolean }) => updateManualNews(id, { featured }),
    onSuccess: refreshAll,
  })
  const removePost = useMutation({
    mutationFn: deleteManualNews,
    onSuccess: async () => {
      setPostToDelete(null)
      await refreshAll()
    },
  })

  return (
    <>
      <section className="mt-7">
        <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
          <Rss className="size-4 text-accent" aria-hidden /> News feeds
        </h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          RSS feeds are shown in the homepage news sidebar. Refresh fetches one now; pause a feed to hide its articles without deleting them.
        </p>

        <form
          className="mt-3 grid gap-2 sm:grid-cols-[1fr_170px_auto] sm:items-end"
          onSubmit={(event) => {
            event.preventDefault()
            if (feedUrl.trim()) addFeed.mutate({ url: feedUrl.trim(), category: feedCategory })
          }}
        >
          <Field label="Feed URL" hint="The RSS or Atom address, e.g. https://example.com/feed.xml">
            <Input value={feedUrl} onChange={(event) => setFeedUrl(event.target.value)} placeholder="https://…" />
          </Field>
          <Field label="Category">
            <Select value={feedCategory} onChange={(event) => setFeedCategory(event.target.value)}>
              {NEWS_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {categoryLabel(category)}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" variant="primary" loading={addFeed.isPending} disabled={!feedUrl.trim()}>
            Add feed
          </Button>
        </form>
        {addFeed.error && <p className="mt-2 text-[12px] text-danger">{addFeed.error.message}</p>}

        {feeds.isLoading ? (
          <div className="mt-3 space-y-2">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : feeds.data && feeds.data.feeds.length > 0 ? (
          <ul className="mt-3 divide-y divide-line rounded-card border border-line bg-surface">
            {feeds.data.feeds.map((feed) => {
              let host = feed.url
              try {
                host = new URL(feed.url).hostname.replace(/^www\./, '')
              } catch {
                /* keep the raw url */
              }
              // Coverage, not freshness: a feed can answer every sweep and still
              // be shrinking, and a quiet one can look perfectly healthy.
              const shrinking = isFeedShrinking(feed.itemsOffered, feed.previousItemsOffered)
              // A paused feed is quiet on purpose, so only an active one warns.
              const quiet = feed.isActive && isFeedQuiet(feed.lastNewAt)
              const ruleCount = feed.includeKeywords.length + feed.excludeKeywords.length
              return (
                <li key={feed.id} className="flex flex-wrap items-center gap-2 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{host}</p>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      {categoryLabel(feed.category)} · {feed.isActive ? 'Active' : 'Paused'} · {seenLabel(feed.lastSuccessAt ?? feed.lastFetchedAt)}
                      {feed.errorCount > 0 ? ` · ${feed.errorCount} error${feed.errorCount === 1 ? '' : 's'}` : ''}
                      {` · ${feedOffersLabel(feed.itemsOffered)}`}
                      {feed.skippedForDate > 0
                        ? ` · ${feed.skippedForDate} skipped (no usable date)`
                        : ''}
                      {` · ${feedNewArticleLabel(feed.lastNewAt)}`}
                      {ruleCount > 0 ? ` · ${ruleCount} keyword rule${ruleCount === 1 ? '' : 's'}` : ''}
                      {feed.filteredCount > 0 && (
                        <>
                          {' · '}
                          <button
                            type="button"
                            className="underline decoration-dotted underline-offset-2 hover:text-fg"
                            onClick={() => setReviewing(reviewing === feed.id ? null : feed.id)}
                          >
                            {`${feed.filteredCount} filtered`}
                          </button>
                        </>
                      )}
                      {shrinking && (
                        <span className="text-danger">
                          {` · fewer items than last time (was ${feed.previousItemsOffered})`}
                        </span>
                      )}
                      {quiet && <span className="text-danger"> · quiet feed</span>}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    loading={refreshFeed.isPending && refreshFeed.variables === feed.id}
                    onClick={() => refreshFeed.mutate(feed.id)}
                  >
                    <RefreshCw className="size-3.5" /> Refresh
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      if (editingFilters === feed.id) {
                        setEditingFilters(null)
                        return
                      }
                      setEditingFilters(feed.id)
                      setFilterDraft({
                        include: feed.includeKeywords.join(', '),
                        exclude: feed.excludeKeywords.join(', '),
                      })
                    }}
                    aria-expanded={editingFilters === feed.id}
                  >
                    <SlidersHorizontal className="size-3.5" /> Keywords
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => toggleFeed.mutate(feed.id)}
                    loading={toggleFeed.isPending && toggleFeed.variables === feed.id}
                  >
                    {feed.isActive ? 'Pause' : 'Resume'}
                  </Button>
                  <Button size="sm" variant="ghost" aria-label="Delete feed" onClick={() => setFeedToDelete(feed)}>
                    <Trash2 className="size-3.5" />
                  </Button>
                  {editingFilters === feed.id && (
                    <form
                      className="w-full rounded-card border border-line bg-surface p-3"
                      onSubmit={(event) => {
                        event.preventDefault()
                        saveFilters.mutate({
                          id: feed.id,
                          include: splitKeywords(filterDraft.include),
                          exclude: splitKeywords(filterDraft.exclude),
                        })
                      }}
                    >
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <Field label="Only mention (optional)" hint="Comma-separated words. Empty keeps every headline the blocked words allow.">
                          <Input
                            value={filterDraft.include}
                            onChange={(event) => setFilterDraft({ ...filterDraft, include: event.target.value })}
                            placeholder="hiking, trail, wadi, desert"
                          />
                        </Field>
                        <Field label="Never mention" hint="A headline or summary with one of these words is dropped and listed for review.">
                          <Input
                            value={filterDraft.exclude}
                            onChange={(event) => setFilterDraft({ ...filterDraft, exclude: event.target.value })}
                            placeholder="boxing, metro, lottery"
                          />
                        </Field>
                      </div>
                      <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                        Saving also removes the headlines already stored from this feed that the new words reject.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                        <Button size="sm" type="button" onClick={() => setEditingFilters(null)}>
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          type="submit"
                          variant="primary"
                          loading={saveFilters.isPending && saveFilters.variables?.id === feed.id}
                        >
                          Save keywords
                        </Button>
                      </div>
                      {saveFilters.error && saveFilters.variables?.id === feed.id && (
                        <p className="mt-2 text-[12px] text-danger">{saveFilters.error.message}</p>
                      )}
                      {saveFilters.data && saveFilters.variables?.id === feed.id && (
                        <p className="mt-2 text-[12px] text-muted" role="status">
                          {saveFilters.data.removed > 0
                            ? `Saved · ${saveFilters.data.removed} stored headline${saveFilters.data.removed === 1 ? '' : 's'} removed`
                            : 'Saved · no stored headline matches the new words'}
                        </p>
                      )}
                    </form>
                  )}
                  {reviewing === feed.id && <FilteredReview feedId={feed.id} />}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="mt-3 rounded-card border border-line bg-surface p-3 text-[12.5px] text-muted">
            No feeds yet. Add one above, then refresh it to fetch its articles.
          </p>
        )}
        {refreshFeed.data && (
          <p className="mt-2 text-[12px] text-muted" role="status">
            {refreshFeed.data.ok
              ? `Fetched ${refreshFeed.data.articleCount} new article${refreshFeed.data.articleCount === 1 ? '' : 's'}`
              : `Refresh failed: ${refreshFeed.data.error ?? 'unknown error'}`}
            {refreshFeed.data.itemsOffered !== null
              ? ` · ${feedOffersLabel(refreshFeed.data.itemsOffered)}`
              : ''}
            {refreshFeed.data.skippedForDate > 0
              ? ` · ${refreshFeed.data.skippedForDate} item${refreshFeed.data.skippedForDate === 1 ? '' : 's'} skipped (no usable date)`
              : ''}
            {refreshFeed.data.filtered > 0
              ? ` · ${refreshFeed.data.filtered} filtered by keywords`
              : ''}
          </p>
        )}
        {refreshFeed.error && <p className="mt-2 text-[12px] text-danger">{refreshFeed.error.message}</p>}
      </section>

      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Manual news posts</h2>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
          A post you write yourself, shown beside the feed headlines. A featured post sits at the top of the sidebar.
        </p>

        <form
          className="mt-3 grid gap-2.5 rounded-card border border-line bg-surface p-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (!post.title.trim()) return
            createPost.mutate({
              title: post.title.trim(),
              url: post.url.trim() || undefined,
              description: post.description.trim() || undefined,
              category: post.category,
              sourceName: post.sourceName.trim() || undefined,
              publishedAt: post.publishedAt || undefined,
              featured: post.featured,
            })
          }}
        >
          <Field label="Title" className="sm:col-span-2">
            <Input value={post.title} onChange={(event) => setPost({ ...post, title: event.target.value })} placeholder="Shawka dam road reopens" />
          </Field>
          <Field label="Link (optional)">
            <Input value={post.url} onChange={(event) => setPost({ ...post, url: event.target.value })} placeholder="https://…" />
          </Field>
          <Field label="Source (optional)">
            <Input value={post.sourceName} onChange={(event) => setPost({ ...post, sourceName: event.target.value })} placeholder="Adventur Next" />
          </Field>
          <Field label="Category">
            <Select value={post.category} onChange={(event) => setPost({ ...post, category: event.target.value })}>
              {NEWS_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {categoryLabel(category)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Published (optional)" hint="Defaults to today. Date format: DD/MM/YYYY (Day/Month/Year).">
            <Input type="date" lang="en-GB" value={post.publishedAt} onChange={(event) => setPost({ ...post, publishedAt: event.target.value })} />
          </Field>
          <Field label="Description (optional)" className="sm:col-span-2">
            <Textarea
              value={post.description}
              onChange={(event) => setPost({ ...post, description: event.target.value })}
              placeholder="One or two lines about why it matters."
            />
          </Field>
          <label className="flex items-center gap-2 text-[12.5px] text-fg">
            <Checkbox checked={post.featured} onChange={(event) => setPost({ ...post, featured: event.target.checked })} />
            Feature at the top
          </label>
          <div className="flex justify-end sm:col-span-2">
            <Button type="submit" variant="primary" loading={createPost.isPending} disabled={!post.title.trim()}>
              Publish post
            </Button>
          </div>
        </form>
        {createPost.error && <p className="mt-2 text-[12px] text-danger">{createPost.error.message}</p>}

        {manual.isLoading ? (
          <div className="mt-3 space-y-2">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : manual.data && manual.data.items.length > 0 ? (
          <ul className="mt-3 divide-y divide-line rounded-card border border-line bg-surface">
            {manual.data.items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{item.title}</p>
                  <p className="mt-0.5 truncate text-[11.5px] text-muted">
                    {categoryLabel(item.category)}
                    {item.sourceName ? ` · ${item.sourceName}` : ''}
                    {item.publishedAt
                      ? ` · ${new Date(item.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
                      : ''}
                    {item.featured ? ' · Featured' : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => featurePost.mutate({ id: item.id, featured: !item.featured })}
                  loading={featurePost.isPending && featurePost.variables?.id === item.id}
                >
                  {item.featured ? 'Unfeature' : 'Feature'}
                </Button>
                <Button size="sm" variant="ghost" aria-label="Delete post" onClick={() => setPostToDelete(item.id)}>
                  <Trash2 className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 rounded-card border border-line bg-surface p-3 text-[12.5px] text-muted">No manual posts yet.</p>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(feedToDelete)}
        onClose={() => setFeedToDelete(null)}
        onConfirm={() => feedToDelete && removeFeed.mutate(feedToDelete.id)}
        title="Delete this feed?"
        description={feedToDelete ? `"${feedToDelete.url}" and every article stored from it will be removed.` : ''}
        confirmLabel="Delete feed"
        loading={removeFeed.isPending}
      />
      <ConfirmDialog
        open={Boolean(postToDelete)}
        onClose={() => setPostToDelete(null)}
        onConfirm={() => postToDelete && removePost.mutate(postToDelete)}
        title="Delete this post?"
        description="The post disappears from the homepage news sidebar."
        confirmLabel="Delete post"
        loading={removePost.isPending}
      />
    </>
  )
}