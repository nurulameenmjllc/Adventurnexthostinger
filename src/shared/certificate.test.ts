import { describe, expect, it } from 'vitest'

import {
  buildCertificatePdf,
  canIssueCertificate,
  certificateContent,
  certificateReference,
} from './certificate'
import { hallReference, type HallAward } from './hall-of-fame'

function award(overrides: Partial<HallAward> = {}): HallAward {
  return {
    id: 'award-1',
    memberSub: 'local_abcdef0123456789',
    memberName: 'Nurul Ameen',
    membershipNumber: 'AN-100',
    picture: null,
    hue: 140,
    category: 'hikes',
    awardKey: 'hikes-100',
    title: 'Century Hiker',
    achievedAt: Date.UTC(2026, 11, 29, 8, 0),
    verifiedAt: Date.UTC(2026, 11, 29, 8, 5),
    status: 'published',
    story: null,
    reference: 'AN-HOF-HIKES-2026-LOCALABCDEF0123456789HIKES100',
    note: null,
    hikeCount: 100,
    isJunior: false,
    ...overrides,
  }
}

describe('Hall of Fame certificate content', () => {
  it('uses a clean stored reference for new awards', () => {
    const reference = hallReference('hikes', 2026, 'local_abcdef0123456789-hikes-100')
    expect(reference).toMatch(/^AN-HOF-HIKES-2026-[0-9A-F]{8}$/)
    expect(reference).not.toContain('LOCALABCDEF')
  })

  it('hides an internal member id from older stored references', () => {
    const old = award()
    const reference = certificateReference(old)
    expect(reference).toMatch(/^AN-HOF-HIKES-2026-[0-9A-F]{8}$/)
    expect(reference).not.toContain('LOCALABCDEF')
    expect(certificateReference(old)).toBe(reference)
  })

  it('writes natural wording for each milestone and long names', () => {
    const hike = certificateContent(award({ memberName: 'Muhammad Abdulrahman Al Mansoori Al Hashemi' }))
    expect(hike).toMatchObject({
      memberName: 'Muhammad Abdulrahman Al Mansoori Al Hashemi',
      achievementTitle: 'Century Hiker',
      awardedOn: '29/12/2026',
    })
    expect(hike.description).toContain('100 verified ADVENTUR NEXT hikes')
    expect(hike.description).not.toMatch(/hikes-100|local_|award-1|AN-HOF/)

    const leader = certificateContent(
      award({ category: 'leaders', awardKey: 'leaders-1', title: 'Trail Leader', hikeCount: 1 }),
    )
    expect(leader.description).toContain('leading a completed ADVENTUR NEXT hike')

    const explorer = certificateContent(
      award({ category: 'explorers', awardKey: 'explorers-25', title: 'Mountain Explorer', hikeCount: 54 }),
    )
    expect(explorer.description).toContain('25 different trails')

    const volunteer = certificateContent(
      award({ category: 'volunteers', awardKey: 'manual-volunteers-2026-outstanding-volunteer', title: 'Outstanding Volunteer', hikeCount: null }),
    )
    expect(volunteer.description).toContain('volunteer service')
  })

  it('does not issue a certificate for a revoked award', () => {
    expect(canIssueCertificate(award({ status: 'published' }))).toBe(true)
    expect(canIssueCertificate(award({ status: 'hidden' }))).toBe(true)
    expect(canIssueCertificate(award({ status: 'revoked' }))).toBe(false)
  })

  it('builds a complete single-page A4 landscape PDF', () => {
    const image = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9])
    const pdf = buildCertificatePdf(image, 2339, 1654)
    const text = new TextDecoder().decode(pdf)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/MediaBox [0 0 841.89 595.28]')
    expect(text).toContain('/Width 2339 /Height 1654')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text).toContain('/Count 1')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
  })
})
