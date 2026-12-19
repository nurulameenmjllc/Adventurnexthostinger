import { hueFor, id, isSocialCategory, now } from './db'
import type { Difficulty, HikerLevel, Pace, TripCategory } from '../shared/types'

// Starter content for the Adventur Next community, migrated from the group's
// original website: the Showkah Dam loop in Ras Al Khaimah, the Rambler route
// in Hatta, the two hikes on the calendar and the hikers who walk with them.
// Everything is tagged with a "seed" id so Settings can clear or restore it.
const DAY = 86_400_000

type TrailSeed = {
  name: string
  region: string
  country: string
  distanceKm: number
  elevationM: number
  durationMin: number
  difficulty: Difficulty
  terrain: string
  bestSeason: string
  summary: string
  description: string
}

const trails: TrailSeed[] = [
  {
    name: 'Showkah Dam Loop',
    region: 'Wadi Shawkha, Ras Al Khaimah',
    country: 'United Arab Emirates',
    distanceKm: 8,
    elevationM: 320,
    durationMin: 270,
    difficulty: 'moderate',
    terrain: 'Mountain trail and dam ridge',
    bestSeason: 'October to March',
    summary: 'The UAE’s favourite dam loop: three peaks, ridge walking and views over Wadi Shawkha.',
    description:
      'A well-marked mountain loop that climbs three peaks around Showkah Dam, linking them with ridge paths and scenic lookouts. The famous 868-step climb is the centrepiece, and shelters on the trail make good regrouping points. Most of the route is exposed to the sun and several sections are steep, so the group starts at 5:00 sharp with 2–3 litres of water, proper hiking shoes and poles. Suitable for beginners with good fitness, regular walkers and intermediate hikers.',
  },
  {
    name: 'Rambler Route, Hatta',
    region: 'Hatta, Dubai',
    country: 'United Arab Emirates',
    distanceKm: 25,
    elevationM: 1000,
    durationMin: 660,
    difficulty: 'hard',
    terrain: 'Mountain trail and wadi beds',
    bestSeason: 'November to March',
    summary: 'The full-day Rambler line through the Hatta mountains: 25 km and a thousand metres of gain.',
    description:
      'Adventur Next’s progression challenge, walked as one long day of roughly 25 km with 1,000 m of climbing and descent. The route mixes mountain trail, wadi beds and sustained climbs, and is designed to build the endurance and confidence for harder routes later in the year. Expect 10–12 hours including breaks, a 5:00 start, 4 litres of water, two poles and a 25-litre pack. Regular walkers, fit beginners and experienced hikers all join — nobody walks alone.',
  },
]

type PersonSeed = {
  key: string
  name: string
  homeBase: string
  level: HikerLevel
  bio: string
}

const people: PersonSeed[] = [
  {
    key: 'community',
    name: 'Adventur Next',
    homeBase: 'Dubai, UAE',
    level: 'guide',
    bio: 'The group account. We put the weekend hikes on the calendar, share the meeting point and keep an eye on everyone at the back.',
  },
  {
    key: 'nurul',
    name: 'Founder & Guide',
    homeBase: 'Dubai, UAE',
    level: 'guide',
    bio: 'Founder guide of Adventur Next. I walk the route before you do, check the water and the weather, and try to make every hike feel like the first one.',
  },
  {
    key: 'hemraj',
    name: 'Endurance Hiker',
    homeBase: 'Dubai, UAE',
    level: 'regular',
    bio: 'Weekend hiker and endurance enthusiast. Here for the long climbs, the group photos and the company at the back of the pack.',
  },
  {
    key: 'rohit',
    name: 'Regular Hiker',
    homeBase: 'Sharjah, UAE',
    level: 'regular',
    bio: 'Out every weekend there is a hike on. A good leader makes the mountain smaller, and we have one of the best.',
  },
  {
    key: 'tarik',
    name: 'New Member',
    homeBase: 'Dubai, UAE',
    level: 'weekender',
    bio: 'Joined for one hike and stayed for the family. Beginner-friendly pace, big views, better company.',
  },
  {
    key: 'salvador',
    name: 'Sweep Hiker',
    homeBase: 'Abu Dhabi, UAE',
    level: 'weekender',
    bio: 'Safety first, summit second. Usually the one checking that everyone has enough water before we set off.',
  },
]

type TripSeed = {
  key: string
  trail: number
  organizer: string
  title: string
  /** Local time in the UAE (UTC+4), exactly as the group announced it. */
  meetAt: string
  meetingPoint: string
  pace: Pace
  capacity: number | null
  details: string
  going: string[]
}

const trips: TripSeed[] = [
  {
    key: 'shawkha',
    trail: 0,
    organizer: 'community',
    title: 'Wadi Shawkha Dam Hike — RAK',
    meetAt: '2026-11-08T05:00:00+04:00',
    meetingPoint: 'Showkah Dam, Ras Al Khaimah',
    pace: 'steady',
    capacity: null,
    details:
      'Start at exactly 5:00 AM — no waiting. The Showkah Dam loop: roughly 8 km, 300–350 m of gain, 4–5 hours including breaks, and three peaks joined by ridge paths. Bring 2–3 litres of water (3 recommended), breakfast and snacks, shoes with grip, poles, cap, electrolytes and a power bank. No slippers, sandals or jeans, no loud music, no smoking on the trail. The exact meeting point goes out in the WhatsApp group.',
    going: ['hemraj', 'rohit', 'tarik', 'salvador'],
  },
  {
    key: 'rambler',
    trail: 1,
    organizer: 'community',
    title: 'Rambler 2027 — a Full Day Hiking Expedition',
    meetAt: '2027-01-24T05:00:00+04:00',
    meetingPoint: 'Hatta Region or RAK — confirmed closer to the date',
    pace: 'brisk',
    capacity: null,
    details:
      'The big one: about 25 km and 1,000 m of gain in a single day, 5:00 AM to roughly 5:00 PM. Mandatory kit is 4 litres of water, breakfast and snacks, ankle-supporting hiking shoes, two poles, electrolytes, personal medication and a 25-litre pack. Open to regular walkers, fit beginners and experienced hikers. Completing Rambler is the progression step towards our harder mountain routes.',
    going: ['hemraj', 'salvador'],
  },
  {
    key: 'shawkha-october',
    trail: 0,
    organizer: 'community',
    title: 'Showkah Dam loop — season opener',
    meetAt: '2026-10-04T05:00:00+04:00',
    meetingPoint: 'Showkah Dam, Ras Al Khaimah',
    pace: 'steady',
    capacity: null,
    details:
      'The first proper mountain morning of the season: 5:00 start, three peaks, and breakfast at the dam afterwards. Warm even at dawn, so we carried 3 litres each and finished before 10.',
    going: ['hemraj', 'rohit', 'tarik'],
  },
]

type LogSeed = {
  hiker: string
  trail: number
  daysAgo: number
  rating: number
  conditions: string
  notes: string
  /** Overrides, for entries where the day was shorter or longer than the trail's usual numbers. */
  distanceKm?: number
  elevationM?: number
  durationMin?: number
}

const logs: LogSeed[] = [
  {
    hiker: 'hemraj',
    trail: 0,
    daysAgo: 6,
    rating: 5,
    conditions: 'Clear, 24°C at dawn, dry underfoot',
    notes: 'Training loop before Rambler. The 868 steps still hurt and the dam view still pays for them.',
  },
  {
    hiker: 'hemraj',
    trail: 1,
    daysAgo: 41,
    rating: 4,
    conditions: 'Hot and hazy, early start',
    notes: 'Scouted the first half of the Rambler line with the founder. Wadi section is runnable, the climbs are not.',
  },
  {
    hiker: 'rohit',
    trail: 0,
    daysAgo: 6,
    rating: 5,
    conditions: 'Clear and breezy on the ridge',
    notes: 'Third time on this loop and the ridge was finally cool. Breakfast at the dam with the whole group.',
  },
  {
    hiker: 'rohit',
    trail: 1,
    daysAgo: 55,
    rating: 4,
    conditions: 'Warm, no cloud',
    notes: 'Long recce of the Hatta route. Poles made all the difference on the loose descent.',
  },
  {
    hiker: 'tarik',
    trail: 0,
    daysAgo: 6,
    rating: 5,
    conditions: 'Cool start, hot by 8',
    notes: 'My fourth hike with the group. Steep but always someone checking you are okay. The 5 am start is worth it.',
  },
  {
    hiker: 'tarik',
    trail: 0,
    daysAgo: 34,
    rating: 4,
    conditions: 'Very hot, exposed',
    notes: 'Took it slowly and drank far more than I thought I needed. Learnt to bring electrolytes next time.',
  },
  {
    hiker: 'salvador',
    trail: 0,
    daysAgo: 13,
    rating: 5,
    conditions: 'Clear, dry trail',
    notes: 'Walked sweep for the group. Everyone made it up the steps and down with a smile.',
  },
  {
    hiker: 'salvador',
    trail: 1,
    daysAgo: 76,
    rating: 4,
    conditions: 'Hazy and humid',
    notes: 'Section recce for Rambler. The route is honest about its climbing; four litres will not be optional.',
  },
  {
    hiker: 'nurul',
    trail: 0,
    daysAgo: 20,
    rating: 5,
    conditions: 'Clear, 22°C',
    notes: 'Route check for the November hike. Trail clear, shelters in good shape, water still running at the dam.',
  },
  {
    hiker: 'nurul',
    trail: 1,
    daysAgo: 104,
    rating: 4,
    conditions: 'Hot, long shadows',
    notes: 'Walked the full Rambler line to confirm the new descent. Ten and a half hours moving steadily.',
  },
]

function isoDay(daysAgo: number) {
  return new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10)
}

type AePast = {
  id: string
  name: string
  region: string
  category?: TripCategory
  meetAt: string
  meetingPoint: string
  url: string
  // The AllEvents listings carry no route stats, so these are conservative
  // estimates used for the group account's logbook entries and distance total.
  distanceKm: number
  elevationM: number
  durationMin: number
}

// Past hikes imported from the public Adventur Next AllEvents organiser page
// (org 20303545). Stable ae-* ids + INSERT OR IGNORE make this idempotent; it
// runs once per database (bump the key, ae_past_hikes_vN, to backfill a DB
// whose imported history is missing) so existing preview DBs backfill.
const aePastHikes: AePast[] = [
  {
    id: '80001097734829',
    name: 'Hatta Sign Hike - Hatta - Dubai',
    region: 'Hatta, Dubai',
    meetAt: '2026-10-11T04:30:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://allevents.in/al-fujayrah/hatta-sign-hike-hatta-dubai-tickets/80001097734829',
    distanceKm: 8,
    elevationM: 320,
    durationMin: 210,
  },
  {
    id: '80003117176297',
    name: 'As Simsimsaniyyah Hike - Hatta Road - RAK',
    region: 'Hatta Road, Ras Al Khaimah',
    meetAt: '2026-10-04T04:30:00+04:00',
    meetingPoint: 'As Simsimsaniyyah, Ras Al Khaimah, United Arab Emirates',
    url: 'https://allevents.in/al-fujayrah/as-simsimsaniyyah-hike-hatta-road-rak-tickets/80003117176297',
    distanceKm: 9,
    elevationM: 380,
    durationMin: 240,
  },
  {
    id: '80002540283261',
    name: 'Dayna Hike - Shawkha - RAK',
    region: 'Wadi Shawkha, Ras Al Khaimah',
    meetAt: '2026-09-27T04:00:00+04:00',
    meetingPoint: 'Wadi Modaynah Dam, Ras Al Khaimah, United Arab Emirates',
    url: 'https://allevents.in/al-fujayrah/dayna-hike-shawkha-rak-tickets/80002540283261',
    // Listing says 8-10 km and 300-400 m over 4-5 hours.
    distanceKm: 9,
    elevationM: 400,
    durationMin: 270,
  },
  {
    // Seeded before the real listing was known; kept on this id so existing
    // databases do not end up with two Wadi Al Madeeq rows on the same day.
    id: 'wadi-al-madeeq-2026-09-20',
    name: 'Wadi Al Madeeq Hike - Kalba - Sharjah',
    region: 'Kalba, Sharjah',
    meetAt: '2026-09-20T04:00:00+04:00',
    meetingPoint: 'Wadi Al Madeeq, Kalba, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80001319975820',
    distanceKm: 8,
    elevationM: 300,
    durationMin: 270,
  },
  {
    // Seeded before the real listing was known; kept on this id so existing
    // databases do not end up with two Wadi Borak rows on the same day.
    id: 'wadi-borak-2026-09-13',
    name: 'Wadi Borak Hike - Shawkha RAK',
    region: 'Wadi Shawkha, Ras Al Khaimah',
    meetAt: '2026-09-13T04:00:00+04:00',
    meetingPoint: 'Shawkha, Ras Al Khaimah, United Arab Emirates',
    url: 'https://all.events/go/80001712884506',
    // Listing says 8-10 km and 200 m over 4-5 hours.
    distanceKm: 9,
    elevationM: 200,
    durationMin: 270,
  },
  {
    id: '80002727950461',
    name: 'White Wadi Hike - RAK',
    region: 'Jebel Jais, Ras Al Khaimah',
    meetAt: '2026-11-01T04:00:00+04:00',
    meetingPoint: 'Jebel Jais, Ras Al Khaimah, United Arab Emirates',
    url: 'https://allevents.in/ras-al-khaymah/white-wadi-hike-rak-tickets/80002727950461',
    distanceKm: 9,
    elevationM: 350,
    durationMin: 240,
  },
  {
    id: '80002448030898',
    name: 'Wadi Waeeb Al hina Hike (Level: Moderate)',
    region: 'Dahir, Fujairah',
    meetAt: '2024-12-22T06:00:00+04:00',
    meetingPoint: 'Dahir - Wadi Aib Al Hinna, Fujairah, United Arab Emirates',
    url: 'https://all.events/go/80002448030898',
    // Listing says 8-9 km and 300 m over 5+ hours.
    distanceKm: 9,
    elevationM: 300,
    durationMin: 300,
  },
  {
    id: '80003344056335',
    name: "Adventur NeXT's 7th Anniversary Celebration - Dinner",
    region: 'Dubai',
    category: 'social',
    meetAt: '2026-10-02T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://allevents.in/dubai/adventur-nexts-7th-anniversary-celebration-dinner-tickets/80003344056335',
    distanceKm: 0,
    elevationM: 0,
    durationMin: 0,
  },
  {
    id: '80002529749473',
    name: 'Rambler Hatt - Hatta - Dubai (Level: Moderate)',
    region: 'Hatta, Dubai',
    meetAt: '2025-02-16T06:00:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002529749473',
    distanceKm: 20,
    elevationM: 600,
    durationMin: 660,
  },
  {
    id: '80002756818622',
    name: 'Free Hike - AN - Hatta Sign Hike - Dubai (Level3: Easy Plus)',
    region: 'Hatta, Dubai',
    meetAt: '2024-10-13T05:00:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002756818622',
    distanceKm: 8,
    elevationM: 200,
    durationMin: 270,
  },
  {
    id: 'wadi-shawkha-dam-2026-11-08',
    name: 'Wadi Shawkha Dam Hike - RAK',
    region: 'Wadi Shawkha, Ras Al Khaimah',
    meetAt: '2026-11-08T05:00:00+04:00',
    meetingPoint: 'Wadi Shawka Dam, Ras Al Khaimah, United Arab Emirates',
    url: 'https://allevents.in/org/adventur-next/20303545',
    distanceKm: 8,
    elevationM: 320,
    durationMin: 240,
  },
  {
    id: 'al-ghail-dam-2026-10-18',
    name: 'Al Ghail Dam hike - Kalba - Sharjah',
    region: 'Kalba, Sharjah',
    meetAt: '2026-10-18T04:30:00+04:00',
    meetingPoint: 'Al Ghail Dam, Kalba, Sharjah, United Arab Emirates',
    url: 'https://allevents.in/org/adventur-next/20303545',
    distanceKm: 9.11,
    elevationM: 380,
    durationMin: 240,
  },
  {
    id: 'wadi-diftah-2025-04-06',
    name: 'Wadi Diftah Hike (Level: Moderate)',
    region: 'Wadi Diftah, Ras Al Khaimah',
    meetAt: '2025-04-06T05:30:00+04:00',
    meetingPoint: 'Wadi Diftah, Ras Al Khaimah, United Arab Emirates',
    url: 'https://allevents.in/org/adventur-next/20303545',
    distanceKm: 8,
    elevationM: 300,
    durationMin: 240,
  },
  {
    id: '80003385004752',
    name: 'FREE City Hike / Urban Hike – Dubai Media City and Dubai Internet City (Level – Easy)',
    region: 'Dubai Media City, Dubai',
    meetAt: '2022-09-21T20:00:00+04:00',
    meetingPoint: 'Dubai Media City, Al Sufouh, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003385004752',
    distanceKm: 5,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002244646160',
    name: 'Free Hike - Suhayla - Hatta - Dubai (Level: Easy Plus)',
    region: 'Suhayla, Hatta, Dubai',
    meetAt: '2024-12-15T05:30:00+04:00',
    meetingPoint: 'Suhayla, Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002244646160',
    // Listing says about 9 km and 200 m over a 05:30-10:00 window.
    distanceKm: 9,
    elevationM: 200,
    durationMin: 270,
  },
  {
    id: '80003711514214',
    name: 'Free Urban Hike – Al Rigga - Deira - Dubai (Level – Easy)',
    region: 'Al Rigga, Deira, Dubai',
    meetAt: '2024-11-27T20:00:00+04:00',
    meetingPoint: 'Al Rigga metro station, Al Rigga Road, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003711514214',
    // Flat city walk: listing says 8-10 km, 20:00-23:00.
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002856518082',
    name: 'Suhub Hike - Khorfakkan - Sharjah (Level: Moderate)',
    region: 'Khorfakkan, Sharjah',
    meetAt: '2024-11-24T04:00:00+04:00',
    meetingPoint: 'Rafisah Dam, Khorfakkan, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80002856518082',
    // Listing says 8 km, 500 m, one-way marked, 4+ hours.
    distanceKm: 8,
    elevationM: 500,
    durationMin: 240,
  },
  {
    id: '80002440051204',
    name: 'Wadi Shawkha Hike RAK (Level: Moderate)',
    region: 'Wadi Shawkha, Ras Al Khaimah',
    meetAt: '2024-11-10T04:00:00+04:00',
    meetingPoint: 'Wadi Shawka Dam, Ras Al Khaimah, United Arab Emirates',
    url: 'https://all.events/go/80002440051204',
    // Listing says 10-11 km, 300-400 m, loop marked and unmarked, 5+ hours.
    distanceKm: 10.5,
    elevationM: 350,
    durationMin: 300,
  },
  {
    id: '80002657850316',
    name: 'Hatt Black Trail Hike - Hatta (Level: Moderate)',
    region: 'Hatta, Dubai',
    meetAt: '2024-11-03T03:30:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002657850316',
    // Listing says 13 km, 800 m, loop unmarked, 6-7 hours.
    distanceKm: 13,
    elevationM: 800,
    durationMin: 390,
  },
  {
    id: '80003612011494',
    name: 'Free Hike - AN - Jabal Al Byadh - Masfout - Ajman (Level3: Easy Plus)',
    region: 'Masfout, Ajman',
    meetAt: '2024-10-27T05:30:00+04:00',
    meetingPoint: 'Jabal Al Byadh, Masfout, Ajman, United Arab Emirates',
    url: 'https://all.events/go/80003612011494',
    // Listing says 8 km, 300 m, marked loop, 4-5 hours.
    distanceKm: 8,
    elevationM: 300,
    durationMin: 270,
  },
  {
    id: '80002112124965',
    name: 'Jabal Huq Summit Hike (629) - Wadi Kub (Level: Moderate)',
    region: 'Wadi Kub, Ras Al Khaimah',
    meetAt: '2024-10-20T04:30:00+04:00',
    meetingPoint: 'Wadi Kub, Ras Al Khaimah, United Arab Emirates',
    url: 'https://all.events/go/80002112124965',
    // Listing says 10 km, 400-500 m, unmarked loop, 4+ hours.
    distanceKm: 10,
    elevationM: 450,
    durationMin: 240,
  },
  {
    id: '80002363271784',
    name: 'Suhayla - Hatta - Dubai (Level: Moderate)',
    region: 'Suhayla, Hatta, Dubai',
    meetAt: '2023-08-13T04:15:00+04:00',
    meetingPoint: 'Suhayla, Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002363271784',
    // Listing says about 7-8 km, about 350 m, 04:15-08:30.
    distanceKm: 7.5,
    elevationM: 350,
    durationMin: 255,
  },
  {
    id: '80001802911764',
    name: 'Al Mamzar Beach Walk - Dubai (Level: Easy)',
    region: 'Al Mamzar, Dubai',
    meetAt: '2023-08-19T05:00:00+04:00',
    meetingPoint: 'Al Mamzar Beach, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001802911764',
    // Flat beach walk: listing says 8-10 km, 05:00-07:00.
    distanceKm: 9,
    elevationM: 0,
    durationMin: 120,
  },
  {
    id: '80002404769592',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-08-20T04:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002404769592',
    // Listing says about 7-8 km, about 300 m, moderate, 04:30-08:30.
    distanceKm: 7.5,
    elevationM: 300,
    durationMin: 240,
  },
  {
    id: '80003006172721',
    name: 'Kite Beach Walk - Dubai (Level: Easy)',
    region: 'Kite Beach, Dubai',
    meetAt: '2023-08-26T05:00:00+04:00',
    meetingPoint: 'Kite Beach, Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003006172721',
    // Flat beach walk: listing says 8-10 km, 05:00-07:00.
    distanceKm: 9,
    elevationM: 0,
    durationMin: 120,
  },
  {
    id: '80003518008655',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-08-27T04:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003518008655',
    // Listing says about 7-8 km, about 350 m, moderate, 04:30-09:00.
    distanceKm: 7.5,
    elevationM: 350,
    durationMin: 270,
  },
  {
    id: '80002883413993',
    name: 'Hatta - Dubai - Exploration (Level: Easy Plus)',
    region: 'Hatta, Dubai',
    meetAt: '2023-10-01T04:30:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002883413993',
    // Listing says 7-8 km, 200-300 m, easy plus, 04:30-09:00.
    distanceKm: 7.5,
    elevationM: 250,
    durationMin: 270,
  },
  {
    id: '80001254943136',
    name: 'Hatta - Dubai - Exploration (Level: Moderate)',
    region: 'Hatta, Dubai',
    meetAt: '2023-09-24T04:30:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001254943136',
    // Listing says 8-10 km, 400-500 m, exploration hike, 04:30-09:30.
    distanceKm: 9,
    elevationM: 450,
    durationMin: 300,
  },
  {
    id: '80007987171568',
    name: 'Urban Hike - Dubai (Level: Easy)',
    region: 'Dubai',
    meetAt: '2023-09-21T20:00:00+04:00',
    meetingPoint: 'Dubai, near a metro station, United Arab Emirates',
    url: 'https://all.events/go/80007987171568',
    // Flat city walk: listing says 8-10 km, 20:00-23:00.
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80003199118815',
    name: 'Free Hike - AN - Dubai - Exploration (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-09-17T04:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003199118815',
    // Listing says about 8 km, about 350 m, 04:30-09:30.
    distanceKm: 8,
    elevationM: 350,
    durationMin: 300,
  },
  {
    id: '800025377011113',
    name: 'Al Ghail Kalba (Level: Moderate)',
    region: 'Kalba, Sharjah',
    meetAt: '2023-09-16T04:30:00+04:00',
    meetingPoint: 'Al Ghail, Kalba, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/800025377011113',
    // Listing says about 8 km, about 350 m, 04:30-09:30. Contacts Manish Thakare and Praveen Gupta.
    distanceKm: 8,
    elevationM: 350,
    durationMin: 300,
  },
  {
    id: '800025329037525',
    name: 'Suhub Hike (Level: Moderate)',
    region: 'Rafisah Dam, Dubai',
    meetAt: '2023-09-10T04:30:00+04:00',
    meetingPoint: 'Rafisah Dam, Dubai, United Arab Emirates',
    url: 'https://all.events/go/800025329037525',
    // Listing says about 8 km, about 350 m, 04:30-09:00. Contacts Manish Thakare and Praveen Gupta.
    distanceKm: 8,
    elevationM: 350,
    durationMin: 270,
  },
  {
    id: '80001053894267',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-09-03T04:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001053894267',
    // Listing says about 8 km, about 300 m, moderate, 04:30-09:00. Contacts Manish Thakare and Praveen Gupta.
    distanceKm: 8,
    elevationM: 300,
    durationMin: 270,
  },
  {
    id: '80002335435849',
    name: 'Kite Beach Walk - Dubai (Level: Easy)',
    region: 'Kite Beach, Dubai',
    meetAt: '2023-09-02T05:00:00+04:00',
    meetingPoint: 'Kite Beach, Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002335435849',
    // Flat beach walk: listing says 8-10 km, 05:00-07:00. Contact Manish Thakare.
    distanceKm: 9,
    elevationM: 0,
    durationMin: 120,
  },
  {
    id: '80002593547058',
    name: 'Free Hike - AN - Dubai - Exploration (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-10-29T05:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002593547058',
    // Listing says about 8 km, about 400 m, exploration hike, 05:00-09:00.
    distanceKm: 8,
    elevationM: 400,
    durationMin: 240,
  },
  {
    id: '80002687211811',
    name: 'Free Hike - Heart Beach - Khorfakkan - Sharjah (Level: Easy Plus)',
    region: 'Khorfakkan, Sharjah',
    meetAt: '2023-10-08T05:00:00+04:00',
    meetingPoint: 'Heart Beach, Khorfakkan, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80002687211811',
    // Listing says about 6-7 km, about 200 m, 05:00-09:00.
    distanceKm: 6.5,
    elevationM: 200,
    durationMin: 240,
  },
  {
    id: '80002961170869',
    name: 'Urban Hike - Garhoud and Dubai Creek - Dubai (Level: Easy)',
    region: 'Garhoud, Dubai',
    meetAt: '2023-10-18T20:00:00+04:00',
    meetingPoint: 'Garhoud and Dubai Creek, near a metro station, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002961170869',
    // Flat city walk: listing says about 10 km, 20:00-23:00.
    distanceKm: 10,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002491127820',
    name: 'Free Hike - Al Faiyada - Wadi Al Helo - Kalba Sharjah - Exploration (Level: Moderate)',
    region: 'Kalba, Sharjah',
    meetAt: '2023-10-22T04:30:00+04:00',
    meetingPoint: 'Wadi Al Helo, Kalba, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80002491127820',
    // Listing says about 8 km, about 400 m, exploration hike, 04:30-09:00.
    distanceKm: 8,
    elevationM: 400,
    durationMin: 270,
  },
  {
    id: '80003572094665',
    name: 'Suhayla Lakes Hike - Hatta - Dubai (Easy)',
    region: 'Suhayla, Hatta, Dubai',
    meetAt: '2026-11-15T05:00:00+04:00',
    meetingPoint: 'Suhayla Lakes, Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003572094665',
    // Upcoming event: listing says 6-8 km, 100-200 m, mountain loop, 4-5 hours.
    distanceKm: 7,
    elevationM: 150,
    durationMin: 270,
  },
  {
    id: '80001604631884',
    name: 'Rambler 2027 - a Full Day Hiking Expedition',
    region: 'Hatta / Ras Al Khaimah',
    meetAt: '2027-01-24T05:00:00+04:00',
    meetingPoint: 'Hatta region or Ras Al Khaimah, United Arab Emirates',
    url: 'https://all.events/go/80001604631884',
    // Upcoming event: listing says ~25 km, 1000 m, 10-12 hours, 05:00-17:00.
    distanceKm: 25,
    elevationM: 1000,
    durationMin: 660,
  },
  {
    id: '80002228768067',
    name: 'Free Hike - Suhayla - Hatta - Dubai (Level: Easy Plus)',
    region: 'Suhayla, Hatta, Dubai',
    meetAt: '2023-11-05T05:30:00+04:00',
    meetingPoint: 'Suhayla, Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002228768067',
    // Listing says about 9 km, 200 m over a 05:30-10:00 window. Same trail and
    // stats as the December 2024 Suhayla outing, an earlier year's run.
    distanceKm: 9,
    elevationM: 200,
    durationMin: 270,
  },
  {
    id: '80001585604608',
    name: 'Free Hike - AN - Dubai - Exploration (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-11-12T04:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001585604608',
    // Listing says 8-9 km, around 500 m, exploration hike, 04:30-10:00; the exact
    // trail was only shared in the WhatsApp group.
    distanceKm: 8.5,
    elevationM: 500,
    durationMin: 330,
  },
  {
    id: '80001415176138',
    name: 'Free Urban Hike - Downtown Burj Khalifa - Dubai (Level1: Easy)',
    region: 'Downtown Dubai',
    meetAt: '2023-11-22T20:00:00+04:00',
    meetingPoint: 'Downtown Dubai, near a metro station, United Arab Emirates',
    url: 'https://all.events/go/80001415176138',
    // Flat city walk: listing says 7-8 km, 20:00-23:00.
    distanceKm: 7.5,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001350886218',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-12-10T05:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001350886218',
    // Listing says 7-8 km, 700-800 m, exploration hike, 05:30-11:00; the exact
    // trail was only shared in the WhatsApp group.
    distanceKm: 7.5,
    elevationM: 750,
    durationMin: 330,
  },
  {
    id: '80001070278487',
    name: 'Free Hike - AN - Hatta Sign Hike - Dubai (Level3: Easy Plus)',
    region: 'Hatta, Dubai',
    meetAt: '2024-01-21T06:30:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001070278487',
    // Listing says around 8 km, around 250 m, 06:30-11:00.
    distanceKm: 8,
    elevationM: 250,
    durationMin: 270,
  },
  {
    id: '80002132690997',
    name: 'Free Hike - AN - Dubai - (Level4: Moderate)',
    region: 'Dubai',
    meetAt: '2023-12-31T06:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002132690997',
    // Listing says 7 km, 300 m, exploration hike, 06:30-11:00; the exact trail
    // was only shared in the WhatsApp group.
    distanceKm: 7,
    elevationM: 300,
    durationMin: 270,
  },
  {
    id: '80001943714252',
    name: 'Al Rabi Tower Hike - Khorfakkan - Sharjah (Level: Moderate)',
    region: 'Khorfakkan, Sharjah',
    meetAt: '2024-03-23T21:15:00+04:00',
    meetingPoint: 'Al Rabi Tower, Khorfakkan, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80001943714252',
    // Listing says 5-6 km, 400 m, marked loop, 3-4 hours, night hike from 21:15.
    // Its end time reads 12:30 the next day, which is a listing typo for 00:30.
    distanceKm: 5.5,
    elevationM: 400,
    durationMin: 210,
  },
  {
    id: '80003639038938',
    name: 'Fossil Rock Hike - Meliha - Sharjah (Level: Moderate)',
    region: 'Meliha, Sharjah',
    meetAt: '2024-03-30T21:00:00+04:00',
    meetingPoint: 'Fossil Rock, Meliha, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80003639038938',
    // Listing says 6-7 km, 250 m, marked loop, 3-4 hours, night hike 21:00-01:00.
    distanceKm: 6.5,
    elevationM: 250,
    durationMin: 210,
  },
  {
    id: '80002064924365',
    name: 'Al Hefaiyah Hike - Kalba - Sharjah (Level: Moderate)',
    region: 'Kalba, Sharjah',
    meetAt: '2024-04-14T05:30:00+04:00',
    meetingPoint: 'Al Hefaiyah, Kalba, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80002064924365',
    // Listing says 8 km, 300-400 m, marked loop, 4+ hours.
    distanceKm: 8,
    elevationM: 350,
    durationMin: 270,
  },
  {
    id: '80004286709511',
    name: 'Wadi Daftah Hike - RAK - (Level: Moderate)',
    region: 'Wadi Diftah, Ras Al Khaimah',
    meetAt: '2024-05-12T05:00:00+04:00',
    meetingPoint: 'Wadi Diftah, Ras Al Khaimah, United Arab Emirates',
    url: 'https://all.events/go/80004286709511',
    // Listing says 7-8 km, 300-400 m, unmarked loop, 5+ hours.
    distanceKm: 7.5,
    elevationM: 350,
    durationMin: 300,
  },
  {
    id: '80002021330429',
    name: 'Jabal Raham Hike - Wadi Saham (Level: Moderate)',
    region: 'Kalba, Sharjah',
    meetAt: '2024-05-19T04:00:00+04:00',
    meetingPoint: 'Wadi Saham, Kalba, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80002021330429',
    // Listing says 6-7 km, 400-500 m, marked loop, 4-5 hours.
    distanceKm: 6.5,
    elevationM: 450,
    durationMin: 270,
  },
  {
    id: '80003862611754',
    name: 'Wadi Modayna Hike - (Level: Moderate)',
    region: 'Kalba, Sharjah',
    meetAt: '2024-05-26T05:00:00+04:00',
    meetingPoint: 'Wadi Modayna, Kalba, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80003862611754',
    // Listing says 8 km, 200-300 m, unmarked loop, 4-5 hours.
    distanceKm: 8,
    elevationM: 250,
    durationMin: 270,
  },
  {
    id: '80002092396538',
    name: 'Madha Dam Hike - Madha - Exploration Hike (Level: Moderate)',
    region: 'Madha, Oman',
    meetAt: '2024-06-02T04:30:00+04:00',
    meetingPoint: 'Madha Dam, Madha, Oman',
    url: 'https://all.events/go/80002092396538',
    // Listing says 6-8 km, 400-500 m, unmarked loop, 4-5 hours. Madha is the
    // Omani enclave inside Fujairah, so there is no mobile signal on the route.
    distanceKm: 7,
    elevationM: 450,
    durationMin: 270,
  },
  {
    id: '80002948380834',
    name: 'Free Hike - AN - Dubai (Level5: Moderate)',
    region: 'Dubai',
    meetAt: '2024-02-18T06:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002948380834',
    // Listing says 10-12 km, 500-600 m, exploration hike, 06:00-11:00; the
    // exact trail was only shared in the WhatsApp group.
    distanceKm: 11,
    elevationM: 550,
    durationMin: 300,
  },
  {
    id: '80002792496620',
    name: 'Free Hike - AN - Kholaiban - Ajman (Level3: Easy Plus)',
    region: 'Kholaiban, Ajman',
    meetAt: '2024-03-03T06:30:00+04:00',
    meetingPoint: 'Kholaiban, Ajman, United Arab Emirates',
    url: 'https://all.events/go/80002792496620',
    // Listing says 7 km, 200 m, 06:30-10:30.
    distanceKm: 7,
    elevationM: 200,
    durationMin: 240,
  },
  {
    id: '80003179872636',
    name: 'Suhub Night Hike - Khorfakkan - Sharjah (Level: Moderate)',
    region: 'Khorfakkan, Sharjah',
    meetAt: '2024-03-16T21:00:00+04:00',
    meetingPoint: 'Rafisah Dam, Khorfakkan, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80003179872636',
    // Listing says 8 km, 500 m, one-way marked, 4+ hours, night hike 21:00-01:00.
    distanceKm: 8,
    elevationM: 500,
    durationMin: 240,
  },
  {
    id: '80001326505031',
    name: 'Wadi Huwaylath Hike - Free Hike - RAK (Level: Easy)',
    region: 'Wadi Huwaylath, Ras Al Khaimah',
    meetAt: '2024-09-22T05:00:00+04:00',
    meetingPoint: 'Wadi Huwaylath, Ras Al Khaimah, United Arab Emirates',
    url: 'https://all.events/go/80001326505031',
    // Listing says 6-7 km, 100-200 m, marked and unmarked loop, 4-5 hours.
    distanceKm: 6.5,
    elevationM: 150,
    durationMin: 270,
  },
  {
    id: '80001764522990',
    name: 'AN 5th Anniversary Celebration - Dinner Night',
    region: 'Deira, Dubai',
    category: 'social',
    meetAt: '2024-10-02T20:00:00+04:00',
    meetingPoint: 'Absolute Barbecues, Centurion Star Tower, Deira, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001764522990',
    distanceKm: 0,
    elevationM: 0,
    durationMin: 0,
  },
  {
    id: '80003194757389',
    name: 'Museili Hike - Free Hike - RAK (Level: Easy)',
    region: 'Wadi Al Museili, Ras Al Khaimah',
    meetAt: '2024-10-06T05:00:00+04:00',
    meetingPoint: 'Wadi Al Museili, Ras Al Khaimah, United Arab Emirates',
    url: 'https://all.events/go/80003194757389',
    // Listing says 8-10 km, 100-200 m, marked and unmarked loop, 4-5 hours.
    distanceKm: 9,
    elevationM: 150,
    durationMin: 270,
  },
  {
    id: '80003274429326',
    name: 'Kite Beach Walk - Free - Dubai (Level: Easy)',
    region: 'Kite Beach, Dubai',
    meetAt: '2023-08-12T05:00:00+04:00',
    meetingPoint: 'Kite Beach, Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003274429326',
    // Flat beach walk: listing says 8-10 km, 05:00-07:00.
    distanceKm: 9,
    elevationM: 0,
    durationMin: 120,
  },
  {
    id: '80002792031244',
    name: "Let's Bowling - with Adventur Next",
    region: 'Dubai',
    category: 'social',
    meetAt: '2023-08-09T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002792031244',
    distanceKm: 0,
    elevationM: 0,
    durationMin: 0,
  },
  {
    id: '80001715213283',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-08-06T04:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001715213283',
    // Listing says 7-8 km, ~300 m, moderate, 04:30-08:30.
    distanceKm: 7.5,
    elevationM: 300,
    durationMin: 240,
  },
  {
    id: '80002168384124',
    name: 'Kite Beach Walk - Free - Dubai (Level: Easy)',
    region: 'Kite Beach, Dubai',
    meetAt: '2023-08-05T05:00:00+04:00',
    meetingPoint: 'Kite Beach, Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002168384124',
    // Flat beach walk: listing says 8-10 km, 05:00-07:30.
    distanceKm: 9,
    elevationM: 0,
    durationMin: 150,
  },
  {
    id: '80001039878925',
    name: 'Free Hike - Kholaiban Dam Hike- Masfout Hatta - Dubai (Level: Moderate)',
    region: 'Masfout, Ajman',
    meetAt: '2023-07-23T04:00:00+04:00',
    meetingPoint: 'Masfout, Ajman, United Arab Emirates',
    url: 'https://all.events/go/80001039878925',
    // Listing says 7-8 km, ~250 m, moderate, 04:00-08:30.
    distanceKm: 7.5,
    elevationM: 250,
    durationMin: 270,
  },
  {
    id: '80007387679055',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-07-16T04:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80007387679055',
    // Listing says ~8 km, ~400 m, moderate, 04:00-08:30.
    distanceKm: 8,
    elevationM: 400,
    durationMin: 270,
  },
  {
    id: '80005800344832',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-07-30T04:15:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80005800344832',
    // Listing says 7-8 km, ~250 m, moderate, 04:15-08:15.
    distanceKm: 7.5,
    elevationM: 250,
    durationMin: 240,
  },
  {
    id: '80009356346635',
    name: 'Free Hike - AN - Hatta - Dubai (Level: Moderate)',
    region: 'Hatta, Dubai',
    meetAt: '2023-07-09T04:00:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80009356346635',
    // Listing says ~10 km, ~400 m, moderate, 04:00-08:30.
    distanceKm: 10,
    elevationM: 400,
    durationMin: 270,
  },
  {
    id: '80002004663911',
    name: 'Free Urban Hike – Al Garhoud-Dubai Festival City- Umm Ramool, Dubai (Level – Easy)',
    region: 'Al Garhoud, Dubai',
    meetAt: '2023-07-05T20:00:00+04:00',
    meetingPoint: 'Al Garhoud, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002004663911',
    // Flat city walk: listing says 8-10 km, 20:00-23:00.
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001199772027',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-07-02T03:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001199772027',
    // Listing says ~10 km, 300-350 m, moderate, 03:30-07:30.
    distanceKm: 10,
    elevationM: 325,
    durationMin: 240,
  },
  {
    id: '80003608285439',
    name: 'Musandam Trip - ADVENTUR NEXT',
    region: 'Musandam, Oman',
    category: 'social',
    meetAt: '2023-06-29T07:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003608285439',
    distanceKm: 0,
    elevationM: 0,
    durationMin: 0,
  },
  {
    id: '80007575707388',
    name: 'Free Hike - AN - Wadi Shi Najd Al Maksar Village Hike - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-06-28T03:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80007575707388',
    // Listing says ~8 km, ~250 m, moderate, 03:30-08:00.
    distanceKm: 8,
    elevationM: 250,
    durationMin: 270,
  },
  {
    id: '80003245322256',
    name: 'Free Hike - AN - Hatta - Dubai (Level: Moderate)',
    region: 'Hatta, Dubai',
    meetAt: '2023-06-11T04:30:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003245322256',
    // Listing says ~8 km, ~250 m, moderate, 04:30-09:30.
    distanceKm: 8,
    elevationM: 250,
    durationMin: 300,
  },
  {
    id: '80002056108633',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-06-04T04:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002056108633',
    // Listing says ~7 km, ~300 m, moderate, 04:00-09:00.
    distanceKm: 7,
    elevationM: 300,
    durationMin: 300,
  },
  {
        id: '80001184192084',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-05-28T04:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001184192084',
    // Listing says ~7 km, ~300 m, moderate, 04:00 start (end date in JSON-LD is a listing typo).
    distanceKm: 7,
    elevationM: 300,
    durationMin: 300,
  },
  {
    id: '80003301120797',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-05-21T04:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003301120797',
    // Listing says ~10 km, 300-350 m, moderate, 04:00-09:00.
    distanceKm: 10,
    elevationM: 325,
    durationMin: 300,
  },
  {
    id: '80004173910995',
    name: 'Free Urban Hike – Al Mamzar, Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2023-05-17T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80004173910995',
    // Urban walk: 8-10 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80006943034249',
    name: 'Free Hike - AN - Dubai (Level: Moderate)',
    region: 'Dubai',
    meetAt: '2023-05-14T03:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80006943034249',
    // Listing says ~13 km, 550-600 m, moderate, 03:30-09:30.
    distanceKm: 13,
    elevationM: 575,
    durationMin: 360,
  },
  {
    id: '80001520213220',
    name: 'Free Urban Hike – Jumeirah2 and City Walk, Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2023-05-10T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001520213220',
    // Urban walk: 8-10 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002724006972',
    name: 'Free Hike - Hatta Sign - Hatta (Level: Moderate)',
    region: 'Hatta, Dubai',
    meetAt: '2023-05-07T05:00:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002724006972',
    // Listing says ~7 km, 250-300 m, moderate, 05:00-09:00.
    distanceKm: 7,
    elevationM: 275,
    durationMin: 240,
  },
  {
    id: '80002654537788',
    name: 'Free Urban Hike – Al Twar and Quasais-1 , Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2023-05-03T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002654537788',
    // Urban walk: 8-10 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002984305302',
    name: 'Free Hike - Jabal Al Bayd - Masfout - Ajman (Level: Moderate)',
    region: 'Masfout, Ajman',
    meetAt: '2023-04-30T05:45:00+04:00',
    meetingPoint: 'Masfout, Ajman, United Arab Emirates',
    url: 'https://all.events/go/80002984305302',
    // Listing says ~7 km, 250-300 m, moderate, 05:45-10:00.
    distanceKm: 7,
    elevationM: 275,
    durationMin: 255,
  },
  {
    id: '80001176034788',
    name: 'Free Urban Hike – Al Ras - Gold Souk - Naif - Deira, Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2023-04-26T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001176034788',
    // Urban walk: 8-10 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001927422730',
    name: 'PaintBall with AdventurNEXT',
    region: 'Dubai',
    category: 'social',
    meetAt: '2023-03-18T20:00:00+04:00',
    meetingPoint: 'Action Park, Last Exit AUH Bound, Jebel Ali, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001927422730',
    distanceKm: 0,
    elevationM: 0,
    durationMin: 0,
  },
  {
    id: '80004796841883',
    name: 'Free Hike - Al Ghail - Kalba - Sharjah (Level: Intermediate)',
    region: 'Kalba, Sharjah',
    meetAt: '2023-02-19T06:30:00+04:00',
    meetingPoint: 'Kalba, Sharjah, United Arab Emirates',
    url: 'https://all.events/go/80004796841883',
    // Listing says ~8 km, ~350 m, intermediate, 06:30-11:30.
    distanceKm: 8,
    elevationM: 350,
    durationMin: 300,
  },
  {
    id: '80001106426485',
    name: 'Free Hike - Wadi Shees Nature Walk - Sharjah (Level: Easy)',
    region: 'Wadi Shees, Fujairah',
    meetAt: '2023-02-12T07:00:00+04:00',
    meetingPoint: 'Shees Park, Al Fujayrah, United Arab Emirates',
    url: 'https://all.events/go/80001106426485',
    // Listing says ~10 km, ~200 m, easy, 07:00-11:00.
    distanceKm: 10,
    elevationM: 200,
    durationMin: 240,
  },
  {
    id: '80002853899381',
    name: 'Free Urban Hike – Downtown Burj Khalifa - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2023-02-10T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002853899381',
    // Urban walk: ~9 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002506434683',
    name: 'Free Urban Hike – Dubai Marina - Blue Waters - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2023-01-18T20:00:00+04:00',
    meetingPoint: 'Dubai Marina, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002506434683',
    // Urban walk: ~9 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80003432930396',
    name: 'Free Urban Hike – Oud Metha - Bur Dubai - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2023-01-11T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003432930396',
    // Urban walk: 8-9 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001665984345',
    name: 'Free Urban Hike – Port Saeed-Garhoud - Deira - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2023-01-04T20:00:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001665984345',
    // Urban walk: 8-9 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001385662833',
    name: "Dhow cruise Dinner - Celebrating our Team EBC's succcess",
    region: 'Dubai',
    category: 'social',
    meetAt: '2022-12-01T19:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001385662833',
    // Dhow cruise dinner, social entry, zeroed stats, no logs bump.
    distanceKm: 0,
    elevationM: 0,
    durationMin: 0,
  },
  {
    id: '80002944717420',
    name: 'Free Urban Hike – Rigga - Deira - Dubai (Level – Easy and Family Friendly)',
    region: 'Dubai',
    meetAt: '2022-12-21T20:00:00+04:00',
    meetingPoint: 'Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002944717420',
    // Urban walk: ~9 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80008769560755',
    name: 'Free Hike - Wadi Al Jireef - Fujairah (Level: Moderate)',
    region: 'Fujairah',
    meetAt: '2022-12-18T06:00:00+04:00',
    meetingPoint: 'Fujairah, Al Fujayrah, United Arab Emirates',
    url: 'https://all.events/go/80008769560755',
    // Moderate mountain hike: ~8 km, ~350 m elevation, 06:00-11:00.
    distanceKm: 8,
    elevationM: 350,
    durationMin: 300,
  },
  {
    id: '80007107010762',
    name: 'Free Urban Hike – Marasi Drive - Dubai (Level – Easy and Family Friendly)',
    region: 'Dubai',
    meetAt: '2022-12-15T20:00:00+04:00',
    meetingPoint: 'Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80007107010762',
    // Urban walk: ~9 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002548627282',
    name: 'Free Hike - Wadi Saham - Fujairah (Level: Moderate)',
    region: 'Fujairah',
    meetAt: '2022-12-11T05:30:00+04:00',
    meetingPoint: 'Fujairah, Al Fujayrah, United Arab Emirates',
    url: 'https://all.events/go/80002548627282',
    // Moderate mountain hike: ~8 km, ~450 m elevation, 05:30-10:30.
    distanceKm: 8,
    elevationM: 450,
    durationMin: 300,
  },
  {
    id: '80002853396164',
    name: 'Free Urban Hike – Umm AL SHEIF - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2022-12-08T20:00:00+04:00',
    meetingPoint: 'Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002853396164',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002120716704',
    name: 'Free Urban Hike – Healthcare City - Al Boom Village - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2022-11-30T20:00:00+04:00',
    meetingPoint: 'Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002120716704',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002436807631',
    name: 'Free Hike - Wadi Touban - Fujairah (Level: Moderate)',
    region: 'Fujairah',
    meetAt: '2022-11-27T06:00:00+04:00',
    meetingPoint: 'Fujairah, Al Fujayrah, United Arab Emirates',
    url: 'https://all.events/go/80002436807631',
    // Moderate mountain hike: ~8 km, ~100-150 m elevation, 06:00-11:00.
    distanceKm: 8,
    elevationM: 125,
    durationMin: 300,
  },
  {
    id: '80002792380708',
    name: 'Free Urban Hike – Al Safa - Jumeirah Kite Beach - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2022-11-24T20:00:00+04:00',
    meetingPoint: 'Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002792380708',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001124509903',
    name: 'Free Hike - Wabayn Caves - Jebel Yibir- Fujairah (Level: Moderate)',
    region: 'Fujairah',
    meetAt: '2022-11-20T06:00:00+04:00',
    meetingPoint: 'Fujairah, Al Fujayrah, United Arab Emirates',
    url: 'https://all.events/go/80001124509903',
    // Moderate mountain hike: ~7 km, ~250-300 m elevation, 06:00-11:00.
    distanceKm: 7,
    elevationM: 275,
    durationMin: 300,
  },
  {
    id: '80001507233437',
    name: 'Urban Hike - DIFC - Dubai (Level : Easy)',
    region: 'Dubai',
    meetAt: '2022-11-16T20:00:00+04:00',
    meetingPoint: 'DIFC, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001507233437',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001448056785',
    name: 'Free Hike - Fujairah Exploration (Level : Moderate)',
    region: 'Fujairah',
    meetAt: '2022-11-13T06:00:00+04:00',
    meetingPoint: 'Fujairah, Al Fujayrah, United Arab Emirates',
    url: 'https://all.events/go/80001448056785',
    // Moderate mountain hike: ~7 km, ~300-400 m elevation, 06:00-11:00.
    distanceKm: 7,
    elevationM: 350,
    durationMin: 300,
  },
  {
    id: '80001617171420',
    name: 'Urban Hike - Satwa and La Mer - Dubai (Level : Easy)',
    region: 'Dubai',
    meetAt: '2022-11-10T20:00:00+04:00',
    meetingPoint: 'Satwa, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001617171420',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80005567001007',
    name: 'Free Hike - Wadi Tayyibah - Fujairah (Level : Easy to Moderate)',
    region: 'Fujairah',
    meetAt: '2022-11-06T05:45:00+04:00',
    meetingPoint: 'Fujairah, Al Fujayrah, United Arab Emirates',
    url: 'https://all.events/go/80005567001007',
    // Moderate mountain hike: ~6 km, ~150-200 m elevation, 05:45-10:45.
    distanceKm: 6,
    elevationM: 175,
    durationMin: 300,
  },
  {
    id: '80003888788957',
    name: 'Free Urban Hike – Al Safa - Jumeirah Kite Beach - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2022-11-02T20:00:00+04:00',
    meetingPoint: 'Jumeirah, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003888788957',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001066287662',
    name: 'Free Hike - Wadi Abadilah - Fujairah (Level : Easy - Beginners)',
    region: 'Fujairah',
    meetAt: '2022-10-30T05:45:00+04:00',
    meetingPoint: 'Fujairah, Al Fujayrah, United Arab Emirates',
    url: 'https://all.events/go/80001066287662',
    // Easy mountain hike: ~8 km, ~150 m elevation, 05:45-10:45.
    distanceKm: 8,
    elevationM: 150,
    durationMin: 300,
  },
  {
    id: '80002802103579',
    name: 'Free Urban Hike – Al Seef - Bur Dubai - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2022-10-26T20:00:00+04:00',
    meetingPoint: 'Bur Dubai, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002802103579',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80003047950140',
    name: 'Free Hike - Al Hayle - Fujairah (Level : Moderate)',
    region: 'Fujairah',
    meetAt: '2022-10-16T05:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80003047950140',
    // Moderate mountain hike: ~10 km, ~300 m elevation, 05:30-10:30.
    distanceKm: 10,
    elevationM: 300,
    durationMin: 300,
  },
  {
    id: '80002258271584',
    name: 'Free City Hike / Urban Hike – Greens and Tecom - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2022-10-12T20:00:00+04:00',
    meetingPoint: 'Greens and Tecom, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002258271584',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001376258931',
    name: 'Free Hike - Saram - Fujairah (Level : Moderate)',
    region: 'Fujairah',
    meetAt: '2022-10-09T05:30:00+04:00',
    meetingPoint: 'Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001376258931',
    // Moderate mountain hike: ~8 km, ~300 m elevation, 05:30-10:30.
    distanceKm: 8,
    elevationM: 300,
    durationMin: 300,
  },
  {
    id: '80003061842916',
    name: 'Everest Base Camp Trek',
    region: 'Nepal',
    meetAt: '2022-10-08T07:00:00+05:45',
    meetingPoint: 'Pokhara, Nepal',
    url: 'https://all.events/go/80003061842916',
    // 14-day trek: ~130 km round trip, ~2500 m elevation gain.
    distanceKm: 130,
    elevationM: 2500,
    durationMin: 0,
  },
  {
    id: '80001699816944',
    name: 'FREE City Hike / Urban Hike – Al Quasais - Dubai (Level – Easy)',
    region: 'Dubai',
    meetAt: '2022-10-05T20:00:00+04:00',
    meetingPoint: 'Etisalat metro station, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001699816944',
    // Urban walk: ~8-9 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 9,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80001626741393',
    name: 'Central Blood Donation Camp - By UFK (Unique Friends of Kerala)',
    region: 'Dubai',
    meetAt: '2022-10-02T07:00:00+04:00',
    meetingPoint: 'Al Kuwait Hospital Dubai, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80001626741393',
    // Social entry: zeroed stats, no logs bump.
    distanceKm: 0,
    elevationM: 0,
    durationMin: 0,
    category: 'social',
  },
  {
    id: '80002412322453',
    name: 'Free Hike - Al Fay Suhayla - Hatta (Level : Beginner Plus)',
    region: 'Hatta',
    meetAt: '2022-10-02T05:30:00+04:00',
    meetingPoint: 'Hatta, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002412322453',
    // Beginner plus mountain hike: ~7 km, ~200 m elevation, 05:30-10:30.
    distanceKm: 7,
    elevationM: 200,
    durationMin: 300,
  },
  {
    id: '80002723767042',
    name: 'Free City Hike - Al Mankhool - Dubai',
    region: 'Dubai',
    meetAt: '2022-09-28T20:00:00+04:00',
    meetingPoint: 'ADCB Metro Station, Dubai, United Arab Emirates',
    url: 'https://all.events/go/80002723767042',
    // Urban walk: ~7-8 km, elevationM 0, 20:00-23:00 (after dark).
    distanceKm: 8,
    elevationM: 0,
    durationMin: 180,
  },
  {
    id: '80002778016562',
    name: 'Free Hike - Wadi Al Bithnah - Fujairah (Level - Moderate)',
    region: 'Fujairah',
    meetAt: '2022-09-25T05:15:00+04:00',
    meetingPoint: 'Fujairah, United Arab Emirates',
    url: 'https://all.events/go/80002778016562',
    // Moderate wadi hike: ~10 km, ~350 m elevation, 05:15-10:30.
    distanceKm: 10,
    elevationM: 350,
    durationMin: 315,
  },
]

// The group has exactly one profile, `seed:community`, created by seedCommunity.
// The imported past hikes are trails and trips on that same account, so no
// second "Adventur Next" hiker is written here.
// Everything on the AllEvents organiser page is listed in Gulf time, so the
// imported trips carry that zone instead of falling back to whatever zone the
// visitor's device happens to be in.
const AE_TIMEZONE = 'Asia/Dubai'
const COMMUNITY_SUB = 'seed:community'
const LEGACY_COMMUNITY_SUB = 'seed:adventur-next-ae'

async function seedAlleventsPastHikes(db: D1Database): Promise<void> {
  const statements: D1PreparedStatement[] = []
  for (const hike of aePastHikes) {
    const meetAt = Date.parse(hike.meetAt)
    const trailId = `ae-trail-${hike.id}`
    const tripId = `ae-trip-${hike.id}`
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO trails (id, created_by, name, region, country, distance_km, elevation_m, duration_min, difficulty, terrain, summary, description, best_season, hue, created_at, updated_at)
           VALUES (?, 'seed:community', ?, ?, 'United Arab Emirates', ?, ?, ?, 'moderate', 'Mountain trail', ?, ?, 'October to April', ?, ?, ?)`,
        )
        .bind(
          trailId,
          hike.name,
          hike.region,
          hike.distanceKm,
          hike.elevationM,
          hike.durationMin,
          `Past Adventur Next hike. Details on AllEvents.`,
          `Imported from the public Adventur Next AllEvents listing.\n\nMeeting point: ${hike.meetingPoint}\nAllEvents: ${hike.url}`,
          (hueFor(hike.name) % 90) + 100,
          meetAt,
          meetAt,
        ),
    )
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO trips (id, trail_id, organizer_sub, title, category, meet_at, meeting_point, pace, capacity, details, status, timezone, provenance, created_at, updated_at)
           VALUES (?, ?, 'seed:community', ?, ?, ?, ?, 'steady', NULL, ?, 'open', ?, 'imported', ?, ?)`
        )
        .bind(
          tripId,
          trailId,
          hike.name,
          hike.category ?? 'hike',
          meetAt,
          hike.meetingPoint,
          isSocialCategory(hike.category)
            ? `Past Adventur Next community event imported from the AllEvents listing.\n\nAllEvents: ${hike.url}`
            : `Past hike imported from the Adventur Next AllEvents listing.\n\nAllEvents: ${hike.url}`,
          AE_TIMEZONE,
          meetAt,
          meetAt,
        ),
    )
  }
  for (let i = 0; i < statements.length; i += 40) await db.batch(statements.slice(i, i + 40))
}

/**
 * Backfills logbook rows for databases that already imported the past hikes,
 * whose group profile had trips and trails but nothing in its logbook.
 */
async function backfillAlleventsLogs(db: D1Database): Promise<void> {
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('ae_past_logs_v96', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    const statements = aePastHikes
      // Social events never log, and neither does anything still in the future —
      // the list carries upcoming hikes too, and you cannot have hiked those.
      .filter((hike) => !isSocialCategory(hike.category) && Date.parse(hike.meetAt) <= Date.now())
      .map((hike) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, conditions, notes, trip_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)`,
          )
          .bind(
            `ae-log-${hike.id}`,
            COMMUNITY_SUB,
            `ae-trail-${hike.id}`,
            hike.name,
            new Date(Date.parse(hike.meetAt)).toISOString().slice(0, 10),
            hike.distanceKm,
            hike.elevationM,
            hike.durationMin,
            `Group hike: ${hike.name}`,
            `ae-trip-${hike.id}`,
            Date.parse(hike.meetAt),
          ),
      )
    if (statements.length > 0) await db.batch(statements)
  } catch (error) {
    await db.prepare(`DELETE FROM community_meta WHERE key = 'ae_past_logs_v96'`).run()
    throw error
  }
}

/**
 * Every imported trail and trip is organised by the group account, so that row
 * has to exist even on a database whose sample data was cleared (clearing
 * removes all seeded hikers but keeps the imported past hikes).
 */
async function ensureGroupProfile(db: D1Database): Promise<void> {
  const t = now()
  await db
    .prepare(
      `INSERT OR IGNORE INTO hikers (sub, name, bio, home_base, level, avatar_key, picture, hue, created_at, updated_at)
       VALUES (?, 'Adventur Next', 'The group account. We put the weekend hikes on the calendar, share the meeting point and keep an eye on everyone at the back.', 'Dubai, UAE', 'guide', NULL, NULL, ?, ?, ?)`,
    )
    .bind(COMMUNITY_SUB, (hueFor('Adventur Next') % 120) + 70, t, t)
    .run()
}

/**
 * Databases seeded before the merge carry a stray second "Adventur Next"
 * hiker (`seed:adventur-next-ae`) that owns no content: every imported trail
 * and trip is already organised by `seed:community`. Hand anything that still
 * points at the stray row to the group account, then delete it.
 */
async function mergeLegacyCommunityProfile(db: D1Database): Promise<void> {
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('community_profile_merged_v2', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    await db.batch([
      db.prepare(`UPDATE trips SET organizer_sub = ? WHERE organizer_sub = ?`).bind(COMMUNITY_SUB, LEGACY_COMMUNITY_SUB),
      db.prepare(`UPDATE trails SET created_by = ? WHERE created_by = ?`).bind(COMMUNITY_SUB, LEGACY_COMMUNITY_SUB),
      db.prepare(`UPDATE logs SET hiker_sub = ? WHERE hiker_sub = ?`).bind(COMMUNITY_SUB, LEGACY_COMMUNITY_SUB),
      db.prepare(`UPDATE gallery_photos SET created_by = ? WHERE created_by = ?`).bind(COMMUNITY_SUB, LEGACY_COMMUNITY_SUB),
      // Rows that would collide after the move are the stray profile's own and
      // are dropped, never double-counted on the group account.
      db.prepare(`UPDATE OR IGNORE rsvps SET hiker_sub = ? WHERE hiker_sub = ?`).bind(COMMUNITY_SUB, LEGACY_COMMUNITY_SUB),
      db.prepare(`DELETE FROM rsvps WHERE hiker_sub = ?`).bind(LEGACY_COMMUNITY_SUB),
      db.prepare(`UPDATE OR IGNORE hike_attendance SET hiker_sub = ? WHERE hiker_sub = ?`).bind(COMMUNITY_SUB, LEGACY_COMMUNITY_SUB),
      db.prepare(`DELETE FROM hike_attendance WHERE hiker_sub = ?`).bind(LEGACY_COMMUNITY_SUB),
      db.prepare(`UPDATE OR IGNORE ascent_claims SET hiker_sub = ? WHERE hiker_sub = ?`).bind(COMMUNITY_SUB, LEGACY_COMMUNITY_SUB),
      db.prepare(`DELETE FROM ascent_claims WHERE hiker_sub = ?`).bind(LEGACY_COMMUNITY_SUB),
      db.prepare(`DELETE FROM hikers WHERE sub = ?`).bind(LEGACY_COMMUNITY_SUB),
    ])
  } catch (error) {
    await db.prepare(`DELETE FROM community_meta WHERE key = 'community_profile_merged_v2'`).run()
    throw error
  }
}

/**
 * INSERT OR IGNORE never rewrites a trail or trip that already exists, so
 * imported rows added before the route stats were known keep 0 km / 0 m / 0 min,
 * and a start time read off the wrong field (the listing's end time) stays wrong.
 * Apply the seed list above to the existing rows once.
 */
async function refreshAlleventsTrailStats(db: D1Database): Promise<void> {
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('ae_hike_fixes_v5', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    const statements = aePastHikes.flatMap((hike) => {
      const meetAt = Date.parse(hike.meetAt)
      return [
        db
          .prepare(`UPDATE trails SET distance_km = ?, elevation_m = ?, duration_min = ? WHERE id = ?`)
          .bind(hike.distanceKm, hike.elevationM, hike.durationMin, `ae-trail-${hike.id}`),
        db.prepare(`UPDATE trips SET meet_at = ? WHERE id = ?`).bind(meetAt, `ae-trip-${hike.id}`),
        db
          .prepare(`UPDATE logs SET hiked_on = ?, created_at = ? WHERE id = ?`)
          .bind(new Date(meetAt).toISOString().slice(0, 10), meetAt, `ae-log-${hike.id}`),
      ]
    })
    for (let i = 0; i < statements.length; i += 40) await db.batch(statements.slice(i, i + 40))
  } catch (error) {
    await db.prepare(`DELETE FROM community_meta WHERE key = 'ae_hike_fixes_v5'`).run()
    throw error
  }
}

/**
 * The AllEvents listings never carry ascent, so imported walks were stored with
 * 0 m and their trail page showed a dash instead of a number. Most are flat city
 * and beach walks, so give them a modest estimate once: about 10 m of climbing
 * per kilometre (stairs, overpasses, dunes), kept between 20 and 120 m, and say
 * in the listing text that the figure is an estimate. Trails with no distance at
 * all are the imported social events — dinners and cruises, not walks — and are
 * left alone.
 */
export function estimateAscentForImportedWalk(distanceKm: number): number {
  return Math.min(120, Math.max(20, Math.round((distanceKm * 10) / 5) * 5))
}

async function estimateImportedAscents(db: D1Database): Promise<void> {
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('ae_trail_ascent_estimates_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    const rows = await db
      .prepare(
        `SELECT id, distance_km FROM trails
         WHERE id LIKE 'ae-trail-%' AND elevation_m = 0 AND distance_km > 0`,
      )
      .all<{ id: string; distance_km: number }>()
    const statements = (rows.results ?? []).map((row) =>
      db
        .prepare(
          `UPDATE trails SET elevation_m = ?,
             description = CASE
               WHEN COALESCE(description, '') LIKE '%Ascent is an estimate%' THEN description
               ELSE COALESCE(description, '') || '\n\nAscent is an estimate for this imported listing.'
             END
           WHERE id = ?`,
        )
        .bind(estimateAscentForImportedWalk(Number(row.distance_km)), row.id),
    )
    for (let i = 0; i < statements.length; i += 40) await db.batch(statements.slice(i, i + 40))
  } catch (error) {
    await db.prepare(`DELETE FROM community_meta WHERE key = 'ae_trail_ascent_estimates_v1'`).run()
    throw error
  }
}

/**
 * Imported trips were written before the timezone column existed, so they had a
 * null zone and their start times rendered in the visitor's own zone. Stamp the
 * imported trips with Gulf time once; trips created by people keep their own
 * choice, and a null zone there still means "show it in the viewer's zone".
 */
async function defaultAlleventsTimezone(db: D1Database): Promise<void> {
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('ae_trip_timezone_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    await db
      .prepare(`UPDATE trips SET timezone = ? WHERE timezone IS NULL AND id LIKE 'ae-trip-%'`)
      .bind(AE_TIMEZONE)
      .run()
  } catch (error) {
    await db.prepare(`DELETE FROM community_meta WHERE key = 'ae_trip_timezone_v1'`).run()
    throw error
  }
}

/**
 * Public Wikiloc recordings of the routes the imported hikes follow, keyed by
 * the imported trail title, so the trail page shows a map straight away. Most are
 * the organiser's own uploads (the founder's Wikiloc uploads), recorded on the same day
 * as the imported event; the rest are community recordings matched by wadi, route
 * shape and length. An entry is only added when the recording is the same walk,
 * not merely the same area. A link an organiser has already set is never
 * overwritten.
 */
export const AE_WIKILOC_TRACKS: Record<string, string> = {
  'Hatta Sign Hike - Hatta - Dubai': 'https://www.wikiloc.com/hiking-trails/hatta-sign-hike-hatta-dubai-158695681',
  'Free Hike - Hatta Sign - Hatta (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/trail-to-hatta-sign-60404205',
  'Wadi Diftah Hike (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/wadi-diftah-hike-rak-170467786',
  'Wadi Daftah Hike - RAK - (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/wadi-daftah-area-with-dry-waterfalls-82210041',
  'Wadi Shawkha Hike RAK (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/wadi-shawka-full-loop-with-three-summits-80130314',
  // Organiser's own recordings, uploaded on the day of the imported hike.
  'As Simsimsaniyyah Hike - Hatta Road - RAK':
    'https://www.wikiloc.com/hiking-trails/as-simsimsaniyyah-hike-shabiyyat-al-qor-hatta-289675258',
  'White Wadi Hike - RAK': 'https://www.wikiloc.com/hiking-trails/the-white-wadi-hike-wadi-shah-rak-294229094',
  'Free Hike - Saram - Fujairah (Level : Moderate)': 'https://www.wikiloc.com/hiking-trails/sram-hike-fujairah-115731686',
  'Museili Hike - Free Hike - RAK (Level: Easy)':
    'https://www.wikiloc.com/hiking-trails/wadi-al-museili-hike-daynah-rak-187569616',
  'Wadi Huwaylath Hike - Free Hike - RAK (Level: Easy)': 'https://www.wikiloc.com/hiking-trails/huwaylat-185703270',
  // Not a group recording: another hiker's loop of the same wadi at the same length.
  'Free Hike - Wadi Touban - Fujairah (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/wadi-thouban-80830916',
  'Suhub Hike - Khorfakkan - Sharjah (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/al-rafisah-dam-to-al-suhub-rest-area-in-khorfakkan-96025390',
  'Suhub Hike (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/al-rafisah-dam-mountain-hiking-trail-195060729',
  'Al Rabi Tower Hike - Khorfakkan - Sharjah (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/al-rabi-tower-trail-with-two-summits-khor-fakkan-95084803',
  'Free Hike - Wadi Shees Nature Walk - Sharjah (Level: Easy)':
    'https://www.wikiloc.com/hiking-trails/wadi-shees-nature-trail-oman-border-hiking-217248440',
  'Fossil Rock Hike - Meliha - Sharjah (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/jebel-mleiha-fossil-rock-sharjah-uae-114420203',
  'Free Hike - Wadi Abadilah - Fujairah (Level : Easy - Beginners)':
    'https://www.wikiloc.com/hiking-trails/wadi-abadilah-natural-springs-water-pools-farms-etc-64872112',
  'Free Hike - Al Faiyada - Wadi Al Helo - Kalba Sharjah - Exploration (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/wadi-al-helo-kalba-archaeological-site-68752593',
  'Free Hike - Wabayn Caves - Jebel Yibir- Fujairah (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/jebel-yibir-caves-jebel-al-mebrah-wadi-taween-wabayn-ridge-112551396',
  // Kalba / Ghayl: the Al Ghail dam and Al Hefaiyah trails share one lake basin.
  'Al Ghail Dam hike - Kalba - Sharjah': 'https://www.wikiloc.com/hiking-trails/al-ghail-dam-hike-291869991',
  'Al Ghail Kalba (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/al-ghayl-full-loop-125706721',
  'Free Hike - Al Ghail - Kalba - Sharjah (Level: Intermediate)':
    'https://www.wikiloc.com/hiking-trails/wadi-al-ghail-dam-kalba-twin-peak-hike-154794848',
  'Al Hefaiyah Hike - Kalba - Sharjah (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/al-hefaiyah-ghayl-dam-kalba-shj-loop-hike-234428523',
  // Fujairah wadis.
  'Free Hike - Wadi Al Bithnah - Fujairah (Level - Moderate)':
    'https://www.wikiloc.com/hiking-trails/al-bitnah-hiking-trail-fujairah-163958354',
  'Free Hike - Wadi Saham - Fujairah (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/wadi-saham-hayl-dam-hayl-fort-fujairah-113162426',
  'Jabal Raham Hike - Wadi Saham (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/wadi-sahm-fujairah-130974730',
  // Hatta and Masfout.
  'Hatt Black Trail Hike - Hatta (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/hatta-black-trail-190468809',
  'Rambler Hatt - Hatta - Dubai (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/adventur-next-rambler-hatta-hike-243833967',
  'Free Hike - AN - Jabal Al Byadh - Masfout - Ajman (Level3: Easy Plus)':
    'https://www.wikiloc.com/hiking-trails/jabal-al-abyad-hike-238680849',
  'Free Hike - Jabal Al Bayd - Masfout - Ajman (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/jebel-al-abyadh-masfout-loop-hike-154873849',
  'Free Hike - Kholaiban Dam Hike- Masfout Hatta - Dubai (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/kholaiban-dam-trail-masfout-hatta-200887311',
  'Free Hike - AN - Kholaiban - Ajman (Level3: Easy Plus)':
    'https://www.wikiloc.com/hiking-trails/al-kholaiban-dam-hiking-215099430',
  'Suhub Night Hike - Khorfakkan - Sharjah (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/al-rafisah-dam-to-al-suhub-rest-area-97891928',
  // Suhayla and the rest of Hatta's marked network.
  'Free Hike - Al Fay Suhayla - Hatta (Level : Beginner Plus)':
    'https://www.wikiloc.com/hiking-trails/suhailah-hatta-a-scenic-easy-plus-hike-94438119',
  'Free Hike - Suhayla - Hatta - Dubai (Level: Easy Plus)':
    'https://www.wikiloc.com/hiking-trails/suhaila-lake-hatta-hike-116934215',
  'Suhayla - Hatta - Dubai (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/suhaila-hike-201534981',
  'Free Hike - AN - Hatta Sign Hike - Dubai (Level3: Easy Plus)':
    'https://www.wikiloc.com/hiking-trails/morning-hike-hatta-sign-242831104',
  'Free Hike - AN - Hatta - Dubai (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/hatta-wadi-hub-green-and-blue-marking-trail-93309614',
  'Hatta - Dubai - Exploration (Level: Easy Plus)':
    'https://www.wikiloc.com/hiking-trails/hatta-wadi-hub-hatta-sign-trail-hatta-dam-281519551',
  'Hatta - Dubai - Exploration (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/hatta-athab-bypass-summit-hike-hatta-284202483',
  // Fujairah wadis and the coast.
  'Wadi Waeeb Al hina Hike (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/wadi-waeeb-ul-hina-dahir-fujairah-sulfur-pools-108666977',
  'Free Hike - Wadi Tayyibah - Fujairah (Level : Easy to Moderate)':
    'https://www.wikiloc.com/hiking-trails/tayyibah-128618694',
  'Free Hike - Al Hayle - Fujairah (Level : Moderate)':
    'https://www.wikiloc.com/hiking-trails/wadi-al-hayl-dam-to-wadi-saham-adv-next-116426908',
  'Free Hike - Heart Beach - Khorfakkan - Sharjah (Level: Easy Plus)':
    'https://www.wikiloc.com/hiking-trails/secret-beach-and-heart-beach-khorfakkan-80212967',
  'Jabal Huq Summit Hike (629) - Wadi Kub (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/jabel-huq-summit-hike-wadi-kub-rak-188868996',
  'Madha Dam Hike - Madha - Exploration Hike (Level: Moderate)':
    'https://www.wikiloc.com/hiking-trails/wadi-al-hora-madha-oman-inside-uae-67287607',
  'Wadi Al Madeeq Hike - Kalba - Sharjah':
    'https://www.wikiloc.com/hiking-trails/jibal-al-hiyar-385-m-wadi-al-madeeq-exploration-286786219',
  'Wadi Modayna Hike - (Level: Moderate)': 'https://www.wikiloc.com/hiking-trails/wadi-modaynah-dam-48460793',
  // Wadi Shawkha and its neighbours.
  'Wadi Shawkha Dam Hike - RAK': 'https://www.wikiloc.com/hiking-trails/wadi-shawka-loop-trail-shawka-dam-trail-240442457',
  'Dayna Hike - Shawkha - RAK': 'https://www.wikiloc.com/hiking-trails/shawkha-hike-ras-al-khaimah-uae-295447311',
  'Wadi Borak Hike - Shawkha RAK': 'https://www.wikiloc.com/hiking-trails/wadi-shawakha-classic-trail-rak-234606910',
}

async function attachAlleventsWikilocTracks(db: D1Database): Promise<void> {
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('ae_wikiloc_tracks_v4', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    const statements = Object.entries(AE_WIKILOC_TRACKS).map(([name, url]) =>
      db
        .prepare(
          `UPDATE trails SET wikiloc_url = ?, updated_at = ?
           WHERE id LIKE 'ae-trail-%' AND name = ? AND (wikiloc_url IS NULL OR wikiloc_url = '')`,
        )
        .bind(url, now(), name),
    )
    for (let i = 0; i < statements.length; i += 40) await db.batch(statements.slice(i, i + 40))
  } catch (error) {
    await db.prepare(`DELETE FROM community_meta WHERE key = 'ae_wikiloc_tracks_v4'`).run()
    throw error
  }
}

/**
 * Generated historical hikes are archive records. They used to be folded into a
 * real same-day event and deleted, but the group wants them kept until a Master
 * Admin deletes them by hand, so this maintenance pass is intentionally inert.
 * The export stays because older call sites and tests may still import it.
 */
export async function reconcileGeneratedPastHikes(_db: D1Database): Promise<void> {
  return
}

export async function ensureAlleventsPastHikes(db: D1Database): Promise<void> {
  await ensureGroupProfile(db)
  await ensureRamblerEditions(db)
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('ae_past_hikes_v106', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) > 0) {
    try {
      await seedAlleventsPastHikes(db)
    } catch (error) {
      await db.prepare(`DELETE FROM community_meta WHERE key = 'ae_past_hikes_v106'`).run()
      throw error
    }
  }
  await backfillAlleventsLogs(db)
  await refreshAlleventsTrailStats(db)
  await defaultAlleventsTimezone(db)
  await estimateImportedAscents(db)
  await attachAlleventsWikilocTracks(db)
  await mergeLegacyCommunityProfile(db)
  await mergeDuplicateTrails(db)
}

const MERGE_DUPLICATE_TRAILS_CLAIM = 'ae_merge_duplicate_trails_v1'

/**
 * The AllEvents listing advertises the same route again and again, so the import
 * left one trail per event: five copies of "Free Hike - AN - Dubai (Level:
 * Moderate)" at 7.5 km, and so on. Merge imported trails that share a name,
 * region and length into one, preferring the copy that already carries a GPS
 * track and then the one with the most logged ascents. Every trip and log moves
 * to the kept trail before the copies are deleted, so no hike is lost.
 *
 * This deletes rows, so it is not a read-path step: a community_meta claim makes
 * it run once per database. Later calls only read the claim key, which keeps the
 * trail library's GET endpoint free of writes.
 */
export async function mergeDuplicateTrails(db: D1Database): Promise<void> {
  const done = await db
    .prepare(`SELECT 1 AS ok FROM community_meta WHERE key = ?`)
    .bind(MERGE_DUPLICATE_TRAILS_CLAIM)
    .first<{ ok: number }>()
  if (done) return
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES (?, ?)`)
    .bind(MERGE_DUPLICATE_TRAILS_CLAIM, String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    type Row = { id: string; name: string; region: string | null; km: number | null; created_at: number; has_track: number; ascents: number }
    const rows = await db
      .prepare(
        `SELECT t.id, t.name, t.region, t.distance_km AS km, t.created_at,
           (t.wikiloc_url IS NOT NULL AND TRIM(t.wikiloc_url) <> '') AS has_track,
           (SELECT COUNT(*) FROM logs l WHERE l.trail_id = t.id) AS ascents
         FROM trails t WHERE t.id LIKE 'ae-trail-%'`,
      )
      .all<Row>()
    const groups = new Map<string, Row[]>()
    for (const row of rows.results ?? []) {
      // Name and region are imported free text, so match them case- and space-insensitively.
      const key = [row.name.trim().toLowerCase(), (row.region ?? '').trim().toLowerCase(), Number(row.km ?? 0).toFixed(2)].join('|')
      const group = groups.get(key)
      if (group) group.push(row)
      else groups.set(key, [row])
    }
    const statements: D1PreparedStatement[] = []
    for (const group of groups.values()) {
      if (group.length < 2) continue
      const [keep, ...copies] = [...group].sort(
        (a, b) => b.has_track - a.has_track || b.ascents - a.ascents || a.created_at - b.created_at || a.id.localeCompare(b.id),
      )
      for (const copy of copies) {
        statements.push(db.prepare(`UPDATE trips SET trail_id = ?, updated_at = ? WHERE trail_id = ?`).bind(keep.id, now(), copy.id))
        statements.push(db.prepare(`UPDATE logs SET trail_id = ? WHERE trail_id = ?`).bind(keep.id, copy.id))
        statements.push(db.prepare(`DELETE FROM trails WHERE id = ?`).bind(copy.id))
      }
    }
    for (let i = 0; i < statements.length; i += 40) await db.batch(statements.slice(i, i + 40))
  } catch (error) {
    // Give the claim back so a later seed request can retry the merge.
    await db.prepare(`DELETE FROM community_meta WHERE key = ?`).bind(MERGE_DUPLICATE_TRAILS_CLAIM).run()
    throw error
  }
}

export async function seedCommunity(db: D1Database): Promise<void> {

  const t = now()
  const statements: D1PreparedStatement[] = []

  const trailIds = trails.map((_, i) => `seed-trail-${i + 1}`)
  trails.forEach((trail, i) => {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO trails (id, created_by, name, region, country, distance_km, elevation_m, duration_min, difficulty, terrain, summary, description, best_season, hue, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          trailIds[i],
          'seed:community',
          trail.name,
          trail.region,
          trail.country,
          trail.distanceKm,
          trail.elevationM,
          trail.durationMin,
          trail.difficulty,
          trail.terrain,
          trail.summary,
          trail.description,
          trail.bestSeason,
          (hueFor(trail.name) % 90) + 100,
          t - (240 - i * 12) * DAY,
          t - (240 - i * 12) * DAY,
        ),
    )
  })

  const subFor = (key: string) => `seed:${key}`
  people.forEach((person, i) => {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO hikers (sub, name, bio, home_base, level, avatar_key, picture, hue, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`,
        )
        .bind(subFor(person.key), person.name, person.bio, person.homeBase, person.level, (hueFor(person.name) % 120) + 70, t - (300 - i * 20) * DAY, t - (300 - i * 20) * DAY),
    )
  })

  trips.forEach((trip, i) => {
    const meetAt = Date.parse(trip.meetAt)
    // The UAE keeps UTC+4 all year, so the announced local time is fixed.
    const tripId = `seed-trip-${i + 1}`
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO trips (id, trail_id, organizer_sub, title, meet_at, meeting_point, pace, capacity, details, status, provenance, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'seed', ?, ?)`,
        )
        .bind(
          tripId,
          trailIds[trip.trail],
          subFor(trip.organizer),
          trip.title,
          meetAt,
          trip.meetingPoint,
          trip.pace,
          trip.capacity,
          trip.details,
          meetAt - 18 * DAY,
          meetAt - 18 * DAY,
        ),
    )
    trip.going.forEach((key, j) => {
      statements.push(
        db
          .prepare(`INSERT OR IGNORE INTO rsvps (id, trip_id, hiker_sub, note, created_at) VALUES (?, ?, ?, NULL, ?)`)
          .bind(`seed-rsvp-${i + 1}-${j + 1}`, tripId, subFor(key), meetAt - (12 - j) * DAY),
      )
    })
  })

  logs.forEach((entry, i) => {
    const trail = trails[entry.trail]
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, conditions, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          `seed-log-${i + 1}`,
          subFor(entry.hiker),
          trailIds[entry.trail],
          trail.name,
          isoDay(entry.daysAgo),
          entry.distanceKm ?? trail.distanceKm,
          entry.elevationM ?? trail.elevationM,
          entry.durationMin ?? trail.durationMin,
          entry.rating,
          entry.conditions,
          entry.notes,
          Date.now() - entry.daysAgo * DAY,
        ),
    )
  })

  for (let i = 0; i < statements.length; i += 40) await db.batch(statements.slice(i, i + 40))
}

/**
 * Seeds once per database. The meta row is claimed first so two cold-start
 * requests cannot both insert the starter content.
 */
export async function ensureCommunitySeed(db: D1Database): Promise<void> {
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('seed', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    await seedCommunity(db)
  } catch (error) {
    await db.prepare(`DELETE FROM community_meta WHERE key = 'seed'`).run()
    throw error
  }
}

/** Display names for accounts the site itself creates. */
const KEPT_PROFILE_NAMES: Record<string, string> = { 'seed:community': 'Adventur Next' }

function fallbackName(sub: string): string {
  if (sub.startsWith('seed:')) {
    return sub.replace(/^seed:/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
  }
  return 'Former member'
}

/**
 * Every trip and trail joins its organiser/creator to the hikers table, so a
 * missing profile makes the records vanish from the site. Starter members are
 * kept by clearSampleData; this covers a profile that was already gone.
 */
async function recreateMissingOrganisers(db: D1Database): Promise<void> {
  const missing = await db
    .prepare(
      `SELECT DISTINCT sub FROM (
         SELECT organizer_sub AS sub FROM trips
         UNION
         SELECT created_by AS sub FROM trails
       )
       WHERE sub NOT IN (SELECT sub FROM hikers)`,
    )
    .all<{ sub: string }>()
  const rows = missing.results ?? []
  if (!rows.length) return
  const t = now()
  await db.batch(
    rows.map(({ sub }) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO hikers (sub, name, bio, home_base, level, avatar_key, picture, hue, created_at, updated_at)
           VALUES (?, ?, 'Profile kept so this account stays visible as a hike organiser.', 'Dubai, UAE', 'guide', NULL, NULL, ?, ?, ?)`,
        )
        .bind(sub, KEPT_PROFILE_NAMES[sub] ?? fallbackName(sub), (hueFor(sub) % 120) + 70, t, t),
    ),
  )
}

export async function clearSampleData(db: D1Database): Promise<void> {
  // Only starter content is removed here — real members and the members'
  // own trails, trips and logbook entries must survive.
  await db.batch([
    db.prepare(`DELETE FROM rsvps WHERE trip_id LIKE 'seed-%' OR hiker_sub LIKE 'seed:%'`).bind(),
    db.prepare(`DELETE FROM hike_attendance WHERE trip_id LIKE 'seed-%' OR hiker_sub LIKE 'seed:%'`).bind(),
    db.prepare(`DELETE FROM logs WHERE id LIKE 'seed-%' OR hiker_sub LIKE 'seed:%'`).bind(),
    db.prepare(`DELETE FROM trips WHERE id LIKE 'seed-%'`).bind(),
    db.prepare(`DELETE FROM trails WHERE id LIKE 'seed-%'`).bind(),
    // Starter members only go when nothing that survives still points at them:
    // the imported past hikes keep their organiser, so their trips stay listed.
    db
      .prepare(
        `DELETE FROM hikers
         WHERE sub LIKE 'seed:%'
           AND sub NOT IN (
             SELECT organizer_sub FROM trips WHERE id NOT LIKE 'seed-%'
             UNION
             SELECT created_by FROM trails WHERE id NOT LIKE 'seed-%'
           )`,
      )
      .bind(),
    // The 'seed' marker stays: removing starter content must not make the
    // first-request seeder put it all back on the next page load.
  ])
  await recreateMissingOrganisers(db)
  // Logbook entries kept the trail name as a snapshot, so removing a trail is safe.
  await db.prepare(`UPDATE logs SET trail_id = NULL WHERE trail_id NOT IN (SELECT id FROM trails)`).run()
}

export async function restoreSampleData(db: D1Database): Promise<void> {
  await clearSampleData(db)
  await db.prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('seed', ?)`).bind(String(id())).run()
  // Restoring is an explicit action, so seed immediately rather than waiting
  // for the next visit to the community page.
  await seedCommunity(db)
}

/**
 * RAMBLER starter editions, from records already in this file only:
 * 2027 uses the Rambler Route trail + the 24 Jan 2027 seed trip/listing
 * (25 km, 1,000 m, 660 min, hard — organiser-entered there, not assumed for
 * other years). 2025 uses the imported Hatta Rambler hike (16 Feb 2025) and
 * its Wikiloc track; its seed-estimated figures are left blank because they
 * were estimates, not verified official results. 2026 has no reliable record
 * here, so it is an editable shell with details unfilled. No finishers are
 * seeded: attendance is never completion.
 */
export async function ensureRamblerEditions(db: D1Database): Promise<void> {
  const claim = await db
    .prepare(`INSERT OR IGNORE INTO community_meta (key, value) VALUES ('rambler_editions_v1', ?)`)
    .bind(String(Date.now()))
    .run()
  if (Number(claim.meta.changes ?? 0) === 0) return
  try {
    const t = now()
    const ins = (row: Record<string, unknown>) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO rambler_editions
             (id, year, name, edition_at, timezone, location, meeting_point, description, route_name, route_url,
              trail_id, trip_id, distance_km, elevation_m, duration_min, expected_duration_text, difficulty,
              required_equipment, eligibility, safety_instructions, registration_status, registration_url,
              report_text, published, archived, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          row.id, row.year, row.name, row.edition_at ?? null, row.timezone ?? 'Asia/Dubai',
          row.location ?? null, row.meeting_point ?? null, row.description ?? null,
          row.route_name ?? null, row.route_url ?? null, row.trail_id ?? null, row.trip_id ?? null,
          row.distance_km ?? null, row.elevation_m ?? null, row.duration_min ?? null,
          row.expected_duration_text ?? null, row.difficulty ?? null, row.required_equipment ?? null,
          row.eligibility ?? null, row.safety_instructions ?? null, row.registration_status ?? 'not_announced',
          row.registration_url ?? null, row.report_text ?? null, row.published ?? 1, row.archived ?? 0, t, t,
        )
        .run()
    await ins({
      id: 'rambler-2027',
      year: 2027,
      name: 'RAMBLER 2027',
      edition_at: Date.parse('2027-01-24T05:00:00+04:00'),
      location: 'Hatta, Dubai',
      meeting_point: 'Hatta Region or RAK — confirmed closer to the date',
      description:
        'The big one: about 25 km and 1,000 m of gain in a single day, 5:00 AM to roughly 5:00 PM. Completing RAMBLER is the progression step towards our harder mountain routes.',
      route_name: 'Rambler Route, Hatta',
      trail_id: 'seed-trail-2',
      trip_id: 'seed-trip-2',
      distance_km: 25,
      elevation_m: 1000,
      duration_min: 660,
      expected_duration_text: '10–12 hours including breaks',
      difficulty: 'hard',
      required_equipment:
        '4 litres of water, breakfast and snacks, ankle-supporting hiking shoes, two poles, electrolytes, personal medication and a 25-litre pack.',
      eligibility: 'Open to regular walkers, fit beginners and experienced hikers.',
      registration_status: 'not_announced',
      published: 1,
    })
    await ins({
      id: 'rambler-2025',
      year: 2025,
      name: 'RAMBLER 2025',
      edition_at: Date.parse('2025-02-16T06:00:00+04:00'),
      location: 'Hatta, Dubai',
      meeting_point: 'Hatta, Dubai, United Arab Emirates',
      route_name: 'Rambler Hatt - Hatta - Dubai',
      route_url: 'https://www.wikiloc.com/hiking-trails/adventur-next-rambler-hatta-hike-243833967',
      trip_id: 'ae-trip-80002529749473',
      difficulty: 'moderate',
      registration_status: 'completed',
      published: 1,
      archived: 1,
    })
    await ins({
      id: 'rambler-2026',
      year: 2026,
      name: 'RAMBLER 2026',
      registration_status: 'not_announced',
      published: 1,
    })
  } catch (error) {
    await db.prepare(`DELETE FROM community_meta WHERE key = 'rambler_editions_v1'`).run()
    throw error
  }
}
