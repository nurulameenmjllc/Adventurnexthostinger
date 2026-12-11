import { describe, expect, it } from 'vitest'

import { isWikilocUrl, wikilocEmbedUrl, wikilocTrailId } from '../shared/wikiloc'
import { AE_WIKILOC_TRACKS } from './seed'

describe('imported trail Wikiloc links', () => {
  const entries = Object.entries(AE_WIKILOC_TRACKS)

  it('covers the well-known imported UAE hikes', () => {
    expect(entries.length).toBeGreaterThanOrEqual(10)
    expect(AE_WIKILOC_TRACKS['Hatta Sign Hike - Hatta - Dubai']).toContain('hatta-sign-hike-hatta-dubai-158695681')
  })

  it('only stores wikiloc.com trail pages', () => {
    for (const [name, url] of entries) {
      expect(isWikilocUrl(url), name).toBe(true)
      expect(url.startsWith('https://www.wikiloc.com/hiking-trails/'), name).toBe(true)
    }
  })

  it('every link resolves to a numeric trail id and an embed map', () => {
    for (const [name, url] of entries) {
      const id = wikilocTrailId(url)
      expect(id, name).toMatch(/^\d{5,}$/)
      expect(wikilocEmbedUrl(url), name).toBe(`https://www.wikiloc.com/wikiloc/embedv2.do?id=${id}&elevation=on&images=off&maptype=1`)
    }
  })

  it('never points two trail titles at the same recording', () => {
    expect(new Set(entries.map(([, url]) => wikilocTrailId(url))).size).toBe(entries.length)
  })
})
