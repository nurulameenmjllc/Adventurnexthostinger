import { ChevronLeft, ChevronRight, ExternalLink, Newspaper, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

import { NEWS_CATEGORIES, useNewsFeed, type NewsItem } from '../lib/api'
import { cx } from '../lib/cx'
import { formatDmyDate } from '../../shared/date'
import { Badge, Button, Card, EmptyState, Input, PageHeader, Skeleton } from '../components/ui'

const categoryLabel = (value: string) => (value ? value.charAt(0).toUpperCase() + value.slice(1) : 'News')

const cardLabel: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'accent'> = {
  hiking: 'success',
  trekking: 'success',
  weather: 'accent',
  safety: 'warning',
  alerts: 'danger',
  general: 'neutral',
}

function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

function dateLabel(ms: number): string {
  if (!ms) return 'Undated'
  return formatDmyDate(ms)
}

function sourceLabel(item: NewsItem): string {
  if (item.sourceName) return item.sourceName
  if (item.kind === 'manual') return 'Adventur Next'
  return hostOf(item.sourceUrl) ?? 'RSS feed'
}

function NewsCard({ item }: { item: NewsItem }) {
  const host = hostOf(item.url) ?? hostOf(item.sourceUrl)
  const title = <span className="line-clamp-2 text-[15px] font-semibold leading-snug group-hover:text-accent">{item.title}</span>

  return (
    <Card className="flex min-w-0 flex-col overflow-hidden transition-colors hover:border-pine/25">
      {item.thumbnailUrl && (
        <img
          src={item.thumbnailUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-[150px] w-full object-cover"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={cardLabel[item.category] ?? 'neutral'}>{categoryLabel(item.category)}</Badge>
          {item.featured && <Badge tone="accent">Featured</Badge>}
          <span className="ml-auto text-[11px] text-faint">{dateLabel(item.publishedAt)}</span>
        </div>

        <div className="mt-2 min-w-0 flex-1">
          {item.url ? (
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="group block">
              {title}
            </a>
          ) : (
            <div className="group">{title}</div>
          )}
          {item.description && <p className="mt-1.5 line-clamp-3 text-[12.5px] leading-relaxed text-muted">{item.description}</p>}
        </div>

        <div className="mt-3 flex items-center gap-1.5 border-t border-line pt-2.5 text-[11.5px] text-faint">
          <span className="min-w-0 truncate">
            Source: <span className="text-muted">{sourceLabel(item)}</span>
            {host ? ` · ${host}` : ''}
          </span>
          {item.url && (
            <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label="Open story" className="ml-auto text-accent hover:underline">
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
      </div>
    </Card>
  )
}

/**
 * News & Updates: everything stored from active feeds and the admin's manual
 * posts, filterable by category, searchable, and paged through the URL so a
 * filtered view can be shared or reloaded.
 */
export function News() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const category = params.get('category') ?? 'all'
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1)
  const [draft, setDraft] = useState(q)
  useEffect(() => setDraft(q), [q])

  const feed = useNewsFeed({ q, category, page })
  const items = feed.data?.items ?? []
  const total = feed.data?.total ?? 0
  const pageSize = feed.data?.pageSize ?? 12
  const pages = Math.max(1, Math.ceil(total / pageSize))

  const apply = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (!value) next.delete(key)
      else next.set(key, value)
    }
    setParams(next, { replace: true })
  }
  const clear = () => setParams(new URLSearchParams(), { replace: true })
  const filtered = Boolean(q || category !== 'all')

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <PageHeader
        title="News & Updates"
        subtitle="Trail conditions, weather and outdoor stories from across the UAE."
        actions={<span className="text-[12.5px] text-muted">{feed.isLoading ? 'Loading…' : `${total} stor${total === 1 ? 'y' : 'ies'}`}</span>}
      />

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <form
          className="flex flex-1 gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            apply({ q: draft.trim() || null, page: null })
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Search headlines, sources or trail names…"
              aria-label="Search news"
              className="pl-9"
            />
          </div>
          <Button type="submit">Search</Button>
          {filtered && (
            <Button variant="ghost" onClick={clear}>
              Clear
            </Button>
          )}
        </form>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {['all', ...NEWS_CATEGORIES].map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => apply({ category: key === 'all' ? null : key, page: null })}
            className={cx(
              'h-8 rounded-full border px-3 text-[12px] font-medium transition-colors',
              category === key || (key === 'all' && category === 'all')
                ? 'border-pine bg-pine text-white'
                : 'border-line bg-surface text-muted hover:text-fg',
            )}
          >
            {categoryLabel(key)}
          </button>
        ))}
      </div>

      {feed.isLoading ? (
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-[180px] rounded-card" />
          ))}
        </div>
      ) : items.length > 0 ? (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {items.map((item) => (
              <NewsCard key={item.id} item={item} />
            ))}
          </div>

          {pages > 1 && (
            <nav className="mt-6 flex items-center justify-center gap-2" aria-label="News pages">
              <Button size="sm" disabled={page <= 1} onClick={() => apply({ page: String(page - 1) })}>
                <ChevronLeft className="size-3.5" /> Previous
              </Button>
              <span className="px-2 text-[12.5px] text-muted tabular-nums">
                Page {Math.min(page, pages)} of {pages}
              </span>
              <Button size="sm" disabled={page >= pages} onClick={() => apply({ page: String(page + 1) })}>
                Next <ChevronRight className="size-3.5" />
              </Button>
            </nav>
          )}
        </>
      ) : (
        <div className="mt-6">
          <EmptyState
            icon={<Newspaper />}
            title={filtered ? 'No stories match those filters' : 'No news yet'}
            description={
              filtered
                ? 'Try another category or a shorter search.'
                : 'Feed headlines and admin posts appear here once an admin adds a source.'
            }
            action={filtered ? <Button onClick={clear}>Clear filters</Button> : undefined}
          />
        </div>
      )}
    </div>
  )
}