import {
  AlertTriangle,
  ArrowRight,
  Bug,
  Check,
  Compass,
  Droplets,
  ExternalLink,
  HeartPulse,
  Mountain,
  Phone,
  Printer,
  ShieldAlert,
  Sun,
  ThermometerSun,
  Users,
  Waves,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { formatDmyDate } from '../../shared/date'

import { BrandMark } from '../components/Brand'
import { useSiteContent } from '../lib/api'

const EMERGENCY = [
  { number: '999', label: 'Police', detail: 'Missing person, injury in the mountains, any emergency', tone: 'danger' },
  { number: '998', label: 'Ambulance', detail: 'Medical emergency, heat stroke, snake or scorpion bite', tone: 'danger' },
  { number: '997', label: 'Civil Defence', detail: 'Fire and rescue', tone: 'danger' },
  { number: '995', label: 'Find & Rescue', detail: 'Search and rescue coordination', tone: 'warning' },
]

const OTHER_NUMBERS = [
  { number: '996', label: 'Coastguard', detail: 'Marine emergencies' },
  { number: '991', label: 'Electricity failure', detail: 'Power lines down' },
  { number: '922', label: 'Water failure', detail: 'Water supply issues' },
  { number: '901', label: 'Dubai Police non-emergency', detail: 'Enquiries, reports that are not urgent' },
  { number: '8004444', label: 'Al Ameen', detail: 'Report a security incident (Dubai)' },
]

const CHECKLIST = [
  'Emergency contact saved in your phone and written in your pack',
  'Route shared with someone staying behind, plus a return time',
  '3–4 litres of water per person and electrolytes',
  'Offline map downloaded and phone fully charged (+ power bank)',
  'Sun protection: cap, sunglasses, long sleeves, SPF 50',
  'Shoes with grip, headlamp, first-aid kit, whistle',
  'Weather checked — including rain in the mountains, not just your city',
  'Told someone the car park and the route: "Turn Around, Don\'t Drown" if water is moving',
]

const COASTGUARD = { number: '996', label: 'Coastguard', detail: 'Marine emergencies' }

type Hazard = {
  id: string
  title: string
  summary: string
  icon: ReactNode
  accent: string
  tint: string
  points: string[]
}

const HAZARDS: Hazard[] = [
  {
    id: 'heat',
    title: 'Heat & sun',
    summary: 'The biggest risk on a UAE hike, from June to September especially.',
    icon: <Sun className="size-5" aria-hidden />,
    accent: '#b07a2c',
    tint: 'rgba(176,122,44,0.12)',
    points: [
      'Start before sunrise in summer. Daytime highs commonly pass 40°C and coastal humidity makes it feel worse.',
      'Drink 3–4 litres per person, plus electrolytes. Thirst arrives after you are already behind.',
      'The UAE midday break bans outdoor work under direct sun from 12:30 to 15:00, 15 June–15 September — treat it as your cue to be off exposed ground.',
      'Turn around at your cut-off time, not at the summit. Heat illness escalates fast.',
    ],
  },
  {
    id: 'wadis',
    title: 'Wadis & flash floods',
    summary: 'Dry one hour, a wall of water the next — rain far away can flood your wadi.',
    icon: <Waves className="size-5" aria-hidden />,
    accent: '#1f6f9c',
    tint: 'rgba(31,111,156,0.12)',
    points: [
      'Never camp, park or rest in a wadi bed, even when it is bone dry and the sky is clear.',
      'Storms in the mountains can send water down a valley hours later. Check NCEMA and weather warnings before you leave.',
      'Move to higher ground at the first sound of water or rise in level. Do not cross flowing water on foot or by car.',
      'As little as 15 cm of fast-moving water can knock an adult off their feet, and barriers are there for a reason.',
    ],
  },
  {
    id: 'navigation',
    title: 'Navigation & getting lost',
    summary: 'Most "lost hiker" callouts start with a fork taken confidently.',
    icon: <Compass className="size-5" aria-hidden />,
    accent: '#0f6b62',
    tint: 'rgba(15,107,98,0.12)',
    points: [
      'Carry a paper map or a downloaded offline map. Phone signal disappears in the mountains.',
      'Stop as soon as you are unsure. Retrace to the last certain point instead of pushing on.',
      'If you are truly lost: stay put, shelter from the sun, and make yourself visible. Three whistle blasts is the distress signal.',
      'Call 999 (or 995 for Find & Rescue) with your last known landmark — not just a pin you cannot describe.',
    ],
  },
  {
    id: 'mountains',
    title: 'Mountains & falls',
    summary: 'Jebel Jais, Jebel Hafeet and the wadi ridges are loose, steep and exposed.',
    icon: <Mountain className="size-5" aria-hidden />,
    accent: '#4b5563',
    tint: 'rgba(75,85,99,0.12)',
    points: [
      'Keep three points of contact on scrambles, and test every rock before you weight it.',
      'Stay off steep ground during and after rain — UAE rock turns slick quickly.',
      'Turn back if exposure feels beyond the group. A summit is optional; getting down is not.',
      'If someone falls, do not move them unless they are in danger. Call 998 and keep them warm.',
    ],
  },
  {
    id: 'wildlife',
    title: 'Snakes, scorpions & wildlife',
    summary: 'Bites usually happen when a hand or foot goes into a crevice first.',
    icon: <Bug className="size-5" aria-hidden />,
    accent: '#b45309',
    tint: 'rgba(180,83,9,0.12)',
    points: [
      'Look before you reach, sit or step. Shake out shoes and bags before putting them on.',
      'Give animals space, never feed them, and make noise so you do not surprise them on a narrow path.',
      'For a bite or sting: keep the person calm and still, remove rings or tight items, and get to hospital. Do not cut, suck or apply ice.',
      'Call 998 and tell them what bit the person and where, so the right antivenom is ready.',
    ],
  },
  {
    id: 'first-aid',
    title: 'First aid basics',
    summary: 'A small kit and three skills cover most trail incidents.',
    icon: <HeartPulse className="size-5" aria-hidden />,
    accent: '#b3261e',
    tint: 'rgba(179,38,30,0.12)',
    points: [
      'Blisters: treat early with clean, dry socks and a blister plaster — do not wait for the turn-around.',
      'Cuts and grazes: rinse with clean water, cover with a sterile dressing, and check it stays clean.',
      'Sprains: RICE — rest, ice, compression, elevation. If they cannot weight it, call for help.',
      'Know CPR and how to use an AED. The emergency operator can talk you through it on 998.',
    ],
  },
]

const HEAT_SIGNS = [
  {
    title: 'Heat exhaustion',
    tone: '#b07a2c',
    signs: ['Heavy sweating', 'Weakness or dizziness', 'Nausea and headache', 'Cramps, pale or clammy skin'],
    action: 'Move to shade, loosen clothing, sip water with electrolytes, cool the skin. Do not leave the person alone.',
  },
  {
    title: 'Heat stroke — emergency',
    tone: '#b3261e',
    signs: ['Hot, dry skin or confusion', 'Throbbing headache', 'Vomiting, seizures', 'Collapse or unconsciousness'],
    action: 'Call 998 immediately. Cool aggressively with water and airflow while waiting, and do not give drinks to someone drowsy.',
  },
]

const SEASONS = [
  {
    title: 'Summer · June to September',
    icon: <ThermometerSun className="size-5" aria-hidden />,
    lines: [
      'Walk at first light and finish before the heat builds.',
      'Choose shorter, shaded routes — wadi floors and ridges both trap heat.',
      'Double the water, add electrolytes, and watch each other for early confusion.',
      'Avoid exposed ground between 12:30 and 15:00, the UAE midday-break window.',
    ],
  },
  {
    title: 'Winter · November to March',
    icon: <Droplets className="size-5" aria-hidden />,
    lines: [
      'The best hiking season: cooler days and long, comfortable routes.',
      'Mountains get genuinely cold and windy — carry a warm layer and a windproof shell.',
      'Rain means flash-flood risk in wadis for hours afterwards, even far downstream.',
      'Fog and early sunset catch people out: take a headlamp and start early.',
    ],
  },
]

const RULES = [
  'Finish your member registration — emergency contact name, phone and relation are required before you can join a hike.',
  'Tell someone your route, car park and expected return time, and check in when you are back.',
  'Read the lead\'s notes for the specific hike. The level gives a range; the notes give the truth.',
  'Carry your ID and a charged phone, and keep the group together at junctions.',
  'Never hike alone in remote mountain areas, and never split a group without agreeing a meeting point.',
  'Respect closures, barriers and reserve rules. Rangers and police can and do close wadis.',
]

export function SafetyCenter() {
  const { data: site } = useSiteContent()
  const siteName = site?.siteName?.trim() || 'Adventur Next'
  const printedOn = formatDmyDate(Date.now())
  return (
    <>
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      {/* Hero */}
      <section className="relative isolate overflow-hidden rounded-card bg-[#0a3248] text-white">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1.5 bg-[repeating-linear-gradient(135deg,#da6f4d_0_14px,#0a3248_14px_28px)]" />
        <div
          aria-hidden
          className="absolute -right-16 -top-20 size-64 rounded-full opacity-20 blur-2xl"
          style={{ background: 'radial-gradient(circle,#da6f4d,transparent 65%)' }}
        />
        <div className="relative px-5 py-8 sm:px-8 sm:py-10">
          <span className="inline-flex items-center gap-2 rounded-[6px] border border-[#da6f4d]/40 bg-[#da6f4d]/15 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#f3c9b8]">
            <ShieldAlert className="size-3.5" aria-hidden /> Stay safe out there
          </span>
          <h1 className="display mt-3 text-[30px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[40px]">Safety Center</h1>
          <p className="mt-2.5 max-w-[54ch] text-[13.5px] leading-relaxed text-white/75">
            UAE-specific guidance for heat, wadis, mountains and emergencies — written so you can read it in a hurry, on a phone, with one bar of signal.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {['Emergency numbers', 'Heat & hydration', 'Wadi flooding', 'Mountain rescue'].map((chip) => (
              <span key={chip} className="rounded-[6px] border border-white/15 bg-white/10 px-2 py-1 text-[11px] font-medium text-white/85">
                {chip}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Emergency dial panel */}
      <section className="mt-6">
        <div className="flex items-center gap-2">
          <AlertTriangle className="size-4 text-danger" aria-hidden />
          <h2 className="text-[14px] font-semibold">In an emergency, call now</h2>
          <span className="ml-auto text-[11px] font-medium uppercase tracking-[0.08em] text-faint">UAE-wide</span>
        </div>
        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
          {EMERGENCY.map((item) => (
            <a
              href={`tel:${item.number}`}
              key={item.number}
              className="group flex items-start gap-3 rounded-card border border-danger/25 bg-surface p-3.5 shadow-card transition-colors hover:border-danger/50"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-tile bg-danger text-danger-ink">
                <Phone className="size-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="display block text-[18px] font-semibold leading-none tabular-nums">{item.number}</span>
                <span className="mt-1 block text-[12.5px] font-semibold">{item.label}</span>
                <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">{item.detail}</span>
              </span>
            </a>
          ))}
        </div>

        <div className="mt-2.5 rounded-card border border-line bg-surface p-3.5">
          <p className="text-[12px] font-semibold">Other useful numbers</p>
          <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
            {OTHER_NUMBERS.map((item) => (
              <li key={item.number} className="flex items-baseline gap-2 text-[12px] text-muted">
                <a href={`tel:${item.number}`} className="font-semibold tabular-nums text-fg hover:text-danger">
                  {item.number}
                </a>
                <span className="font-medium text-fg">{item.label}</span>
                <span className="text-faint">· {item.detail}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
            Apps: <span className="font-medium text-muted">AD999</span> (Abu Dhabi Police) and <span className="font-medium text-muted">DCAS SOS</span> (Dubai ambulance) can send your exact location. National coordination is handled by NCEMA.
          </p>
        </div>

        <div className="mt-2.5 rounded-card border border-line bg-surface-2 p-3.5">
          <p className="text-[12px] font-semibold">What to say when you call</p>
          <ol className="mt-1.5 grid gap-1.5">
            {[
              'Where exactly you are: trail name, car park, nearest landmark or emirate.',
              'What happened, and how many people are hurt.',
              'Any ongoing danger: traffic, water rising, fire, heat.',
              'Stay on the line and follow the operator\'s instructions. Do not hang up to "try someone else".',
            ].map((step, index) => (
              <li key={step} className="flex gap-2 text-[12px] leading-relaxed text-muted">
                <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-danger/10 text-[10.5px] font-semibold text-danger tabular-nums">
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Before you go */}
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Before you go</h2>
        <p className="mt-1 text-[12.5px] text-muted">Eight checks that prevent most bad days in the UAE hills.</p>
        <ul className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
          {CHECKLIST.map((item) => (
            <li key={item} className="flex gap-2 rounded-tile border border-line bg-surface p-2.5 text-[12.5px] leading-snug">
              <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-pine/10 text-pine">
                <Check className="size-3" aria-hidden />
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Hazard guide */}
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Hazard guide</h2>
        <p className="mt-1 text-[12.5px] text-muted">Six things that actually cause callouts here — and what to do about each.</p>
        <div className="mt-2.5 grid gap-2.5 md:grid-cols-2">
          {HAZARDS.map((hazard) => (
            <article key={hazard.id} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <div className="flex items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-tile" style={{ background: hazard.tint, color: hazard.accent }}>
                  {hazard.icon}
                </span>
                <div className="min-w-0">
                  <h3 className="text-[13.5px] font-semibold leading-tight">{hazard.title}</h3>
                  <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{hazard.summary}</p>
                </div>
              </div>
              <ul className="mt-2.5 grid gap-1.5">
                {hazard.points.map((point) => (
                  <li key={point} className="flex gap-2 text-[12px] leading-relaxed text-muted">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full" style={{ background: hazard.accent }} aria-hidden />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      {/* Heat illness comparison */}
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Heat illness: know the difference</h2>
        <p className="mt-1 text-[12.5px] text-muted">One you manage in shade. The other is a 998 call.</p>
        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
          {HEAT_SIGNS.map((block) => (
            <div key={block.title} className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
              <div className="h-1" style={{ background: block.tone }} aria-hidden />
              <div className="p-4">
                <h3 className="text-[13px] font-semibold" style={{ color: block.tone }}>
                  {block.title}
                </h3>
                <ul className="mt-2 grid gap-1">
                  {block.signs.map((sign) => (
                    <li key={sign} className="flex gap-2 text-[12px] leading-relaxed text-muted">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-current opacity-60" aria-hidden />
                      <span>{sign}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2.5 border-t border-line pt-2 text-[12px] leading-relaxed text-fg">{block.action}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Seasons */}
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">UAE seasons</h2>
        <p className="mt-1 text-[12.5px] text-muted">The same trail is a different hike in July and January.</p>
        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
          {SEASONS.map((season) => (
            <article key={season.title} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <div className="flex items-center gap-2">
                <span className="grid size-8 place-items-center rounded-tile bg-surface-2 text-muted">{season.icon}</span>
                <h3 className="text-[13px] font-semibold">{season.title}</h3>
              </div>
              <ul className="mt-2 grid gap-1.5">
                {season.lines.map((line) => (
                  <li key={line} className="flex gap-2 text-[12px] leading-relaxed text-muted">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-pine/40" aria-hidden />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      {/* Rules */}
      <section className="mt-7">
        <h2 className="text-[14px] font-semibold">Group rules & local practice</h2>
        <ol className="mt-2.5 grid gap-2">
          {RULES.map((rule, index) => (
            <li key={rule} className="flex gap-3 rounded-card border border-line bg-surface p-3.5 shadow-card">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-pine/10 text-[12px] font-semibold text-pine tabular-nums">
                {index + 1}
              </span>
              <span className="text-[12.5px] leading-relaxed text-muted">{rule}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* Helpful links */}
      <section className="mt-7 rounded-card border border-line bg-surface-2 p-4">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold">
          <Users className="size-4" aria-hidden /> Official sources
        </h2>
        <ul className="mt-2 grid gap-1.5">
          {[
            { label: 'UAE Government — handling emergencies and emergency numbers', href: 'https://u.ae/en/information-and-services/justice-safety-and-the-law/Safety/handling-emergencies' },
            { label: 'NCEMA — National Emergency Crisis and Disaster Management Authority', href: 'https://www.ncema.gov.ae' },
            { label: 'MoHRE — Occupational Heat Stress Prevention Policy (midday break)', href: 'https://www.mohre.gov.ae/en/guidance-and-awareness-portal-new/the-midday-break' },
            { label: 'Dubai Police — emergency and non-emergency contacts', href: 'https://www.dubaipolice.gov.ae/app/home/contactus' },
          ].map((link) => (
            <li key={link.href}>
              <a
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-start gap-1.5 text-[12px] leading-relaxed text-accent hover:underline"
              >
                <ExternalLink className="mt-0.5 size-3 shrink-0" aria-hidden />
                {link.label}
              </a>
            </li>
          ))}
        </ul>
      </section>

      <footer className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-4">
        <p className="text-[11.5px] text-faint">Safety guidance is general — the hike lead's notes and official warnings always take priority.</p>
        <button
          onClick={() => window.print()}
          className="ml-2 inline-flex items-center gap-1.5 rounded-control border border-line-strong bg-surface px-2 py-1 text-[11px] font-medium text-fg transition-colors hover:text-fg"
          aria-label="Print or save the safety checklist as a PDF"
        >
          <Printer className="size-3" aria-hidden /> Print / Save as PDF
        </button>
        <span className="text-[11px] text-faint">The printed sheet carries the club logo — pick “Save as PDF” in the print dialog to keep a copy.</span>
        <span className="text-[11px] text-faint">Save it to your phone before the hike: the sheet opens offline, with no signal needed.</span>
        <Link to="/hikes" className="ml-auto inline-flex items-center gap-1 text-[12px] font-semibold text-accent">
          Find a suitable trail <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </footer>

      {/* Hidden landmarks for quick in-page scanning on small screens */}
      <p className="sr-only">
        Emergency numbers: police 999, ambulance 998, civil defence 997, find and rescue 995, coastguard 996. Heat: carry 3–4 litres, start before sunrise, avoid 12:30–15:00 from 15 June to 15 September. Wadis: never camp or park in a wadi bed, move to higher ground, never cross flowing water. Navigation: stop early, stay put, three whistle blasts. Snake or scorpion bite: keep still, remove tight items, call 998.
      </p>
      <p className="sr-only" style={{ fontSize: '12px', marginTop: '0.5rem' }}>Press Ctrl+P (or Cmd+P) to print this safety checklist, or choose Save as PDF in the print dialog to keep a branded copy.</p>
    </div>

    {/* The printed sheet: hidden on screen, and the only thing that prints. */}
    {createPortal(
      <section className="print-sheet" aria-hidden>
        <header className="print-sheet-head">
          <BrandMark size={40} />
          <div className="print-sheet-identity">
            <p className="print-sheet-name">{siteName}</p>
            <p className="print-sheet-sub">UAE hiking community · Safety Center</p>
          </div>
          <p className="print-sheet-date">Printed {printedOn}</p>
        </header>

        <h1 className="print-sheet-title">Safety checklist</h1>
        <p className="print-sheet-lede">
          Tick every line before you set off. The hike lead's notes and official warnings always take priority over this sheet.
        </p>

        <ol className="print-sheet-list">
          {CHECKLIST.map((item) => (
            <li key={item}>
              <span className="print-sheet-box" aria-hidden />
              <span>{item}</span>
            </li>
          ))}
        </ol>

        <h2 className="print-sheet-h2">Emergency numbers (UAE)</h2>
        <ul className="print-sheet-numbers">
          {[...EMERGENCY, COASTGUARD].map((entry) => (
            <li key={entry.number}>
              <span className="print-sheet-number">{entry.number}</span>
              <span>
                <strong>{entry.label}</strong> — {entry.detail}
              </span>
            </li>
          ))}
        </ul>

        <p className="print-sheet-note">
          Source: {siteName} Safety Center at {typeof window !== 'undefined' ? window.location.origin : ''}/safety. Keep this
          sheet with your pack and a copy on your phone.
        </p>
      </section>,
      document.body,
    )}
    </>
  )
}
