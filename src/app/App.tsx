import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Component, lazy, Suspense, useEffect, type ComponentType, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router'

import { BrandMark } from './components/Brand'
import { Shell } from './components/Shell'
import { Spinner, ToastProvider } from './components/ui'
import { ApiError, useBrand, useMe, useSiteContent } from './lib/api'
import { reportClientError } from './lib/monitoring'
import { applyTheme } from './lib/theme'
import { watchForNewBuild } from './lib/version-check'
import { Landing } from './pages/Landing'
import { ResetPassword, SetupNeeded, SignIn } from './pages/SignIn'
import { JuniorApprove } from './pages/JuniorApprove'
import { JuniorAlternativeApprove } from './pages/JuniorAlternativeApprove'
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
  passport: () => import('./pages/Passport').then((m) => ({ default: m.Passport })),
  publicPassport: () => import('./pages/PublicPassport').then((m) => ({ default: m.PublicPassport })),
  badges: () => import('./pages/Badges').then((m) => ({ default: m.Badges })),
  gallery: () => import('./pages/PhotoGallery').then((m) => ({ default: m.PhotoGallery })),
  hallOfFame: () => import('./pages/HallOfFame').then((m) => ({ default: m.HallOfFame })),
  social: () => import('./pages/Social').then((m) => ({ default: m.Social })),
  levels: () => import('./pages/HikingLevels').then((m) => ({ default: m.HikingLevels })),
  leadership: () => import('./pages/Leadership').then((m) => ({ default: m.Leadership })),
  reviews: () => import('./pages/Reviews').then((m) => ({ default: m.Reviews })),
  safety: () => import('./pages/SafetyCenter').then((m) => ({ default: m.SafetyCenter })),
  gear: () => import('./pages/GearGuide').then((m) => ({ default: m.GearGuide })),
  about: () => import('./pages/About').then((m) => ({ default: m.About })),
  carpool: () => import('./pages/Carpool').then((m) => ({ default: m.Carpool })),
  contact: () => import('./pages/Contact').then((m) => ({ default: m.Contact })),
  terms: () => import('./pages/Terms').then((m) => ({ default: m.Terms })),
  privacy: () => import('./pages/Privacy').then((m) => ({ default: m.Privacy })),
  register: () => import('./pages/Register').then((m) => ({ default: m.Register })),
  settings: () => import('./pages/Settings').then((m) => ({ default: m.Settings })),
  discoverTrailLink: () => import('./pages/Discover').then((m) => ({ default: m.DiscoverTrailLink })),
  notFound: () => import('./pages/NotFound').then((m) => ({ default: m.NotFound })),
  adminPanel: () => import('./pages/AdminPanel').then((m) => ({ default: m.AdminPanel })),
  adminSite: () => import('./pages/AdminSite').then((m) => ({ default: m.AdminSite })),
  adminDashboard: () => import('./pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
  adminRequests: () => import('./pages/AdminRequests').then((m) => ({ default: m.AdminRequests })),
  safetyReview: () => import('./pages/SafetyReview').then((m) => ({ default: m.SafetyReview })),
  adminRegistrationForm: () => import('./pages/AdminRegistrationForm').then((m) => ({ default: m.AdminRegistrationFormPage })),
  adminImportExport: () => import('./pages/ImportExportAdmin').then((m) => ({ default: m.ImportExportAdmin })),
  analyticsDashboard: () => import('./pages/AnalyticsDashboard').then((m) => ({ default: m.AnalyticsDashboard })),
  moments: () => import('./pages/Moments').then((m) => ({ default: m.Moments })),
  momentDetail: () => import('./pages/MomentDetail').then((m) => ({ default: m.MomentDetail })),
} satisfies Record<string, PageLoader>

/** Exact paths, plus the profile/detail pages whose chunks one loader serves. */
const ROUTE_LOADERS: Record<string, PageLoader> = {
  '/': loaders.home,
  '/hikes': loaders.trails,
  '/schedule': loaders.schedule,
  '/news': loaders.news,
  '/hikers': loaders.hikers,
  '/passport': loaders.passport,
  '/badges': loaders.badges,
  '/gallery': loaders.gallery,
  '/hall-of-fame': loaders.hallOfFame,
  '/social': loaders.social,
  '/levels': loaders.levels,
  '/leadership': loaders.leadership,
  '/reviews': loaders.reviews,
  '/safety': loaders.safety,
  '/gear': loaders.gear,
  '/about': loaders.about,
  '/carpool': loaders.carpool,
  '/contact': loaders.contact,
  '/terms': loaders.terms,
  '/privacy': loaders.privacy,
  '/register': loaders.register,
  '/settings': loaders.settings,
  '/admin': loaders.adminPanel,
  '/admin/site': loaders.adminSite,
  '/admin/dashboard': loaders.adminDashboard,
  '/admin/requests': loaders.adminRequests,
  '/admin/safety-review': loaders.safetyReview,
  '/admin/import-export': loaders.adminImportExport,
  '/admin/analytics': loaders.analyticsDashboard,
  '/admin/registration-form': loaders.adminRegistrationForm,
  '/moments': loaders.moments,
}
const PREFIX_LOADERS: [string, PageLoader][] = [
  ['/hikes/', loaders.trailDetail],
  ['/schedule/', loaders.tripDetail],
  ['/hikers/', loaders.hikerProfile],
  ['/discover/trails/', loaders.discoverTrailLink],
  ['/passport/shared/', loaders.publicPassport],
  ['/moments/', loaders.momentDetail],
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
const Passport = page(loaders.passport)
const PublicPassport = page(loaders.publicPassport)
const Badges = page(loaders.badges)
const PhotoGallery = page(loaders.gallery)
const HallOfFamePage = page(loaders.hallOfFame)
const Social = page(loaders.social)
const HikingLevels = page(loaders.levels)
const Leadership = page(loaders.leadership)
const Reviews = page(loaders.reviews)
const SafetyCenter = page(loaders.safety)
const GearGuide = page(loaders.gear)
const About = page(loaders.about)
const Carpool = page(loaders.carpool)
const Contact = page(loaders.contact)
const Terms = page(loaders.terms)
const Privacy = page(loaders.privacy)
const Register = page(loaders.register)
const Settings = page(loaders.settings)
const DiscoverTrailLink = page(loaders.discoverTrailLink)
const NotFound = page(loaders.notFound)
const AdminPanel = page(loaders.adminPanel)
const AdminSite = page(loaders.adminSite)
const AdminDashboard = page(loaders.adminDashboard)
const AdminRequestsPage = page(loaders.adminRequests)
const SafetyReview = page(loaders.safetyReview)
const AdminRegistrationForm = page(loaders.adminRegistrationForm)
const ImportExportAdmin = page(loaders.adminImportExport)
const AnalyticsDashboard = page(loaders.analyticsDashboard)
const Moments = page(loaders.moments)
const MomentDetail = page(loaders.momentDetail)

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
      const scrollContainer = document.querySelector('.scrollbar-thin.flex-1')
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

/** Points the browser-tab icon at the published favicon (or the main logo). */
function FaviconIcon() {
  const { data } = useBrand()
  useEffect(() => {
    const url = data?.faviconUrl
    if (!url) return
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (!link) {
      link = document.createElement('link')
      link.rel = 'icon'
      document.head.appendChild(link)
    }
    link.href = url
  }, [data?.faviconUrl])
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
 * Public frame for THE ADVENTUR NEXT MOMENTS. A visitor who is not signed in
 * sees the same quiet brand header as the public welcome page, with no member
 * navigation or member data calls.
 */
function PublicMomentsFrame() {
  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="border-b border-line bg-bg">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-3 px-5 py-3.5 sm:px-8">
          <Link to="/" className="flex items-center gap-2.5 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <BrandMark size={34} slot="login" />
            <span className="display text-[17px] font-semibold">Adventur Next</span>
          </Link>
          <Link
            to="/signin"
            className="inline-flex h-10 items-center rounded-control border border-line-strong bg-surface px-3.5 text-[13px] font-semibold text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Member login
          </Link>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
    </div>
  )
}

function Gate() {
  const me = useMe()
  const location = useLocation()
  // A shared passport link is for people outside the club. It must open
  // without a sign-in, even before the session check answers.
  if (location.pathname.startsWith('/passport/shared/')) return <PublicPassport />
  const onSigninPage = location.pathname === '/signin'
  const onLandingPage = location.pathname === '/'
  const onResetPage = location.pathname === '/reset-password'
  const onJuniorApprove = location.pathname === '/junior-approve' || location.pathname === '/junior-alternative-approve'
  // Members only: a signed-in member whose registration is still open has one
  // door, the form. The server refuses every other call from such a member,
  // so the gate sends them there instead of painting pages that can only fail.
  const needsRegistration = Boolean(me.data?.user && !me.data.hiker.registrationComplete)
  if (location.pathname === '/junior-alternative-approve') return <JuniorAlternativeApprove />
  if (onJuniorApprove) return <JuniorApprove />
  if (me.data && needsRegistration && location.pathname !== '/register') {
    return <Navigate to="/register" replace />
  }
  if (me.isLoading) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner />
      </div>
    )
  }
  // Public Moments: published stories open for visitors without a sign-in.
  // Signed-in members keep the normal member Shell below.
  const publicMoments = location.pathname === '/moments' || location.pathname.startsWith('/moments/')
  if (publicMoments && !me.data?.user) {
    return (
      <Routes>
        <Route element={<PublicMomentsFrame />}>
          <Route path="/moments" element={<Moments />} />
          <Route path="/moments/:id" element={<MomentDetail />} />
          <Route path="/moments/*" element={<Navigate to="/moments" replace />} />
        </Route>
      </Routes>
    )
  }
  // A signed-in member has nothing to sign in to: the schedule is the front page.
  if ((onSigninPage || onResetPage) && me.data?.user) {
    return <Navigate to={needsRegistration ? '/register' : '/schedule'} replace />
  }
  if (me.error instanceof ApiError) {
    if (me.error.status === 401) {
      if (onResetPage) return <ResetPassword />
      // The root is the public welcome page for visitors; a signed-in member
      // still gets the member Home below.
      if (onLandingPage) return <Landing />
      if (onSigninPage) return <SignIn />
      // A stranger on a path nobody answers should be told the page is missing,
      // not shown a sign-in form for a page that does not exist.
      if (!loaderFor(location.pathname)) return <NotFound />
      return <SignIn />
    }
    if (me.error.status === 503) return <SetupNeeded message={me.error.message} />
  }
  // Anything else — a timed-out or failed session check — leaves us unable to
  // say who is signed in. At the root a visitor still gets the welcome page;
  // everywhere else we offer the sign-in screen.
  if (me.error) {
    if (onLandingPage) return <Landing />
    return <SignIn notice="We could not confirm your session. Please sign in again." />
  }
  // Hide admin pages from non-admins: redirect to home instead of rendering.
  if ((location.pathname === '/admin' || location.pathname.startsWith('/admin/')) && !me.data?.user?.isAdmin) {
    return <Navigate to="/" replace />
  }
  // Master Admin-only pages: ordinary admins are redirected to the Admin Panel.
  const masterOnlyAdminPaths = ['/admin/safety-review', '/admin/import-export', '/admin/analytics']
  if (masterOnlyAdminPaths.includes(location.pathname) && !me.data?.user?.isMasterAdmin) {
    return <Navigate to="/admin" replace />
  }
  return (
    <Routes>
      <Route element={<Shell />} path="/">
        <Route index element={<Home />} />
        <Route path="trails" element={<Navigate to="/hikes" replace />} />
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
        <Route path="carpool" element={<Carpool />} />
        <Route path="contact" element={<Contact />} />
        <Route path="terms" element={<Terms />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="gallery" element={<PhotoGallery />} />
        <Route path="hall-of-fame" element={<HallOfFamePage />} />
        <Route path="social" element={<Social />} />
        <Route path="reviews" element={<Reviews />} />
        <Route path="safety" element={<SafetyCenter />} />
        <Route path="gear" element={<GearGuide />} />
        <Route path="passport" element={<Passport />} />
        <Route path="badges" element={<Badges />} />
        <Route path="admin" element={<AdminPanel />} />
        <Route path="admin/site" element={<AdminSite />} />
        <Route path="admin/dashboard" element={<AdminDashboard />} />
        <Route path="admin/requests" element={<AdminRequestsPage />} />
        <Route path="admin/safety-review" element={<SafetyReview />} />
        <Route path="admin/registration-form" element={<AdminRegistrationForm />} />
        <Route path="admin/import-export" element={<ImportExportAdmin />} />
        <Route path="admin/analytics" element={<AnalyticsDashboard />} />
        <Route path="moments" element={<Moments />} />
        <Route path="moments/:id" element={<MomentDetail />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="register" element={<Register />} />
      {/* Old shared /discover links: signed-in members land on the schedule. */}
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
      <FaviconIcon />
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