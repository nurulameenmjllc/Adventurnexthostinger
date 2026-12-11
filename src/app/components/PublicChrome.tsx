import { ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router'

import {
  isNavGroup,
  navEntryVisible,
  navSubmenu,
  PUBLIC_NAV,
  type NavLink as SharedNavLink,
} from '../../shared/navigation'
import { useSiteContent } from '../lib/api'
import { useAuthMode } from '../lib/local-auth'
import { BrandMark } from './Brand'
import { Badge } from './ui'

/**
 * The chrome around every page a visitor can read without an account. It is the
 * signed-out counterpart of the member Shell: the same wordmark and the same
 * page set, minus the tools that need a session, plus the sign-in prompts.
 */
/**
 * Sign in and come back to `returnTo`. The auth callback keeps the path, the
 * query and the hash, so a link such as /schedule/abc?claim=waitlist still
 * carries the waitlist offer when the member returns.
 * On the Hostinger copy (LOCAL_AUTH=on) the sign-in page itself carries the
 * email and password form, so the link goes there instead of to Freebuff.
 */
export function signInHref(returnTo: string, mode?: string) {
  if (mode === 'local') return `/signin?returnTo=${encodeURIComponent(returnTo)}`
  return `/auth/freebuff/signin?returnTo=${encodeURIComponent(returnTo)}`
}

export const REGISTER = signInHref('/register')

function PublicNavItem({ link, className = 'px-2.5' }: { link: SharedNavLink; className?: string }) {
  return (
    <NavLink
      to={link.to}
      end={link.end}
      className={({ isActive }) =>
        `inline-flex h-8 shrink-0 items-center rounded-control text-[12.5px] font-medium transition-colors ${className} ${
          isActive ? 'bg-surface-2 text-fg' : 'text-muted hover:text-fg'
        }`
      }
    >
      {link.label}
    </NavLink>
  )
}

export function PublicChrome({
  children,
  home = '/schedule',
  wide = false,
}: {
  children: ReactNode
  home?: string
  /** Pages that bring their own padding and max width; skip the reading column. */
  wide?: boolean
}) {
  // The header is the signed-out view, but the menu toggles are the admin's, so
  // it draws the same entries the sidebar does and hides the ones they hid.
  const { data: site } = useSiteContent()
  const { data: authMode } = useAuthMode()
  const location = useLocation()
  const signIn = signInHref(`${location.pathname}${location.search}`, authMode)
  const register = signInHref('/register', authMode)
  const content = site ?? {}
  const entries = PUBLIC_NAV.filter((entry) => navEntryVisible(entry, content))

  return (
    <div className="flex min-h-full flex-col bg-bg text-fg">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-[1120px] items-center gap-3 px-4 sm:px-6">
          <Link to={home} className="flex min-w-0 items-center gap-2.5">
            <BrandMark size={30} />
            <span className="display truncate text-[15.5px] font-semibold">Adventur Next</span>
          </Link>
          <Badge tone="neutral" className="hidden sm:inline-flex">
            Read-only
          </Badge>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <a
              href={signIn}
              className="inline-flex h-8 items-center rounded-control border border-line-strong bg-surface px-3 text-[12.5px] font-medium transition-colors hover:bg-surface-2"
            >
              Member log in
            </a>
            <a
              href={register}
              className="inline-flex h-8 items-center rounded-control bg-pine px-3 text-[12.5px] font-medium text-white transition-colors hover:bg-pine-2"
            >
              Join the club
            </a>
          </div>
        </div>
        {/* The same page set as the member sidebar, in one scrolling row so a
            visitor can reach any of it on the smallest phone. */}
        {entries.length > 0 && (
          <nav className="mx-auto w-full max-w-[1120px] overflow-x-auto px-4 pb-2 sm:px-6">
            <div className="flex items-center gap-1">
              {entries.map((entry) => {
                if (isNavGroup(entry)) {
                  return (
                    // Nested pages run a little tighter than the top-level links so
                    // the whole row still fits a 1440 screen without scrolling.
                    <div key={entry.label} className="flex shrink-0 items-center gap-0.5">
                      <span className="pl-1 pr-1 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-faint">
                        {entry.label}
                      </span>
                      {navSubmenu(entry, content).map((link) => (
                        <PublicNavItem key={link.to} link={link} className="px-2" />
                      ))}
                    </div>
                  )
                }
                return <PublicNavItem key={entry.to} link={entry} />
              })}
            </div>
          </nav>
        )}
      </header>

      <main className={wide ? 'min-w-0 flex-1' : 'mx-auto w-full max-w-[1120px] flex-1 px-4 py-8 sm:px-6'}>{children}</main>

      <footer className="border-t border-line bg-surface px-4 py-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-[1120px] flex-wrap items-center justify-between gap-3">
          <p className="max-w-xl text-[12.5px] leading-relaxed text-muted">
            This is the public window on Adventur Next: you can read the schedule, the news, the hikers and the club's guides
            without signing in. RSVPing, the hiker roster's contact details, the logbook and the private galleries are for
            members.
          </p>
          <a href={register} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-accent">
            Register as a member <ArrowRight className="size-3.5" />
          </a>
        </div>
      </footer>
    </div>
  )
}
