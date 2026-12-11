import { describe, expect, it } from 'vitest'

import { SIDEBAR_MAX_AGE_MS, curateSidebarNews, seriesKey } from './sidebar-news'

const NOW = Date.UTC(2026, 10, 26, 12, 0, 0)
const DAY = 24 * 60 * 60 * 1000

const story = (id: string, category: string, daysAgo: number, title = `Story ${id}`) => ({
  id,
  title,
  category,
  publishedAt: NOW - daysAgo * DAY,
})

describe('seriesKey', () => {
  it('groups a repeated daily feature by the label before its colon', () => {
    expect(seriesKey('UAE weather tomorrow: Rains expected in some areas')).toBe('uae weather tomorrow')
    expect(seriesKey('UAE WEATHER TOMORROW: Temperatures to dip to 18ºC')).toBe('uae weather tomorrow')
  })

  it('leaves one-word kickers and long headlines ungrouped', () => {
    expect(seriesKey('Watch: Hikers rescued near Jebel Jais')).toBeNull()
    expect(seriesKey('Hatta dam trail reopens after summer repairs with new signage and parking')).toBeNull()
  })
})

describe('curateSidebarNews', () => {
  it('keeps headlines inside the recency window and drops the rest', () => {
    const items = [
      story('fresh', 'hiking', 1),
      story('week', 'weather', 6),
      story('edge', 'trekking', SIDEBAR_MAX_AGE_MS / DAY),
      story('stale', 'safety', SIDEBAR_MAX_AGE_MS / DAY + 1),
    ]

    expect(curateSidebarNews(items, NOW).map((item) => item.id)).toEqual(['fresh', 'week', 'edge'])
  })

  it('gives hiking a slot before weather gets a second one', () => {
    const items = [
      story('w1', 'weather', 0.1),
      story('w2', 'weather', 0.2),
      story('w3', 'weather', 0.3),
      story('h1', 'hiking', 2),
      story('h2', 'hiking', 3),
    ]

    // Newest weather leads, then the newest hiking story, then each again: the
    // third weather bulletin never gets near the card.
    expect(curateSidebarNews(items, NOW).map((item) => item.category)).toEqual([
      'weather',
      'hiking',
      'weather',
      'hiking',
    ])
  })

  it('never shows two headlines from the same daily series', () => {
    const items = [
      story('forecast-1', 'weather', 0.2, 'UAE weather tomorrow: Rains expected in some areas'),
      story('forecast-2', 'weather', 0.5, 'UAE weather tomorrow: Temperatures to dip to 23ºC'),
      story('trail', 'hiking', 1, 'New trail markers on the Wadi Shawka loop'),
      story('fog', 'weather', 2, 'Fog warning issued for inland roads'),
    ]

    const titles = curateSidebarNews(items, NOW).map((item) => item.id)

    expect(titles).toContain('forecast-1')
    expect(titles).not.toContain('forecast-2')
    expect(titles).toEqual(['forecast-1', 'trail', 'fog'])
  })

  it('leaves the card short rather than padding it with one category', () => {
    const items = Array.from({ length: 5 }, (_, index) => story(`w${index}`, 'weather', index, `Weather note ${index}`))

    expect(curateSidebarNews(items, NOW).map((item) => item.id)).toEqual(['w0', 'w1'])
  })

  it('orders by publication even when the feed delivered them out of order', () => {
    const items = [story('old', 'hiking', 9), story('new', 'hiking', 1), story('mid', 'trekking', 4)]

    expect(curateSidebarNews(items, NOW).map((item) => item.id)).toEqual(['new', 'mid', 'old'])
  })

  it('does not exceed four slots when several categories compete', () => {
    const items = [
      story('h1', 'hiking', 1),
      story('h2', 'hiking', 1.1),
      story('w1', 'weather', 1.2),
      story('w2', 'weather', 1.3),
      story('t1', 'trekking', 1.4),
      story('t2', 'trekking', 1.5),
    ]

    expect(curateSidebarNews(items, NOW)).toHaveLength(4)
  })

  it('returns nothing when every headline is stale', () => {
    expect(curateSidebarNews([story('old', 'hiking', 45)], NOW)).toEqual([])
  })
})
