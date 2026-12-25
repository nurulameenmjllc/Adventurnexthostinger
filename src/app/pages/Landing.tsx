import { ArrowRight, Camera, Check, ChevronDown, ClipboardList, Compass, HeartPulse, LogIn, Mail, MapPin, MessageCircle, Mountain, Phone, ShieldCheck, UserPlus, Users } from 'lucide-react'
import type { ReactNode } from 'react'

import { BrandMark } from '../components/Brand'
import { initSeoMeta } from '../components/SeoMeta'
import { cx } from '../lib/cx'
import { gallerySrcset, galleryThumb } from '../lib/images'
import { GROUP } from '../../shared/community'
import { LANDING_DESCRIPTION, LANDING_TITLE } from '../../shared/landing'

// Both buttons open the existing sign-in page. `tab=register` opens the local
// sign-in page on its register tab; on the Freebuff auth page it still lands on
// the two sign-in cards, where "Register as a member" starts registration.
const REGISTER_HREF = '/signin?tab=register'
const LOGIN_HREF = '/signin'

const HERO_PHOTO = '/gallery/thumbs/adventur-next-07-960.webp'

function Eyebrow({ children, light }: { children: ReactNode; light?: boolean }) {
  return (
    <p
      className={cx(
        'flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.18em]',
        light ? 'text-white/70' : 'text-accent',
      )}
    >
      <span className={cx('h-px w-6', light ? 'bg-white/30' : 'bg-accent/40')} aria-hidden />
      {children}
    </p>
  )
}

/** The same topographic contour texture used behind the member Home hero. */
function Contours({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 1200 600"
      preserveAspectRatio="none"
      className={cx('pointer-events-none text-white', className)}
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
    >
      <path d="M-40 486 C 150 404 268 512 430 448 S 720 366 884 426 S 1100 508 1240 444" opacity="0.09" />
      <path d="M-40 516 C 170 438 280 540 448 476 S 736 398 900 456 S 1110 536 1240 474" opacity="0.08" />
      <path d="M-40 548 C 190 470 300 568 466 506 S 750 430 916 486 S 1120 564 1240 504" opacity="0.07" />
      <path d="M-40 380 C 140 318 250 412 408 356 S 690 286 856 338 S 1080 408 1240 352" opacity="0.06" />
    </svg>
  )
}

const STEPS = [
  {
    icon: Compass,
    title: 'Choose a hike',
    text: 'Create your free account, then open the schedule to see upcoming hikes with their date, trail, distance and difficulty.',
  },
  {
    icon: ClipboardList,
    title: 'Complete your safety information',
    text: 'Once, during registration: your contact details, one emergency contact, your fitness level and any medical or allergy notes.',
  },
  {
    icon: Users,
    title: 'Join the hiking group',
    text: 'Mark that you are going on a hike, ask the leaders your questions, and walk with the group on the day.',
  },
]

const FEATURES = [
  {
    icon: Mountain,
    title: 'Hiking opportunities',
    text: 'See upcoming group hikes with the trail, distance, climb and difficulty, so you can choose one that fits your level.',
  },
  {
    icon: Users,
    title: 'Group participation',
    text: 'Walk with a club that hikes together every weekend in the UAE mountains. Beginners, regulars and experienced hikers are all welcome.',
  },
  {
    icon: Phone,
    title: 'Emergency contact details',
    text: 'Keep one emergency contact on your profile, so a hike leader knows who to call if something happens on the trail.',
  },
  {
    icon: HeartPulse,
    title: 'Fitness, medical and allergy information',
    text: 'Share your fitness level and any medical or allergy notes once, so leaders can plan the hike and support you on it.',
  },
  {
    icon: Camera,
    title: 'Optional profile photo',
    text: 'Add a photo if you like. It is optional, and it helps other hikers put a face to your name.',
  },
]

const FAQS = [
  {
    question: 'Who can join Adventur Next?',
    answer:
      'Adventur Next is a free hiking community in the UAE for beginners, regulars and experienced hikers. Some hikes are for adults only, and some welcome under-18s with a parent or guardian. Each hike lists its age rule.',
  },
  {
    question: 'How do I register for a hike?',
    answer:
      'Create a free member account, then complete the short hiking registration form with your contact and safety details. After that, sign in, open the schedule and mark that you are going on a hike.',
  },
  {
    question: 'Why are emergency details required?',
    answer:
      'Hike leaders need a contact person and any important medical or allergy notes so they can act quickly if there is an emergency on the trail. These details are part of every member’s safety registration.',
  },
  {
    question: 'Can I update my information later?',
    answer:
      'Yes. Sign in, open Settings, and edit your contact, emergency, fitness or medical details and your profile photo at any time.',
  },
  {
    question: 'How do I contact the Adventur Next team?',
    answer: 'Email us or join the WhatsApp group. We are happy to answer questions about hikes or registration.',
  },
]

function RegisterButton({ large }: { large?: boolean }) {
  return (
    <a
      href={REGISTER_HREF}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-control bg-cta font-semibold text-cta-ink shadow-[0_14px_34px_-16px_rgba(234,88,12,0.95)] transition-all hover:-translate-y-px hover:bg-cta-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#071f2b]',
        large ? 'h-12 px-6 text-[15px]' : 'h-11 px-5 text-[14px]',
      )}
    >
      <UserPlus className="size-4" aria-hidden /> Register
      <ArrowRight className="size-4" aria-hidden />
    </a>
  )
}

function LoginButton() {
  return (
    <a
      href={LOGIN_HREF}
      className="inline-flex h-12 items-center justify-center gap-1.5 rounded-control border border-white/30 bg-white/10 px-5 text-[14.5px] font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#071f2b]"
    >
      <LogIn className="size-4" aria-hidden /> Member login
    </a>
  )
}

/**
 * Public welcome page at `/` for visitors who are not signed in. Signed-in
 * members keep the member Home; this page only renders when the session check
 * answers that nobody is signed in. It reads no member data: everything on it
 * is static club information.
 */
export function Landing() {
  initSeoMeta({
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    images: [`${window.location.origin}/brand/og-card.jpg`],
    type: 'website',
  })
  const year = new Date().getFullYear()

  return (
    <div className="min-h-screen bg-bg text-fg">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:text-[13px] focus:font-semibold focus:shadow-card"
      >
        Skip to main content
      </a>

      <header className="border-b border-line bg-bg">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-3 px-5 py-3.5 sm:px-8">
          <a href="/" className="flex items-center gap-2.5 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <BrandMark size={34} slot="login" />
            <span className="display text-[17px] font-semibold">Adventur Next</span>
          </a>
          <a
            href={LOGIN_HREF}
            className="inline-flex h-10 items-center gap-1.5 rounded-control border border-line-strong bg-surface px-3.5 text-[13px] font-semibold text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <LogIn className="size-4" aria-hidden /> Member login
          </a>
        </div>
      </header>

      <main id="main">
        {/* Hero */}
        <section className="relative isolate overflow-hidden bg-[#071f2b]" aria-labelledby="landing-title">
          <Contours className="absolute inset-0 h-full w-full" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_60%_at_85%_10%,rgba(242,227,189,0.16),transparent_60%)]" aria-hidden />
          <div className="relative mx-auto grid max-w-[1120px] gap-8 px-5 py-10 sm:px-8 sm:py-14 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-12 lg:py-20">
            <div className="animate-rise">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/90 backdrop-blur-sm">
                  <Compass className="size-3.5" aria-hidden /> UAE mountains
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/75 backdrop-blur-sm">
                  Since 2019
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/75 backdrop-blur-sm">
                  Free to join
                </span>
              </div>

              <h1
                id="landing-title"
                className="display mt-4 text-balance text-[34px] font-semibold leading-[1.03] tracking-[-0.035em] text-white sm:text-[46px] lg:text-[54px]"
              >
                Discover and join safe hiking adventures in the UAE.
              </h1>
              <p className="mt-3 max-w-[52ch] text-[14.5px] leading-relaxed text-white/80 sm:text-[16px]">
                Adventur Next is a free hiking community in the UAE. See upcoming group hikes, complete your safety
                details once, and join the next hike that fits you.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-2.5">
                <RegisterButton large />
                <LoginButton />
              </div>

              <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-white/70">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-3.5" aria-hidden /> {GROUP.base}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Users className="size-3.5" aria-hidden /> Led by club hike leaders
                </span>
              </p>
            </div>

            <div className="relative overflow-hidden rounded-card border border-white/15 shadow-pop">
              <img
                src={galleryThumb(HERO_PHOTO, 960)}
                srcSet={gallerySrcset(HERO_PHOTO)}
                sizes="(min-width: 1024px) 480px, 100vw"
                width={960}
                height={640}
                alt="Mountain trail in the UAE on an Adventur Next group hike"
                loading="eager"
                fetchPriority="high"
                decoding="async"
                className="h-56 w-full object-cover sm:h-72 lg:h-[340px]"
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#071f2b]/85 to-transparent px-4 pb-3 pt-10">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/85">Live • Love • Hike</p>
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section aria-labelledby="how-heading" className="mx-auto max-w-[1120px] px-5 py-12 sm:px-8 sm:py-16">
          <Eyebrow>How it works</Eyebrow>
          <h2 id="how-heading" className="display mt-2 max-w-[22ch] text-balance text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[34px]">
            From sign-up to your first hike in three steps.
          </h2>
          <ol className="mt-7 grid gap-3 sm:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, text }, index) => (
              <li key={title} className="rounded-card border border-line bg-surface p-5 shadow-card">
                <div className="flex items-center justify-between">
                  <span className="grid size-10 place-items-center rounded-control bg-accent-soft text-accent">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="metric text-[13px] font-semibold text-faint" aria-hidden>
                    {String(index + 1).padStart(2, '0')}
                  </span>
                </div>
                <h3 className="mt-4 text-[16px] font-semibold leading-snug text-fg">{title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Features */}
        <section aria-labelledby="features-heading" className="border-y border-line bg-surface-2/60">
          <div className="mx-auto max-w-[1120px] px-5 py-12 sm:px-8 sm:py-16">
            <Eyebrow>Member features</Eyebrow>
            <h2 id="features-heading" className="display mt-2 max-w-[26ch] text-balance text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[34px]">
              Everything you need to hike with the group.
            </h2>
            <ul className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex items-start gap-3.5 rounded-card border border-line bg-surface p-4.5 shadow-card">
                  <span className="grid size-10 shrink-0 place-items-center rounded-control bg-pine/10 text-pine">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-[14.5px] font-semibold leading-snug text-fg">{title}</h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-muted">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Safety and privacy */}
        <section aria-labelledby="safety-heading" className="mx-auto max-w-[1120px] px-5 py-12 sm:px-8 sm:py-16">
          <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr] lg:gap-10">
            <div>
              <Eyebrow>Safety &amp; privacy</Eyebrow>
              <h2 id="safety-heading" className="display mt-2 max-w-[20ch] text-balance text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[34px]">
                Why we ask for emergency and medical details.
              </h2>
              <p className="mt-3 max-w-[50ch] text-[14px] leading-relaxed text-muted">
                Hiking in the UAE mountains has real risks. Before you join a hike, we ask for one emergency contact and
                any medical or allergy information that could matter on the trail.
              </p>
              <p className="mt-2.5 max-w-[50ch] text-[14px] leading-relaxed text-muted">
                This helps hike leaders act quickly if you need help, and plan a route that suits the group.
              </p>
            </div>

            <div className="rounded-card border border-line bg-surface p-5 shadow-card sm:p-6">
              <div className="flex items-center gap-2.5">
                <span className="grid size-10 place-items-center rounded-control bg-pine/10 text-pine">
                  <ShieldCheck className="size-5" aria-hidden />
                </span>
                <h3 className="text-[15.5px] font-semibold text-fg">How we handle your information</h3>
              </div>
              <ul className="mt-4 space-y-3">
                {[
                  'Your emergency, medical and fitness details stay in your member profile.',
                  'We use them to plan and run hikes safely. We do not sell them or share them with advertisers.',
                  'You can update your details in Settings at any time, or ask us to correct or remove them.',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-muted">
                    <Check className="mt-0.5 size-4 shrink-0 text-pine" aria-hidden />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-[13px] leading-relaxed text-muted">
                Questions about your data? Email{' '}
                <a href={`mailto:${GROUP.contact.email}`} className="font-medium text-accent hover:underline">
                  {GROUP.contact.email}
                </a>
                .
              </p>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section aria-labelledby="faq-heading" className="border-y border-line bg-surface-2/60">
          <div className="mx-auto max-w-[820px] px-5 py-12 sm:px-8 sm:py-16">
            <Eyebrow>FAQ</Eyebrow>
            <h2 id="faq-heading" className="display mt-2 text-balance text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[34px]">
              Frequently asked questions
            </h2>
            <div className="mt-6 grid gap-2.5">
              {FAQS.map(({ question, answer }) => (
                <details key={question} className="group rounded-card border border-line bg-surface px-4 py-3.5 shadow-card sm:px-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[14.5px] font-semibold text-fg marker:hidden [&::-webkit-details-marker]:hidden">
                    <span>{question}</span>
                    <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <p className="mt-2.5 text-[13.5px] leading-relaxed text-muted">
                    {answer}
                    {question.startsWith('How do I contact') && (
                      <>
                        {' '}
                        <a
                          href={`mailto:${GROUP.contact.email}`}
                          className="font-medium text-accent hover:underline"
                        >
                          {GROUP.contact.email}
                        </a>{' '}
                        ·{' '}
                        <a
                          href={GROUP.contact.whatsapp}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                        >
                          <MessageCircle className="size-3.5" aria-hidden /> WhatsApp group
                        </a>
                      </>
                    )}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final call to action */}
        <section aria-labelledby="cta-heading" className="mx-auto max-w-[1120px] px-5 py-12 sm:px-8 sm:py-16">
          <div className="relative isolate overflow-hidden rounded-card bg-pine px-6 py-9 shadow-pop sm:px-10 sm:py-12">
            <Contours className="absolute inset-0 h-full w-full" />
            <div className="relative flex flex-col items-start gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <Eyebrow light>Your next hike</Eyebrow>
                <h2 id="cta-heading" className="display mt-2 max-w-[24ch] text-balance text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] text-white sm:text-[34px]">
                  Ready to join your first hike?
                </h2>
                <p className="mt-2 max-w-[52ch] text-[14px] leading-relaxed text-white/80">
                  Register as a member, complete your safety details once, and see the next hikes on the schedule.
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-start gap-3 sm:flex-row sm:items-center lg:flex-col lg:items-end">
                <RegisterButton large />
                <a
                  href={LOGIN_HREF}
                  className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-white/90 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <LogIn className="size-4" aria-hidden /> Already a member? Member login
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-2 px-5 py-6 text-[12.5px] text-faint sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <p>
            © {year} Adventur Next ·{' '}
            <a href={`mailto:${GROUP.contact.email}`} className="font-medium text-accent hover:underline">
              <Mail className="mr-1 inline size-3.5" aria-hidden />
              {GROUP.contact.email}
            </a>
          </p>
          <p className="flex items-center gap-3">
            <a href={LOGIN_HREF} className="font-medium text-muted hover:text-fg hover:underline">
              Member login
            </a>
            <span aria-hidden>·</span>
            <a href={REGISTER_HREF} className="font-medium text-muted hover:text-fg hover:underline">
              Register
            </a>
          </p>
        </div>
      </footer>
    </div>
  )
}
