import { describe, expect, it } from 'vitest'

import { isWikilocUrl, wikilocEmbedUrl, wikilocTrailId } from './wikiloc'

describe('wikiloc trail links', () => {
  it('reads the trail id from a trail page URL', () => {
    expect(wikilocTrailId('https://www.wikiloc.com/hiking-trails/hatta-sign-hike-80001097734829')).toBe('80001097734829')
    expect(wikilocTrailId('https://www.wikiloc.com/hiking-trails/hatta-sign-hike-80001097734829/')).toBe('80001097734829')
    expect(wikilocTrailId('https://www.wikiloc.com/hiking-trails/hatta-sign-hike-80001097734829?ref=share')).toBe('80001097734829')
  })

  it('reads the trail id from download pages and loc.wiki short links', () => {
    expect(wikilocTrailId('https://www.wikiloc.com/wikiloc/download.do?id=230433173')).toBe('230433173')
    expect(wikilocTrailId('https://loc.wiki/t/230433173')).toBe('230433173')
  })

  it('gives up on links with no trail id', () => {
    expect(wikilocTrailId('')).toBeNull()
    expect(wikilocTrailId('https://www.wikiloc.com/')).toBeNull()
  })

  it('builds the official embed map URL with the elevation profile on', () => {
    expect(wikilocEmbedUrl('https://www.wikiloc.com/hiking-trails/hatta-sign-hike-80001097734829')).toBe(
      'https://www.wikiloc.com/wikiloc/embedv2.do?id=80001097734829&elevation=on&images=off&maptype=1',
    )
    expect(wikilocEmbedUrl('https://example.com/no-id-here')).toBeNull()
  })

  it('only accepts wikiloc.com and loc.wiki links', () => {
    expect(isWikilocUrl('https://www.wikiloc.com/hiking-trails/x-12345678')).toBe(true)
    expect(isWikilocUrl('http://es.wikiloc.com/rutas/x-12345678')).toBe(true)
    expect(isWikilocUrl('https://loc.wiki/t/230433173')).toBe(true)
    expect(isWikilocUrl('https://alltrails.com/trail/x-12345678')).toBe(false)
    expect(isWikilocUrl('https://wikiloc.com.evil.test/x-12345678')).toBe(false)
    expect(isWikilocUrl('javascript:alert(1)')).toBe(false)
    expect(isWikilocUrl('not a url')).toBe(false)
  })
})
