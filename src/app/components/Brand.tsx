import { useState } from 'react'

import { cx } from '../lib/cx'
import { useBrand, useSiteContent } from '../lib/api'

const DEFAULT_MARK = '/brand/adventur-next-mark.svg'

/**
 * The site mark. Uses the admin-configured logo image when set, otherwise the
 * default badge. The custom image keeps its aspect ratio but is capped in
 * height and width, so a missing or very wide upload cannot push the
 * wordmark out of the header. If the custom file cannot load (for example
 * its media file did not come across in a backup), the default badge shows
 * instead of a broken-image icon.
 */
export function BrandMark({
  size = 32,
  className,
  slot = 'main',
}: {
  size?: number
  className?: string
  /** Which managed logo to show: header, phone header, or sign-in page. */
  slot?: 'main' | 'mobile' | 'login'
}) {
  const { data } = useBrand()
  const custom =
    slot === 'mobile' ? (data?.mobileLogoUrl ?? data?.logoUrl ?? null)
    : slot === 'login' ? (data?.loginLogoUrl ?? data?.logoUrl ?? null)
    : (data?.logoUrl ?? null)
  const [broken, setBroken] = useState(false)
  if (custom && !broken) {
    return (
      <img
        src={custom}
        alt="Adventur Next"
        height={size}
        draggable={false}
        onError={() => setBroken(true)}
        className={cx('block h-auto w-auto shrink-0 select-none object-contain', className, 'transition-transform hover:scale-[1.05]')}
        style={{ height: size, maxWidth: Math.max(size * 2.5, 160) }}
      />
    )
  }
  return (
    <img
      src={DEFAULT_MARK}
      alt=""
      width={size}
      height={size}
      draggable={false}
      aria-hidden
      className={cx('shrink-0 select-none', className, 'transition-transform hover:scale-[1.05]')}
    />
  )
}

/**
 * Emblem, wordmark and tagline rule, as one stacked lockup.
 *
 * The wordmark takes two colours: the deep pine of the badge for the first
 * word, terracotta for the rest, so the name stays readable on the light
 * mist paper and in dark mode. On an inverse (dark photo) background the
 * second word switches to sun sand. The tagline is the fixed club tagline;
 * content edits to it are ignored so the brand stays the same everywhere.
 */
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
  const tagline = 'Live • Love • Hike'
  // One name, two colours: pine for the first word, terracotta for the rest.
  // The fallback name splits the same way, so the lockup never depends on the
  // content service having answered.
  const primary = firstWord.toUpperCase()
  const rest = restWords.join(' ').toUpperCase()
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
            inverse ? 'text-white' : 'text-pine',
            'drop-shadow-[0_2px_8px_rgba(10,50,72,0.18)]',
            hideMark ? 'tracking-[0.01em]' : 'mt-3 text-[21px] tracking-[-0.01em]',
            wordmarkClassName,
          )}
        >
          {primary}
          {rest && <span className={inverse ? 'text-sand' : 'text-cta'}> {rest}</span>}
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
