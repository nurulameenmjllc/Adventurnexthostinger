import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ROUTE_TITLE_WORDS, SOCIAL_CONTEXT_WORDS, SOCIAL_EVENT_WORDS, isSocialTitle, isSocialTitleSql } from './db'

/**
 * The title filter exists twice: `isSocialTitle` decides for a title the code
 * already holds, and `isSocialTitleSql` decides inside the library query. They
 * share their word lists but not their matching code, so a change can agree in
 * one and drift in the other. The seed library only proves the TypeScript side;
 * this runs the same titles through both and names any that disagree.
 */

/** Real routes from the library, including the ones that also name an event. */
const ROUTE_TITLES = [
  'Al Ghail Dam hike - Kalba - Sharjah',
  'Everest Base Camp Trek',
  'Fossil Rock Hike - Meliha - Sharjah',
  'Free Hike - Wadi Shees Nature Walk - Sharjah (Level: Easy)',
  'Free Urban Hike – Al Seef - Bur Dubai - Dubai (Level – Easy)',
  'Jebel Yibir Movie Rock',
  'Sunrise Yoga at Fossil Rock - Meliha',
  'The Social Path - Al Quasais',
  'Wadi Al Helo - Exploration (Level: Moderate)',
  'Wadi Shawkha Hike RAK (Level: Moderate)',
  // An event phrase plus a route word: kept, as the boundary the lists are tuned to.
  'Anniversary Celebration Hike - Hatta Sign - Dubai',
  'BBQ Hike - Wadi Shees Nature Walk - Sharjah',
  'Beach Clean-up Hike - Kite Beach - Dubai (Level: Easy)',
  'Clean-up Walk - Al Mamzar Beach - Dubai',
  'Dinner Hike after the Loop - Wadi Daftah',
  'Iftar Hike at Wadi Shawkha - RAK (Level: Moderate)',
  'Movie Night Hike - Fossil Rock - Meliha',
  'Suhoor Night Hike - Suhub - Khorfakkan - Sharjah',
  'Sunrise Yoga Hike - Al Mamzar - Dubai (Level: Easy)',
]

/** Events: strong words, context words with nothing route-like, and the imported ones. */
const EVENT_TITLES = [
  'AN 5th Anniversary Celebration - Dinner Night',
  'Beach Clean-up',
  'Board Game Night',
  'Bowling Trek - Dubai',
  'Central Blood Donation Camp - By UFK (Unique Friends of Kerala)',
  'Cinema Night',
  'Fundraiser Dinner',
  'Karaoke Evening',
  'Meet & Greet at the club',
  'Meet and Greet - Dubai',
  'Movie Night at Camp',
  'Networking Brunch',
  'PAINT BALL WITH ADVENTUR NEXT',
  'PaintBall with AdventurNEXT',
  'Paintball Hike - Dubai',
  'Quiz Night',
  'Social Evening',
  'Suhoor Gathering',
  'Weekend Picnic',
  'Yoga Class - Al Mamzar',
]

/**
 * Every word in every list, in a title of its own. A newly added word is then
 * compared through both routines without anyone remembering to add a title.
 */
const WORD_TITLES = [
  ...SOCIAL_EVENT_WORDS.map((word) => `Sunday ${word.toUpperCase()}`),
  ...SOCIAL_EVENT_WORDS.map((word) => `Annual ${word} at Wadi Shawkha`),
  ...SOCIAL_CONTEXT_WORDS.map((word) => `Club ${word}`),
  ...SOCIAL_CONTEXT_WORDS.map((word) => `${word} at Wadi Shawkha`),
  ...SOCIAL_CONTEXT_WORDS.map((word) => `Free Hike then ${word}`),
  ...ROUTE_TITLE_WORDS.map((word) => `Club dinner and a ${word}`),
]

/**
 * Inputs that separate two string routines that look alike: case, whitespace,
 * punctuation, characters `LIKE` treats specially, non-ASCII letters, and the
 * empty and missing title.
 */
const AWKWARD_TITLES: (string | null | undefined)[] = [
  '',
  ' ',
  '   ',
  'DINNER',
  'dinner',
  'Dinner.',
  'Dinner!',
  'DiNnEr NiGhT',
  "Kids' Party",
  '100% Dinner',
  'under_score dinner',
  'Dinner\tNight',
  '\nDinner Night\n',
  'Dinner, drinks',
  'Dınner',
  'CAFÉ DINNER',
  'DINNER ™',
  null,
  undefined,
]

const CORPUS: (string | null | undefined)[] = [...ROUTE_TITLES, ...EVENT_TITLES, ...WORD_TITLES, ...AWKWARD_TITLES]

/** Both SQL forms of the filter, once per title, with nulls read the way a WHERE clause reads them. */
function sqlVerdicts(titles: (string | null | undefined)[]) {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE titled (id INTEGER PRIMARY KEY, name TEXT, title TEXT)`)
  const insert = db.prepare(`INSERT INTO titled (id, name, title) VALUES (?, ?, ?)`)
  // `all` on an insert is how the other SQLite tests bind a statement here.
  titles.forEach((title, index) => insert.all(index, title ?? null, title ?? null))

  // The library passes `name`; a trip passes `title`, so both are compared.
  const statement = db.prepare(
    `SELECT ${isSocialTitleSql('t')} AS by_name, ${isSocialTitleSql('t', 'title')} AS by_title FROM titled t WHERE t.id = ?`,
  )
  return titles.map((_, index) => {
    const row = statement.get(index) as { by_name: number | null; by_title: number | null }
    return { byName: Boolean(row.by_name), byTitle: Boolean(row.by_title) }
  })
}

describe('title filter parity', () => {
  it('classifies every title the same way in TypeScript and in SQL', () => {
    const verdicts = sqlVerdicts(CORPUS)
    const disagreements = CORPUS.flatMap((title, index) => {
      const typescript = isSocialTitle(title)
      const sql = verdicts[index]!
      if (typescript === sql.byName && typescript === sql.byTitle) return []
      return [{ title, typescript, sqlName: sql.byName, sqlTitle: sql.byTitle }]
    })
    expect(disagreements).toEqual([])
  })

  it('covers both answers, so agreement is not agreement on "everything is a route"', () => {
    const verdicts = CORPUS.map(isSocialTitle)
    expect(verdicts).toContain(true)
    expect(verdicts).toContain(false)
  })
})
