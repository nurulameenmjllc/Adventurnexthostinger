// Public information about the Adventur Next group, migrated from the
// community's original site (adventurnext.wootick.com, since retired).

export const GROUP = {
  name: 'Adventur Next',
  tagline: 'LIVE . LOVE . HIKE',
  founded: '2 October 2019',
  founder: 'Nurul Ameen',
  base: 'Dubai & Ras Al Khaimah, UAE',
  intro:
    'A hiking family in the UAE mountains. We walk together every weekend — beginners, regulars and anyone who wants to test their strength on a new peak.',
  story: [
    'The AN Hikers are a diverse group of people who hike the many paths across the UAE. Around Sharjah, Ras Al Khaimah, Hatta and the northern emirates we have found some of the most beautiful and varied mountain country in the region.',
    'Adventur Next was founded on 2 October 2019 by Nurul Ameen, and the idea has not changed since: free, friendly hikes with a leader who checks the route, the water and the people at the back. If you are a beginner you will be walked through everything you need to know. If you are experienced, some of our routes will give you the workout you are after.',
    'Hiking is more than reaching the summit. It is building friendships, supporting one another, improving our health and coming home with memories together. Every hike makes us stronger, healthier and more connected — with nature and with our hiking family.',
  ],
  fact: [
    { label: 'Founded', value: '2 October 2019' },
    { label: 'Based in', value: 'UAE mountains' },
    { label: 'Founder', value: 'Nurul Ameen' },
    { label: 'Cost to join', value: 'Free' },
  ],
  contact: {
    phone: '+971 55 904 5464',
    phoneHref: 'tel:+971559045464',
    email: 'adventurenext.skassa@gmail.com',
    whatsapp: 'https://chat.whatsapp.com/JflIvCJkGoDLgPBQ14kKGM',
    instagram: 'https://www.instagram.com/adventur.next/',
    facebook: 'https://www.facebook.com/adventur.next',
  },
  reviewUrl:
    'https://www.google.com/search?client=firefox-b-d&q=adventur+next#lrd=0x631f5124e255357d:0x3954718cdac6eb53,1,,',
}

/**
 * The countries this club actually hikes in, offered first in every country
 * picker. The UAE leads because almost every trail is there.
 */
export const HOME_COUNTRIES = ['United Arab Emirates', 'Oman', 'Saudi Arabia', 'Qatar', 'Bahrain', 'Kuwait']

/**
 * Saved country names that the list has since renamed. The list used to hold a
 * single 'Congo' entry, which sat with the CG republics alphabetically and is now
 * the Republic of the Congo, so a member or trail saved under it keeps showing
 * that country instead of being reported as one the list does not know.
 */
const COUNTRY_ALIASES = new Map([['congo', 'Republic of the Congo']])

/** The listed name for a saved value; anything else is returned trimmed as-is. */
export function canonicalCountry(value: string): string {
  const typed = value.trim()
  return COUNTRY_ALIASES.get(typed.toLowerCase()) ?? typed
}

/** The 1–10 scale Adventur Next has always used to describe its hikes. The
 * typical distance, gain and time ranges are our own reading of the scale and
 * line up with common club grading (e.g. Parks Canada's easy/moderate ranges
 * and Naismith's rule of 5 km/h plus an hour per 600 m of ascent).
 */
export const HIKING_LEVELS: HikingLevel[] = [
  {
    level: 1,
    band: 'Beginner',
    emoji: '🌳',
    name: 'Park stroll',
    description: 'The easiest kind of hike there is, with no real inclines. A stroll in the park.',
    who: 'First timers, beginners, kids and teens, dogs. Water required.',
    distance: 'Under 5 km',
    gain: 'Under 100 m',
    time: 'Under 2 h',
    terrain: 'Pavements, parks and flat tracks',
  },
  {
    level: 2,
    band: 'Beginner',
    emoji: '🚶',
    name: 'Easy trail',
    description: 'The next step up, with some simple inclines.',
    who: 'First timers, beginners, most kids, most teens, dogs. Water required.',
    distance: '3–6 km',
    gain: '50–150 m',
    time: '1–2 h',
    terrain: 'Wide tracks and gentle slopes',
  },
  {
    level: 3,
    band: 'Beginner',
    emoji: '🥾',
    name: 'First real trail',
    description: 'A little basic experience helps, and there is experience to be gained.',
    who: 'First timers, beginners, some kids, most teens, dogs. Water required.',
    distance: '5–8 km',
    gain: '150–300 m',
    time: '2–3 h',
    terrain: 'Gravel and rocky tracks',
  },
  {
    level: 4,
    band: 'Moderate',
    emoji: '🌄',
    name: 'Half-day walk',
    description: 'Good inclines with more stress on distance.',
    who: 'No beginners, some kids, most teens, dogs. Water required.',
    distance: '6–10 km',
    gain: '300–500 m',
    time: '3–4 h',
    terrain: 'Steady climbs, some loose rock',
  },
  {
    level: 5,
    band: 'Moderate',
    emoji: '⛰️',
    name: 'Real climb',
    description: 'Inclines start to get intense as gain and distance go up.',
    who: 'No beginners, no kids, some teens, dogs. Hiking footwear recommended, water required.',
    distance: '8–12 km',
    gain: '500–700 m',
    time: '4–5 h',
    terrain: 'Steep sections and uneven ground',
  },
  {
    level: 6,
    band: 'Moderate',
    emoji: '🏞️',
    name: 'Switchback day',
    description: 'Simple switchbacks and longer distance. Endurance and stamina required.',
    who: 'Adults only, some dogs. Hiking equipment required, footwear recommended.',
    distance: '10–15 km',
    gain: '700–900 m',
    time: '5–6 h',
    terrain: 'Long climbs, scree and wadi boulders',
  },
  {
    level: 7,
    band: 'Moderate',
    emoji: '🧭',
    name: 'Long day out',
    description: 'Long inclines or switchbacks, more gain, and long hours on the move.',
    who: 'Experienced hikers, adults only, no dogs. Full equipment and footwear.',
    distance: '12–18 km',
    gain: '900–1,200 m',
    time: '6–8 h',
    terrain: 'Sustained ascent, short scrambles',
  },
  {
    level: 8,
    band: 'Advanced',
    emoji: '🏔️',
    name: 'Mountain day',
    description: 'The introduction to advanced: long distance and solid mountain experience.',
    who: 'Experienced adults only, no dogs, advanced equipment. May last all day.',
    distance: '15–20 km',
    gain: '1,200–1,500 m',
    time: '7–9 h',
    terrain: 'Scrambling, exposure and route finding',
  },
  {
    level: 9,
    band: 'Advanced',
    emoji: '🥵',
    name: 'Full-day push',
    description: 'Long distance hikes of more than six hours with serious elevation gain.',
    who: 'Experienced adults only, no dogs, advanced equipment. May last all day.',
    distance: '18–25 km',
    gain: '1,500–1,800 m',
    time: '8–10 h',
    terrain: 'Sustained scrambling, big descents',
  },
  {
    level: 10,
    band: 'Advanced',
    emoji: '🏆',
    name: 'Epic',
    description: 'The longest hikes and the greatest gain, often with almost no let-up.',
    who: 'Experienced adults only, no dogs, advanced equipment. May last all day.',
    distance: '20–30 km+',
    gain: '1,800 m+',
    time: '10 h+',
    terrain: 'Technical ground, early start, full kit',
  },
]

/** The group's public Google listing, used as the fallback for live reviews. */
export const GOOGLE_REVIEWS = {
  rating: 5,
  total: 172,
  listingUrl: 'https://www.google.com/maps/place/?q=place_id:ChIJfTXlXiQRH2MRU-vG2oxxVDk',
  writeReviewUrl: 'https://g.page/r/CVPrxtqMcVQ5EB0/review',
}

/** Photos from past Adventur Next hikes, copied from the original site. */
/* Files 05 (the group's 150px logo) and 41 (a blog banner with headline text)
 * are not photographs and look soft or crop badly in the gallery grid, so they
 * are left out of it. Each photo ships as a 960w WebP (hero, lightbox) with a
 * 480w tile variant generated by scripts/gallery_thumbs.py.
 */
const NON_PHOTOS = new Set([5, 41])

/** The countries this club actually hikes in, offered first in every country
 * picker. The UAE leads because almost every trail is there.
 */

export const COUNTRIES = [
  'Afghanistan',
  'Albania',
  'Algeria',
  'Andorra',
  'Argentina',
  'Armenia',
  'Australia',
  'Austria',
  'Azerbaijan',
  'Bahamas',
  'Bahrain',
  'Bangladesh',
  'Barbados',
  'Belarus',
  'Belgium',
  'Belize',
  'Benin',
  'Bhutan',
  'Bolivia',
  'Bosnia and Herzegovina',
  'Botswana',
  'Brazil',
  'Brunei',
  'Bulgaria',
  'Burkina Faso',
  'Burundi',
  'Cabo Verde',
  'Cambodia',
  'Cameroon',
  'Canada',
  'Central African Republic',
  'Chad',
  'Chile',
  'China',
  'Colombia',
  'Comoros',
  'Costa Rica',
  "Côte d'Ivoire",
  'Croatia',
  'Cyprus',
  'Czech Republic',
  'Denmark',
  'Djibouti',
  'Dominica',
  'Dominican Republic',
  'DR Congo',
  'Ecuador',
  'Egypt',
  'El Salvador',
  'Equatorial Guinea',
  'Eritrea',
  'Estonia',
  'Eswatini',
  'Ethiopia',
  'Fiji',
  'Finland',
  'France',
  'Gabon',
  'Gambia',
  'Georgia',
  'Germany',
  'Ghana',
  'Greece',
  'Grenada',
  'Guatemala',
  'Guinea',
  'Guinea-Bissau',
  'Guyana',
  'Haiti',
  'Honduras',
  'Hungary',
  'Iceland',
  'India',
  'Indonesia',
  'Iran',
  'Iraq',
  'Ireland',
  'Israel',
  'Italy',
  'Jamaica',
  'Japan',
  'Jordan',
  'Kazakhstan',
  'Kenya',
  'Kiribati',
  'Korea, North',
  'Korea, South',
  'Kosovo',
  'Kuwait',
  'Kyrgyzstan',
  'Laos',
  'Latvia',
  'Lebanon',
  'Lesotho',
  'Liberia',
  'Libya',
  'Liechtenstein',
  'Lithuania',
  'Luxembourg',
  'Madagascar',
  'Malawi',
  'Malaysia',
  'Maldives',
  'Mali',
  'Malta',
  'Marshall Islands',
  'Mauritania',
  'Mauritius',
  'Mexico',
  'Micronesia',
  'Moldova',
  'Monaco',
  'Mongolia',
  'Montenegro',
  'Morocco',
  'Mozambique',
  'Myanmar',
  'Namibia',
  'Nauru',
  'Nepal',
  'Netherlands',
  'New Zealand',
  'Nicaragua',
  'Niger',
  'Nigeria',
  'North Macedonia',
  'Norway',
  'Oman',
  'Pakistan',
  'Palau',
  'Palestine',
  'Panama',
  'Papua New Guinea',
  'Paraguay',
  'Peru',
  'Philippines',
  'Poland',
  'Portugal',
  'Qatar',
  'Republic of the Congo',
  'Romania',
  'Russia',
  'Rwanda',
  'Saint Kitts and Nevis',
  'Saint Lucia',
  'Saint Vincent and the Grenadines',
  'Samoa',
  'San Marino',
  'Sao Tome and Principe',
  'Saudi Arabia',
  'Senegal',
  'Serbia',
  'Seychelles',
  'Sierra Leone',
  'Singapore',
  'Slovakia',
  'Slovenia',
  'Solomon Islands',
  'Somalia',
  'South Africa',
  'South Sudan',
  'Spain',
  'Sri Lanka',
  'Sudan',
  'Suriname',
  'Sweden',
  'Switzerland',
  'Syria',
  'Taiwan',
  'Tajikistan',
  'Tanzania',
  'Timor-Leste',
  'Togo',
  'Tonga',
  'Trinidad and Tobago',
  'Tunisia',
  'Turkey',
  'Turkmenistan',
  'Tuvalu',
  'Uganda',
  'Ukraine',
  'United Arab Emirates',
  'United Kingdom',
  'United States',
  'Uruguay',
  'Uzbekistan',
  'Vanuatu',
  'Vatican City',
  'Venezuela',
  'Vietnam',
  'Yemen',
  'Zambia',
  'Zimbabwe',
]

export const GALLERY = Array.from({ length: 53 }, (_, i) => i + 1)
  .filter((n) => !NON_PHOTOS.has(n))
  .map((n) => `/gallery/thumbs/adventur-next-${String(n).padStart(2, '0')}-960.webp`)

/** Photos in the homepage strip until an admin picks a different set. */
export const DEFAULT_PHOTO_BAND = [
  33, 7, 26, 44,
].map(
  (n) => `/gallery/thumbs/adventur-next-${String(n).padStart(2, '0')}-960.webp`,
)

export type AdventureKey = 'hike' | 'urban' | 'social'

/** The three homepage adventure tiles, in their shipped order. */
export const ADVENTURES: { key: AdventureKey; emoji: string; title: string; blurb: string }[] = [
  {
    key: 'hike',
    emoji: '🥾',
    title: 'Mountain hikes',
    blurb: 'Wadis, ridges and summit days across the Emirates.',
  },
  {
    key: 'urban',
    emoji: '🏙️',
    title: 'Urban hikes',
    blurb: 'City walks, corniche loops and sunset skylines.',
  },
  {
    key: 'social',
    emoji: '🎉',
    title: 'Social events',
    blurb: 'Meetups, barbecues and trail-side celebrations.',
  },
]

/** Photo on each adventure tile until an admin chooses different ones. */
export const DEFAULT_CATEGORY_TILES: { key: AdventureKey; photo: string }[] = [
  { key: 'hike', photo: '/gallery/thumbs/adventur-next-07-960.webp' },
  { key: 'urban', photo: '/gallery/thumbs/adventur-next-01-960.webp' },
  { key: 'social', photo: '/gallery/thumbs/adventur-next-26-960.webp' },
]
export const BAND_GUIDES: BandGuide[] = [
  {
    band: 'Beginner',
    emoji: '🌱',
    range: 'Levels 1–3',
    colour: '#3f7d58',
    summary: 'Short, gentle walks on clear ground.',
    feel: 'You should be able to chat the whole way and still have energy at the end.',
  },
  {
    band: 'Moderate',
    emoji: '🥾',
    range: 'Levels 4–7',
    colour: '#b07a2c',
    summary: 'Half to most of a day, with real climbing.',
    feel: 'You will be tired and satisfied. Steady fitness matters more than speed.',
  },
  {
    band: 'Advanced',
    emoji: '🏔️',
    range: 'Levels 8–10',
    colour: '#7c4a3a',
    summary: 'Full days on rough, exposed mountain ground.',
    feel: 'Long hours, scrambling, and fitness you have built on the levels below.',
  },
]

export type HikeBand = 'Beginner' | 'Moderate' | 'Advanced'

export interface HikingLevel {
  level: number
  band: HikeBand
  emoji: string
  name: string
  description: string
  who: string
  distance: string
  gain: string
  time: string
  terrain: string
}

export interface BandGuide {
  band: HikeBand
  emoji: string
  range: string
  colour: string
  summary: string
  feel: string
}
