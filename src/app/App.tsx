import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Component, lazy, Suspense, useEffect, type ComponentType, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'

import { PublicChrome } from './components/PublicChrome'
import { Shell } from './components/Shell'
import { Spinner, ToastProvider } from './components/ui'
import { ApiError, useMe, useSiteContent } from './lib/api'
import { PublicViewProvider } from './lib/publicView'
import { reportClientError } from './lib/monitoring'
import { applyTheme } from './lib/theme'
import { watchForNewBuild } from './lib/version-check'
import { ResetPassword, SetupNeeded, SignIn } from './pages/SignIn'
type PageModule = { default: ComponentType<Record<string, never>> }
type PageLoader = () => Promise<PageModule>

// Each page is its own chunk, so the first visit only downloads the shell, the
// home page and the page you navigate to. The loaders live in one map as well,
// so a link the pointer or keyboard merely touches can warm its chunk first: the
// click then swaps the screen instead of waiting on a download.
const loaders = {
  home: () => import('./pages/Home').then((m) => ({ default: m.Home })),
  trails: () => import('./pages/Trails').then((m) => ({ default: m.Trails })),
  trailDetail: () => import('./pages/TrailDetail').then((m) => ({ default: m.TrailDetail })),
  schedule: () => import('./pages/Schedule').then((m) => ({ default: m.Schedule })),
  news: () => import('./pages/News').then((m) => ({ default: m.News })),
  tripDetail: () => import('./pages/TripDetail').then((m) => ({ default: m.TripDetail })),
  hikers: () => import('./pages/Hikers').then((m) => ({ default: m.Hikers })),
  hikerProfile: () => import('./pages/HikerProfile').then((m) => ({ default: m.HikerProfile })),
  logbook: () => import('./pages/Logbook').then((m) => ({ default: m.Logbook })),
  gallery: () => import('./pages/PhotoGallery').then((m) => ({ default: m.PhotoGallery })),
  achievements: () => import('./pages/Achievements').then((m) => ({ default: m.Achievements })),
  social: () => import('./pages/Social').then((m) => ({ default: m.Social })),
  levels: () => import('./pages/HikingLevels').then((m) => ({ default: m.HikingLevels })),
  leadership: () => import('./pages/Leadership').then((m) => ({ default: m.Leadership })),
  reviews: () => import('./pages/Reviews').then((m) => ({ default: m.Reviews })),
  safety: () => import('./pages/SafetyCenter').then((m) => ({ default: m.SafetyCenter })),
  entertainment: () => import('./pages/Entertainment').then((m) => ({ default: m.Entertainment })),
  trailblazers: () => import('./pages/Trailblazers').then((m) => ({ default: m.Trailblazers })),
  gear: () => import('./pages/GearGuide').then((m) => ({ default: m.GearGuide })),
  about: () => import('./pages/About').then((m) => ({ default: m.About })),
  register: () => import('./pages/Register').then((m) => ({ default: m.Register })),
  settings: () => import('./pages/Settings').then((m) => ({ default: m.Settings })),
  discover: () => import('./pages/Discover').then((m) => ({ default: m.Discover })),
  previewHike: () => import('./pages/Discover').then((m) => ({ default: m.PreviewHike })),
  previewTrail: () => import('./pages/Discover').then((m) => ({ default: m.PreviewTrail })),
  discoverTrailLink: () => import('./pages/Discover').then((m) => ({ default: m.DiscoverTrailLink })),
  notFound: () => import('./pages/NotFound').then((m) => ({ default: m.NotFound })),
  adminSite: () => import('./pages/AdminSite').then((m) => ({ default: m.AdminSite })),
  adminDashboard: () => import('./pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
  adminRegistrationForm: () => import('./pages/AdminRegistrationForm').then((m) => ({ default: m.AdminRegistrationFormPage })),
  adminImportExport: () => import('./pages/ImportExportAdmin').then((m) => ({ default: m.ImportExportAdmin })),
  analyticsDashboard: () => import('./pages/AnalyticsDashboard').then((m) => ({ default: m.AnalyticsDashboard })),
} satisfies Record<string, PageLoader>

/** Exact paths, plus the profile/detail pages whose chunks one loader serves. */
const ROUTE_LOADERS: Record<string, PageLoader> = {
  '/': loaders.home,
  '/hikes': loaders.trails,
  '/schedule': loaders.schedule,
  '/news': loaders.news,
  '/hikers': loaders.hikers,
  '/logbook': loaders.logbook,
  '/gallery': loaders.gallery,
  '/achievements': loaders.achievements,
  '/social': loaders.social,
  '/levels': loaders.levels,
  '/leadership': loaders.leadership,
  '/reviews': loaders.reviews,
  '/safety': loaders.safety,
  '/entertainment': loaders.entertainment,
  '/trailblazers': loaders.trailblazers,
  '/gear': loaders.gear,
  '/about': loaders.about,
  '/register': loaders.register,
  '/settings': loaders.settings,
  '/discover': loaders.discover,
  '/admin/site': loaders.adminSite,
  '/admin/dashboard': loaders.adminDashboard,
  '/admin/import-export': loaders.adminImportExport,
  '/admin/analytics': loaders.analyticsDashboard,
  '/admin/registration-form': loaders.adminRegistrationForm,
}
const PREFIX_LOADERS: [string, PageLoader][] = [
  ['/hikes/', loaders.trailDetail],
  ['/schedule/', loaders.tripDetail],
  ['/hikers/', loaders.hikerProfile],
  ['/discover/hikes/', loaders.previewHike],
  ['/discover/trails/', loaders.previewTrail],
  ['/achievements/', loaders.achievements],
]

function loaderFor(path: string): PageLoader | undefined {
  const exact = ROUTE_LOADERS[path]
  if (exact) return exact
  return PREFIX_LOADERS.find(([prefix]) => path.startsWith(prefix))?.[1]
}

const page = (loader: PageLoader) => lazy(loader)

const Home = page(loaders.home)
const Trails = page(loaders.trails)
const TrailDetail = page(loaders.trailDetail)
const Schedule = page(loaders.schedule)
const News = page(loaders.news)
const TripDetail = page(loaders.tripDetail)
const Hikers = page(loaders.hikers)
const HikerProfile = page(loaders.hikerProfile)
const Logbook = page(loaders.logbook)
const PhotoGallery = page(loaders.gallery)
const Achievements = page(loaders.achievements)
const Social = page(loaders.social)
const HikingLevels = page(loaders.levels)
const Leadership = page(loaders.leadership)
const Reviews = page(loaders.reviews)
const SafetyCenter = page(loaders.safety)
const Entertainment = page(loaders.entertainment)
const Trailblazers = page(loaders.trailblazers)
const GearGuide = page(loaders.gear)
const About = page(loaders.about)
const Register = page(loaders.register)
const Settings = page(loaders.settings)
const Discover = page(loaders.discover)
const PreviewHike = page(loaders.previewHike)
const PreviewTrail = page(loaders.previewTrail)
const DiscoverTrailLink = page(loaders.discoverTrailLink)
const NotFound = page(loaders.notFound)
const AdminSite = page(loaders.adminSite)
const AdminDashboard = page(loaders.adminDashboard)
const AdminRegistrationForm = page(loaders.adminRegistrationForm)
const ImportExportAdmin = page(loaders.adminImportExport)
const AnalyticsDashboard = page(loaders.analyticsDashboard)

/**
 * Warms the chunk behind a link the moment the pointer, the keyboard focus or a
 * finger reaches it, so the click only has to swap the screen. Delegated from
 * the document, which covers every <Link> and card without editing any of them.
 */
function PrefetchRoutes() {
  useEffect(() => {
    const warmed = new Set<string>()
    const warm = (href: string | null) => {
      // Only in-app paths: an external link has no chunk of ours to warm.
      if (!href || !href.startsWith('/') || href.startsWith('//')) return
      const path = href.split(/[?#]/)[0]
      if (!path || warmed.has(path)) return
      const loader = loaderFor(path)
      if (!loader) return
      warmed.add(path)
      // A failed prefetch is not something the visitor can act on; unmark it so a
      // later hover tries again instead of never warming the page.
      loader().catch(() => warmed.delete(path))
    }
    const onIntent = (event: Event) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const anchor = target.closest('a[href]')
      if (anchor) warm(anchor.getAttribute('href'))
    }
    document.addEventListener('pointerover', onIntent, { passive: true })
    document.addEventListener('focusin', onIntent)
    document.addEventListener('touchstart', onIntent, { passive: true })
    return () => {
      document.removeEventListener('pointerover', onIntent)
      document.removeEventListener('focusin', onIntent)
      document.removeEventListener('touchstart', onIntent)
    }
  }, [])
  return null
}

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 } },
})


/**
 * Scroll to top of page on every location change.
 * This ensures users always see the top of a page when navigating.
 */
function ScrollToTopOnNavigate() {
  const { pathname } = useLocation()
  useEffect(() => {
    // Wait a tick for the page to render, then scroll to top
    const timeout = setTimeout(() => {
      window.scrollTo(0, 0)
      // Also scroll the member Shell's internal scroll container to top
      const scrollContainer = document.querySelector('.scrollbar-thin.h-full')
      if (scrollContainer) {
        scrollContainer.scrollTop = 0
      }
    }, 0)
    return () => clearTimeout(timeout)
  }, [pathname])
  return null
}

/** Applies the admin's saved colours to the theme tokens on every page. */
function ThemeVars() {
  const { data } = useSiteContent()
  useEffect(() => {
    if (data) applyTheme(data)
  }, [data])
  return null
}

/** Reloads once when a deploy lands under this tab, so the new page shows without a hard reload. */
function BuildRefresh() {
  useEffect(() => watchForNewBuild(), [])
  return null
}

function PageFallback() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <Spinner />
    </div>
  )
}

// A render error used to blank the whole site with no explanation; show what
// happened and offer a way back instead.
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  // Render errors are the ones a visitor never reports, so they are the most
  // valuable thing to send.
  componentDidCatch(error: Error) {
    reportClientError(error, 'react-boundary')
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-[420px] rounded-card border border-line bg-surface p-6 text-center shadow-card">
          <p className="text-[15px] font-semibold">Something went wrong on this page</p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{error.message}</p>
          <div className="mt-4 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-9 items-center rounded-control bg-pine px-3.5 text-[13px] font-medium text-white"
            >
              Reload the page
            </button>
            <a href="/" className="inline-flex h-9 items-center rounded-control border border-line-strong bg-surface px-3.5 text-[13px] font-medium">
              Go home
            </a>
          </div>
        </div>
      </div>
    )
  }
}

/**
 * The public window. These pages read only the /api/public endpoints, so they
 * work whether or not a session exists, and they never wait for the session
 * check before showing hikes.
 */
/** A page that brings its own layout, shown inside the signed-out chrome. */
function openPage(element: ReactNode) {
  return <PublicChrome wide>{element}</PublicChrome>
}

function PublicWindow() {
  return (
    <PublicViewProvider>
      <Routes>
        {/* The schedule is the club's name for this list, so a visitor who goes
            straight there gets it rather than being bounced to /discover. */}
        <Route path="schedule" element={<Discover />} />
        <Route path="schedule/:id" element={<PreviewHike />} />
        <Route path="discover" element={<Discover />} />
        <Route path="discover/hikes/:id" element={<PreviewHike />} />
        <Route path="discover/trails/:id" element={<PreviewTrail />} />
        {/* The reading pages: open to anyone, with the member tools left out. */}
        <Route path="news" element={openPage(<News />)} />
        <Route path="hikers" element={openPage(<Hikers />)} />
        <Route path="gallery" element={openPage(<PhotoGallery />)} />
        <Route path="achievements" element={openPage(<Achievements />)} />
        <Route path="achievements/:id" element={openPage(<Achievements />)} />
        <Route path="social" element={openPage(<Social />)} />
        <Route path="levels" element={openPage(<HikingLevels />)} />
        <Route path="leadership" element={openPage(<Leadership />)} />
        <Route path="safety" element={openPage(<SafetyCenter />)} />
        <Route path="entertainment" element={openPage(<Entertainment />)} />
        <Route path="gear" element={openPage(<GearGuide />)} />
        <Route path="reviews" element={openPage(<Reviews />)} />
        <Route path="about" element={openPage(<About />)} />
        {/* Where the achievements and profile prompts send a signed-out visitor.
            The page is its own full screen, so it is not wrapped in the public
            chrome. */}
        <Route path="signin" element={<SignIn />} />
        <Route path="reset-password" element={<ResetPassword />} />
        {/* A path the window does not answer says so, rather than pretending
            the link worked and landing the reader on the schedule. */}
        <Route path="*" element={openPage(<NotFound />)} />
      </Routes>
    </PublicViewProvider>
  )
}

/** Every path the signed-out window answers, so the gate can skip the sign-in. */
const PUBLIC_PATHS = new Set([
  '/schedule',
  '/social',
  '/discover',
  '/news',
  '/hikers',
  '/gallery',
  '/achievements',
  '/levels',
  '/leadership',
  '/safety',
  '/entertainment',
  '/gear',
  '/reviews',
  '/about',
  '/signin',
  '/reset-password',
])

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true
  return pathname.startsWith('/schedule/') || pathname.startsWith('/discover/') || pathname.startsWith('/achievements/')
}

function Gate() {
  const me = useMe()
  const location = useLocation()
  const inWindow = isPublicPath(location.pathname)
  // The sign-in page answers a question the session decides, so it is the one
  // public page that waits for the check: a member must never see the form.
  const onSigninPage = location.pathname === '/signin'
  const onResetPage = location.pathname === '/reset-password'
  if (me.isLoading) {
    // A visitor on the public window should not sit behind a session check that
    // may take seconds, or fail, when nothing on the page needs it.
    if (inWindow && !onSigninPage && !onResetPage) return <PublicWindow />
    return (
      <div className="grid h-full place-items-center">
        <Spinner />
      </div>
    )
  }
  // A signed-in member has nothing to sign in to: the schedule is the front page.
  if ((onSigninPage || onResetPage) && me.data?.user) return <Navigate to="/schedule" replace />
  if (me.error instanceof ApiError) {
    if (me.error.status === 401) {
      if (onResetPage) return <ResetPassword />
      if (inWindow) return <PublicWindow />
      // A stranger on a path nobody answers should be told the page is missing,
      // not shown a sign-in form for a page that does not exist.
      if (!loaderFor(location.pathname)) {
        return <PublicViewProvider>{openPage(<NotFound />)}</PublicViewProvider>
      }
      return <SignIn />
    }
    if (me.error.status === 503) return <SetupNeeded message={me.error.message} />
  }
  // Anything else — a timed-out or failed session check — leaves us unable to
  // say who is signed in, so offer the sign-in screen (or the public window).
  if (me.error) {
    return inWindow ? <PublicWindow /> : <SignIn notice="We could not confirm your session. Please sign in again." />
  }
  // Hide admin pages from non-admins: redirect to home instead of rendering.
  if (location.pathname.startsWith('/admin/') && !me.data?.user?.isAdmin) {
    return <Navigate to="/" replace />
  }
  // Members can browse everything while their registration is still open; the
  // shell shows a "finish registration" reminder instead of redirecting every
  // route back to the form.
  return (
    <Routes>
      <Route element={<Shell />} path="/">
        <Route index element={<Home />} />
        <Route path="hikes" element={<Trails />} />
        <Route path="hikes/:id" element={<TrailDetail />} />
        <Route path="schedule" element={<Schedule />} />
        <Route path="schedule/:id" element={<TripDetail />} />
        {/* A shared /discover/trails link from outside the club: valid ones land
            on the schedule, a dead one says the trail is gone. */}
        <Route path="discover/trails/:id" element={<DiscoverTrailLink />} />
        <Route path="news" element={<News />} />
        <Route path="hikers" element={<Hikers />} />
        <Route path="hikers/:sub" element={<HikerProfile />} />
        <Route path="levels" element={<HikingLevels />} />
        <Route path="leadership" element={<Leadership />} />
        <Route path="about" element={<About />} />
        <Route path="gallery" element={<PhotoGallery />} />
        <Route path="achievements" element={<Achievements />} />
        <Route path="achievements/:id" element={<Achievements />} />
        <Route path="social" element={<Social />} />
        <Route path="reviews" element={<Reviews />} />
        <Route path="safety" element={<SafetyCenter />} />
        <Route path="entertainment" element={<Entertainment />} />
        <Route path="trailblazers" element={<Trailblazers />} />
        <Route path="gear" element={<GearGuide />} />
        <Route path="logbook" element={<Logbook />} />
        <Route path="admin/site" element={<AdminSite />} />
        <Route path="admin/dashboard" element={<AdminDashboard />} />
        <Route path="admin/registration-form" element={<AdminRegistrationForm />} />
        <Route path="admin/import-export" element={<ImportExportAdmin />} />
        <Route path="admin/analytics" element={<AnalyticsDashboard />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="register" element={<Register />} />
      {/* Signed in, the public window is just the schedule with fewer tools. */}
      <Route path="discover/*" element={<Navigate to="/schedule" replace />} />
    </Routes>
  )
}

export function App() {
  return (
    <QueryClientProvider client={client}>
      <PrefetchRoutes />
      <BuildRefresh />
      <ThemeVars />
      <ToastProvider>
        <ErrorBoundary>
          <BrowserRouter>
            <Suspense fallback={<PageFallback />}>
              <Gate />
              <ScrollToTopOnNavigate />
            </Suspense>
          </BrowserRouter>
        </ErrorBoundary>
      </ToastProvider>
    </QueryClientProvider>
  )
}