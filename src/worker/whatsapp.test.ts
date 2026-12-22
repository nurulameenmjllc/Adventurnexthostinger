import { describe, expect, it } from 'vitest'

import { changeAlertText, describeChange } from './whatsapp'

describe('describeChange', () => {
  it('names the common changes instead of the raw path', () => {
    expect(describeChange('POST', '/api/trips')).toBe('New hike added')
    expect(describeChange('PATCH', '/api/trips/trip-1')).toBe('Hike updated')
    expect(describeChange('DELETE', '/api/trips/trip-1')).toBe('Hike deleted')
    expect(describeChange('PATCH', '/api/hikers/sub-1')).toBe('Hiker profile updated')
    expect(describeChange('DELETE', '/api/gallery/photo-1')).toBe('Gallery photo removed')
    expect(describeChange('PUT', '/api/site-settings')).toBe('Site content updated')
  })

  it('names a trip sub-resource by what it is', () => {
    expect(describeChange('POST', '/api/trips/trip-1/rsvp')).toBe('Hike sign-up added')
    expect(describeChange('DELETE', '/api/trips/trip-1/rsvp')).toBe('Hike sign-up removed')
    expect(describeChange('POST', '/api/trips/trip-1/photos')).toBe('Hike photo added')
  })

  it('describes master-admin tools in plain words', () => {
    expect(describeChange('POST', '/api/admin/backups')).toBe('Database backup created')
    expect(describeChange('POST', '/api/admin/duplicate-trips/drop/merge-into/keep')).toBe('Duplicate hikes merged')
  })

  it('still gives a readable fallback for a new route', () => {
    expect(describeChange('POST', '/api/widgets')).toBe('New widget added')
    expect(describeChange('PATCH', '/api/widgets/w-1')).toBe('Widget updated')
  })
})

describe('changeAlertText', () => {
  it('carries what changed, who changed it and when', () => {
    const text = changeAlertText({
      actor: 'master@example.com',
      description: 'New hike added: Sunrise Ridge',
      at: Date.UTC(2026, 10, 27, 21, 43),
    })
    expect(text).toContain('New hike added: Sunrise Ridge')
    expect(text).toContain('by master@example.com')
    expect(text).toContain('28/11/2026 01:43 (UAE)')
    expect(text).not.toContain('/api/')
  })
})
