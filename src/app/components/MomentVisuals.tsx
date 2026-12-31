import { CalendarDays, Clock3, Mountain } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { MOMENT_CATEGORY_LABEL } from '../../shared/moments'
import { cx } from '../lib/cx'
import { formatDateDMY } from '../lib/format'

export function MomentCategoryPill({ category, className }: { category: string; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-accent',
        className,
      )}
    >
      {MOMENT_CATEGORY_LABEL[category] ?? 'Moment'}
    </span>
  )
}

export function MomentDateLabel({
  momentDate,
  publishedAt,
  className,
  withIcon = true,
}: {
  momentDate: number | null
  publishedAt?: number | null
  className?: string
  withIcon?: boolean
}) {
  const ts = momentDate ?? publishedAt ?? null
  if (!ts) return null
  return (
    <span className={cx('inline-flex items-center gap-1.5 text-[11.5px] font-medium text-muted', className)}>
      {withIcon && <CalendarDays className="size-3.5" aria-hidden />}
      {formatDateDMY(ts)}
    </span>
  )
}

/** A clean fallback that is clearly labelled as illustrative, never a real photo. */
export function MomentCover({
  src,
  alt,
  className,
  sizes = '(max-width: 640px) 100vw, 560px',
}: {
  src: string | null
  alt: string
  className?: string
  sizes?: string
}) {
  if (src) {
    return <img src={src} alt={alt} sizes={sizes} loading="lazy" decoding="async" className={cx('h-full w-full object-cover', className)} />
  }
  return (
    <div
      className={cx(
        'relative flex h-full w-full flex-col items-center justify-center gap-2 bg-[linear-gradient(135deg,#0a3248,#155e75_55%,#da6f4d)] text-white',
        className,
      )}
      role="img"
      aria-label={`${alt} (editorial illustration)`}
    >
      <Mountain className="size-8 opacity-70" aria-hidden />
      <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/70">Editorial illustration</span>
    </div>
  )
}

function countdownParts(target: number, at: number) {
  const diff = Math.max(0, target - at)
  const days = Math.floor(diff / 86_400_000)
  const hours = Math.floor((diff % 86_400_000) / 3_600_000)
  const minutes = Math.floor((diff % 3_600_000) / 60_000)
  return { days, hours, minutes, done: diff <= 0 }
}

export function MomentCountdown({ target, className }: { target: number; className?: string }) {
  const [at, setAt] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setAt(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const parts = countdownParts(target, at)
  if (parts.done) return null
  const cells = [
    { label: 'Days', value: parts.days },
    { label: 'Hours', value: parts.hours },
    { label: 'Minutes', value: parts.minutes },
  ]
  return (
    <div className={cx('inline-flex items-center gap-2', className)} aria-label="Countdown to this moment">
      <Clock3 className="size-3.5 text-accent" aria-hidden />
      <div className="flex items-center gap-1.5">
        {cells.map((cell) => (
          <span key={cell.label} className="flex items-baseline gap-1 rounded-tile border border-line bg-surface px-2 py-1">
            <span className="display text-[15px] font-semibold leading-none tabular-nums text-fg">{cell.value}</span>
            <span className="text-[9px] font-semibold uppercase tracking-[0.08em] text-faint">{cell.label}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

export function MomentStory({ body, className }: { body: string; className?: string }) {
  const paragraphs = body
    .split(/\n{2,}|\r\n\r\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  if (paragraphs.length === 0) return null
  return (
    <div className={cx('space-y-4 text-[14px] leading-[1.75] text-fg/90', className)}>
      {paragraphs.map((paragraph, index) => (
        <p key={index} className={cx(index === 0 && 'first-letter:float-left first-letter:mr-2 first-letter:display first-letter:text-[42px] first-letter:font-semibold first-letter:leading-[0.85] first-letter:text-accent')}>
          {paragraph}
        </p>
      ))}
    </div>
  )
}

export function MomentEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-card border border-dashed border-line-strong bg-surface-2/40 p-8 text-center text-[13px] text-muted">
      {children}
    </div>
  )
}
