import {
  ArrowRight,
  Backpack,
  BatteryCharging,
  Compass,
  Droplets,
  Flame,
  Footprints,
  MapPin,
  Mountain,
  Navigation,
  ShieldAlert,
  Shirt,
  Sun,
  Tent,
  ThermometerSun,
  Wallet,
  Wrench,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router'

import { galleryThumb } from '../lib/images'
import { GALLERY } from '../../shared/community'

type GearCategory = {
  id: string
  title: string
  icon: LucideIcon
  summary: string
  /** Token colours for the icon tile, so nothing hardcodes a palette. */
  tint: string
  accent: string
  items: { title: string; description: string }[]
}

const CATEGORIES: GearCategory[] = [
  {
    id: 'footwear',
    title: 'Footwear',
    icon: Footprints,
    summary: 'Grip and fit matter more than ankle height. UAE rock is abrasive and loose gravel punishes a loose heel.',
    tint: '#e0f2fe',
    accent: '#0369a1',
    items: [
      { title: 'Trail runners vs. boots', description: 'Trail runners are lighter and dry faster in wadi heat; boots win on scree and long descents with a heavy pack.' },
      { title: 'Grip on hot rock', description: 'Look for soft rubber with deep lugs. Airy meshes keep feet cooler but let in fine sand — gaiters help.' },
      { title: 'Fit and sizing', description: 'Leave a thumb-width at the toe. Feet swell in heat, so try boots on late in the day and with your hiking socks.' },
      { title: 'Break-in', description: 'Two or three short walks before a long hike. Taping hot spots early prevents most blisters.' },
      { title: 'Socks', description: 'Merino or synthetic blends wick and resist odour. Avoid cotton — it holds sweat against the skin.' },
    ],
  },
  {
    id: 'packs',
    title: 'Backpacks',
    icon: Backpack,
    summary: 'A 20–30 L daypack covers almost every UAE hike. Fit the torso length before you fall in love with the colour.',
    tint: '#e2efe5',
    accent: '#2e6a4b',
    items: [
      { title: 'Daypacks (10–30 L)', description: 'Enough for water, layers, food and a first-aid kit. Look for a hydration sleeve and side compression straps.' },
      { title: 'Overnight packs (30–50 L)', description: 'For Jebel Jais or desert camps. Prioritise a comfortable hip belt that carries weight on the hips.' },
      { title: 'Multi-day (50 L+)', description: 'Rarely needed here, but useful for wadis with camping gear. Adjustable suspension helps with heavier loads.' },
      { title: 'Fit guide', description: 'Measure from the base of the neck to the top of the hips. Most packs adjust in 5 cm steps.' },
      { title: 'Packing order', description: 'Heavy items close to your spine and above the hip belt; water and sun cream where you can reach without stopping.' },
    ],
  },
  {
    id: 'hydration',
    title: 'Water & hydration',
    icon: Droplets,
    summary: 'The single most important piece of gear here. Carry 3–4 L for a summer morning hike and plan refills before you leave.',
    tint: '#e0f2fe',
    accent: '#0284c7',
    items: [
      { title: 'Bottles vs. bladders', description: 'Bottles are easier to fill and clean; bladders make drinking effortless on the move. Many hikers carry both.' },
      { title: 'How much', description: 'Roughly 0.5 L per hour in winter sun, up to 1 L per hour in summer heat. Add more for exposed ridges.' },
      { title: 'Electrolytes', description: 'Sweat carries salt. Tablets or a pinch of salt in one bottle prevent cramps and headaches on long hot days.' },
      { title: 'Filtration', description: 'Squeeze filters are light and cover wadi pools and farm taps. Never assume standing water is safe.' },
      { title: 'Cooling trick', description: 'Freeze one bottle half-full the night before. It stays cold for hours and gives you ice water at the summit.' },
    ],
  },
  {
    id: 'clothing',
    title: 'Clothing',
    icon: Shirt,
    summary: 'Loose, light and long-sleeved beats shorts and a t-shirt. Covering up is cooler in direct sun than bare skin.',
    tint: '#f8ecd8',
    accent: '#a26a22',
    items: [
      { title: 'Base layers', description: 'Moisture-wicking synthetic or merino. Cotton holds sweat and chills you the moment you stop.' },
      { title: 'Sun protection', description: 'Long sleeves, a wide-brim hat and a neck gaiter. UPF fabrics are worth it for exposed ridge walks.' },
      { title: 'Insulation for winter', description: 'Desert and mountain nights drop fast. A light fleece or puffy lives in the pack all year.' },
      { title: 'Rain shell', description: 'A packable shell earns its place in wadis, where storms upstream can arrive with no warning at your feet.' },
      { title: 'What not to wear', description: 'No jeans, no new boots, no untested kit on a long hike. Comfort beats style on every trail.' },
    ],
  },
  {
    id: 'sun',
    title: 'Sun & heat',
    icon: Sun,
    summary: 'Sunburn and heat illness cause more UAE callouts than falls. Shade, timing and coverage are the gear.',
    tint: '#fbe9e3',
    accent: '#b0452e',
    items: [
      { title: 'Sunscreen', description: 'SPF 50 on ears, neck and hands. Reapply every two hours — sweat removes it faster than you think.' },
      { title: 'Hat and sunglasses', description: 'A brimmed hat plus polarised, UV-rated glasses. Glare off pale rock is genuinely tiring.' },
      { title: 'Cooling towel', description: 'A damp towel around the neck drops perceived temperature quickly during a rest stop.' },
      { title: 'Start times', description: 'Between June and September, finish by 09:00. Carry a headlamp for the pre-dawn start.' },
    ],
  },
  {
    id: 'shelter',
    title: 'Shelter & sleep',
    icon: Tent,
    summary: 'Overnight hikes need shade and insulation, not four-season mountaineering kit.',
    tint: '#f1f5f9',
    accent: '#475569',
    items: [
      { title: 'Tents', description: 'A 3-season double-wall tent handles wind and condensation. Check the fly is rated for the wind you expect on ridges.' },
      { title: 'Sleeping bags', description: 'A comfort rating around 5–10 °C covers most UAE nights; desert winter can still dip near freezing.' },
      { title: 'Sleeping pads', description: 'R-value matters less here than comfort, but a pad still keeps the ground chill off your back.' },
      { title: 'Emergency shelter', description: 'A foil blanket or bivvy bag weighs almost nothing and belongs in every pack, even on a day hike.' },
    ],
  },
  {
    id: 'navigation',
    title: 'Navigation',
    icon: Navigation,
    summary: 'Phone battery and signal both fail in wadis. A downloaded map and a paper backup are not optional.',
    tint: '#e0f2fe',
    accent: '#075985',
    items: [
      { title: 'Offline maps', description: 'Download the area before you drive out. Pin your car park and the trailhead as waypoints.' },
      { title: 'Paper backup', description: 'A printed map and a compass weigh nothing. Learn to take a bearing before you need one.' },
      { title: 'Power', description: 'A power bank and a short cable. Cold and heat both drain phone batteries faster than you expect.' },
      { title: 'Satellite messaging', description: 'A personal locator beacon or satellite messenger is the only reliable rescue signal in the mountains.' },
      { title: 'Tell someone', description: 'Route, car park, expected return. The best navigation plan is one someone else knows about.' },
    ],
  },
  {
    id: 'repair',
    title: 'Repair & first aid',
    icon: Wrench,
    summary: 'Small failures end hikes: a split strap, a blister, a dead headlamp. Carry the fix, not the whole toolbox.',
    tint: '#fbe9e3',
    accent: '#b0452e',
    items: [
      { title: 'Repair kit', description: 'Duct tape, zip ties, a needle and strong thread, spare buckle. Tape wrapped around a pole is free space.' },
      { title: 'Blister care', description: 'Moleskin or blister plasters plus antiseptic wipes. Treat hot spots early, before they break.' },
      { title: 'Headlamp', description: 'With spare batteries. A phone torch is not a headlamp and it drains the device you navigate with.' },
      { title: 'Whistle', description: 'Three blasts is the distress signal. Attach it to your shoulder strap, not inside the pack.' },
      { title: 'Medication', description: 'Personal meds plus painkillers and antihistamine. Check expiry dates every season.' },
    ],
  },
]

const UAE_NOTES = [
  {
    icon: ThermometerSun,
    title: 'Heat is the main hazard',
    body: 'Plan around 05:00–09:00 in summer. Carry 1 L per hour, drink before you feel thirsty, and treat confusion or stopped sweating as an emergency — call 998.',
  },
  {
    icon: Droplets,
    title: 'Water is the gear',
    body: 'Three to four litres for a half-day summer hike. Freeze a bottle overnight, add electrolytes, and know where the next refill is before you start.',
  },
  {
    icon: Sun,
    title: 'Cover up, don’t strip off',
    body: 'Loose long sleeves, a brimmed hat and a neck gaiter keep you cooler than bare skin. Sunburn dehydrates you as surely as sweat.',
  },
  {
    icon: Flame,
    title: 'Wadis flood without warning',
    body: 'Rain 50 km upstream can reach you in an hour. Never camp or park in a wadi bed, and check mountain forecasts, not just the city.',
  },
  {
    icon: BatteryCharging,
    title: 'Two power banks',
    body: 'One in the pack, one in a pocket. Heat and navigation both drain phones fast, and a dead phone is a dead map.',
  },
  {
    icon: Compass,
    title: 'Signal is not a plan',
    body: 'Wadis and ridges have no coverage. Download offline maps, carry a paper backup, and leave your route with someone at home.',
  },
]

const GUIDES = [
  {
    title: 'Choosing your first boots',
    points: [
      'Match the boot to the terrain you actually hike, not the trip you dream about.',
      'Try boots on with the socks you will wear, late in the day when feet are larger.',
      'Check the heel lock: your heel should not lift when you walk uphill.',
      'Walk the shop ramp and stairs for ten minutes before deciding.',
      'Budget for two or three short break-in hikes before a long day.',
    ],
  },
  {
    title: 'Fitting a pack',
    points: [
      'Measure your torso length, then pick a pack built for that range.',
      'Most of the weight should sit on the hip belt, not the shoulders.',
      'Load lifters should angle around 45 degrees when the pack is full.',
      'Test with 8–10 kg of real weight — water is the heaviest thing you carry.',
      'Check you can reach water, snacks and sun cream without taking it off.',
    ],
  },
  {
    title: 'Budget vs. premium',
    points: [
      'Mid-range gear is usually the best value for a first season.',
      'Spend on footwear and water capacity first; accessories can wait.',
      'Last-season models are the same product at a lower price.',
      'Borrow or rent camping gear before committing to overnight hikes.',
      'Cost per use beats sticker price for anything you carry weekly.',
    ],
  },
]

const PHOTOS = GALLERY.filter((_, index) => index % 9 === 0).slice(0, 4)

const UAE_GEAR = [
  {
    name: 'Trail runners (Salomon XA Pro 3D / Hoka Speedgoat)',
    detail: 'Light, breathable and grippy on hot UAE rock. Dry fast after wadi crossings. Best all-round choice for most trails here.',
    where: 'Buy: Adventure HQ (Dubai Mall, Mall of the Emirates), Sun & Sand Sports, or online at namshi.com / 6thstreet.com. Budget option: Decathlon Al Khail (AED 250–400).',
  },
  {
    name: 'Hiking boots (Salomon Quest 4D / Merrell Moab 3)',
    detail: 'For scree, steep descents and heavy packs. Ankle support matters on loose gravel in Hatta and Fujairah.',
    where: 'Buy: Adventure HQ, Sun & Sand Sports, or amazon.ae. Budget option: Decathlon (AED 350–600).',
  },
  {
    name: 'Daypack 20–30 L (Osprey Talon 22 / Deuter Speed Lite 24)',
    detail: 'Hydration sleeve, hip belt and side compression. Fits water, layers, food and first aid for a full day.',
    where: 'Buy: Adventure HQ, GO Sport (Dubai Mall), or amazon.ae. Budget option: Decathlon Quechua (AED 120–250).',
  },
  {
    name: 'Hydration bladder 2–3 L (CamelBak Crux / Osprey Hydraulics)',
    detail: 'Hands-free drinking on the move. Pair with a 1 L bottle for electrolytes. Clean weekly to avoid mould in the heat.',
    where: 'Buy: Adventure HQ, GO Sport, or amazon.ae. Budget option: Decathlon (AED 60–120).',
  },
  {
    name: 'Trekking poles (Black Diamond Trail / Leki Micro Vario)',
    detail: 'Save knees on steep descents and test footing on loose rock. Collapsible for travel and scrambling.',
    where: 'Buy: Adventure HQ, Sun & Sand Sports, or amazon.ae. Budget option: Decathlon (AED 80–180).',
  },
  {
    name: 'Wide-brim sun hat (Outdoor Research Sun Runner / Columbia Bora Bora)',
    detail: 'Shade for face, neck and ears. UPF 50 fabric. Essential June–September; useful year-round on exposed ridges.',
    where: 'Buy: Adventure HQ, Sun & Sand Sports, or amazon.ae. Budget option: Decathlon / Carrefour (AED 40–90).',
  },
  {
    name: 'Polarised sunglasses (Oakley / Julbo)',
    detail: 'Cut glare off pale rock and sand. UV400 rating minimum. Wrap-around styles keep dust out in wadis.',
    where: 'Buy: Sun & Sand Sports, Magrabi (malls), or amazon.ae. Budget option: Decathlon (AED 60–150).',
  },
  {
    name: 'SPF 50 sunscreen (La Roche-Posay Anthelios / Neutrogena)',
    detail: 'Reapply every 2 hours — sweat removes it fast. Don\'t forget ears, neck and hands. Water-resistant formulas last longer.',
    where: 'Buy: Boots, BinSina, Life Pharmacy, or any supermarket. Budget option: Nivea / Banana Boat (AED 25–50).',
  },
  {
    name: 'Headlamp with spare batteries (Petzl Actik Core / Black Diamond Spot)',
    detail: 'For pre-dawn starts and wadi exits after dark. 300+ lumens. Lock the button so it doesn\'t turn on in your pack.',
    where: 'Buy: Adventure HQ, GO Sport, or amazon.ae. Budget option: Decathlon (AED 50–120).',
  },
  {
    name: 'First aid kit (Adventure Medical Kits Ultralight)',
    detail: 'Blister care, antiseptic, painkillers, antihistamine, tape, gauze. Add personal meds. Check expiry every season.',
    where: 'Buy: Adventure HQ, or assemble your own from Boots / Life Pharmacy. Budget option: Decathlon (AED 40–80).',
  },
  {
    name: 'Trekking socks (Darn Tough / Smartwool)',
    detail: 'Merino or synthetic blend. Cushioned heel and toe. Two pairs for long hikes — swap at the summit.',
    where: 'Buy: Adventure HQ, Sun & Sand Sports, or amazon.ae. Budget option: Decathlon (AED 25–60 per pair).',
  },
  {
    name: 'Emergency bivvy / foil blanket',
    detail: 'Weighs almost nothing. Reflects body heat if stranded. Belongs in every pack, even on short day hikes.',
    where: 'Buy: Adventure HQ, or any pharmacy. Budget option: Carrefour / Spinneys (AED 10–25).',
  },
  {
    name: 'Light fleece or puffy jacket (Patagonia R1 / Uniqlo Ultra Light Down)',
    detail: 'Desert and mountain nights drop fast. A packable layer earns its place year-round, even in summer.',
    where: 'Buy: Adventure HQ, Uniqlo (malls), or amazon.ae. Budget option: Decathlon (AED 80–200).',
  },
  {
    name: 'Power bank 10000 mAh (Anker PowerCore)',
    detail: 'Heat and GPS drain phone batteries fast. One in the pack, one in a pocket. Charge fully the night before.',
    where: 'Buy: Sharaf DG, Jumbo, or amazon.ae. Budget option: Carrefour / Lulu (AED 40–80).',
  },
  {
    name: 'Offline map app (AllTrails / Gaia GPS / Maps.me)',
    detail: 'Download the area before you leave. Pin car park and trailhead. Phone signal fails in wadis and on ridges.',
    where: 'Free download on iOS/Android. Premium features AED 15–30/month. Wikiloc is popular for UAE trails.',
  },
]

export function GearGuide() {
  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      {/* Hero */}
      <section className="relative isolate overflow-hidden rounded-card bg-[#0a3248] text-white">
        <div
          aria-hidden
          className="absolute inset-0 opacity-90"
          style={{ background: 'radial-gradient(120% 90% at 10% 0%, 1d5a6b 0%, #0c3444 40%, #0a3248 75%)' }}
        />
        <div aria-hidden className="absolute -right-8 -top-10 text-[170px] leading-none opacity-10">
          🎒
        </div>
        <div className="relative px-5 py-8 sm:px-8 sm:py-10">
          <span className="inline-flex items-center gap-2 rounded-[6px] border border-white/20 bg-white/10 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/85">
            <ShieldAlert className="size-3.5" aria-hidden /> Gear library
          </span>
          <h1 className="display mt-3 text-[30px] font-semibold leading-[1.03] tracking-[-0.03em] sm:text-[40px]">
            Gear &amp; Equipment
          </h1>
          <p className="mt-2.5 max-w-[54ch] text-[13.5px] leading-relaxed text-white/80">
            What to carry, how to choose it, and what changes when the hike is in the UAE. Eight categories, honest
            guidance, no brand loyalty.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {['Footwear', 'Packs', 'Water', 'Clothing', 'Sun & heat', 'Shelter', 'Navigation', 'Repair'].map((chip) => (
              <span
                key={chip}
                className="rounded-[6px] border border-white/15 bg-white/10 px-2 py-1 text-[11px] font-medium text-white/85"
              >
                {chip}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Categories */}
      <section className="mt-7">
        <div className="flex flex-wrap items-end gap-2">
          <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">Pack by category</h2>
          <span className="ml-auto rounded-[6px] bg-surface-2 px-2 py-1 text-[11.5px] font-medium text-muted">
            {CATEGORIES.length} categories
          </span>
        </div>
        <p className="mt-1 text-[12.5px] text-muted">Tap a category to open the detail. Everything else stays scannable.</p>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {CATEGORIES.map((category) => {
            const Icon = category.icon
            return (
              <details
                key={category.id}
                className="group rounded-card border border-line bg-surface p-4 shadow-card transition-colors open:border-pine/25"
              >
                <summary className="flex cursor-pointer list-none items-start gap-3 [&::-webkit-details-marker]:hidden">
                  <span
                    className="grid size-10 shrink-0 place-items-center rounded-tile"
                    style={{ background: category.tint, color: category.accent }}
                  >
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-semibold">{category.title}</span>
                    <span className="mt-0.5 block text-[12.5px] leading-relaxed text-muted">{category.summary}</span>
                  </span>
                  <span className="mt-1 text-[11px] font-semibold text-accent group-open:hidden">Open</span>
                  <span className="mt-1 hidden text-[11px] font-semibold text-faint group-open:inline">Close</span>
                </summary>
                <ul className="mt-3 grid gap-2 border-t border-line pt-3">
                  {category.items.map((item) => (
                    <li key={item.title} className="flex gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full" style={{ background: category.accent }} aria-hidden />
                      <span className="min-w-0">
                        <span className="block text-[12.5px] font-medium">{item.title}</span>
                        <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">{item.description}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )
          })}
        </div>
      </section>

      {/* UAE-specific gear notes */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">What the UAE changes</h2>
        <p className="mt-1 text-[12.5px] text-muted">
          Six differences between a European hiking kit list and one that works here.
        </p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {UAE_NOTES.map(({ icon: Icon, title, body }) => (
            <article key={title} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <span className="grid size-9 place-items-center rounded-tile bg-pine/10 text-pine">
                <Icon className="size-4" aria-hidden />
              </span>
              <h3 className="mt-2.5 text-[13px] font-semibold">{title}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{body}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Buying guides */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display flex items-center gap-2 text-[19px] font-semibold tracking-[-0.01em]">
          <Wallet className="size-5 text-warning" aria-hidden /> Buying well
        </h2>
        <p className="mt-1 text-[12.5px] text-muted">Three guides that answer most first-purchase questions.</p>
        <div className="mt-3 grid gap-2.5 lg:grid-cols-3">
          {GUIDES.map((guide) => (
            <article key={guide.title} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <h3 className="text-[13.5px] font-semibold">{guide.title}</h3>
              <ul className="mt-2 grid gap-1.5">
                {guide.points.map((point) => (
                  <li key={point} className="flex gap-2 text-[12.5px] leading-relaxed text-muted">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-pine/40" aria-hidden />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      {/* UAE gear shop */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">Gear for UAE hiking — what to buy and where</h2>
        <p className="mt-1 text-[12.5px] text-muted">
          {UAE_GEAR.length} essential items with honest picks and the cheapest places to buy them in the UAE.
        </p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {UAE_GEAR.map((item) => (
            <article key={item.name} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <h3 className="text-[13px] font-semibold">{item.name}</h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{item.detail}</p>
              <p className="mt-2 text-[11.5px] leading-relaxed text-faint">{item.where}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Photos */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">Kit in the field</h2>
        <p className="mt-1 text-[12.5px] text-muted">What the gear actually looks like on a UAE trail.</p>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PHOTOS.map((src) => (
            <img
              key={src}
              src={galleryThumb(src, 480)}
              alt=""
              loading="lazy"
              decoding="async"
              className="aspect-[4/3] w-full rounded-tile object-cover"
            />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link to="/gallery" className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent">
            Open the photo gallery <ArrowRight className="size-3.5" aria-hidden />
          </Link>
          <Link to="/hikers" className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent">
            Ask the community <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </section>

      {/* Related */}
      <section className="mt-8 border-t border-line pt-6">
        <div className="grid gap-2.5 sm:grid-cols-3">
          {[
            { to: '/safety', title: 'Safety Center', body: 'Emergency numbers, heat illness and wadi rules.', icon: ShieldAlert },
            { to: '/levels', title: 'Hiking Levels', body: 'Ten levels, honest grades, and where you fit.', icon: Mountain },
            { to: '/hikes', title: 'Find a trail', body: 'Browse UAE hikes by distance, region and difficulty.', icon: MapPin },
          ].map(({ to, title, body, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="flex gap-3 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-pine/25"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-tile bg-pine/10 text-pine">
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold">{title}</span>
                <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">{body}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <footer className="mt-8 border-t border-line pt-4">
        <p className="text-[11.5px] text-faint">
          Gear advice is general. Check the hike lead’s notes and the trail conditions before you rely on any of it.
        </p>
      </footer>
    </div>
  )
}
