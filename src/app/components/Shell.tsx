import { ArrowRight, Award, LogOut, Menu as MenuIcon, Settings, ShieldAlert, UserRound, X } from 'lucide-react'
import { Suspense, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'

import { avatarUrl } from '../lib/format'
import { BrandMark } from './Brand'
import { hikingYearsLabelForStored } from '../../shared/hiking-years'
import { isNavGroup, isPageUnpublished, navEntryVisible, navSubmenu, NAV_LINKS, type NavGroup } from '../../shared/navigation'
import { useMe, useSiteContent } from '../lib/api'
import { NotificationBell } from './NotificationBell'
import { MemberNotificationBell } from './MemberNotificationBell'
import { NotificationPopup } from './NotificationPopup'
import { cx } from '../lib/cx'
import { navIcon } from './navIcons'
import { ThemeToggle } from './ThemeToggle'
import { UndertakingPrompt } from './undertaking'
import { Avatar, Spinner } from './ui'

/**
 * A titled group of pages. Its children are always listed: there is no collapse
 * state to keep in step with the route, and five short rows fit the drawer.
 */
function SidebarGroup({
  group,
  drawer,
  content,
  subItemClass,
  isMasterAdmin = false,
}: {
  group: NavGroup
  drawer: boolean
  content: Record<string, string>
  subItemClass: (state: { isActive: boolean }) => string
  isMasterAdmin?: boolean
}) {
  const items = navSubmenu(group, content, isMasterAdmin)
  if (items.length === 0) return null
  return (
    <div className={cx('flex flex-col', drawer ? 'mt-2' : 'mt-3')}>
      <span className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-faint">{group.label}</span>
      <div className={cx('flex flex-col', drawer ? 'gap-0' : 'gap-0.5')}>
        {items.map((item) => (
          <NavLink key={item.to} to={item.to} className={subItemClass}>
            <span className="size-1 shrink-0 rounded-full bg-current opacity-40" aria-hidden />
            <span className="truncate">{item.label}</span>
            {isMasterAdmin && isPageUnpublished(item.key, content) && (
              <span className="ml-auto shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-amber-700 dark:text-amber-300">
                Not Published
              </span>
            )}
          </NavLink>
        ))}
      </div>
    </div>
  )
}

/**
 * A quiet, dismissible reminder for members who left the optional gender field
 * blank, so the master admin's manifest gap list fills without anyone chasing
 * people. Dismissal is remembered per member, not per browser tab.
 */
function GenderPrompt({ sub }: { sub: string }) {
  const key = `trailhead:gender-prompt-dismissed:${sub}`
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(key) === '1'
    } catch {
      return false
    }
  })
  if (dismissed) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-accent/20 bg-accent-soft px-4 py-2 sm:px-6">
      <UserRound className="size-4 shrink-0 text-pine" aria-hidden />
      <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-fg">
        <span className="font-semibold">Help keep hike manifests complete.</span>{' '}
        <span className="text-muted">Your gender is optional — add it in Settings if you'd like.</span>
      </p>
      <Link
        to="/settings#profile-gender"
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[8px] bg-pine px-2.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90"
      >
        Add in Settings <ArrowRight className="size-3.5" aria-hidden />
      </Link>
      <button
        type="button"
        aria-label="Dismiss gender reminder"
        onClick={() => {
          setDismissed(true)
          try {
            window.localStorage.setItem(key, '1')
          } catch {
            /* Private mode: the reminder simply comes back next visit. */
          }
        }}
        className="grid size-7 shrink-0 place-items-center rounded-control text-muted transition-colors hover:bg-raised/50 hover:text-fg"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}

/**
 * The top-left brand: badge, ADVENTUR NEXT and the LIVE • LOVE • HIKE
 * tagline. The name is set a step larger than the controls beside it so
 * the brand reads first; the tagline stays small and muted. On a phone
 * the tagline hides, because the wordmark and the menu button need the
 * width more.
 */
function Wordmark({ name, slot = 'main' }: { name: string; slot?: 'main' | 'mobile' }) {
  const [firstWord, ...restWords] = name.split(' ')
  const rest = restWords.join(' ')
  return (
    <Link to="/" className="group flex min-w-0 items-center gap-3" aria-label="Adventur Next home">
      <BrandMark size={40} slot={slot} className="shrink-0 shadow-card transition-transform group-hover:scale-[1.05]" />
      <span className="min-w-0 flex flex-col leading-none">
        <span className="display block text-[18px] font-bold tracking-[-0.02em] text-pine sm:text-[19px] dark:text-white">
          {firstWord.toUpperCase()}
        </span>
        {rest && (
          <span className="display block text-[18px] font-bold tracking-[-0.02em] text-cta sm:text-[19px]">
            {rest.toUpperCase()}
          </span>
        )}
        <span className="mt-1.5 hidden flex-col items-center gap-0 text-[9px] font-semibold uppercase tracking-[0.24em] text-muted sm:flex">
          <span className="whitespace-nowrap">Live •</span>
          <span className="whitespace-nowrap">Love •</span>
          <span className="whitespace-nowrap">Hike</span>
        </span>
      </span>
    </Link>
  )
}

export function Shell() {
  const { data: me } = useMe()
  const isMasterAdmin = Boolean(me?.user?.isMasterAdmin)
  const { data: site } = useSiteContent()
  const siteName = site?.siteName || 'Adventur Next'
  const [mobileOpen, setMobileOpen] = useState(false)
  const location = useLocation()

  // Prevent document-level scrolling for Shell pages. Only the inner scroll
  // containers (sidebar and main content) should scroll. This fixes double
  // scrollbars, blank areas, and content disappearing during scroll.
  useEffect(() => {
    document.documentElement.classList.add('shell-active')
    return () => {
      document.documentElement.classList.remove('shell-active')
    }
  }, [])
  const needsRegistration = Boolean(me && !me.hiker.registrationComplete) && location.pathname !== '/register'
  // Registration is the louder message; once that is done, the gender gap
  // is the next thing this member needs. Never on the Settings page itself,
  // where the field is already in front of them. Master admins are excluded.
  const needsGender = Boolean(
    me &&
      me.hiker.registrationComplete &&
      !me.hiker.gender &&
      !me.user.isAdmin &&
      location.pathname !== '/register' &&
      location.pathname !== '/settings',
  )

  useEffect(() => setMobileOpen(false), [location.pathname])

  // The drawer runs shorter rows and tighter gaps than the desktop sidebar,
  // which has height to spare. The nested All About Hiking pages make the menu
  // taller than a 320x620 screen, which is what the drawer's scroll area is
  // for; the compact rows still keep most of it in view.
  const navItem = (drawer: boolean) => ({ isActive }: { isActive: boolean }) =>
    cx(
      'flex items-center gap-2.5 rounded-control px-2.5 font-medium transition-colors',
      drawer ? 'h-8 text-[13px]' : 'h-9 text-[13.5px]',
      isActive ? 'bg-surface text-fg shadow-card' : 'text-muted hover:bg-raised/50 hover:text-fg',
    )

  const navSubItem = (drawer: boolean) => ({ isActive }: { isActive: boolean }) =>
    cx(
      'flex items-center gap-2 rounded-control px-2.5 font-medium transition-colors',
      drawer ? 'h-7 text-[12px]' : 'h-8 text-[12.5px]',
      isActive ? 'text-fg' : 'text-muted hover:bg-raised/50 hover:text-fg',
    )

  // `drawer` reserves room for the close button that only the mobile drawer has.
  const sidebar = (drawer = false) => (
    <div className={cx('flex flex-col px-3.5', drawer ? 'min-h-full py-2.5' : 'py-4')}>
      <div className={cx('flex items-center justify-between', drawer ? 'pl-2 pr-10' : 'px-1.5')}>
        <Wordmark name={siteName} />
        {!drawer && <MemberNotificationBell />}
        {(me?.user.isAdmin || me?.user.isMasterAdmin) && !drawer && <NotificationBell />}
      </div>

      {me?.user.isAdmin && (
        <Link
          to="/schedule?plan=1"
          className={cx(
            'flex items-center justify-center gap-1.5 rounded-control bg-cta text-[13px] font-semibold text-cta-ink shadow-[0_8px_18px_-12px_rgb(234_88_12/0.9)] transition-colors hover:bg-cta-2',
            drawer ? 'mt-2.5 h-8' : 'mt-5 h-9',
          )}
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M12 5v14M5 12h14" />
          </svg>
          Plan a hike
        </Link>
      )}

      <nav className={cx('flex flex-col', drawer ? 'mt-3 gap-0' : 'mt-5 gap-0.5')}>
        {NAV_LINKS.filter((entry) => navEntryVisible(entry, site ?? {}, isMasterAdmin) && (!(entry as { adminOnly?: boolean }).adminOnly || Boolean(me?.user?.isAdmin))).map((entry) => {
          if (isNavGroup(entry)) {
            return <SidebarGroup key={entry.label} group={entry} drawer={drawer} content={site ?? {}} subItemClass={navSubItem(drawer)} isMasterAdmin={isMasterAdmin} />
          }
          const Icon = navIcon(entry.to)
          const featured = (entry as { featured?: boolean }).featured
          return (
            <NavLink key={entry.to} to={entry.to} end={entry.end} className={({ isActive }) => cx('flex items-center gap-2.5 rounded-control px-2.5 font-medium transition-colors', drawer ? 'h-8 text-[13px]' : 'h-9 text-[13.5px]', featured ? (isActive ? 'bg-[#17352a] text-[#f6f1e4] shadow-[inset_0_0_0_1px_rgba(201,178,115,0.65)]' : 'bg-[#17352a]/85 text-[#e9d9a8] hover:bg-[#17352a] hover:text-[#f6f1e4]') : (isActive ? 'bg-surface text-fg shadow-card' : 'text-muted hover:bg-raised/50 hover:text-fg'))}>
              <Icon className="size-4 shrink-0" />
              {entry.labelKey ? site?.[entry.labelKey] || entry.label : entry.label}
              {isMasterAdmin && isPageUnpublished((entry as { key?: string }).key, site ?? {}) && (
                <span className="ml-auto shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-amber-700 dark:text-amber-300">
                  Not Published
                </span>
              )}
              {featured && <span className="ml-auto text-[9px] font-bold uppercase tracking-[0.14em] text-[#c9b273]" aria-hidden>★</span>}
            </NavLink>
          )
        })}
      </nav>

      {/* Divider so the utility links read as a separate group, not more menu
          items, especially when the drawer is short. */}
      <div className={cx('mt-auto flex flex-col border-t border-line', drawer ? 'gap-0 pt-2.5' : 'gap-0.5 pt-4')}>
        {/* Appearance sits with the utility rows, one tap from any page. */}
        <div className={cx('flex items-center justify-between gap-2 px-1.5', drawer ? 'h-8' : 'h-9')}>
          <span className="text-[12.5px] font-medium text-muted">Appearance</span>
          <ThemeToggle compact={drawer} />
        </div>
        {me?.user.isAdmin && (
          <NavLink to="/admin" className={navItem(drawer)}>
            <ShieldAlert className="size-4" /> Admin Panel
          </NavLink>
        )}
        <NavLink to="/settings" className={navItem(drawer)}>
          <Settings className="size-4" /> Settings
        </NavLink>
        <NavLink to="/passport" className={navItem(drawer)}>
          <Award className="size-4" /> My Adventure Passport
        </NavLink>
        {me && (
          <div className="mt-1 flex items-center gap-1.5">
            <Link
              to={`/hikers/${encodeURIComponent(me.hiker.sub)}`}
              className={cx(
                'flex min-w-0 flex-1 items-center gap-2.5 rounded-control px-1.5 transition-colors hover:bg-raised/50',
                drawer ? 'min-h-11 py-1' : 'py-2',
              )}
            >
              <Avatar name={me.hiker.name} hue={me.hiker.hue} src={avatarUrl(me.hiker) ?? me.hiker.picture} size={drawer ? 26 : 30} />
              <span className="min-w-0">
                <span className={cx('block text-[13px] font-medium', drawer ? 'truncate' : 'break-words leading-snug')}>{me.hiker.name}</span>
                {!drawer && hikingYearsLabelForStored(me.hiker.hikingYears) && <span className="block truncate text-[11.5px] text-faint">{hikingYearsLabelForStored(me.hiker.hikingYears)}</span>}
              </span>
            </Link>
            {(me.capabilities.auth === 'freebuff' || me.capabilities.auth === 'local') && (
              <form method="post" action={me.capabilities.auth === 'local' ? '/auth/local/signout' : '/auth/freebuff/signout'} className="shrink-0">
                <input type="hidden" name="returnTo" value="/" />
                <button
                  type="submit"
                  className={cx(
                    'flex items-center justify-center rounded-control font-medium text-muted transition-colors hover:bg-raised/50 hover:text-fg',
                    drawer ? 'min-h-11 gap-1.5 px-3 text-[13px]' : 'flex-col gap-0.5 px-1 py-1.5 text-[11px] leading-none',
                  )}
                >
                  <LogOut className="size-4 shrink-0" aria-hidden />
                  <span>Sign out</span>
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  )

      return (
    <div className="flex h-screen overflow-hidden">
      <aside className="hidden w-[236px] shrink-0 overflow-x-hidden overflow-y-auto border-r border-line/70 lg:sticky lg:top-0 lg:block lg:max-h-screen">{sidebar()}</aside>

      {/* Frosted glass bar: the trail photo behind it stays readable as colour
          while the wordmark and controls keep their contrast. */}
      <div className="fixed inset-x-0 top-0 z-30 flex h-12 items-center justify-between gap-2 border-b border-line/70 bg-bg/72 px-3 backdrop-blur-xl backdrop-saturate-150 lg:hidden">
        <button type="button" aria-label="Open menu" onClick={() => setMobileOpen(true)} className="grid size-9 shrink-0 place-items-center rounded-control transition-colors hover:bg-raised/50">
          <MenuIcon className="size-5" />
        </button>
        <div className="flex min-w-0 flex-1 justify-center px-2">
          <Wordmark name={siteName} slot="mobile" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {<MemberNotificationBell />}
          {(me?.user.isAdmin || me?.user.isMasterAdmin) && <NotificationBell />}
          <ThemeToggle compact />
          <Link to={`/hikers/${encodeURIComponent(me?.hiker.sub ?? '')}`} aria-label="Your profile" className="grid size-8 place-items-center">
            {me ? <Avatar name={me.hiker.name} hue={me.hiker.hue} src={avatarUrl(me.hiker) ?? me.hiker.picture} size={26} /> : <span className="size-6" />}
          </Link>
        </div>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setMobileOpen(false)}>
          <div className="absolute inset-0 bg-fg/30 backdrop-blur-sm" />
          <aside className="absolute inset-y-0 left-0 w-[280px] bg-bg shadow-dialog" onClick={(e) => e.stopPropagation()}>
            <button type="button" aria-label="Close menu" onClick={() => setMobileOpen(false)} className="absolute right-2 top-3 z-10 grid size-9 place-items-center rounded-control">
              <X className="size-5" />
            </button>
            {/* Sidebar scroll area. The aside has sticky positioning and
                max-h-screen, so this scroll area is only used when the menu
                items are taller than the viewport. */}
            <div className="h-full overflow-y-auto overscroll-contain">{sidebar(true)}</div>
          </aside>
        </div>
      )}

      {/* Main content and footer share the right-hand column, so the footer
          sits below the page on every screen size instead of beside it and
          taking width from the mobile content. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <main className="flex min-h-0 min-w-0 flex-1 flex-col pt-12 lg:p-2 lg:pl-0 lg:pt-2">
        <div className="scrollbar-thin min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-surface lg:rounded-card lg:border lg:border-line">
          {needsRegistration && (
            <div className="sticky top-0 z-20 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-warning/25 bg-warning-soft px-4 py-2 sm:px-6">
              <ShieldAlert className="size-4 shrink-0 text-warning" />
              <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-fg">
                <span className="font-semibold">Your member registration is incomplete.</span>{' '}
                <span className="text-muted">Add your phone and emergency contact so hike leaders can reach someone if needed.</span>
              </p>
              <Link
                to="/register"
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[8px] bg-warning px-2.5 text-[12px] font-semibold text-warning-ink transition-opacity hover:opacity-90"
              >
                Complete registration <ArrowRight className="size-3.5" />
              </Link>
            </div>
          )}
          {needsGender && me && <GenderPrompt sub={me.hiker.sub} />}
          <UndertakingPrompt />
          <Suspense
            fallback={
              <div className="grid min-h-[50vh] place-items-center">
                <Spinner />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </div>
      </main>
      <footer className="shrink-0 border-t border-line bg-surface px-4 py-3 text-center text-[11.5px] text-muted sm:px-6">
        <nav aria-label="Footer" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <Link to="/about" className="hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">About</Link>
          <Link to="/contact" className="hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">Contact</Link>
          <Link to="/privacy" className="hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">Privacy</Link>
          <Link to="/terms" className="hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">Terms</Link>
        </nav>
      </footer>
      </div>
      <NotificationPopup />
    </div>
  )
}