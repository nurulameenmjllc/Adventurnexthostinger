import { useTripForecast } from '../lib/forecast'
import { cx } from '../lib/cx'

export function TripHeatBadge({ meetingPoint, region, meetAt, timezone }: { meetingPoint: string | null | undefined; region: string | null | undefined; meetAt: number; timezone?: string | null }) {
  const state = useTripForecast({ meetingPoint, region, meetAt, timezone })

  if (state.status !== 'ready' || !state.heat) return null

  return (
    <span className={cx('inline-flex items-center gap-0.5 rounded-full bg-danger-soft px-2 py-0.5 text-[10.5px] font-semibold text-danger ring-1 ring-inset ring-danger/30')}>
      {state.forecast.maxC}°C – Heat warning
    </span>
  )
}