import { Clock, TrendingUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { cx } from '../lib/cx'
import { duration, hikedOnLabel, km, metres, timeOfDayIn, zoneLabel } from '../lib/format'
import { DIFFICULTY_LABEL, type LogEntry } from '../../shared/types'
import { Avatar } from './ui'
import { Stars } from './trail'

export function LogRow({
  entry,
  showHiker = true,
  actions,
  className,
}: {
  entry: LogEntry
  showHiker?: boolean
  actions?: ReactNode
  className?: string
}) {
  const avatarSrc = entry.hikerAvatarKey ? `/api/avatars/${encodeURIComponent(entry.hikerSub)}` : entry.hikerPicture
  return (
    <li className={cx('flex gap-3 py-4', className)}>
      {showHiker ? (
        <Link to={`/hikers/${encodeURIComponent(entry.hikerSub)}`} className="mt-0.5 shrink-0">
          <Avatar name={entry.hikerName} hue={entry.hikerHue} src={avatarSrc} size={32} />
        </Link>
      ) : (
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[10px] bg-accent-soft text-accent">
          <TrendingUp className="size-4" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] leading-snug">
              {showHiker && (
                <>
                  <Link to={`/hikers/${encodeURIComponent(entry.hikerSub)}`} className="font-medium hover:underline">
                    {entry.hikerName}
                  </Link>
                  <span className="text-muted"> hiked </span>
                </>
              )}
              {entry.trailId ? (
                <Link to={`/hikes/${entry.trailId}`} className="font-medium hover:underline">
                  {entry.trailName}
                </Link>
              ) : (
                <span className="font-medium">{entry.trailName}</span>
              )}
            </p>
            <p className="mt-0.5 text-[12px] text-faint">
              {hikedOnLabel(entry.hikedOn)}
              {entry.tripMeetAt ? (
                <>
                  {" · "}
                  {timeOfDayIn(entry.tripMeetAt, entry.tripTimezone)}
                  {entry.tripTimezone ? ` ${zoneLabel(entry.tripTimezone, entry.tripMeetAt)}` : ''}
                </>
              ) : null}
              {entry.conditions ? ` · ${entry.conditions}` : ''}
            </p>
          </div>
          {actions}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
          <span className="inline-flex items-center gap-1">
            <RouteIcon /> {km(entry.distanceKm)}
          </span>
          <span className="inline-flex items-center gap-1">
            <TrendingUp className="size-3.5" /> {metres(entry.elevationM)}
          </span>
          {entry.difficulty && <span className="rounded-[6px] bg-surface-2 px-1.5 py-0.5 text-[10.5px] font-medium">{DIFFICULTY_LABEL[entry.difficulty]}</span>}
          {entry.region && <span className="truncate">{entry.region}</span>}
          {entry.durationMin > 0 && (
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3.5" /> {duration(entry.durationMin)}
            </span>
          )}
          {entry.rating > 0 && <Stars value={entry.rating} size={12} />}
        </div>
        {entry.notes && <p className="mt-2 text-[13px] leading-relaxed text-fg/75">{entry.notes}</p>}
      </div>
    </li>
  )
}

function RouteIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <circle cx="6" cy="19" r="2.2" />
      <circle cx="18" cy="5" r="2.2" />
      <path d="M8.2 19h4.3a3 3 0 0 0 0-6H11a3 3 0 0 1 0-6h4.8" />
    </svg>
  )
}
