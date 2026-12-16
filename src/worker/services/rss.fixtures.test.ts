/**
 * Real-feed history for the RSS parser.
 *
 * The XML beside this file is exactly what the four production feeds served on
 * 2026-11-26, saved unchanged. `expected-articles.json` is parseFeed's output for
 * those payloads recorded with the regex parser immediately before the
 * fast-xml-parser migration, so these tests pin the stored shape and prove the
 * migration changed nothing for traffic the site actually receives.
 *
 * Four more payloads cover what the production URLs do not:
 * - whatson-active-atom.xml is the same What's On channel served as Atom, so the
 *   `<entry>` reader and `<link href>` URLs are exercised against real output.
 * - rdf-dc-date.xml is an RSS 1.0 document, where the channel and items are
 *   siblings under <rdf:RDF> and the only date element is dc:date.
 * - malformed-truncated.xml is the first 5,200 bytes of bing-hiking.xml, cut
 *   mid-item the way a dropped connection delivers a feed.
 * - malformed-cdata.xml is whatson-active.xml cut inside its first CDATA section,
 *   which the XML parser cannot recover from.
 */
import { describe, expect, it } from 'vitest'

import beargryllsBlog from './fixtures/beargrylls-blog.xml?raw'
import bingHiking from './fixtures/bing-hiking.xml?raw'
import bingWeather from './fixtures/bing-weather.xml?raw'
import golden from './fixtures/expected-articles.json'
import malformedCdata from './fixtures/malformed-cdata.xml?raw'
import malformedTruncated from './fixtures/malformed-truncated.xml?raw'
import rdfDcDate from './fixtures/rdf-dc-date.xml?raw'
import whatsonActive from './fixtures/whatson-active.xml?raw'
import whatsonAtom from './fixtures/whatson-active-atom.xml?raw'
import { parseFeed } from './rss.service'

type GoldenArticle = {
  title: string
  description: string | null
  url: string
  guid: string | null
  publishedAt: number
  thumbnailUrl: string | null
  sourceName: string | null
}

type GoldenFeed = {
  feed: string
  url: string
  sourceName: string | null
  articles: GoldenArticle[]
}

const PAYLOADS: Record<string, string> = {
  'beargrylls-blog': beargryllsBlog,
  'bing-hiking': bingHiking,
  'bing-weather': bingWeather,
  'whatson-active': whatsonActive,
}

const parse = (feed: GoldenFeed) => {
  const xml = PAYLOADS[feed.feed]
  if (!xml) throw new Error(`no captured payload for ${feed.feed}`)
  return parseFeed(xml)
}

const feedByName = (name: string): GoldenFeed => {
  const feed = golden.feeds.find((entry) => entry.feed === name)
  if (!feed) throw new Error(`no captured feed named ${name}`)
  return feed
}

describe('captured feeds', () => {
  // One test per feed so a break names the source it came from.
  for (const feed of golden.feeds) {
    it(`parses ${feed.feed} exactly as the previous parser did`, () => {
      expect(parse(feed)).toMatchObject({ sourceName: feed.sourceName, articles: feed.articles, skippedForDate: 0 })
    })
  }

  it('unwraps Bing redirects, upgrades its thumbnails and cleans the source labels', () => {
    const { articles } = parse(feedByName('bing-hiking'))

    expect(articles).toHaveLength(10)
    for (const article of articles) {
      expect(new URL(article.url).hostname).not.toMatch(/bing\.com$/)
      expect(article.sourceName ?? '').not.toMatch(/ on MSN$/i)
      // Bing serves the thumbnails over HTTP, which an HTTPS page cannot load.
      if (article.thumbnailUrl) expect(article.thumbnailUrl).toMatch(/^https:\/\/www\.bing\.com\/th\?id=/)
    }
    // Half the items carry a News:Image; the rest fall back to the page lookup.
    expect(articles.filter((article) => article.thumbnailUrl)).toHaveLength(5)
    // The publisher arrives twice under the bucket label and once under its own.
    expect(new Set(articles.map((article) => article.sourceName))).toContain('MSN')
    expect(new Set(articles.map((article) => article.sourceName))).toContain('Khaleej Times')
  })

  it('decodes numeric entities in Bing titles instead of storing them raw', () => {
    const { articles } = parse(feedByName('bing-weather'))
    expect(articles[0].title).toBe(
      'UAE weather tomorrow: Rains expected in some areas; Dubai temperatures to dip to 23ºC',
    )
  })

  it('reads WordPress posts: guids from the feed and markup-free descriptions', () => {
    const whatson = parse(feedByName('whatson-active'))
    expect(whatson.articles).toHaveLength(12)
    expect(whatson.articles[0].guid).toBe('https://whatson.ae/?p=403668')
    expect(whatson.articles[0].description).toMatch(/^The early bird gets the train\. Here’s what you need to know/)
    // Whatson exposes no image in the feed; the page fallback supplies one later.
    expect(whatson.articles.every((article) => article.thumbnailUrl === null)).toBe(true)

    const blog = parse(feedByName('beargrylls-blog'))
    expect(blog.articles).toHaveLength(10)
    for (const article of blog.articles) {
      expect(article.thumbnailUrl).toMatch(/^https:\/\/www\.beargryllscamp\.ae\/hubfs\//)
    }
    expect(blog.articles[0].thumbnailUrl).toMatch(/BGEC%20Survival\.jpg$/)
  })

  it('leaves no markup or undecoded entities in any stored text', () => {
    for (const feed of golden.feeds) {
      for (const article of parse(feed).articles) {
        expect(article.title).not.toMatch(/&#|<[a-z/]/i)
        expect(article.description ?? '').not.toMatch(/&#|<[a-z/]/i)
        expect(article.sourceName ?? '').not.toMatch(/&#|<[a-z/]/i)
      }
    }
  })

  it('keeps every captured date as published, never the fetch time', () => {
    const capturedAt = Date.parse('2026-11-26T12:00:00Z') / 1000
    for (const feed of golden.feeds) {
      expect(parse(feed).articles.length).toBeGreaterThan(0)
      for (const article of parse(feed).articles) {
        expect(article.publishedAt).toBeGreaterThan(1_400_000_000)
        expect(article.publishedAt).toBeLessThanOrEqual(capturedAt)
      }
    }
  })

  it('reads the same channel served as Atom from its entries and link attributes', () => {
    const rss = parse(feedByName('whatson-active'))
    const atom = parseFeed(whatsonAtom)

    expect(atom.sourceName).toBe(rss.sourceName)
    expect(atom.articles).toHaveLength(rss.articles.length)
    // Same posts in the same order: Atom's <link href>, <id>, <published> and
    // <summary> have to land in the same fields as the RSS elements.
    expect(atom.articles.map((article) => article.url)).toEqual(rss.articles.map((article) => article.url))
    expect(atom.articles.map((article) => article.title)).toEqual(rss.articles.map((article) => article.title))
    expect(atom.articles.map((article) => article.guid)).toEqual(rss.articles.map((article) => article.guid))
    expect(atom.articles.map((article) => article.publishedAt)).toEqual(
      rss.articles.map((article) => article.publishedAt),
    )
    expect(atom.articles[0].url).toBe('https://whatson.ae/2026/11/dubai-metro-timings-and-stations-dubai-run-2026/')
  })

  it('reads an RSS 1.0 (RDF) feed whose only date element is dc:date', () => {
    const parsed = parseFeed(rdfDcDate)

    expect(parsed.feedFound).toBe(true)
    // The title lives on <channel>, a sibling of the items rather than their
    // parent, so reading it from the RDF root would name the feed after its
    // first item.
    expect(parsed.sourceName).toBe('RAK Heritage Trails')
    expect(parsed.itemCount).toBe(2)
    expect(parsed.skippedForDate).toBe(0)
    expect(parsed.articles).toEqual([
      {
        title: 'New waymarked route opens in Wadi Showka',
        description:
          "Ras Al Khaimah's trails team has painted 6km of new markers, linking the picnic area to the upper pools.",
        url: 'https://www.rakheritage.ae/news/wadi-showka-waymarked-route',
        // RDF items carry no <guid>; the link is the identity.
        guid: 'https://www.rakheritage.ae/news/wadi-showka-waymarked-route',
        publishedAt: Date.parse('2026-11-24T09:15:00Z') / 1000,
        thumbnailUrl: null,
        sourceName: null,
      },
      {
        title: 'Guided ridge walk returns to Jebel Jais this weekend',
        description: 'Two rangers lead the upper ridge at first light; places are limited to twenty walkers.',
        url: 'https://www.rakheritage.ae/news/jebel-jais-ridge-walk',
        guid: 'https://www.rakheritage.ae/news/jebel-jais-ridge-walk',
        // A UAE publisher writes local time with an offset; the stored value is
        // still the instant it happened (14:40Z).
        publishedAt: Date.parse('2026-11-23T14:40:00Z') / 1000,
        thumbnailUrl: null,
        sourceName: null,
      },
    ])
  })

  it('keeps the complete items of a response that ended mid-item', () => {
    const truncated = parseFeed(malformedTruncated)

    expect(truncated.sourceName).toContain('UAE hiking trail')
    // Four items arrived whole; the fifth was cut off and is not stored.
    expect(truncated.articles).toHaveLength(4)
    for (const article of truncated.articles) {
      expect(article.title).toBeTruthy()
      expect(article.publishedAt).toBeGreaterThan(1_400_000_000)
      expect(article.url).toMatch(/^https?:\/\//)
    }
  })

  it('returns no articles instead of throwing when the XML cannot be read', () => {
    expect(() => parseFeed(malformedCdata)).not.toThrow()
    expect(parseFeed(malformedCdata)).toEqual({
      sourceName: null,
      articles: [],
      skippedForDate: 0,
      itemCount: 0,
      feedFound: false,
    })
  })

  it('yields no usable articles for a payload that is not a feed', () => {
    expect(parseFeed('<!doctype html><html><body><h1>Service unavailable</h1></body></html>')).toEqual({
      sourceName: null,
      articles: [],
      skippedForDate: 0,
      itemCount: 0,
      feedFound: false,
    })
  })
})
