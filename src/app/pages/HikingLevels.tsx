import { BookOpen, Clock, Compass, Droplets, Footprints, MapPin, Mountain, Shirt } from 'lucide-react'
import { Link } from 'react-router'

import { BAND_GUIDES, HIKING_LEVELS, type BandGuide, type HikingLevel } from '../../shared/community'

const thumb = (n: number, width: 480 | 960 = 480) =>
  `/gallery/thumbs/adventur-next-${String(n).padStart(2, '0')}-${width}.webp`

const bandColour = (band: HikingLevel['band']) => BAND_GUIDES.find((b) => b.band === band)?.colour ?? '#3f7d58'

const levelsInBand = (band: HikingLevel['band']) => HIKING_LEVELS.filter((level) => level.band === band)

const FACTS = [
  {
    icon: Compass,
    emoji: '📏',
    title: 'Distance',
    body: 'How far you walk, usually counted as the whole round trip. 5 km on a flat track is a different day to 5 km of boulders.',
  },
  {
    icon: Mountain,
    emoji: '⛰️',
    title: 'Elevation gain',
    body: 'The total metres you climb, not the height of the peak. 600 m of gain is roughly an hour of extra walking on its own.',
  },
  {
    icon: Droplets,
    emoji: '🌡️',
    title: 'Terrain and heat',
    body: 'Loose rock, scree, scrambling and exposure all slow you down. So does the UAE sun — the same route can feel a level harder at 40°C.',
  },
]

const GLOSSARY = [
  {
    term: 'Elevation gain (ascent)',
    body: 'Every metre the route climbs, added up. A rolling trail can gain as much as a single peak.',
  },
  {
    term: 'Scrambling',
    body: 'Ground where you use your hands as well as your feet. Easy scrambling (class 2–3) is common on UAE ridges.',
  },
  {
    term: 'Switchbacks',
    body: 'Zig-zags cut into a steep slope to make the climb gentler. They add distance but save your legs.',
  },
  {
    term: 'Exposure',
    body: 'How much open drop is beside the path. It affects confidence and speed as much as fitness does.',
  },
  {
    term: "Naismith's rule",
    body: 'A planning shortcut from 1892: one hour per 5 km, plus one hour for every 600 m climbed, before breaks.',
  },
  {
    term: 'Cut-off time',
    body: 'The time the lead will turn the group around to be back before dark, whatever the summit is still doing.',
  },
]

const PHOTOS = [
  {
    src: thumb(26, 960),
    label: 'Levels 1–3',
    title: 'Gentle paths, big views',
    body: 'Short, sociable and open to everyone — the way most of us started.',
  },
  {
    src: thumb(7, 960),
    label: 'Levels 4–7',
    title: 'Real climbs through wadis and ridges',
    body: 'Steady ascent, loose rock and a few hours on your feet.',
  },
  {
    src: thumb(44, 960),
    label: 'Levels 8–10',
    title: 'Long days, scrambling and big descents',
    body: 'Early starts, full kit and the experience to pace yourself.',
  },
]

const HEAT_RULES = [
  { icon: Droplets, text: 'Carry 3–4 litres per person, plus electrolytes. Water runs out faster than you expect on a ridge.' },
  { icon: Clock, text: 'In summer we start before sunrise. The same route is a level harder at 40°C.' },
  { icon: Footprints, text: 'Shoes with grip. Sandals and jeans do not belong on loose rock.' },
  { icon: MapPin, text: 'Share the route and expected return time, and keep a charged phone and power bank.' },
  { icon: Shirt, text: 'Cap, sunglasses and long sleeves beat sunburn; turn around if you pass the cut-off time.' },
]

/** The original guide, kept intact: bands first, then every level one by one. */
function LevelCard({ level }: { level: HikingLevel }) {
  const colour = bandColour(level.band)
  return (
    <div className="rounded-card border border-line bg-surface p-3.5 shadow-card">
      <div className="flex items-center gap-2">
        <span
          className="display grid size-8 shrink-0 place-items-center rounded-full text-[13px] font-semibold text-white tabular-nums"
          style={{ background: colour }}
        >
          {level.level}
        </span>
        <span className="min-w-0 truncate text-[13.5px] font-semibold leading-tight">
          <span aria-hidden className="mr-1">
            {level.emoji}
          </span>
          {level.name}
        </span>
        <span className="ml-auto shrink-0 text-[10.5px] uppercase tracking-[0.08em] text-faint">{level.band}</span>
      </div>

      <p className="mt-2 text-[12.5px] leading-relaxed text-muted">{level.description}</p>

      <dl className="mt-2.5 grid grid-cols-3 gap-1.5">
        {[
          ['Distance', level.distance],
          ['Gain', level.gain],
          ['Time', level.time],
        ].map(([label, value]) => (
          <div key={label} className="rounded-tile bg-surface-2 px-2 py-1.5 text-center">
            <dt className="text-[9.5px] uppercase tracking-[0.08em] text-faint">{label}</dt>
            <dd className="mt-0.5 text-[11.5px] font-semibold leading-tight">{value}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-2.5 flex gap-1.5 text-[11.5px] leading-snug text-muted">
        <span aria-hidden>🙋</span>
        <span>{level.who}</span>
      </p>
      <p className="mt-1 flex gap-1.5 text-[11.5px] leading-snug text-muted">
        <span aria-hidden>🪨</span>
        <span>{level.terrain}</span>
      </p>

      <div className="mt-2.5 flex gap-1" aria-hidden>
        {Array.from({ length: 10 }).map((_, index) => (
          <span
            key={index}
            className={index < level.level ? 'h-1.5 flex-1 rounded-full' : 'h-1.5 flex-1 rounded-full bg-raised'}
            style={index < level.level ? { background: colour } : undefined}
          />
        ))}
      </div>
    </div>
  )
}

type ExtraSection = { title: string; intro?: string; items: { heading: string; body: string }[] }

/** Added reading, numbered point by point so no two ideas share a bullet. */
const EXTRA_SECTIONS: ExtraSection[] = [
  {
    title: 'What is hiking?',
    intro: 'Walking in nature as a recreational activity — simple, cheap and open to almost everyone.',
    items: [
      {
        heading: 'Exercise that needs no special equipment',
        body: 'Especially for people with sedentary jobs, hiking is natural exercise: it promotes physical fitness, is economical and convenient, and requires no special gear.',
      },
      {
        heading: 'No strain unless you choose the hills',
        body: 'Because hikers can walk as far as they want, there is no physical strain unless they walk among hills or mountains.',
      },
      {
        heading: 'Organised rambles',
        body: 'Many people walk alone, mainly at weekends or on holidays, while youth clubs and other groups arrange rambles that follow a planned route through the countryside around large towns.',
      },
      {
        heading: 'Paths kept open for everyone',
        body: 'Hiking associations encourage the activity and preserve footpaths, bridle paths and rights of way in parkland and open spaces against the encroachment of builders and local authorities.',
      },
      {
        heading: 'The base for many other sports',
        body: 'Hiking is basic to mountain climbing and important in backpack camping, hunting, cross-country skiing, snowshoeing and orienteering. The ability to walk long distances without becoming overtired also makes birdwatching, nature walks and field trips more enjoyable.',
      },
    ],
  },
  {
    title: 'Why hike?',
    intro: 'The benefits start with fitness and keep going into mood and company.',
    items: [
      {
        heading: 'All the benefits of walking, plus more',
        body: 'Hiking offers the cardiovascular benefits of walking, but uneven terrain does more to strengthen the leg and core muscles, which in turn boosts balance and stability — and it generally burns more calories.',
      },
      {
        heading: 'Hills multiply the effect',
        body: 'These benefits multiply when trails increase in elevation. If you want to build upper-body strength, wear a weighted backpack and use trekking poles.',
      },
      {
        heading: 'A calmer mind',
        body: 'Spending time in nature and having experiences that inspire awe can lower stress and anxiety. One small 2015 study found that people who walked in nature for 90 minutes were less likely to ruminate negatively about themselves — a risk factor for depression — than those who walked in an urban environment.',
      },
      {
        heading: 'Fitness that is social',
        body: 'The conversational pace of hiking makes it an ideal form of group fitness. If you are exploring a new trail or region, consider meeting up with a local hiking club to learn the lay of the land.',
      },
    ],
  },
  {
    title: 'How do you get started?',
    intro: 'Build the habit first, then the kit, then the bigger days.',
    items: [
      {
        heading: 'Start by walking',
        body: 'If you are relatively active you are probably already training just by going for walks. It can be as simple as heading out the door and walking for 40 minutes to an hour to build strength and endurance.',
      },
      {
        heading: 'Train for steeper ground',
        body: 'Walk up hills, shift the treadmill to an incline or take the stairs instead of the lift. Simple leg-conditioning exercises help too: calf raises, toe lifts, squats and single-leg work such as lunges.',
      },
      {
        heading: 'Pack the ten essentials',
        body: 'Food and drink, first-aid supplies, a map and compass, and rain gear — all inside a supportive backpack with thick shoulder straps and a waist belt. Being prepared for the unknown is what makes a hike relaxed.',
      },
      {
        heading: 'Look after your feet',
        body: 'The most essential gear is footwear, because your feet are literally your foundation. You do not need special hiking shoes, but you do need shoes that offer stability, protection and traction on rocky, steep or muddy ground. Poles add stability and can help clear snakes from the path.',
      },
      {
        heading: 'Stay safe while you learn',
        body: 'If you are a new hiker, go with a friend or a local group until you are more experienced. Tell at least one person where you will be and check in afterwards, leave a note on your car dashboard with your route, and do not push too hard or too fast through harder trails.',
      },
    ],
  },
  {
    title: "Hiking is nature's therapy",
    intro:
      'In a world of constant stimulation it is hard to quiet the mind. Getting into nature offers silence and clarity, and our minds and bodies need that silence to regenerate.',
    items: [
      {
        heading: 'It soothes and clears the mind',
        body: 'We choose hikes by how capable we feel or by the size of the challenge we want, and either way we finish mentally the same: accomplished and clear minded. Everyday stressors seem smaller, and the clarity that follows lets inspiration in.',
      },
      {
        heading: 'It makes us more mindful',
        body: 'In nature the birds serenade us and the fresh air electrifies more than coffee ever could. All our senses are awakened, which connects us back to the earth and gives us a feeling of responsibility to protect the places we walk.',
      },
      {
        heading: 'It rejuvenates and increases happiness',
        body: 'Physical activity releases endorphins that energise your spirit and make you feel happy, and the effect does not depend on how fit you are — even a small hike gives it. The sense of accomplishment lifts how you see everything else.',
      },
      {
        heading: 'Nature offers us advice',
        body: 'When we open ourselves up to what nature has to offer, there is a lot of wisdom available. We go into nature to seek something and often end up finding our own true nature — a peaceful escape from traffic, high rises and constant technology.',
      },
    ],
  },
  {
    title: 'Top 5 traits and qualities every hiker needs',
    intro: 'None of these are required before your first hike — they are what the trail teaches you.',
    items: [
      {
        heading: 'Endurance',
        body: 'Hiking can be difficult, so the stamina to keep pushing forward matters for fun and for getting back safely. You do not need it from day one: start with simple day hikes and build up until a bigger challenge feels possible.',
      },
      {
        heading: 'Flexibility',
        body: 'Hiking is an activity of unknowns, so being able to change plans is essential. You may need a different route or your backup food, and rigid plans make unpredictable places — and cramped tents — much harder.',
      },
      {
        heading: 'Tolerance',
        body: 'Things do not always go to plan. Keeping your cool through a run of setbacks is critical, because losing it can put you and others in unnecessary danger. Choose a simple, low-risk first trek and work on resilience from there.',
      },
      {
        heading: 'Ingenuity',
        body: 'Fixing things on the go is a normal sight on the path, so thinking of solutions on the fly helps enormously. Resourcefulness is not something you must arrive with — there is plenty of time to learn it.',
      },
      {
        heading: 'Appreciation',
        body: 'The breathtaking views are what hiking is all about and what drives most people to the summit. Making the most of those moments is what turns the effort into a day worth remembering.',
      },
    ],
  },
]

export function HikingLevels() {
  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      {/* Hero */}
      <section className="relative isolate overflow-hidden rounded-card">
        <img src={thumb(14, 960)} alt="" className="absolute inset-0 size-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-br from-pine/95 via-pine/85 to-pine/55" />
        <div className="relative px-5 py-8 sm:px-8 sm:py-10">
          <span className="inline-flex items-center gap-2 rounded-[6px] border border-white/20 bg-white/10 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-white/90">
            <Compass className="size-3.5" aria-hidden /> Difficulty guide
          </span>
          <h1 className="display mt-3 text-[30px] font-semibold leading-[1.05] tracking-[-0.03em] text-white sm:text-[40px]">
            Hiking levels <span aria-hidden>🏔️</span>
          </h1>
          <p className="mt-2.5 max-w-[50ch] text-[13.5px] leading-relaxed text-white/80">
            Our 1–10 guide, from a stroll in the park to a full day on the mountain. Every hike on the calendar carries a level, and the lead
            adds notes about the route, the heat and the pace.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {['1 = easiest · 10 = hardest', 'Three bands', 'Graded on distance, gain and terrain', 'Free to join, always'].map((chip) => (
              <span key={chip} className="inline-flex items-center gap-1.5 rounded-[6px] border border-white/20 bg-white/10 px-2.5 py-1 text-[10.5px] font-medium text-white/85">
                <Compass className="size-3" aria-hidden />
                {chip}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* The three bands */}
      <section className="mt-8">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">
          The three bands <span aria-hidden>🌱🥾🏔️</span>
        </h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
          Ten levels, grouped so you can pick a day that matches your energy.
        </p>
        <div className="mt-3 grid gap-2.5 md:grid-cols-3">
          {BAND_GUIDES.map((band: BandGuide) => (
            <div key={band.band} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <div className="flex items-baseline gap-2">
                <span aria-hidden className="text-[15px]">
                  {band.emoji}
                </span>
                <span className="text-[13.5px] font-semibold">{band.band}</span>
                <span className="ml-auto text-[10.5px] uppercase tracking-[0.08em] text-faint">{band.range}</span>
              </div>
              <div className="mt-2 h-[2px] rounded-full" style={{ background: band.colour }} aria-hidden />
              <p className="mt-2 text-[12.5px] font-medium leading-snug">{band.summary}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{band.feel}</p>
            </div>
          ))}
        </div>
      </section>

      {/* What shapes a level */}
      <section className="mt-8">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">What shapes a level</h2>
        <div className="mt-3 grid gap-2.5 md:grid-cols-3">
          {FACTS.map(({ title, body, icon: Icon }) => (
            <div key={title} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <span className="grid size-9 place-items-center rounded-tile bg-surface-2 text-muted">
                <Icon className="size-4" aria-hidden />
              </span>
              <p className="mt-2.5 text-[13px] font-semibold">{title}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 rounded-card border border-line bg-surface-2 p-3.5 text-[12.5px] leading-relaxed text-muted">
          <span className="font-semibold text-fg">Planning shortcut we use:</span> Naismith&rsquo;s rule — about 5 km/h on the flat, plus an hour
          for every 600 m climbed, then add breaks, photos and heat. A 12 km route with 900 m of gain is roughly 4½ hours of walking before
          anyone stops.
        </p>
      </section>

      {/* Every level, band by band */}
      {BAND_GUIDES.map((band) => (
        <section key={band.band} className="mt-8">
          <h2 className="flex items-baseline gap-2">
            <span aria-hidden>{band.emoji}</span>
            <span className="display text-[17px] font-semibold tracking-[-0.01em]">{band.band}</span>
            <span className="text-[11.5px] text-faint">{band.range}</span>
          </h2>
          <div className="mt-2.5 grid gap-2.5">
            {levelsInBand(band.band).map((level) => (
              <LevelCard key={level.level} level={level} />
            ))}
          </div>
        </section>
      ))}

      {/* Photo cards */}
      <section className="mt-8 grid gap-3 sm:grid-cols-3">
        {PHOTOS.map((photo) => (
          <div key={photo.label} className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
            <img src={photo.src} alt="" loading="lazy" decoding="async" className="h-36 w-full object-cover" />
            <div className="p-3.5">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-accent">{photo.label}</p>
              <p className="mt-1 text-[13px] font-semibold leading-snug">{photo.title}</p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">{photo.body}</p>
            </div>
          </div>
        ))}
      </section>

      {/* Glossary */}
      <section className="mt-8">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">
          Words on a hike post <span aria-hidden>📖</span>
        </h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">The vocabulary that tells you most about the day ahead.</p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {GLOSSARY.map((item) => (
            <div key={item.term} className="rounded-card border border-line bg-surface p-3.5 shadow-card">
              <p className="text-[12.5px] font-semibold">{item.term}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Safety in the heat */}
      <section className="mt-8 overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="p-4">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <span aria-hidden>⚠️</span> Safety in the UAE heat <span aria-hidden>🌞</span>
          </h2>
          <ul className="mt-2.5 grid gap-2">
            {HEAT_RULES.map(({ text, icon: Icon }) => (
              <li key={text} className="flex gap-2 text-[12.5px] leading-relaxed text-muted">
                <Icon className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <img src={thumb(31, 960)} alt="" loading="lazy" decoding="async" className="h-56 w-full object-cover" />
      </section>

      {/* Not sure where you stand */}
      <section className="mt-8 rounded-card border border-line bg-surface p-5 shadow-card sm:p-6">
        <span className="inline-flex items-center gap-2 rounded-[6px] bg-pine/10 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-pine">
          <Footprints className="size-3.5" aria-hidden /> Where you stand
        </span>
        <h2 className="mt-3 text-[19px] font-semibold tracking-[-0.01em]">
          Not sure where you stand? <span aria-hidden>🤲</span>
        </h2>
        <p className="mt-2 max-w-[62ch] text-[13px] leading-relaxed text-muted">
          Most first-timers are happiest on a level 2–3 walk, and regulars usually sit around 5–6. Pick one level below what you think you can
          do, see how you feel on the way down, then step up. The lead will always tell you honestly if a hike is beyond your current level —
          That is not a judgement, it is how the group stays safe.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            to="/hikes"
            className="inline-flex h-10 items-center gap-2 rounded-control border border-line-strong bg-surface-2 px-4 text-[12.5px] font-semibold text-fg transition-colors hover:bg-raised"
          >
            <MapPin className="size-4" aria-hidden /> Explore trails
          </Link>
          <Link
            to="/schedule"
            className="inline-flex h-10 items-center gap-2 rounded-control border border-line-strong bg-surface-2 px-4 text-[12.5px] font-semibold text-fg transition-colors hover:bg-raised"
          >
            <Clock className="size-4" aria-hidden /> See what is coming up
          </Link>
        </div>
        <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
          Distances, gain and times above are typical ranges, not promises — the lead&rsquo;s notes for the hike always win.
        </p>
      </section>

      {/* Added information, one numbered point at a time */}
      {EXTRA_SECTIONS.map((section) => (
        <section key={section.title} className="mt-9 border-t border-line pt-6">
          <div className="flex items-center gap-2">
            <BookOpen className="size-4 text-pine" aria-hidden />
            <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">{section.title}</h2>
          </div>
          {section.intro && <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{section.intro}</p>}
          <ol className="mt-3 grid gap-2.5">
            {section.items.map((item, index) => (
              <li key={item.heading} className="flex gap-3 rounded-card border border-line bg-surface p-3.5 shadow-card">
                <span className="display grid size-7 shrink-0 place-items-center rounded-full bg-pine/10 text-[12px] font-semibold text-pine tabular-nums">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold leading-snug">{item.heading}</p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{item.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}

      <footer className="mt-8 border-t border-line pt-4 text-center">
        <p className="text-[11.5px] text-faint">💧 Water first, summit second</p>
        <p className="mt-1 text-[11px] text-faint">🧭 Grades follow common club standards (Parks Canada ranges, Naismith&rsquo;s rule)</p>
      </footer>
    </div>
  )
}
