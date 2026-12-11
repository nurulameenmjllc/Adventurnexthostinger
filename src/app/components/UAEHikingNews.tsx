import { Compass, MapPin, Mountain, TrendingUp } from 'lucide-react'

import { cx } from '../lib/cx'

/** UAE hiking and trekking news - curated content about hikes, trails, and outdoor activities in the UAE */
const UAE_HIKING_NEWS = [
  {
    id: '1',
    title: 'Jebel Jais Winter Hiking Season Opens',
    date: 'December 2026',
    description: 'The highest peak in the UAE reopens for winter hiking with guided groups and improved trail markers. Perfect for sunrise summit attempts.',
    distance: '12 km',
    elevation: '1,934 m',
    difficulty: 'moderate',
    tag: 'winter',
  },
  {
    id: '2',
    title: 'Wadi Shawka Trail Upgrade',
    date: 'November 2026',
    description: 'New shaded rest areas and upgraded path surfaces make Wadi Shawka more accessible for families and beginner hikers.',
    distance: '8 km',
    elevation: '450 m',
    difficulty: 'easy',
    tag: 'trail-update',
  },
  {
    id: '3',
    title: 'Hatta Mountain Conservation Hike',
    date: 'October 2026',
    description: 'Join the conservation team for a special hike focusing on native flora and fauna. Limited to 20 participants.',
    distance: '10 km',
    elevation: '800 m',
    difficulty: 'moderate',
    tag: 'conservation',
  },
  {
    id: '4',
    title: 'Fossil Rock Desert Trek',
    date: 'September 2026',
    description: 'Experience the prehistoric landscape of Fossil Rock with guided night hiking options and star-gazing evenings.',
    distance: '15 km',
    elevation: '300 m',
    difficulty: 'hard',
    tag: 'desert',
  },
  {
    id: '5',
    title: 'Jebel Al Ahqab Sunset Hike',
    date: 'August 2026',
    description: 'Popular sunset hike with panoramic views of the Hajar mountains. Early booking recommended as spots fill quickly.',
    distance: '6 km',
    elevation: '350 m',
    difficulty: 'easy',
    tag: 'sunset',
  },
]

export function UAEHikingNews() {
  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-sm">
      <h3 className="display text-[15px] font-semibold tracking-[-0.02em] text-fg mb-4">
        <Compass className="size-3 mr-2" /> UAE Hiking News
      </h3>

      <div className="space-y-3 max-h-80 overflow-y-auto">
        {UAE_HIKING_NEWS.map((item) => (
          <div
            key={item.id}
            className="flex items-start gap-3 px-2 py-2 rounded hover:bg-surface-2 transition-colors"
          >
            <div className="w-8 h-8 rounded bg-pine/10 flex items-center justify-center flex-shrink-0">
              <Mountain className="size-4 text-pine" />
            </div>

            <div className="flex-1 min-w-0">
              <p className="font-medium text-[12px] text-fg line-clamp-1">{item.title}</p>
              <p className="text-[10px] text-muted line-clamp-1">
                {item.description}
              </p>
            </div>

            <div className="flex flex-col gap-1 text-[10px] text-muted">
              <span className="flex items-center gap-1">
                <MapPin className="size-3" /> {item.distance}
              </span>
              <span className="flex items-center gap-1">
                <TrendingUp className="size-3" /> {item.elevation}
              </span>
              <span className="flex items-center gap-1">
                <DifficultyChip difficulty={item.difficulty} />
              </span>
              <span className="text-[xxs] capitalize">{item.tag}</span>
            </div>

            <span className="text-[xxs] text-muted/60">{item.date}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Custom difficulty style for the news component */
function DifficultyChip({ difficulty }: { difficulty: string }) {
  const styles: Record<string, string> = {
    easy: 'bg-[#fff7ed] text-[#c2410c]',
    moderate: 'bg-[#ffedd5] text-[#9a3412]',
    hard: 'bg-[#fed7aa] text-[#7c2d12]',
  }
  return (
    <span
      className={cx(
        'inline-flex h-5 items-center gap-1 rounded-full px-2 text-[9px] font-bold uppercase tracking-[0.05em]',
        styles[difficulty] || styles.moderate,
      )}
    >
      {difficulty.charAt(0).toUpperCase() + difficulty.slice(1)}
    </span>
  )
}