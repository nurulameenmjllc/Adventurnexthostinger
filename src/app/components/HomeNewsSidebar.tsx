import { ExternalLink, Newspaper } from 'lucide-react'
import { Link } from 'react-router'

import { useNews, type NewsItem } from '../lib/api'
import { curateSidebarNews } from '../lib/sidebar-news'
import { Card, Skeleton } from './ui'

const CATEGORY_LABEL: Record<string, string> = {
  hiking: 'Hiking',
  trekking: 'Trekking',
  weather: 'Weather',
  safety: 'Safety',
  alerts: 'Alerts',
  general: 'News',
}

/** "2h ago" — long enough for a feed item, short enough for a sidebar. */
function ageLabel(ms: number): string {
  if (!ms) return 'Just now'
  const diff = Date.now() - ms
  if (diff < 60_000) return 'Just now'
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

function NewsRow({ item }: { item: NewsItem }) {
  const label = CATEGORY_LABEL[item.category] ?? 'News'
  const body = (
    <>
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-accent">
        <span>{label}</span>
        {item.sourceName && (
          <>
            <span className="text-faint">·</span>
            <span className="truncate text-faint normal-case tracking-normal">{item.sourceName}</span>
          </>
        )}
      </div>
      <p className="mt-0.5 line-clamp-2 text-[12.5px] font-medium leading-snug text-fg group-hover:text-accent">{item.title}</p>
      <p className="mt-1 flex items-center gap-1.5 text-[11px] text-faint">
        {ageLabel(item.publishedAt)}
        {item.url && <ExternalLink className="size-3" aria-hidden />}
      </p>
    </>
  )
  const content = item.thumbnailUrl ? (
    <div className="flex gap-2.5">
      <div className="mt-0.5 size-14 shrink-0 overflow-hidden rounded-md bg-surface-2">
        <img
          src={item.thumbnailUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={(event) => {
            const frame = event.currentTarget.parentElement
            if (frame) frame.style.display = 'none'
          }}
        />
      </div>
      <div className="min-w-0 flex-1">{body}</div>
    </div>
  ) : (
    body
  )

  return (
    <li>
      {item.url ? (
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="group -mx-2 block rounded-tile px-2 py-2.5 transition-colors hover:bg-surface-2"
        >
          {content}
        </a>
      ) : (
        <div className="py-2.5">{content}</div>
      )}
    </li>
  )
}

/**
 * Home news sidebar: the stored RSS articles and admin posts, read from the
 * public news endpoint. The endpoint returns the newest outdoor headlines;
 * curateSidebarNews decides which of them earn a slot here.
 */
export function HomeNewsSidebar() {
  const news = useNews()
  const items = curateSidebarNews(news.data?.items ?? [])

  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="display flex items-center gap-2 text-[20px] font-semibold tracking-[-0.025em] text-fg sm:text-[22px]">
            <Newspaper className="size-4 text-accent" aria-hidden /> UAE Outdoor News
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">Trails, weather and safety from around the Emirates.</p>
        </div>
        <Link to="/news" className="text-[12.5px] font-semibold text-accent transition-colors hover:text-pine">
          All news
        </Link>
      </div>

      {news.isLoading ? (
        <div className="mt-3 space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : items.length > 0 ? (
        <ul className="mt-2 divide-y divide-line">
          {items.map((item) => (
            <NewsRow key={item.id} item={item} />
          ))}
        </ul>
      ) : news.isError ? (
        <p className="mt-3 text-[12px] text-muted">News is unavailable right now.</p>
      ) : news.data?.items.length ? (
        <p className="mt-3 rounded-tile border border-line bg-surface-2 px-3 py-3 text-[12px] leading-relaxed text-muted">
          No recent outdoor headlines right now. Older stories are on the{' '}
          <Link to="/news" className="font-medium text-accent hover:underline">
            news page
          </Link>
          .
        </p>
      ) : (
        <p className="mt-3 rounded-tile border border-line bg-surface-2 px-3 py-3 text-[12px] leading-relaxed text-muted">
          No news yet. Outdoor headlines appear here once an admin adds a feed.
        </p>
      )}
    </Card>
  )
}
