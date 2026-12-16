import { describe, expect, it } from 'vitest'

import { isSocialTitle } from './db'

// Every name that ships in the seed's trail library. A route whose name
// matches here is a false positive and must be fixed in SOCIAL_EVENT_WORDS /
// SOCIAL_CONTEXT_WORDS.
const legitimateRoutes = [
  'Al Ghail Dam hike - Kalba - Sharjah',
  'Al Ghail Kalba (Level: Moderate)',
  'Al Hefaiyah Hike - Kalba - Sharjah (Level: Moderate)',
  'Al Mamzar Beach Walk - Dubai (Level: Easy)',
  'Al Rabi Tower Hike - Khorfakkan - Sharjah (Level: Moderate)',
  'As Simsimsaniyyah Hike - Hatta Road - RAK',
  'Dayna Hike - Shawkha - RAK',
  'Everest Base Camp Trek',
  'FREE City Hike / Urban Hike – Al Quasais - Dubai (Level – Easy)',
  'FREE City Hike / Urban Hike – Dubai Media City and Dubai Internet City (Level – Easy)',
  'Fossil Rock Hike - Meliha - Sharjah',
  'Free City Hike - Al Mankhool - Dubai',
  'Free City Hike / Urban Hike – Greens and Tecom - Dubai (Level – Easy)',
  'Free Hike - AN - Dubai (Level5: Moderate)',
  'Free Hike - AN - Dubai (Level: Moderate)',
  'Free Hike - AN - Dubai - (Level4: Moderate)',
  'Free Hike - AN - Dubai - Exploration (Level: Moderate)',
  'Free Hike - AN - Hatta - Dubai (Level: Moderate)',
  'Free Hike - AN - Hatta Sign Hike - Dubai (Level3: Easy Plus)',
  'Free Hike - AN - Jabal Al Byadh - Masfout - Ajman (Level3: Easy Plus)',
  'Free Hike - AN - Kholaiban - Ajman (Level3: Easy Plus)',
  'Free Hike - AN - Wadi Shi Najd Al Maksar Village Hike - Dubai (Level: Moderate)',
  'Free Hike - Al Faiyada - Wadi Al Helo - Kalba Sharjah - Exploration (Level: Moderate)',
  'Free Hike - Al Fay Suhayla - Hatta (Level : Beginner Plus)',
  'Free Hike - Al Ghail - Kalba - Sharjah (Level: Intermediate)',
  'Free Hike - Al Hayle - Fujairah (Level : Moderate)',
  'Free Hike - Fujairah Exploration (Level : Moderate)',
  'Free Hike - Hatta Sign - Hatta (Level: Moderate)',
  'Free Hike - Heart Beach - Khorfakkan - Sharjah (Level: Easy Plus)',
  'Free Hike - Jabal Al Bayd - Masfout - Ajman (Level: Moderate)',
  'Free Hike - Kholaiban Dam Hike- Masfout Hatta - Dubai (Level: Moderate)',
  'Free Hike - Saram - Fujairah (Level : Moderate)',
  'Free Hike - Suhayla - Hatta - Dubai (Level: Easy Plus)',
  'Free Hike - Wabayn Caves - Jebel Yibir- Fujairah (Level: Moderate)',
  'Free Hike - Wadi Abadilah - Fujairah (Level : Easy - Beginners)',
  'Free Hike - Wadi Al Bithnah - Fujairah (Level - Moderate)',
  'Free Hike - Wadi Al Jireef - Fujairah (Level: Moderate)',
  'Free Hike - Wadi Saham - Fujairah (Level: Moderate)',
  'Free Hike - Wadi Shees Nature Walk - Sharjah (Level: Easy)',
  'Free Hike - Wadi Tayyibah - Fujairah (Level : Easy to Moderate)',
  'Free Hike - Wadi Touban - Fujairah (Level: Moderate)',
  'Free Urban Hike - Downtown Burj Khalifa - Dubai (Level1: Easy)',
  'Free Urban Hike – Al Garhoud-Dubai Festival City- Umm Ramool, Dubai (Level – Easy)',
  'Free Urban Hike – Al Mamzar, Dubai (Level – Easy)',
  'Free Urban Hike – Al Ras - Gold Souk - Naif - Deira, Dubai (Level – Easy)',
  'Free Urban Hike – Al Rigga - Deira - Dubai (Level – Easy)',
  'Free Urban Hike – Al Safa - Jumeirah Kite Beach - Dubai (Level – Easy)',
  'Free Urban Hike – Al Seef - Bur Dubai - Dubai (Level – Easy)',
  'Free Urban Hike – Al Twar and Quasais-1 , Dubai (Level – Easy)',
  'Free Urban Hike – Downtown Burj Khalifa - Dubai (Level – Easy)',
  'Free Urban Hike – Dubai Marina - Blue Waters - Dubai (Level – Easy)',
  'Free Urban Hike – Healthcare City - Al Boom Village - Dubai (Level – Easy)',
  'Free Urban Hike – Jumeirah2 and City Walk, Dubai (Level – Easy)',
  'Free Urban Hike – Marasi Drive - Dubai (Level – Easy and Family Friendly)',
  'Free Urban Hike – Oud Metha - Bur Dubai - Dubai (Level – Easy)',
  'Free Urban Hike – Port Saeed-Garhoud - Deira - Dubai (Level – Easy)',
  'Free Urban Hike – Rigga - Deira - Dubai (Level – Easy and Family Friendly)',
  'Free Urban Hike – Umm AL SHEIF - Dubai (Level – Easy)',
  'Hatt Black Trail Hike - Hatta (Level: Moderate)',
  'Hatta - Dubai - Exploration (Level: Easy Plus)',
  'Hatta - Dubai - Exploration (Level: Moderate)',
  'Hatta Sign Hike - Hatta - Dubai',
  'Jabal Huq Summit Hike (629) - Wadi Kub (Level: Moderate)',
  'Jabal Raham Hike - Wadi Saham (Level: Moderate)',
  'Kite Beach Walk - Dubai (Level: Easy)',
  'Kite Beach Walk - Free - Dubai (Level: Easy)',
  'Madha Dam Hike - Madha - Exploration Hike (Level: Moderate)',
  'Musandam Trip - ADVENTUR NEXT',
  'Rambler 2027 - a Full Day Hiking Expedition',
  'Rambler Hatt - Hatta - Dubai (Level: Moderate)',
  'Rambler Route, Hatta',
  'Showkah Dam Loop',
  'Suhayla - Hatta - Dubai (Level: Moderate)',
  'Suhayla Lakes Hike - Hatta - Dubai (Easy)',
  'Suhub Hike (Level: Moderate)',
  'Suhub Hike - Khorfakkan - Sharjah (Level: Moderate)',
  'Suhub Night Hike - Khorfakkan - Sharjah (Level: Moderate)',
  'Urban Hike - DIFC - Dubai (Level : Easy)',
  'Urban Hike - Dubai (Level: Easy)',
  'Urban Hike - Garhoud and Dubai Creek - Dubai (Level: Easy)',
  'Urban Hike - Satwa and La Mer - Dubai (Level : Easy)',
  'Wadi Al Madeeq Hike - Kalba - Sharjah',
  'Wadi Borak Hike - Shawkha RAK',
  'Wadi Daftah Hike - RAK - (Level: Moderate)',
  'Wadi Diftah Hike (Level: Moderate)',
  'Wadi Huwaylath Hike - Free Hike - RAK (Level: Easy)',
  'Wadi Modayna Hike - (Level: Moderate)',
  'Wadi Shawkha Dam Hike - RAK',
  'Wadi Shawkha Hike RAK (Level: Moderate)',
  'Wadi Waeeb Al hina Hike (Level: Moderate)',
  'White Wadi Hike - RAK',
]

const socialEvents = [
  'PaintBall with AdventurNEXT',
  'Central Blood Donation Camp - By UFK (Unique Friends of Kerala)',
  'AN 5th Anniversary Celebration - Dinner Night',
]

// Route names that contain an event word but are still walks. These used to be
// hidden by the keyword list, and must never be again.
describe('route names that only look social', () => {
  const borderline = [
    'Beach Clean-up Hike - Kite Beach - Dubai (Level: Easy)',
    'Clean-up Walk - Al Mamzar Beach - Dubai',
    'Sunrise Yoga Hike - Al Mamzar - Dubai (Level: Easy)',
    'Iftar Hike at Wadi Shawkha - RAK (Level: Moderate)',
    'Suhoor Night Hike - Suhub - Khorfakkan - Sharjah',
    'BBQ Hike - Wadi Shees Nature Walk - Sharjah',
    'Dinner Hike after the Loop - Wadi Daftah',
    'Anniversary Celebration Hike - Hatta Sign - Dubai',
    'Community Gathering Hike - Wadi Al Helo',
    'Movie Night Hike - Fossil Rock - Meliha',
  ]

  it('keeps every route whose title also names an event', () => {
    expect(borderline.filter(isSocialTitle)).toEqual([])
  })

  it('still hides an event word that cannot be a hike, even beside a route word', () => {
    expect(isSocialTitle('Paintball Hike - Dubai')).toBe(true)
    expect(isSocialTitle('Bowling Trek - Dubai')).toBe(true)
  })
})

// "social", "movie", "cinema" and "yoga" alone are ordinary words that show up
// in real route names, so they are not keywords any more: only their event forms
// ("movie night", "yoga class") hide a title.
describe('ambiguous words on their own', () => {
  it('keeps routes that merely mention social, movie or yoga', () => {
    for (const name of ['Sunrise Yoga at Fossil Rock - Meliha', 'The Social Path - Al Quasais', 'Jebel Yibir Movie Rock']) {
      expect(isSocialTitle(name)).toBe(false)
    }
  })

  it('hides the event forms of the same words', () => {
    for (const name of ['Movie Night at Camp', 'Yoga Class - Al Mamzar', 'Social Evening']) {
      expect(isSocialTitle(name)).toBe(true)
    }
  })

  it('lets a route noun outrank an event phrase in the same title', () => {
    expect(isSocialTitle('Movie Night Walk - Kite Beach')).toBe(false)
    expect(isSocialTitle('Yoga Class Hike - Wadi Shawkha')).toBe(false)
  })
})

describe('title filter false positives', () => {
  it('keeps every shipped route name', () => {
    const hidden = legitimateRoutes.filter(isSocialTitle)
    expect(hidden).toEqual([])
  })

  it('still hides the known imported events', () => {
    for (const name of socialEvents) expect(isSocialTitle(name)).toBe(true)
  })
})
