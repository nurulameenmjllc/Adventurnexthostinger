import { cx } from '../lib/cx'
import { useBrand, useSiteContent } from '../lib/api'

const DEFAULT_MARK = '/brand/adventur-next-mark.svg'

/** The site mark. Uses the admin-configured logo image when set, otherwise the default emblem. */
export function BrandMark({ size = 32, className }: { size?: number; className?: string }) {
  const { data } = useBrand()
  const custom = data?.logoUrl ?? null
  if (custom) {
    return (
      <img
        src={custom}
        alt="Adventur Next"
        height={size}
        draggable={false}
        className={cx('block w-auto max-w-[220px] shrink-0 select-none object-contain', className, 'transition-transform hover:scale-[1.05]')}
        style={{ height: size }}
      />
    )
  }
  return (
    <img
      src={DEFAULT_MARK}
      alt=""
      width={Math.round(size * (600 / 420))}
      height={size}
      draggable={false}
      aria-hidden
      className={cx('shrink-0 select-none', className, 'transition-transform hover:scale-[1.05]')}
    />
  )
}

/** Emblem, wordmark and tagline rule, as one stacked lockup. */
export function BrandLockup({
  markSize = 72,
  tone = 'default',
  className,
  hideMark,
  hideWordmark,
  hideTagline,
  wordmarkClassName,
  wordmarkSize,
}: {
  markSize?: number
  tone?: 'default' | 'inverse'
  className?: string
  /** Drops the emblem and shows the wordmark on its own. */
  hideMark?: boolean
  /** Drops the wordmark and keeps the emblem (and tagline). */
  hideWordmark?: boolean
  /** Hides the tagline rule beneath the lockup. */
  hideTagline?: boolean
  wordmarkClassName?: string
  /** Largest wordmark size in px; it scales down on narrow screens. */
  wordmarkSize?: number
}) {
  const inverse = tone === 'inverse'
  const { data: site } = useSiteContent()
  const name = site?.siteName?.trim() || 'Adventur Next'
  const [firstWord, ...restWords] = name.split(' ')
  const tagline = site?.tagline?.trim() || 'Live • Love • Hike'
  return (
    <div className={cx('flex flex-col items-center text-center', className)}>
      {!hideMark && <BrandMark size={markSize} />}
      {!hideWordmark && (
        <p
          style={
            wordmarkSize
              ? { fontSize: `clamp(${Math.round(wordmarkSize * 0.5)}px, 8.5vw, ${wordmarkSize}px)` }
              : undefined
          }
          className={cx(
            'whitespace-nowrap font-extrabold uppercase leading-none',
            'bg-gradient-to-r from-pine via-accent to-info bg-clip-text text-transparent',
            'drop-shadow-[0_2px_8px_rgba(21,128,61,0.25)]',
            hideMark ? 'tracking-[0.01em]' : 'mt-3 text-[21px] tracking-[-0.01em]',
            wordmarkClassName,
            inverse && 'from-white via-emerald-200 to-blue-200',
          )}
        >
          {firstWord}
          {restWords.length > 0 && <span className="text-transparent bg-gradient-to-r from-accent to-info bg-clip-text"> {restWords.join(' ')}</span>}
        </p>
      )}
      {!hideTagline && (
        <div
          className={cx(
            'mt-2.5 flex w-full items-center gap-2 whitespace-nowrap text-[8.5px] font-semibold uppercase tracking-[0.22em]',
            inverse ? 'text-white/60' : 'text-muted',
          )}
        >
          <span className={cx('h-px flex-1', inverse ? 'bg-white/30' : 'bg-line-strong')} />
          {tagline}
          <span className={cx('h-px flex-1', inverse ? 'bg-white/30' : 'bg-line-strong')} />
        </div>
      )}
    </div>
  )
}
