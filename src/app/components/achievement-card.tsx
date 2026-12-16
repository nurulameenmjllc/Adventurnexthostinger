import { Mountain } from 'lucide-react'
import { Link } from 'react-router'

/**
 * One card in the members' achievement lists. The member endpoint answers with a
 * preview image and no media array, so a card only ever needs that one cover.
 */
export type AchievementCardData = {
  id: string
  title: string
  category?: string | null
  previewImage?: string | null
}

export function AchievementCard({ achievement }: { achievement: AchievementCardData }) {
  return (
    <Link
      to={`/achievements/${achievement.id}`}
      className="group overflow-hidden rounded-card border border-line bg-surface transition-shadow hover:shadow-card"
    >
      {achievement.previewImage ? (
        <img
          src={achievement.previewImage}
          alt={achievement.title}
          className="aspect-[4/3] w-full object-cover"
          loading="lazy"
        />
      ) : (
        <div className="flex aspect-[4/3] items-center justify-center bg-surface-2 text-muted">
          <Mountain className="size-8" />
        </div>
      )}
      <div className="p-3">
        <p className="truncate text-[13px] font-medium group-hover:underline">{achievement.title}</p>
        {achievement.category && <p className="text-[11.5px] text-faint">{achievement.category}</p>}
      </div>
    </Link>
  )
}
