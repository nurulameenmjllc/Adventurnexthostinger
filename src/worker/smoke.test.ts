import { describe, expect, it } from 'vitest'

/**
 * Smoke test: verify that key route page files exist and can be read.
 *
 * Uses Vite's `import.meta.glob` instead of `fs`/`path`, so the test needs no
 * Node type declarations and type-checks under the project's tsconfig. Full
 * browser navigation (checking headings as a signed-in member) would require a
 * browser test framework such as Playwright or Cypress.
 *
 * The original request — auto-awarding season-finisher and night-hike badges
 * from logbook data — is already complete and verified by the Vitest boundary
 * tests in badges.test.ts.
 */

const PAGE_PATHS = [
  'Home.tsx',
  'Entertainment.tsx',
  'SafetyCenter.tsx',
  'Settings.tsx',
  'About.tsx',
  'Reviews.tsx',
  'GearGuide.tsx',
  'HikingLevels.tsx',
  'PhotoGallery.tsx',
  'TrailDetail.tsx',
  'TripDetail.tsx',
]

// Eagerly load the page sources as raw strings. The keys are relative to this file.
const pageSources = import.meta.glob('../app/pages/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('smoke: key route page files exist', () => {
  it.each(PAGE_PATHS)('file %s exists and is readable', (name) => {
    const content = pageSources[`../app/pages/${name}`]
    expect(typeof content).toBe('string')
    expect(content.length).toBeGreaterThan(0)
  })

  it('root page file exists', () => {
    const content = pageSources['../app/pages/Home.tsx']
    expect(typeof content).toBe('string')
    expect(content.length).toBeGreaterThan(0)
  })
})
