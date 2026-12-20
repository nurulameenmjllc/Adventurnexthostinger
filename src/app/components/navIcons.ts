import { Box, CalendarDays, Camera, Car, Compass, Flag, Footprints, Gauge, Info, Leaf, Mountain, Newspaper, Paintbrush, ShieldAlert, Star, Users } from 'lucide-react'

/**
 * One icon per sidebar destination. Kept next to the shared nav list's keys
 * (`to`) so the sidebar and the Customize site preview draw the same glyphs.
 */
export const NAV_ICONS: Record<string, typeof Compass> = {
  '/': Compass,
  '/hikes': Mountain,
  '/schedule': CalendarDays,
  '/news': Newspaper,
  '/hikers': Users,
  '/logbook': Footprints,
  '/gallery': Camera,
  '/rambler': Flag,
  '/leave-no-trace': Leaf,
  '/levels': Gauge,
  '/safety': ShieldAlert,
  '/entertainment': Paintbrush,
  '/gear': Box,
  '/carpool/utilization': Car,
  '/reviews': Star,
  '/about': Info,
}

export function navIcon(to: string): typeof Compass {
  return NAV_ICONS[to] ?? Compass
}
