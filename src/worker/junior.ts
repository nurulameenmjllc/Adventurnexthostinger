import { createHash, randomBytes } from 'node:crypto'

import { sendEmail } from './email'
import { createNotification, notifyAllAdmins } from './notifications-helper'
import { recordAudit } from './audit'
import type { Env } from './env'
import { now } from './db'
import { formatHikerName } from '../shared/hiker-name'
import { formatDmyDateTime, formatIsoDmy } from '../shared/date'
import {
  JUNIOR_ALTERNATIVE_CONSENT_CONFIRMATION,
  JUNIOR_ALTERNATIVE_CONSENT_SECTIONS,
  JUNIOR_ALTERNATIVE_CONSENT_TITLE,
  JUNIOR_CONSENT_CONFIRMATION,
  JUNIOR_CONSENT_SECTIONS,
  JUNIOR_CONSENT_TITLE,
  JUNIOR_STATUS_LABELS,
  displayNameWithJr,
  isUnder18,
  type JuniorStatus,
} from '../shared/junior'

/** Both approval links (general and alternative) live for seven days. */
const JUNIOR_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000

interface ApprovedAlternative {
  arrangementId: string
  consentId: string
  consentedAt: number | null
  expiresAt: number | null
  tripId: string
}

/** True when an approved alternative record and a live, unexpired, specific
 *  parent consent both exist for this exact hike and Junior Hiker. */
export async function approvedAlternativeFor(db: D1Database, tripId: string, hikerSub: string): Promise<ApprovedAlternative | null> {
  const arrangement = await db
    .prepare(`SELECT id, status, expires_at FROM junior_alternative_supervision WHERE trip_id = ?`)
    .bind(tripId)
    .first<{ id: string; status: string; expires_at: number | null }>()
  if (!arrangement || arrangement.status !== 'approved') return null
  const t = now()
  if (arrangement.expires_at != null && Number(arrangement.expires_at) <= t) return null
  const trip = await db
    .prepare(`SELECT supervision_version FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ supervision_version: number | null }>()
  const consent = await db
    .prepare(
      `SELECT id, consented_at FROM junior_alternative_consents
        WHERE trip_id = ? AND arrangement_id = ? AND arrangement_version = ? AND hiker_sub = ? AND withdrawn_at IS NULL
        ORDER BY consented_at DESC LIMIT 1`,
    )
    .bind(tripId, String(arrangement.id), Number(trip?.supervision_version ?? 0), hikerSub)
    .first<{ id: string; consented_at: number }>()
  if (!consent) return null
  return {
    arrangementId: String(arrangement.id),
    consentId: String(consent.id),
    consentedAt: Number(consent.consented_at),
    expiresAt: arrangement.expires_at == null ? null : Number(arrangement.expires_at),
    tripId,
  }
}

async function mintAlternativeToken(
  db: D1Database,
  input: { tripId: string; arrangementId: string; arrangementVersion: number; hikerSub: string; parentSub: string | null; guardianEmail: string },
): Promise<string> {
  const token = bytesToHex(randomBytes(32))
  const t = now()
  await db
    .prepare(`UPDATE junior_alternative_tokens SET used_at = ? WHERE trip_id = ? AND hiker_sub = ? AND used_at IS NULL`)
    .bind(t, input.tripId, input.hikerSub)
    .run()
  await db
    .prepare(
      `INSERT INTO junior_alternative_tokens (id, token_hash, trip_id, arrangement_id, arrangement_version, hiker_sub, parent_sub, guardian_email, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(), sha256Hex(token), input.tripId, input.arrangementId, input.arrangementVersion,
      input.hikerSub, input.parentSub, input.guardianEmail.toLowerCase(), t + JUNIOR_TOKEN_TTL_MS, t,
    )
    .run()
  return token
}

export async function validAlternativeTokenRow(db: D1Database, token: string) {
  const clean = String(token ?? '').trim()
  if (!clean) return null
  const row = await db
    .prepare(`SELECT * FROM junior_alternative_tokens WHERE token_hash = ?`)
    .bind(sha256Hex(clean))
    .first<Record<string, unknown>>()
  if (!row || row.used_at != null || Number(row.expires_at) < now()) return null
  return row
}

type JuniorRow = {
  sub: string
  name: string
  date_of_birth: string | null
  parent_sub: string | null
  junior_status: string | null
  guardian_name: string | null
  guardian_relationship: string | null
  guardian_email: string | null
  guardian_mobile: string | null
  junior_approved_at: number | null
  junior_consent_version: string | null
  junior_withdrawn_at: number | null
  registration_complete: number | null
  registered_at: number | null
}

/** Effective status after the 18th-birthday rule: a stored junior status never survives 18. */
export function effectiveJuniorStatus(row: Pick<JuniorRow, 'date_of_birth' | 'junior_status'>, at: Date = new Date()): JuniorStatus {
  const stored = (row.junior_status ?? '') as JuniorStatus
  if (!isUnder18(row.date_of_birth, at)) return 'adult'
  if (stored && stored !== 'adult') return stored
  return 'pending_parent_approval'
}

export function juniorDisplayName(row: Pick<JuniorRow, 'name' | 'date_of_birth' | 'junior_status'>): string {
  return displayNameWithJr(formatHikerName(row.name), row.date_of_birth, effectiveJuniorStatus(row))
}

export function canResendJuniorLink(status: string): boolean {
  return status === 'pending_parent_approval' || status === 'pending_verification'
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(new TextEncoder().encode(value)).digest('hex')
}

export function originOf(c: { req: { url: string }; env: Env }): string {
  return c.env.APP_ORIGIN?.trim() || new URL(c.req.url).origin
}

export function emailLike(value: string | null | undefined): boolean {
  return Boolean(value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()))
}

export async function loadJunior(db: D1Database, sub: string): Promise<JuniorRow | null> {
  return db
    .prepare(
      `SELECT sub, name, date_of_birth, parent_sub, junior_status, guardian_name, guardian_relationship,
              guardian_email, guardian_mobile, junior_approved_at, junior_consent_version, junior_withdrawn_at,
              registration_complete, registered_at
       FROM hikers WHERE sub = ?`,
    )
    .bind(sub)
    .first<JuniorRow>()
}

/** Load a junior, apply the 18th-birthday rule, and reload if it changed the row. */
export async function loadFreshJunior(db: D1Database, sub: string): Promise<JuniorRow | null> {
  const junior = await loadJunior(db, sub)
  if (!junior) return null
  if (!(await reclassifyIfAdult(db, junior))) return junior
  return (await loadJunior(db, sub)) ?? junior
}

/** True when a signed junior_consents row exists for this hiker. */
export async function hasSignedJuniorConsent(db: D1Database, hikerSub: string): Promise<boolean> {
  const consent = await db
    .prepare(`SELECT id FROM junior_consents WHERE hiker_sub = ? ORDER BY consented_at DESC LIMIT 1`)
    .bind(hikerSub)
    .first()
  return Boolean(consent)
}

/** Turns a junior into an adult on read/save paths once the DOB says 18+. Returns true when it changed the row. */
export async function reclassifyIfAdult(db: D1Database, row: JuniorRow): Promise<boolean> {
  if (row.junior_status === 'adult') return false
  if (!isUnder18(row.date_of_birth)) {
    await db
      .prepare(`UPDATE hikers SET junior_status = 'adult', updated_at = ? WHERE sub = ?`)
      .bind(now(), row.sub)
      .run()
    await recordAudit(db, {
      actor: null,
      action: 'junior.adult_reclassified',
      targetType: 'hiker',
      targetId: row.sub,
      targetLabel: row.name,
      details: 'Turned 18 under the date of birth on record; Jr. designation removed.',
    })
    return true
  }
  return false
}

export async function mintJuniorToken(
  db: D1Database,
  hikerSub: string,
  guardianEmail: string,
  parentSub: string | null,
): Promise<string> {
  const token = bytesToHex(randomBytes(32))
  const t = now()
  await db
    .prepare(`UPDATE junior_approval_tokens SET used_at = ? WHERE hiker_sub = ? AND used_at IS NULL`)
    .bind(t, hikerSub)
    .run()
  await db
    .prepare(
      `INSERT INTO junior_approval_tokens (id, token_hash, hiker_sub, parent_sub, guardian_email, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), sha256Hex(token), hikerSub, parentSub, guardianEmail.toLowerCase(), t + JUNIOR_TOKEN_TTL_MS, t)
    .run()
  return token
}

export async function validTokenRow(db: D1Database, token: string) {
  const clean = String(token ?? '').trim()
  if (!clean) return null
  const row = await db
    .prepare(`SELECT * FROM junior_approval_tokens WHERE token_hash = ?`)
    .bind(sha256Hex(clean))
    .first<Record<string, unknown>>()
  if (!row || row.used_at != null || Number(row.expires_at) < now()) return null
  return row
}

export async function sendJuniorApprovalEmail(
  c: { env: Env; req: { url: string } },
  db: D1Database,
  junior: JuniorRow,
): Promise<{ sent: boolean; reason?: string; link?: string }> {
  const email = (junior.guardian_email ?? '').trim().toLowerCase()
  if (!emailLike(email)) return { sent: false, reason: 'no-email' }
  const token = await mintJuniorToken(db, junior.sub, email, junior.parent_sub)
  const link = `${originOf(c as never)}/junior-approve?token=${token}`
  const name = juniorDisplayName(junior)
  const result = await sendEmail(c.env, {
    to: email,
    subject: `Please review the Junior Hiker consent for ${name}`,
    text: [
      `Dear parent or legal guardian of ${name},`,
      '',
      `${name} has registered with ADVENTUR NEXT as a Junior Hiker. Before they can take part in any hike, you must review their registration and the Junior Hiker parental consent document, and sign it if you consent.`,
      '',
      'Use this secure link to review and sign (valid for 7 days, single use):',
      link,
      '',
      'Opening the link does not consent on your behalf. Nothing is approved until you complete and sign the form on that page.',
      '',
      'If you did not expect this, you can reject it on the page, or contact ADVENTUR NEXT.',
    ].join('\n'),
  })
  if (junior.parent_sub) {
    await createNotification(db, {
      recipientSub: junior.parent_sub,
      recipientRole: 'member',
      type: 'junior_approval_requested',
      title: 'Parental approval requested',
      body: `${name} needs your signed parental consent before they can join hikes. Use the email link we sent you to review and sign.`,
      link: '/settings',
    })
  }
  return result.ok ? { sent: true } : { sent: false, reason: result.reason, link }
}


/** The hike-specific consent PDF lines for an alternative arrangement. */
export function alternativeConsentPdfLines(input: {
  juniorName: string
  tripTitle: string
  tripMeetAt: number
  supervisorName: string
  reason: string
  ageAppropriateness: string
  guardianName: string
  guardianEmail: string
  guardianMobile: string | null
  relationship: string
  signature: string
  consentedAt: number
  documentVersion: string
}): string[] {
  const lines: string[] = []
  const push = (text: string) => lines.push(text)
  push(JUNIOR_ALTERNATIVE_CONSENT_TITLE)
  push(`Document version ${input.documentVersion}`)
  push('')
  push(`Junior Hiker: ${input.juniorName}`)
  push(`Hike: ${input.tripTitle}`)
  push(`Hike date: ${formatDmyDateTime(input.tripMeetAt, 'Asia/Dubai')}`)
  push(`Designated responsible adult: ${input.supervisorName}`)
  push('')
  push('Reason parent/guardian accompaniment is not required for this hike:')
  push(input.reason)
  push('')
  push('Why this arrangement is appropriate for the age and activity:')
  push(input.ageAppropriateness)
  push('')
  for (const section of JUNIOR_ALTERNATIVE_CONSENT_SECTIONS) {
    push(section.heading)
    for (const paragraph of section.body) push(paragraph)
    push('')
  }
  push('Final confirmation')
  push(JUNIOR_ALTERNATIVE_CONSENT_CONFIRMATION)
  push('')
  push('Signed electronically by the parent/legal guardian:')
  push(`Full legal name: ${input.guardianName}`)
  push(`Verified email: ${input.guardianEmail}`)
  push(`Mobile: ${input.guardianMobile ?? 'not provided'}`)
  push(`Relationship to Junior Hiker: ${input.relationship}`)
  push(`Electronic signature: ${input.signature}`)
  push(`Date and time: ${formatDmyDateTime(input.consentedAt, 'Asia/Dubai')}`)
  push(`Consent document version: ${input.documentVersion}`)
  return lines
}

/** Sends (or re-sends) the hike-specific alternative consent link to the guardian. */
export async function sendAlternativeConsentEmail(
  c: { env: Env; req: { url: string } },
  db: D1Database,
  input: { tripId: string; tripTitle: string; junior: JuniorRow },
): Promise<{ sent: boolean; reason?: string; link?: string }> {
  const email = (input.junior.guardian_email ?? '').trim().toLowerCase()
  if (!emailLike(email)) return { sent: false, reason: 'no-email' }
  const arrangement = await db
    .prepare(`SELECT id FROM junior_alternative_supervision WHERE trip_id = ?`)
    .bind(input.tripId)
    .first<{ id: string }>()
  if (!arrangement) return { sent: false, reason: 'no-arrangement' }
  const trip = await db
    .prepare(`SELECT supervision_version FROM trips WHERE id = ?`)
    .bind(input.tripId)
    .first<{ supervision_version: number | null }>()
  const token = await mintAlternativeToken(db, {
    tripId: input.tripId,
    arrangementId: arrangement.id,
    arrangementVersion: Number(trip?.supervision_version ?? 0),
    hikerSub: input.junior.sub,
    parentSub: input.junior.parent_sub,
    guardianEmail: email,
  })
  const link = `${originOf(c as never)}/junior-alternative-approve?token=${token}`
  const name = juniorDisplayName(input.junior)
  const result = await sendEmail(c.env, {
    to: email,
    subject: `Please review the alternative supervision consent for ${name}`,
    text: [
      `Dear parent or legal guardian of ${name},`,
      '',
      `The organiser of "${input.tripTitle}" has proposed an alternative supervision arrangement for this specific hike only.`,
      'Please review and, only if you agree, sign the hike-specific consent on this secure page (valid for 7 days, single use):',
      link,
      '',
      'Opening the link does not consent on your behalf. Nothing is approved until you sign, and the organiser must still approve the record.',
    ].join('\n'),
  })
  if (input.junior.parent_sub) {
    await createNotification(db, {
      recipientSub: input.junior.parent_sub,
      recipientRole: 'member',
      type: 'junior_alternative_consent_requested',
      title: 'Alternative supervision consent requested',
      body: `Please sign the hike-specific alternative supervision consent for ${name} on "${input.tripTitle}" if you agree.`,
      link: `/schedule/${encodeURIComponent(input.tripId)}`,
    })
  }
  return result.ok ? { sent: true } : { sent: false, reason: result.reason, link }
}

/** Tells the parent/guardian member that their child asked to join / joined a hike. */
export async function notifyParentOfJuniorJoin(
  db: D1Database,
  junior: JuniorRow,
  input: { kind: 'requested' | 'registered'; tripTitle: string; tripId: string },
): Promise<void> {
  if (!junior.parent_sub) return
  const name = juniorDisplayName(junior)
  await createNotification(db, {
    recipientSub: junior.parent_sub,
    recipientRole: 'member',
    type: input.kind === 'requested' ? 'junior_join_requested' : 'junior_registered',
    title: input.kind === 'requested' ? 'Your Junior Hiker asked to join a hike' : 'Your Junior Hiker is registered',
    body: input.kind === 'requested'
      ? `${name} asked to join "${input.tripTitle}". They are only confirmed once the organiser approves and the supervision rule for this hike is satisfied.`
      : `${name} is registered for "${input.tripTitle}". Please make sure the supervision arrangement for this hike is in place.`,
    link: `/schedule/${encodeURIComponent(input.tripId)}`,
  })
}

export async function notifyJuniorSubmitted(
  c: { env: Env; req: { url: string } },
  db: D1Database,
  junior: JuniorRow,
): Promise<void> {
  const name = juniorDisplayName(junior)
  await createNotification(db, {
    recipientSub: junior.sub,
    recipientRole: 'member',
    type: 'junior_registration_submitted',
    title: 'Junior Hiker registration submitted',
    body: 'Your registration is pending parent or guardian approval. You cannot join hikes until the consent is signed.',
    link: '/settings',
  })
  await notifyAllAdmins(db, c.env, {
    type: 'junior_pending',
    title: `New Junior Hiker pending approval: ${name}`,
    body: `${name} submitted a Junior Hiker registration. Parental approval is pending.`,
    link: '/admin/juniors',
  })
}

export function consentPdfLines(input: {
  juniorName: string
  dateOfBirth: string | null
  guardianName: string
  guardianEmail: string
  guardianMobile: string | null
  relationship: string
  signature: string
  consentedAt: number
  documentVersion: string
}): string[] {
  const lines: string[] = []
  const push = (text: string) => lines.push(text)
  push(JUNIOR_CONSENT_TITLE)
  push(`Document version ${input.documentVersion}`)
  push('')
  push(`Junior Hiker: ${input.juniorName}`)
  push(`Date of birth: ${input.dateOfBirth ? formatIsoDmy(input.dateOfBirth) : 'not recorded'}`)
  push('')
  for (const section of JUNIOR_CONSENT_SECTIONS) {
    push(section.heading)
    for (const paragraph of section.body) push(paragraph)
    push('')
  }
  push('Final confirmation')
  push(JUNIOR_CONSENT_CONFIRMATION)
  push('')
  push('Signed electronically by the parent/legal guardian:')
  push(`Full legal name: ${input.guardianName}`)
  push(`Verified email: ${input.guardianEmail}`)
  push(`Mobile: ${input.guardianMobile ?? 'not provided'}`)
  push(`Relationship to Junior Hiker: ${input.relationship}`)
  push(`Electronic signature: ${input.signature}`)
  push(`Date and time: ${formatDmyDateTime(input.consentedAt, 'Asia/Dubai')}`)
  push(`Consent document version: ${input.documentVersion}`)
  return lines
}

/** Small dependency-free PDF writer: one page per 52 wrapped lines, Helvetica. */
export function buildConsentPdf(lines: string[]): Uint8Array {
  const wrap = (text: string, width = 92): string[] => {
    const out: string[] = []
    for (const paragraph of String(text).split('\n')) {
      let line = ''
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        if ((line + ' ' + word).trim().length > width && line) {
          out.push(line)
          line = word
        } else {
          line = (line + ' ' + word).trim()
        }
      }
      out.push(line)
    }
    return out
  }
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const wrapped = lines.flatMap((l) => wrap(l))
  const linesPerPage = 52
  const pages: string[][] = []
  for (let i = 0; i < wrapped.length; i += linesPerPage) pages.push(wrapped.slice(i, i + linesPerPage))
  if (!pages.length) pages.push([])
  const objects: string[] = []
  const pageIds: number[] = []
  const contentIds: number[] = []
  // Object layout: 1 catalog, 2 pages, 3 font, then page/content pairs.
  objects.push('') // placeholder 1
  objects.push('')
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach((pageLines, i) => {
    const pageId = 4 + i * 2
    const contentId = pageId + 1
    pageIds.push(pageId)
    contentIds.push(contentId)
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`)
    let stream = 'BT /F1 11 Tf 48 796 Td 14 TL '
    pageLines.forEach((line, idx) => {
      if (idx === 0) stream += `(${esc(line)}) Tj `
      else stream += `T* (${esc(line)}) Tj `
    })
    stream += 'ET'
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  })
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((body, i) => {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefAt = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i += 1) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`
  return new TextEncoder().encode(pdf)
}


/** Cancel every future place a junior holds when consent is withdrawn or the
 *  junior is suspended. Past hikes are untouched. Also clears carpool fields
 *  the way leaving a hike does. Best-effort: callers continue either way. */
export async function cancelFutureJuniorRsvps(db: D1Database, hikerSub: string): Promise<void> {
  const t = now()
  const rows = (
    await db
      .prepare(
        `SELECT r.trip_id AS trip_id FROM rsvps r JOIN trips tp ON tp.id = r.trip_id
         WHERE r.hiker_sub = ? AND r.status IN ('accepted','checked_in','pending','waiting') AND tp.meet_at > ?`,
      )
      .bind(hikerSub, t)
      .all<{ trip_id: string }>()
  ).results ?? []
  const tripIds = rows.map((r) => String(r.trip_id))
  for (const tripId of tripIds) {
    await db
      .prepare(
        `UPDATE rsvps SET status = 'cancelled', offer_expires_at = NULL, offer_ride = NULL, need_ride = 0,
           ride_seats = 0, ride_pickup = NULL, ride_driver_sub = NULL
         WHERE trip_id = ? AND hiker_sub = ? AND status IN ('accepted','checked_in','pending','waiting')`,
      )
      .bind(tripId, hikerSub)
      .run()
    await db
      .prepare(`UPDATE rsvps SET ride_driver_sub = NULL WHERE trip_id = ? AND ride_driver_sub = ? AND hiker_sub != ?`)
      .bind(tripId, hikerSub, hikerSub)
      .run()
  }
}

export function statusLabel(status: string | null | undefined): string {
  return JUNIOR_STATUS_LABELS[(status ?? 'adult') as JuniorStatus] ?? 'Adult (18+)'
}

export async function notifyJuniorStatusChange(
  env: Env,
  db: D1Database,
  junior: Pick<JuniorRow, 'sub' | 'name' | 'parent_sub'>,
  input: { type: string; title: string; body: string; link?: string; notifyAdmins?: boolean },
): Promise<void> {
  const name = juniorDisplayName(junior as JuniorRow)
  await createNotification(db, {
    recipientSub: junior.sub,
    recipientRole: 'member',
    type: input.type,
    title: input.title,
    body: input.body,
    link: input.link,
  })
  if (junior.parent_sub && junior.parent_sub !== junior.sub) {
    await createNotification(db, {
      recipientSub: junior.parent_sub,
      recipientRole: 'member',
      type: input.type,
      title: input.title,
      body: input.body,
      link: input.link,
    })
  }
  if (input.notifyAdmins) {
    await notifyAllAdmins(db, env, {
      type: input.type,
      title: input.title,
      body: `${name}. ${input.body}`,
      link: input.link ?? '/admin/juniors',
    })
  }
}
