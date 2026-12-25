import { AtSign, Globe, Mail, MessageCircle, Phone } from 'lucide-react'

import { GROUP } from '../../shared/community'
import { DEFAULT_SITE_CONTENT } from '../../shared/site-content'
import { useSiteContent } from '../lib/api'

/**
 * Contact options, using only the club's verified details. The admin's saved
 * email and phone win when set; otherwise the shipped details are shown.
 * There is no form here, so there is nothing to submit and nothing to fake.
 */
export function Contact() {
  const { data: site } = useSiteContent()
  const c = site ?? DEFAULT_SITE_CONTENT
  const savedEmail = c.contactEmail.trim()
  const email = savedEmail || GROUP.contact.email
  const savedPhone = c.contactPhone.trim()
  const phone = savedPhone || GROUP.contact.phone
  const phoneHref = savedPhone ? `tel:${savedPhone.replace(/[^+\d]/g, '')}` : GROUP.contact.phoneHref

  const links = [
    {
      label: 'Email',
      value: email,
      href: `mailto:${email}`,
      icon: Mail,
    },
    {
      label: 'WhatsApp group',
      value: 'Join the Adventur Next group chat',
      href: GROUP.contact.whatsapp,
      icon: MessageCircle,
    },
    {
      label: 'Phone',
      value: phone,
      href: phoneHref,
      icon: Phone,
    },
    {
      label: 'Instagram',
      value: '@adventur.next',
      href: GROUP.contact.instagram,
      icon: AtSign,
    },
    {
      label: 'Facebook',
      value: 'adventur.next',
      href: GROUP.contact.facebook,
      icon: Globe,
    },
  ]

  return (
    <div className="mx-auto max-w-[720px] px-5 py-10 sm:px-8 sm:py-14">
      <h1 className="display text-[30px] leading-[1.05] tracking-[-0.03em] sm:text-[36px]">Contact</h1>
      <p className="mt-3 max-w-[52ch] text-[14px] leading-relaxed text-muted">
        Questions about a hike or the club? Reach the Adventur Next team at the options below.
      </p>

      <ul className="mt-6 grid gap-2">
        {links.map(({ label, value, href, icon: Icon }) => (
          <li key={label}>
            <a
              href={href}
              target={href.startsWith('http') ? '_blank' : undefined}
              rel="noreferrer"
              className="flex min-h-11 items-center gap-3 rounded-control border border-line bg-surface px-3.5 py-2.5 transition-colors hover:border-pine/25 hover:bg-surface-2"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold text-fg">{label}</span>
                <span className="block truncate text-[12.5px] text-muted">{value}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>

      <p className="mt-5 text-[12px] leading-relaxed text-faint">
        Meeting points and last-minute hike changes are shared in the WhatsApp group.
      </p>
    </div>
  )
}
