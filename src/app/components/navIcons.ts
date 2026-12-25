import { Box, CalendarDays, Camera, Car, Compass, Gauge, Info, Mountain, Newspaper, ShieldAlert, Star, Trophy, Users } from 'lucide-react'

/**
 * One icon per sidebar destination. Kept next to the shared nav list's keys
 * (`to`) so the sidebar and the Customize site preview draw the same glyphs.
 */
export const NAV_ICONS: Record<string, typeof Compass> = {
  '/': Compass,
  '/hikes': Mountain,
  '/schedule': CalendarDays,
  '/carpool': Car,
  '/social': Star,
  '/news': Newspaper,
  '/hikers': Users,
  '/gallery': Camera,
  '/levels': Gauge,
  '/safety': ShieldAlert,
  '/gear': Box,
  '/admin': ShieldAlert,
  '/reviews': Star,
  '/hall-of-fame': Trophy,
  '/leadership': Users,
  '/about': Info,
}

export function navIcon(to: string): typeof Compass {
  return NAV_ICONS[to] ?? Compass
}
