import { CalendarPlus } from 'lucide-react'

/**
 * The download link for a hike's calendar file. The file comes from the public
 * API, so it is the same link in the member page and in the signed-out window,
 * and what it saves works with no account and no signal.
 */
export function AddToCalendarLink({ tripId, compact = false }: { tripId: string; compact?: boolean }) {
  return (
    <a
      href={`/api/public/trips/${encodeURIComponent(tripId)}/calendar.ics`}
      download
      title="Download the meet time as a calendar file (.ics)"
      className={
        compact
          ? 'inline-flex h-7 shrink-0 items-center gap-1 rounded-[7px] border border-line bg-surface-2 px-2 text-[11.5px] font-semibold text-muted transition-colors hover:border-accent/40 hover:text-accent'
          : 'mt-1 inline-flex items-center gap-1.5 rounded-control border border-line bg-surface-2 px-2.5 py-1.5 text-[12px] font-semibold text-muted transition-colors hover:border-accent/40 hover:text-accent'
      }
    >
      <CalendarPlus className="size-3" aria-hidden />
      {compact ? 'Calendar' : 'Add to calendar'}
    </a>
  )
}
