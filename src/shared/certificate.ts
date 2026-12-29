import { formatDmyDate } from './date'
import { HALL_CATEGORY_LABELS, hallReference, type HallAward, type HallCategoryKey } from './hall-of-fame'

export const CERTIFICATE_TAGLINE = 'LIVE • LOVE • HIKE'
export const CERTIFICATE_SIGNOFF = 'Verified by ADVENTUR NEXT'

export interface CertificateContent {
  memberName: string
  achievementTitle: string
  description: string
  awardedOn: string
  reference: string
  fileName: string
}

/** A revoked award is not an earned achievement and cannot be certified. */
export function canIssueCertificate(award: Pick<HallAward, 'status'>): boolean {
  return award.status !== 'revoked'
}

function compact(value: string): string {
  return value.replace(/[^a-z0-9]/gi, '').toUpperCase()
}

/**
 * The readable number shown on the certificate. New references are already
 * clean. Older stored references can contain the member's internal id, so those
 * are replaced with a deterministic clean number for display only; the stored
 * record is never changed.
 */
export function certificateReference(
  award: Pick<HallAward, 'id' | 'reference' | 'memberSub' | 'category' | 'achievedAt'>,
): string {
  const raw = String(award.reference ?? '').trim()
  const memberId = compact(award.memberSub)
  const memberStem = memberId.slice(0, 12)
  const readable = /^AN-HOF-[A-Z]+-\d{4}-[A-Z0-9]+$/.test(raw) && !(memberStem && raw.toUpperCase().includes(memberStem))
  if (readable) return raw
  const year = new Date(award.achievedAt).getUTCFullYear()
  return hallReference(award.category as HallCategoryKey, year, `${raw}|${award.id || award.memberSub}`)
}

function thresholdFor(awardKey: string, prefix: string): number | null {
  const match = new RegExp(`^${prefix}-(\\d+)$`).exec(awardKey)
  if (!match) return null
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? value : null
}

function descriptionFor(award: HallAward, title: string): string {
  if (award.category === 'hikes') {
    const count = thresholdFor(award.awardKey, 'hikes') ?? award.hikeCount
    if (count && count >= 2) {
      return `For completing ${count} verified ADVENTUR NEXT hikes, each confirmed through verified attendance.`
    }
    return 'For a verified hiking achievement recognised by the ADVENTUR NEXT community.'
  }
  if (award.category === 'leaders') {
    const count = thresholdFor(award.awardKey, 'leaders')
    if (count === 1) return 'For leading a completed ADVENTUR NEXT hike and guiding fellow hikers safely.'
    if (count && count > 1) {
      return `For leading ${count} completed ADVENTUR NEXT hikes and guiding fellow hikers safely.`
    }
    return 'For outstanding leadership and service to the ADVENTUR NEXT hiking community.'
  }
  if (award.category === 'explorers') {
    const count = thresholdFor(award.awardKey, 'explorers')
    if (count && count >= 2) {
      return `For exploring ${count} different trails on verified ADVENTUR NEXT hikes.`
    }
    return 'For a spirit of exploration and discovery on ADVENTUR NEXT trails.'
  }
  switch (award.category) {
    case 'volunteers':
      return 'For outstanding volunteer service and generous support of the ADVENTUR NEXT community.'
    case 'community':
      return 'For a special contribution that strengthened the ADVENTUR NEXT community.'
    case 'annual':
      return 'For exceptional contribution and community spirit during the ADVENTUR NEXT year.'
    case 'environment':
      return 'For a verified contribution to protecting the trails and natural places we share.'
    default:
      return `For a verified achievement recognised by the ADVENTUR NEXT community: ${title}.`
  }
}

/** Natural, member-facing wording for one earned award. */
export function certificateContent(award: HallAward): CertificateContent {
  const memberName = award.memberName.trim() || 'ADVENTUR NEXT Member'
  const achievementTitle = award.title.trim() || HALL_CATEGORY_LABELS[award.category] || 'Hall of Fame Recognition'
  const reference = certificateReference(award)
  const safeName = memberName.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'Member'
  const safeTitle = achievementTitle.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'Achievement'
  return {
    memberName,
    achievementTitle,
    description: descriptionFor(award, achievementTitle),
    awardedOn: formatDmyDate(award.achievedAt, 'Asia/Dubai'),
    reference,
    fileName: `${safeName}-${safeTitle}-Certificate.pdf`,
  }
}

/**
 * Build a single-page A4 landscape PDF that holds the high-quality certificate
 * image. Pure bytes, no server and no PDF library.
 */
export function buildCertificatePdf(jpeg: Uint8Array, imageWidth: number, imageHeight: number): Uint8Array {
  const pageWidth = 841.89
  const pageHeight = 595.28
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes)
    length += bytes.length
  }
  const pushText = (text: string) => pushBytes(encoder.encode(text))
  const addObject = (id: number, body: string | (string | Uint8Array)[]) => {
    offsets[id] = length
    pushText(`${id} 0 obj\n`)
    if (typeof body === 'string') pushText(body)
    else for (const part of body) {
      if (typeof part === 'string') pushText(part)
      else pushBytes(part)
    }
    pushText('\nendobj\n')
  }

  const content = encoder.encode(`q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ`)
  pushText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  addObject(1, '<< /Type /Catalog /Pages 2 0 R >>')
  addObject(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  addObject(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`,
  )
  addObject(4, [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream'])
  addObject(5, [
    `<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    jpeg,
    '\nendstream',
  ])

  const xrefAt = length
  let xref = `xref\n0 6\n0000000000 65535 f \n`
  for (let id = 1; id <= 5; id += 1) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  pushText(xref)
  pushText(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let cursor = 0
  for (const chunk of chunks) {
    out.set(chunk, cursor)
    cursor += chunk.length
  }
  return out
}
