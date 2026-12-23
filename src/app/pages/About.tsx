import { ArrowRight, AtSign, CalendarDays, Globe, Mail, MapPin, MessageCircle, Phone, Users } from 'lucide-react'
import { Link } from 'react-router'

import { BrandLockup } from '../components/Brand'
import { MountainScene } from '../components/trail'
import { gallerySrcset, galleryThumb } from '../lib/images'
import { useBrand, useSiteContent } from '../lib/api'
import { initSeoMeta } from '../components/SeoMeta'
import { GROUP, GALLERY } from '../../shared/community'
import { DEFAULT_SITE_CONTENT, type SiteContent } from '../../shared/site-content'

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-white/12 px-5 py-3.5 sm:border-l sm:first:border-l-0">
      <p className="text-[10px] font-semibold uppercase tracking-[0.13em] text-white/45">{label}</p>
      <p className="mt-1 text-[13px] font-medium leading-snug text-white">{value}</p>
    </div>
  )
}

type ContactLink = { label: string; value: string; href: string; icon: typeof MessageCircle }

/** Contact rows use the admin's saved details when set, otherwise the shipped ones. */
function contactLinksFor(c: SiteContent): ContactLink[] {
  const instagram = c.instagramUrl.trim()
  return [
    { label: 'WhatsApp group', value: 'chat.whatsapp.com', href: GROUP.contact.whatsapp, icon: MessageCircle },
    c.contactEmail.trim()
      ? { label: 'Email', value: c.contactEmail, href: `mailto:${c.contactEmail}`, icon: Mail }
      : { label: 'Email', value: GROUP.contact.email, href: `mailto:${GROUP.contact.email}`, icon: Mail },
    c.contactPhone.trim()
      ? {
          label: 'Phone',
          value: c.contactPhone,
          href: `tel:${c.contactPhone.replace(/[^+\d]/g, '')}`,
          icon: Phone,
        }
      : { label: 'Phone', value: GROUP.contact.phone, href: GROUP.contact.phoneHref, icon: Phone },
    instagram
      ? {
          label: 'Instagram',
          value: instagram.replace(/^https?:\/\/(www\.)?instagram\.com\/?/, '@').replace(/\/$/, '') || 'Instagram',
          href: instagram,
          icon: AtSign,
        }
      : { label: 'Instagram', value: '@adventur.next', href: GROUP.contact.instagram, icon: AtSign },
    { label: 'Facebook', value: 'adventur.next', href: GROUP.contact.facebook, icon: Globe },
  ]
}

export function About() {
  // Initialize SEO meta tags
  initSeoMeta({
    title: 'ADVENTUR NEXT | About Us - Free UAE Hiking Community',
    description:
      'ADVENTUR NEXT is a free hiking community founded on 2 October 2019. What started as one man\'s passion has grown into one adventurous family, bringing people together to explore nature, discover new trails and create lasting memories. Join us for guided hikes across Sharjah, Ras Al Khaimah, Hatta and the Northern Emirates.',
    ogTitle: 'ADVENTUR NEXT | About Us',
    ogDescription:
      'ADVENTUR NEXT is a free hiking community founded on 2 October 2019. What started as one man\'s passion has grown into one adventurous family, bringing people together to explore nature, discover new trails and create lasting memories.',
    images: ['/about-image.webp'],
    type: 'website',
  })

  const { data: site } = useSiteContent()
  const { data: brand } = useBrand()
  const c = site ?? DEFAULT_SITE_CONTENT
  const contactLinks = contactLinksFor(c)
  const photos = brand?.aboutGallery ?? GALLERY
  const storyParagraphs = (c.aboutStory || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  const facts = [
    { label: c.aboutFact1Label, value: c.aboutFact1Value },
    { label: c.aboutFact2Label, value: c.aboutFact2Value },
    { label: c.aboutFact3Label, value: c.aboutFact3Value },
    { label: c.aboutFact4Label, value: c.aboutFact4Value },
  ].filter((f) => f.label.trim() || f.value.trim())
  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      <header className="relative overflow-hidden rounded-card bg-pine text-white">
        <div className="absolute inset-y-0 right-0 w-full opacity-70 sm:w-[58%]">
          <MountainScene hue={150} seed="adventur-next-about" muted />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-pine via-pine/88 to-pine/20" />
        <div className="relative z-10 max-w-[560px] px-6 py-8 sm:px-9 sm:py-10">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-white/55">
            Hiking together since {c.aboutFounded}
          </p>
          <h1 className="display mt-2.5 text-[34px] leading-[1.03] sm:text-[42px]">{c.aboutPageTitle}</h1>
          <p className="mt-3 text-[13.5px] leading-relaxed text-white/75">{c.aboutPageSubtitle}</p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Link
              to="/schedule"
              className="inline-flex h-9 items-center gap-1.5 rounded-control bg-white px-3.5 text-[13px] font-medium text-pine transition-colors hover:bg-white/90"
            >
              See upcoming hikes <ArrowRight className="size-4" />
            </Link>
            <a
              href={GROUP.contact.whatsapp}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-control border border-white/25 px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-white/10"
            >
              <MessageCircle className="size-4" /> Join the group
            </a>
          </div>
        </div>
        <div className="relative z-10 grid grid-cols-2 border-t border-white/10 sm:grid-cols-4">
          {facts.map((fact, i) => (
            <Fact key={i} label={fact.label} value={fact.value} />
          ))}
        </div>
      </header>

      <section className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="rounded-card border border-line p-5 sm:p-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">Who we are</p>
          <h2 className="display mt-1.5 text-[22px] font-semibold tracking-[-0.02em]">{c.aboutPageTitle}</h2>
          {storyParagraphs.map((paragraph, i) => (
            <p key={i} className="mt-3 text-[13.5px] leading-relaxed text-muted">
              {paragraph}
            </p>
          ))}
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-[12px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-3.5 text-faint" /> {c.location || c.aboutBase}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Users className="size-3.5 text-faint" /> Free community hikes
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="size-3.5 text-faint" /> Weekends, early starts
            </span>
          </div>
        </div>

        <div className="rounded-card border border-line p-5 sm:p-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">Find us</p>
          <h2 className="display mt-1.5 text-[18px] font-semibold tracking-[-0.02em]">Come on a hike</h2>
          <ul className="mt-3 space-y-0.5">
            {contactLinks.map(({ label, value, href, icon: Icon }) => (
              <li key={label}>
                <a
                  href={href}
                  target={href.startsWith('http') ? '_blank' : undefined}
                  rel="noreferrer"
                  className="group -mx-2 flex items-center gap-3 rounded-control px-2 py-2 transition-colors hover:bg-surface-2"
                >
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-raised text-muted">
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-medium">{label}</span>
                    <span className="block truncate text-[11.5px] text-faint">{value}</span>
                  </span>
                  <ArrowRight className="size-3.5 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-line pt-3 text-[11.5px] leading-relaxed text-faint">
            Meeting points are shared in the WhatsApp group before each hike. Participation is at your own responsibility.
          </p>
        </div>
      </section>

      <section className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="rounded-card border border-line p-5 sm:p-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">What you can expect</p>
          <h2 className="display mt-1.5 text-[18px] font-semibold tracking-[-0.02em]">A welcoming community</h2>
          <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-muted">
            <li>Free weekend hikes across the UAE mountains.</li>
            <li>Guides who look after beginners and experienced hikers alike.</li>
            <li>Clear meeting points shared before each hike.</li>
            <li>Carpool coordination between confirmed hikers.</li>
            <li>A family-friendly atmosphere on every trail.</li>
          </ul>
        </div>
        <div className="rounded-card border border-line p-5 sm:p-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">How to join</p>
          <h2 className="display mt-1.5 text-[18px] font-semibold tracking-[-0.02em]">Get started</h2>
          <p className="mt-3 text-[13px] leading-relaxed text-muted">
            Join the WhatsApp group, browse upcoming hikes, and register as a member. No membership fees for trail access.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a
              href={GROUP.contact.whatsapp}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-control bg-pine px-3 text-[12.5px] font-medium text-white transition-colors hover:bg-pine-2"
            >
              <MessageCircle className="size-3.5" /> WhatsApp group
            </a>
            <Link
              to="/register"
              className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line-strong bg-surface px-3 text-[12.5px] font-medium transition-colors hover:bg-surface-2"
            >
              Register
            </Link>
          </div>
        </div>
      </section>

      <section className="mt-7">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="display text-[19px] font-semibold tracking-[-0.02em]">From our hikes</h2>
            <p className="mt-0.5 text-[12.5px] text-muted">Photographs from past Adventur Next weekends.</p>
          </div>
          <span className="text-[11.5px] text-faint">{photos.length} photos</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((src, i) => (
            <a
              key={src}
              href={src}
              target="_blank"
              rel="noreferrer"
              className="group block overflow-hidden rounded-tile bg-raised"
              aria-label={`Open hike photo ${i + 1}`}
            >
              <img
                src={galleryThumb(src)}
                srcSet={gallerySrcset(src)}
                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                alt={`Adventur Next hike, photo ${i + 1}`}
                loading="lazy"
                decoding="async"
                className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
              />
            </a>
          ))}
        </div>
      </section>

      <section className="mt-7 rounded-card border border-line bg-surface-2/60 p-5 text-center sm:p-7">
        <BrandLockup className="mx-auto mb-5 w-[240px]" markSize={76} />
        <h2 className="display text-[20px] font-semibold tracking-[-0.02em]">Every step takes you closer</h2>
        <p className="mx-auto mt-1.5 max-w-[520px] text-[13px] leading-relaxed text-muted">
          Come alone or bring a friend — you will leave as part of the hiking family. The next hike is already on the
          calendar.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Link
            to="/schedule"
            className="inline-flex h-9 items-center gap-1.5 rounded-control bg-pine px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-pine-2"
          >
            Upcoming hikes <ArrowRight className="size-4" />
          </Link>
          <Link
            to="/hikers"
            className="inline-flex h-9 items-center rounded-control border border-line-strong bg-surface px-3.5 text-[13px] font-medium transition-colors hover:bg-surface-2"
          >
            Meet the hikers
          </Link>
        </div>
      </section>
    </div>
  )
}
