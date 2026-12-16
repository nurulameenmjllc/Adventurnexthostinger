import { describe, expect, it } from 'vitest'

import {
  isFeatureHidden,
  parseHiddenFeatures,
  normalizeHiddenFeatures,
} from './site-content'

describe('hidden features', () => {
  it('parses an empty/default value', () => {
    expect(parseHiddenFeatures({ hiddenFeatures: '{}' })).toEqual({})
    expect(parseHiddenFeatures(null)).toEqual({})
    expect(parseHiddenFeatures({})).toEqual({})
  })

  it('treats a missing until as hidden indefinitely', () => {
    const content = { hiddenFeatures: JSON.stringify({ beta: { reason: 'Under dev', until: null } }) }
    expect(isFeatureHidden('beta', content)).toBe(true)
  })

  it('hides a feature until its date passes', () => {
    const future = new Date(Date.now() + 60_000).toISOString()
    const content = { hiddenFeatures: JSON.stringify({ beta: { reason: '', until: future } }) }
    expect(isFeatureHidden('beta', content)).toBe(true)
  })

  it('auto-reactivates once the date has passed', () => {
    const past = new Date(Date.now() - 60_000).toISOString()
    const content = { hiddenFeatures: JSON.stringify({ beta: { reason: '', until: past } }) }
    expect(isFeatureHidden('beta', content)).toBe(false)
  })

  it('ignores an unknown feature key', () => {
    expect(isFeatureHidden('nope', { hiddenFeatures: '{}' })).toBe(false)
  })

  it('tolerates a corrupt value', () => {
    expect(parseHiddenFeatures({ hiddenFeatures: '{not json' })).toEqual({})
    expect(isFeatureHidden('beta', { hiddenFeatures: '{not json' })).toBe(false)
  })

  it('normalizes keys and clamps bad until values', () => {
    const out = normalizeHiddenFeatures({ beta: { reason: 'x', until: 'not-a-date' } })
    const parsed = JSON.parse(out)
    expect(parsed.beta).toEqual({ reason: 'x', until: null })
  })
})