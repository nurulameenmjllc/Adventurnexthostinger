import { AlertTriangle, ArrowRight, Camera, Check, Droplets, Flame, Map, Mountain, Music, RotateCcw, Sparkles, Sun, Trophy } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { BadgeChips } from '../components/ui'
import { useHiker, useMe } from '../lib/api'
import { cx } from '../lib/cx'

type Question = {
  question: string
  options: string[]
  answer: number
  note: string
}

const QUIZ: Question[] = [
  {
    question: 'What is the "Ten Essentials" on a hike?',
    options: ['Ten snacks for the group', 'The core safety kit every hiker carries', 'Ten trails you must finish'],
    answer: 1,
    note: 'Navigation, sun protection, insulation, light, first aid, fire, repair kit, food, water and shelter. Each one earns its place when the day goes wrong.',
  },
  {
    question: "Naismith's rule says one hour per 5 km, plus how much for every 600 m climbed?",
    options: ['15 minutes', '30 minutes', 'One extra hour'],
    answer: 2,
    note: 'One hour per 5 km, plus an hour for every 600 m of ascent, before breaks. It is a planning estimate, not a promise.',
  },
  {
    question: 'A wadi is bone dry and the sky is clear. Is it safe to camp in the bed?',
    options: ['Yes, if there is no rain here', 'No — rain far upstream can flood it', 'Only at night'],
    answer: 1,
    note: 'Storms in the mountains can send water down a valley hours later. Never camp, park or rest in a wadi bed.',
  },
  {
    question: 'Which number reaches the UAE ambulance service?',
    options: ['997', '998', '999'],
    answer: 1,
    note: '998 ambulance, 999 police, 997 Civil Defence, 995 Find & Rescue. Save them in your phone before you hike.',
  },
  {
    question: 'You realise you have lost the path. What is the best first move?',
    options: ['Push on and hope it meets up', 'Stop and retrace to the last certain point', 'Run downhill toward a road'],
    answer: 1,
    note: 'Stop early, retrace to the last place you were certain, and if you are truly lost, stay put and make yourself visible — three whistle blasts is distress.',
  },
  {
    question: 'How long is the Jais Flight zipline at Jebel Jais?',
    options: ['830 m', '2.83 km', '8 km'],
    answer: 1,
    note: '2.83 km of cable from about 1,680 m above sea level, at up to 120–150 km/h — certified as the world’s longest zipline.',
  },
]

const GAMES = [
  {
    title: 'Alphabet trail',
    detail: 'Find something on the trail for every letter, in order, from A to Z. No repeats, no skipping — "Q" is where legends are made. Great for groups with children.',
  },
  {
    title: 'Twenty questions: nature edition',
    detail: 'One hiker secretly picks an animal, plant or peak. Everyone else gets 20 yes/no questions to guess it while walking. Sharpens observation and keeps minds engaged on long kilometres.',
  },
  {
    title: 'Altitude I-spy',
    detail: 'Classic I-spy, but the thing has to be visible from the current ridge. Bonus point if it is further than the next switchback. Forces you to notice landmarks and plan your route ahead.',
  },
  {
    title: 'Scavenger hunt',
    detail: 'Ahead of the hike, list ten things to spot: a cairn, a goat, a falcon, a fossil, a blue trail marker, a summit sign… photo proof required. Encourages careful trail reading and group coordination.',
  },
  {
    title: 'One-sentence story',
    detail: 'Each person adds one sentence to a story as you walk. It has to include the last landmark you passed. The result is always ridiculous. Builds creativity and makes mileage fly by.',
  },
  {
    title: 'Sound map minute',
    detail: 'Stop for 60 seconds with eyes closed and count every different sound. It resets tired legs and empties a busy head. Particularly effective at high altitude where silence is profound.',
  },
]

const ADVENTURES = [
  {
    title: 'Jais Flight, Jebel Jais',
    emirate: 'Ras Al Khaimah',
    fact: 'The world’s longest zipline: 2.83 km from about 1,680 m, at up to 120–150 km/h. Certified as the world’s longest zipline — an adrenaline start or reward after a hike.',
    icon: Sparkles,
    tint: 'rgba(217,131,36,0.14)',
    accent: '#b45309',
    gear: ['Helmet (provided)', 'Closed-toe shoes', 'Weight limit check'],
    minAge: '6 years',
    duration: '15–20 minutes',
  },
  {
    title: 'Jais Sledder',
    emirate: 'Ras Al Khaimah',
    fact: 'A 1.8 km alpine-style toboggan track through the Hajar mountains at up to 40 km/h. Wind-in-your-hair descent after a strenuous hike.',
    icon: Map,
    tint: 'rgba(15,118,110,0.14)',
    accent: '#0f766e',
    gear: ['Long sleeves', 'Gloves (optional)', 'Sturdy shoes'],
    minAge: 'No limit',
    duration: '10–15 minutes',
  },
  {
    title: 'Hatta trails & dam kayak',
    emirate: 'Dubai',
    fact: '32.6 km of colour-coded trails from Hatta Wadi Hub, then kayaks on the turquoise dam. Mix of land and water adventure for a full day out.',
    icon: Mountain,
    tint: 'rgba(31,111,156,0.14)',
    accent: '#1f6f9c',
    gear: ['Hiking shoes', 'Swimwear', 'Quick-dry towel', 'Sun hat'],
    minAge: 'No limit',
    duration: 'Full day (6–8 hours)',
  },
  {
    title: 'Al Rabi Tower, Khor Fakkan',
    emirate: 'Sharjah',
    fact: 'A 6 km round trip to a 1915 watchtower with Gulf of Oman views. Steep first 2 km, then gentle walk. Historic site with panoramic coastal views.',
    icon: Trophy,
    tint: 'rgba(179,83,9,0.14)',
    accent: '#b45309',
    gear: ['Hiking shoes', 'Water (2L minimum)', 'Camera'],
    minAge: 'No limit',
    duration: '2–3 hours',
  },
  {
    title: 'Wadi Shawka',
    emirate: 'Ras Al Khaimah',
    fact: 'Around 8 km of trails from Shawka Dam, with pools and gentle wadi walking. Shade part of the way — unique in the Hajar mountains.',
    icon: Map,
    tint: 'rgba(63,125,88,0.14)',
    accent: '#3f7d58',
    gear: ['Hiking shoes', 'Water (2L minimum)', 'Swimwear (for pools)', 'Trekking poles recommended'],
    minAge: 'No limit',
    duration: '3–4 hours',
  },
  {
    title: 'Al Qudra lakes at night',
    emirate: 'Dubai',
    fact: 'Flat desert cycling and walking loops, then stargazing once the city glow drops behind you. Designated camping areas available on weekends.',
    icon: Sparkles,
    tint: 'rgba(76,29,149,0.12)',
    accent: '#5b21b6',
    gear: ['Warm layers (desert nights get cold)', 'Headlamp', 'Camp gear if overnight', 'Star chart app'],
    minAge: 'No limit',
    duration: 'Evening (2–3 hours) or overnight',
  },
]

const CULTURE_CORE = [
  {
    title: 'The drive-home playlist',
    body: 'One song added by each hiker on the way out. Whoever chose the last track buys the karak. Songs often become trail anthems that the group hums on future hikes.',
  },
  {
    title: 'Karak debrief',
    body: 'Fifteen minutes after every hike: what worked, what hurt, what we would change. Best training plan there is. Written notes from debriefs often become trip lore.',
  },
  {
    title: 'Photo dump Sunday',
    body: 'Everyone drops their five best shots in the group. No editing contests, no rankings — just the day again. Creates a visual log of the community\'s hikes across the season.',
  },
  {
    title: 'Gear swap & tips',
    body: 'Hikers often bring one piece of gear to share or swap — a pole, a light, a filter. Quick knowledge exchange that helps everyone lighten their load next time.',
  },
]

const TRAIL_STORIES = [
  {
    title: 'Sunset Ridge',
    meta: 'Jebel Jais · March',
    body: 'We timed the last switchback for golden hour. The ridge went from gold to deep purple in twenty minutes, and the city lights below looked like fireflies. Nobody spoke on the way down.',
  },
  {
    title: 'Mangrove morning',
    meta: 'Al Zorah · February',
    body: 'Paddling at sunrise, herons lifting off ahead of us. The water was so still the mangroves doubled themselves. Best cure for a week of screens and spreadsheets.',
  },
  {
    title: 'The wrong wadi',
    meta: 'Wadi Shawka · January',
    body: 'We took the left fork, which was the wrong fork. Two hours later we were drinking karak at the dam and pretending that had been the plan all along. Lesson learned: always check the map at every fork.',
  },
  {
    title: 'Night navigation',
    meta: 'Hatta · December',
    body: 'Group hike with headlamps, following a ridge line in complete darkness. Saw owls, heard foxes, and arrived at the car park as first light broke. Confidence in navigation grew enormously.',
  },
  {
    title: 'Summit selfie struggle',
    meta: 'Jebel Al Ahmar · November',
    body: 'Five attempts at a group summit photo — wind, sun, and one very photobombed ibex. The sixth try was the charm, and now it is the group\'s profile picture.',
  },
]

const GEAR_QUICKTIPS = [
  { tip: 'Pack cover', icon: Map, explains: 'Keeps your kit dry in unexpected rain — especially important in UAE wadis where storms can be sudden.' },
  { tip: 'Sun hat + neck gaiter', icon: Sun, explains: 'UAE sun is intense even in winter. A neck gaiter adds sun protection without overheating.' },
  { tip: 'Two power banks', icon: Flame, explains: 'One in your pack, one in your pocket. Phones die faster at altitude and in heat.' },
  { tip: 'Whistle on pack', icon: AlertTriangle, explains: 'Standard safety item. Three blasts = distress. Attach to shoulder strap, not your pack lid where it can fall off.' },
  { tip: 'Electrolyte tablets', icon: Droplets, explains: 'More effective than just drinking water. Replace salts lost through heavy sweating in UAE heat.' },
]

const PHOTO_PROMPTS = [
  'Golden hour on a ridge line — catch the light before it fades',
  'Boots, dust and the trail behind you — the story of where you\'ve been',
  'A summit group shot — everyone in frame, the shared achievement',
  'The smallest thing you noticed today — details matter on the trail',
  'Karak stop after the descent — the ritual that marks the hike\'s end',
  'The same view at the start and the top — compare and reflect',
  'Wildlife spotted — a falcon, a goat, a lizard — nature moments',
  'Your feet on the trail — the foundation of every hike',
]

const QUIZ_EXPLAINERS = [
  {
    q: 'Ten Essentials',
    body: 'Every hike, big or short, should carry these. In UAE conditions, sun protection and water capacity are the most critical. The full list: navigation, sun protection, insulation, illumination, first-aid supplies, fire, repair kit, nutrition, hydration, emergency shelter.',
  },
  {
    q: 'Naismith\'s Rule',
    body: 'Planning tool, not a guarantee. Add 1–2 hours for breaks, photos, slower group members, and UAE heat. A 12 km route with 600 m gain = ~3.5 hours moving time, plan for 4.5–5 total.',
  },
  {
    q: 'Wadi safety',
    body: 'Never camp in a wadi bed. Rain 50 km away can flood your location in 90 minutes. Check forecasts for mountain areas, not just your city. If water is moving, "Turn Around, Don\'t Drown."',
  },
]

export function Entertainment() {
  const { data: me } = useMe()
  const { data: profile } = useHiker(me?.hiker.sub)
  // The challenges below are keyed by the achievement a hiker earns, so the
  // viewer's own badges tell us which of them they have already reached.
  const badges = profile?.badges ?? []
  const next = profile?.nextBadge ?? null
  const earned = new Set(badges.map((badge) => badge.label))
  const stats = profile?.hiker.stats
  const [answers, setAnswers] = useState<(number | null)[]>(() => QUIZ.map(() => null))
  const answered = answers.filter((value) => value !== null).length
  const score = answers.reduce<number>((total, value, index) => (value === QUIZ[index].answer ? total + 1 : total), 0)
  const complete = answered === QUIZ.length

  const choose = (questionIndex: number, optionIndex: number) => {
    setAnswers((current) => current.map((value, index) => (index === questionIndex && value === null ? optionIndex : value)))
  }

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 sm:px-8 sm:py-8">
      {/* Hero */}
      <section className="relative isolate overflow-hidden rounded-card bg-[#1b2420] text-white">
        <div
          aria-hidden
          className="absolute inset-0 opacity-90"
          style={{ background: 'radial-gradient(120% 90% at 12% 0%, #b45309 0%, #7c3f12 28%, #1b2420 68%)' }}
        />
        <div aria-hidden className="absolute -right-10 -top-12 text-[180px] leading-none opacity-15">
          🥾
        </div>
        <div className="relative px-5 py-8 sm:px-8 sm:py-10">
          <span className="inline-flex items-center gap-2 rounded-[6px] border border-white/20 bg-white/10 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/85">
            <Flame className="size-3.5" aria-hidden /> Trail-side fun
          </span>
          <h1 className="display mt-3 text-[32px] font-semibold leading-[1.02] tracking-[-0.03em] sm:text-[44px]">
            Entertainment
          </h1>
          <p className="mt-2.5 max-w-[52ch] text-[13.5px] leading-relaxed text-white/80">
            Quizzes, trail games, UAE adventures, culture, and photo dares — everything that makes a hike more than a walk, without turning it into a competition. Explore, learn, and connect with fellow hikers.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {['Quiz', 'Trail games', 'Adventures', 'Challenges', 'Photo dares', 'Gear tips', 'Stories'].map((chip) => (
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

      {/* Earned badges at a glance, so progress is visible without scrolling */}
      <section className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-line bg-surface px-4 py-3 shadow-card">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-faint">
          <Trophy className="size-3.5" aria-hidden /> Your badges
        </span>
        {badges.length > 0 ? (
          <>
            <BadgeChips badges={badges} size="sm" />
            <span className="text-[11.5px] text-muted">
              {badges.length} earned
            </span>
          </>
        ) : (
          <span className="text-[12px] text-muted">None yet — log your first hike and they start landing here.</span>
        )}
        {next ? (
          <span className="flex min-w-[190px] max-w-[280px] flex-1 flex-col gap-1">
            <span className="text-[11px] font-medium text-muted">
              Next: <span className="text-fg">{next.label}</span>
              <span className="text-faint"> · {next.remainingLabel}</span>
            </span>
            <span className="h-1 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
              <span
                className="block h-full rounded-full bg-accent"
                style={{ width: `${Math.max(4, Math.round(next.progress * 100))}%` }}
              />
            </span>
          </span>
        ) : badges.length > 0 ? (
          <span className="text-[11.5px] text-muted">Every badge earned.</span>
        ) : null}
        {me?.hiker.sub && (
          <Link
            to={`/hikers/${encodeURIComponent(me.hiker.sub)}`}
            className="ml-auto inline-flex items-center gap-1 text-[12px] font-semibold text-accent"
          >
            View profile <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        )}
      </section>

      {/* Interactive quiz */}
      <section className="mt-7">
        <div className="flex flex-wrap items-end gap-2">
          <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">Take the hiking quiz</h2>
          <span className="ml-auto rounded-[6px] bg-surface-2 px-2 py-1 text-[11.5px] font-medium text-muted">
            {answered}/{QUIZ.length} answered · score {score}
          </span>
        </div>
        <p className="mt-1 text-[12.5px] text-muted">Six questions, no timer. Tap an answer to see why it is right.</p>

        <div className="mt-3 grid gap-2.5">
          {QUIZ.map((question, questionIndex) => {
            const chosen = answers[questionIndex]
            const revealed = chosen !== null
            return (
              <article key={question.question} className="rounded-card border border-line bg-surface p-4 shadow-card">
                <p className="text-[13px] font-semibold leading-snug">
                  {questionIndex + 1}. {question.question}
                </p>
                <div className="mt-2.5 grid gap-1.5">
                  {question.options.map((option, optionIndex) => {
                    const isCorrect = optionIndex === question.answer
                    const isChosen = chosen === optionIndex
                    const tone = revealed && isCorrect
                      ? 'border-pine/40 bg-pine/[0.07] text-fg'
                      : revealed && isChosen
                        ? 'border-danger/40 bg-danger-soft text-fg'
                        : 'border-line bg-surface text-muted hover:border-pine/25 hover:text-fg'
                    return (
                      <button
                        key={option}
                        type="button"
                        disabled={revealed}
                        aria-pressed={isChosen}
                        onClick={() => choose(questionIndex, optionIndex)}
                        className={`flex items-center gap-2 rounded-control border px-3 py-2 text-left text-[12.5px] transition-colors disabled:cursor-default ${tone}`}
                      >
                        <span className="grid size-4 shrink-0 place-items-center rounded-full border border-current opacity-60">
                          {revealed && isCorrect && <Check className="size-3" aria-hidden />}
                        </span>
                        <span>{option}</span>
                      </button>
                    )
                  })}
                </div>
                {revealed && (
                  <p aria-live="polite" className="mt-2 rounded-tile bg-surface-2 p-2.5 text-[12px] leading-relaxed text-muted">
                    <span className="font-semibold text-fg">
                      {chosen === question.answer ? 'Correct. ' : 'Not quite. '}
                    </span>
                    {question.note}
                  </p>
                )}
              </article>
            )
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setAnswers(QUIZ.map(() => null))}
            className="inline-flex h-9 items-center gap-2 rounded-control border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-muted transition-colors hover:text-fg"
          >
            <RotateCcw className="size-3.5" aria-hidden /> Reset quiz
          </button>
          <p aria-live="polite" className="text-[12.5px] text-muted">
            {complete ? (score === QUIZ.length ? 'Perfect score — you are the person we want on the ridge.' : `You scored ${score} out of ${QUIZ.length}.`) : 'Answer all six to finish.'}
          </p>
        </div>
      </section>

      {/* Why the answers matter */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">Why those answers matter</h2>
        <p className="mt-1 text-[12.5px] text-muted">The three ideas worth carrying onto the trail.</p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
          {QUIZ_EXPLAINERS.map((item) => (
            <article key={item.q} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <h3 className="text-[13px] font-semibold">{item.q}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{item.body}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Trail games */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">Trail games</h2>
        <p className="mt-1 text-[12.5px] text-muted">Six ways to pass the kilometres without anyone checking their watch.</p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {GAMES.map((game) => (
            <article key={game.title} className="rounded-card border border-line bg-surface p-4 shadow-card">
              <span className="grid size-9 place-items-center rounded-tile bg-[#d98324]/15 text-warning">
                <Sparkles className="size-4" aria-hidden />
              </span>
              <h3 className="mt-2.5 text-[13.5px] font-semibold">{game.title}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{game.detail}</p>
            </article>
          ))}
        </div>
      </section>

      {/* UAE adventures & gear integration */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">UAE adventure bucket list</h2>
        <p className="mt-1 text-[12.5px] text-muted">Thrills that sit either side of a hike — all reachable on a weekend. Each entry includes gear notes so you know what to bring.</p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {ADVENTURES.map(({ title, emirate, fact, icon: Icon, tint, accent, gear, minAge, duration }) => (
            <article
              key={title}
              className="rounded-card border border-line bg-surface p-4 shadow-card"
            >
              <div className="flex items-center gap-2">
                <span
                  className="grid size-9 shrink-0 place-items-center rounded-tile"
                  style={{ background: tint, color: accent }}
                >
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="ml-auto rounded-[6px] bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.06em] text-faint">
                  {emirate}
                </span>
              </div>
              <h3 className="mt-2.5 text-[13.5px] font-semibold">{title}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{fact}</p>
              {gear && (
                <div className="mt-2 text-[11px] text-faint">
                  <span className="font-medium text-fa">Gear:</span> {gear.map((g, i) => {
                    const Icon = GEAR_ICONS[g as keyof typeof GEAR_ICONS]
                    return (
                      <span key={i}>
                        {Icon && <Icon className="size-3 me-1" aria-hidden />}
                        {g}
                      </span>
                    )
                  })}
                </div>
              )}
              <div className="mt-2 grid grid-cols-2 gap-1">
                <span className="text-[10.5px] font-medium text-faint">Age:</span> <span className="font-medium text-fg">{minAge}</span>
                <span className="text-[10.5px] font-medium text-faint">Duration:</span> <span className="font-medium text-fg">{duration}</span>
              </div>
            </article>
          ))}
        </div>
        <p className="mt-2 text-[11.5px] text-faint">
          Check each operator’s current opening days, age, weight and booking rules before you drive out — desert weather closes things without much notice.
        </p>
      </section>

      {/* Challenges */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">Challenges to chase</h2>
        <p className="mt-1 text-[12.5px] text-muted">Personal goals, not leaderboards. Log them and let the badges do the bragging.</p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {[
            {
              name: 'Five-trail winter',
              rule: 'Complete five different trails between October and March, and log every one — the badge lands on your profile as soon as the fifth is logged.',
              badge: 'Season finisher',
              progress: stats ? `${Math.min(stats.seasonTrails, 5)} of 5 winter trails logged` : null,
            },
            {
              name: 'Sunrise summit',
              rule: 'Be on a summit for first light once this season. Early start, headlamp down, flask out.',
              badge: 'Dawn patrol',
              progress: null,
            },
            {
              name: 'Hundred kilometres',
              rule: 'Walk 100 km of trails in a year — your verified hikes add it up for you.',
              badge: 'Hundred k',
              progress: stats ? `${Math.round(stats.distanceKm)} of 100 km walked` : null,
            },
            {
              name: 'Night hike',
              rule: 'Finish a legal, led night hike with a headlamp and a full group. Log it from the hike\'s page and the badge is yours.',
              badge: 'After dark',
              progress: stats ? (stats.nightHikes > 0 ? `${stats.nightHikes} night ${stats.nightHikes === 1 ? 'hike' : 'hikes'} logged` : 'No night hike logged yet') : null,
            },
          ].map((challenge, index) => {
            const done = earned.has(challenge.badge)
            return (
              <article
                key={challenge.name}
                className={cx(
                  'flex gap-3 rounded-card border p-4 shadow-card',
                  done ? 'border-pine/35 bg-pine/5' : 'border-line bg-surface',
                )}
              >
                <span
                  className={cx(
                    'display grid size-8 shrink-0 place-items-center rounded-full text-[12px] font-semibold tabular-nums',
                    done ? 'bg-pine text-white' : 'bg-[#d98324]/15 text-warning',
                  )}
                >
                  {done ? <Check className="size-4" aria-hidden /> : index + 1}
                </span>
                <div className="min-w-0">
                  <h3 className="flex flex-wrap items-center gap-1.5 text-[13.5px] font-semibold">
                    {challenge.name}
                    {done && (
                      <span className="inline-flex items-center gap-0.5 rounded-[6px] bg-pine/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-pine">
                        <Check className="size-2.5" aria-hidden /> Earned
                      </span>
                    )}
                  </h3>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{challenge.rule}</p>
                  <span className="mt-2 inline-flex items-center gap-1 rounded-[6px] bg-pine/10 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-pine">
                    {done ? <Check className="size-3" aria-hidden /> : <Trophy className="size-3" aria-hidden />} {challenge.badge}
                  </span>
                  <div className="mt-2 text-[11px] text-faint">
                    {done
                      ? 'Earned — it shows on your profile.'
                      : challenge.progress
                        ? `${challenge.progress} · keep logging to earn it.`
                        : 'Not earned yet.'}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      </section>

      {/* Photo prompts & gallery */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display flex items-center gap-2 text-[19px] font-semibold tracking-[-0.01em]">
          <Camera className="size-5 text-warning" aria-hidden /> Photo dares
        </h2>
        <p className="mt-1 text-[12.5px] text-muted">Pick three before you set off. Post them to the gallery — the best ones end up on the home page.</p>
        <ul className="mt-3 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {PHOTO_PROMPTS.map((prompt) => (
            <li
              key={prompt}
              className="flex items-center gap-2 rounded-tile border border-line bg-surface p-2.5 text-[12.5px]"
            >
              <span className="grid size-4 shrink-0 place-items-center rounded-full bg-[#d98324]/15 text-warning">
                <Check className="size-3" aria-hidden />
              </span>
              {prompt}
            </li>
          ))}
        </ul>
        <Link
          to="/gallery"
          className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent"
        >
          Open the photo gallery <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </section>

      {/* Campfire culture & gear knowledge */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display flex items-center gap-2 text-[19px] font-semibold tracking-[-0.01em]">
          <Music className="size-5 text-warning" aria-hidden /> Campfire culture
        </h2>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-4">
          {CULTURE_CORE.map((item) => (
            <article
              key={item.title}
              className="rounded-card border border-line bg-surface p-3.5 shadow-card"
            >
              <h3 className="text-[13px] font-semibold">{item.title}</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">{item.body}</p>
            </article>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          {GEAR_QUICKTIPS.map((item) => (
            <article
              key={item.tip}
              className="rounded-card border border-line bg-surface-2 p-3.5 shadow-card"
            >
              <span className="grid size-8 place-items-center rounded-tile bg-pine/10 text-pine">
                {item.icon && <item.icon className="size-3" aria-hidden />}
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold">{item.tip}</p>
                <p className="text-[10px] text-muted">{item.explains}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Trail stories */}
      <section className="mt-8 border-t border-line pt-6">
        <h2 className="display text-[19px] font-semibold tracking-[-0.01em]">Stories from the trail</h2>
        <p className="mt-1 text-[13px] text-muted">Shared experiences that capture why we hike.</p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
          {TRAIL_STORIES.map((story) => (
            <article
              key={story.title}
              className="rounded-card border border-line bg-surface p-4 shadow-card"
            >
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">{story.meta}</p>
              <h3 className="mt-1 text-[13px] font-semibold">{story.title}</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">{story.body}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Quick gear reference */}
      <section className="mt-8 overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="p-4">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <span aria-hidden>🎒</span> Quick gear reference
            <span aria-hidden>⚡</span>
          </h2>
          <p className="mt-2 text-[11px] leading-relaxed text-faint">
            Five essential tips every UAE hiker should know by heart.
          </p>
          <div className="mt-3 grid gap-2">
            {GEAR_QUICKTIPS.map((item) => (
              <div
                key={item.tip}
                className="flex items-center gap-2 rounded-badge border border-pine/15 bg-pine/5 text-pine px-2 py-1 text-[10.5px] font-medium uppercase tracking-[0.06em]"
              >
                {item.icon && <item.icon className="size-3 me-1" aria-hidden />}
                {item.tip}
              </div>
            ))}
          </div>
        </div>
        <img
          src="/gallery/thumbs/adventur-next-26-960.webp"
          alt=""
          loading="lazy"
          decoding="async"
          className="h-48 w-full object-cover my-4"
        />
      </section>

      <footer className="mt-8 border-t border-line pt-4">
        <p className="text-[11.5px] text-faint">
          Fun is the point — safety is the rule. Read the Safety Center before your next adventure.
        </p>
        <Link
          to="/safety"
          className="ml-auto inline-flex items-center gap-1 text-[12px] font-semibold text-accent"
        >
          Safety Center <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </footer>
    </div>
  )
}

// Quick gear icon map for the reference section
const GEAR_ICONS: Record<string, React.ElementType> = {
  Pack: Map,
  Sun: Sun,
  Flame: Flame,
  AlertTriangle: AlertTriangle,
  Droplets: Droplets,
}