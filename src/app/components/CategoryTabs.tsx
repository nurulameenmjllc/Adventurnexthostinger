import { cx } from '../lib/cx'
import { TRIP_CATEGORY_TAB_LABEL, TRIP_CATEGORY_TABS, type TripCategory } from '../../shared/types'

/**
 * The three lists the club keeps — hikes, urban hikes, other social events —
 * as one strip. The member and public schedules show the same control, so it
 * lives here rather than twice.
 *
 * Each list carries its own colour — pine for hikes, blue for urban hikes,
 * orange for social events — so the reader can tell which list they are on at a
 * glance instead of reading three similar labels. The tones are theme tokens, so
 * they follow light and dark mode with the rest of the site.
 */
const TONES: Record<TripCategory, { idle: string; active: string; dot: string }> = {
  hike: {
    idle: 'text-pine hover:bg-surface',
    active: 'bg-accent-soft text-pine ring-1 ring-pine/30',
    dot: 'bg-pine',
  },
  urban: {
    idle: 'text-info hover:bg-surface',
    active: 'bg-info-soft text-info ring-1 ring-info/30',
    dot: 'bg-info',
  },
  social: {
    idle: 'text-cta hover:bg-surface',
    active: 'bg-sand text-cta ring-1 ring-cta/30',
    dot: 'bg-cta',
  },
}

export function CategoryTabs({
  value,
  onChange,
}: {
  value: TripCategory
  onChange: (next: TripCategory) => void
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-control bg-surface-2 p-1" role="tablist" aria-label="What is on the schedule">
      {TRIP_CATEGORY_TABS.map((key) => {
        const tone = TONES[key]
        const active = value === key
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(key)}
            className={cx(
              'inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[12.5px] transition-colors',
              active ? cx('font-semibold shadow-sm', tone.active) : cx('font-medium', tone.idle),
            )}
          >
            <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', tone.dot)} />
            {TRIP_CATEGORY_TAB_LABEL[key]}
          </button>
        )
      })}
    </div>
  )
}
