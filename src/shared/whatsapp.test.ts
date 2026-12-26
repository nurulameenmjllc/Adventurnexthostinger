import { describe, expect, it } from 'vitest'

import {
  buildWhatsAppWelcomeMessage,
  isWhatsAppInviteUrl,
  normalizeWhatsAppInvite,
  suggestedWhatsAppGroupName,
} from './whatsapp'

const MEET_AT = Date.UTC(2026, 11, 26, 5) // 09:00 in Dubai

describe('normalizeWhatsAppInvite', () => {
  it('accepts a real group invite link and normalises a bare link', () => {
    expect(normalizeWhatsAppInvite('https://chat.whatsapp.com/AbC123')).toBe('https://chat.whatsapp.com/AbC123')
    expect(normalizeWhatsAppInvite('chat.whatsapp.com/AbC123')).toBe('https://chat.whatsapp.com/AbC123')
    expect(normalizeWhatsAppInvite('https://wa.me/971500000000')).toBe('https://wa.me/971500000000')
  })

  it('rejects anything that is not a WhatsApp invitation link', () => {
    expect(normalizeWhatsAppInvite('https://example.com/fake')).toBeNull()
    expect(normalizeWhatsAppInvite('javascript:alert(1)')).toBeNull()
    expect(normalizeWhatsAppInvite('https://whatsapp.com/')).toBeNull()
    expect(normalizeWhatsAppInvite('https://chat.whatsapp.com/')).toBeNull()
    expect(normalizeWhatsAppInvite('')).toBeNull()
    expect(normalizeWhatsAppInvite('   ')).toBeNull()
    expect(normalizeWhatsAppInvite(null)).toBeNull()
  })

  it('only treats valid invitation URLs as joinable', () => {
    expect(isWhatsAppInviteUrl('https://chat.whatsapp.com/AbC123')).toBe(true)
    expect(isWhatsAppInviteUrl('https://example.com/join')).toBe(false)
  })
})

describe('WhatsApp group setup text', () => {
  it('builds a suggested group name from the hike name and date', () => {
    expect(suggestedWhatsAppGroupName({ title: 'Wadi Shawka loop', meetAt: MEET_AT, timezone: 'Asia/Dubai' })).toBe(
      'Wadi Shawka loop — 26/12/2026',
    )
  })

  it('includes the hike name, date, meeting time, meeting point and trail details in the welcome message', () => {
    const message = buildWhatsAppWelcomeMessage({
      title: 'Wadi Shawka loop',
      meetAt: MEET_AT,
      timezone: 'Asia/Dubai',
      meetingPoint: 'Wadi Shawka car park',
      pace: 'steady',
      details: 'Bring 2 litres of water.',
      trail: { name: 'Wadi Shawka', difficulty: 'moderate', distanceKm: 8, elevationM: 320, durationMin: 180 },
    })
    expect(message).toContain('Wadi Shawka loop')
    expect(message).toContain('26/12/2026')
    expect(message).toContain('Meeting time: 09:00')
    expect(message).toContain('Meeting point: Wadi Shawka car park')
    expect(message).toContain('Trail: Wadi Shawka')
    expect(message).toContain('Difficulty: Moderate')
    expect(message).toContain('Distance: 8 km')
    expect(message).toContain('Ascent: 320 m')
    expect(message).toContain('Time on trail: 3h')
    expect(message).toContain('Pace: Steady')
    expect(message).toContain('Bring 2 litres of water.')
  })

  it('does not invent an invitation link in the prepared text', () => {
    const message = buildWhatsAppWelcomeMessage({ title: 'Test hike', meetAt: MEET_AT, timezone: 'UTC' })
    expect(message).not.toContain('http')
    expect(message).not.toContain('chat.whatsapp.com')
  })
})
