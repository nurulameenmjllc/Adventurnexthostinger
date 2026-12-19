import { Hono } from 'hono'
import { isAllowedOriginRequest } from '../cors'

import { isAdminUser, isMasterAdmin, masterGuard } from '../admin'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { createNotification } from '../notifications-helper'
import { now } from '../db'
import type { AppContext } from '../env'
import { normalizePhone } from '../../shared/phone'
import { JUNIOR_ALTERNATIVE_CONSENT_VERSION, JUNIOR_CONSENT_VERSION, ageYearsAt } from '../../shared/junior'
import {
  alternativeConsentPdfLines,
  buildConsentPdf,
  canResendJuniorLink,
  consentPdfLines,
  effectiveJuniorStatus,
  emailLike,
  cancelFutureJuniorRsvps,
  hasSignedJuniorConsent,
  juniorDisplayName,
  loadFreshJunior,
  loadJunior,
  notifyJuniorStatusChange,
  validAlternativeTokenRow,
  sendJuniorApprovalEmail,
  statusLabel,
  validTokenRow,
} from '../junior'

export const juniorApproval = new Hono<AppContext>()
export const juniorAdmin = new Hono<AppContext>()

function text(value: unknown, max: number): string | null {
  if (value == null) return null
  const s = String(value).trim().slice(0, max)
  return s || null
}

function sameOrigin(c: { req: { raw: Request }; env: AppContext['Bindings'] }): boolean {
  return isAllowedOriginRequest(c.req.raw, c.env)
}

async function loadTokenJunior(db: D1Database, tokenRow: Record<string, unknown>) {
  return loadFreshJunior(db, String(tokenRow.hiker_sub))
}

function juniorReviewPayload(junior: NonNullable<Awaited<ReturnType<typeof loadJunior>>>) {
  return {
    hiker: {
      sub: junior.sub,
      name: juniorDisplayName(junior),
      legalName: junior.name,
      dateOfBirth: junior.date_of_birth,
      age: ageYearsAt(junior.date_of_birth),
      status: effectiveJuniorStatus(junior),
      statusLabel: statusLabel(effectiveJuniorStatus(junior)),
    },
  }
}

// GET /api/junior/approve?token=… — review screen data. Opening the link is
// not consent; nothing changes here.
juniorApproval.get('/approve', async (c) => {
  const db = c.get('db')
  const tokenRow = await validTokenRow(db, c.req.query('token') ?? '')
  if (!tokenRow) {
    return c.json({ error: 'invalid_link', message: 'This approval link is invalid, expired, or has already been used. Ask for a new invitation.' }, 400)
  }
  const loaded = await loadTokenJunior(db, tokenRow)
  if (!loaded) return c.json({ error: 'Not found.' }, 404)
  const junior = loaded
  return privateJson(c, {
    ...juniorReviewPayload(junior),
    guardian: {
      name: junior.guardian_name,
      relationship: junior.guardian_relationship,
      email: String(tokenRow.guardian_email),
      mobile: junior.guardian_mobile,
      parentSub: junior.parent_sub,
    },
    documentVersion: JUNIOR_CONSENT_VERSION,
    expiresAt: Number(tokenRow.expires_at),
  })
})

// POST /api/junior/approve — sign, reject, or withdraw. Token is single-use:
// it is spent whatever the outcome, and a new invitation is needed to retry.
juniorApproval.post('/approve', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'Cross-origin request refused.' }, 403)
  const db = c.get('db')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const token = typeof body.token === 'string' ? body.token : ''
  const action = typeof body.action === 'string' ? body.action : 'approve'
  const tokenRow = await validTokenRow(db, token)
  if (!tokenRow) {
    return c.json({ error: 'invalid_link', message: 'This approval link is invalid, expired, or has already been used. Ask for a new invitation.' }, 400)
  }
  const loaded = await loadTokenJunior(db, tokenRow)
  if (!loaded) return c.json({ error: 'Not found.' }, 404)
  const junior = loaded
  const t = now()

  if (action === 'reject') {
    await db.prepare(`UPDATE junior_approval_tokens SET used_at = ? WHERE id = ?`).bind(t, String(tokenRow.id)).run()
    await db.prepare(`UPDATE hikers SET junior_status = 'rejected', updated_at = ? WHERE sub = ?`).bind(t, junior.sub).run()
    await recordAudit(db, {
      actor: null,
      action: 'junior.rejected',
      targetType: 'hiker',
      targetId: junior.sub,
      targetLabel: junior.name,
      details: { guardianEmail: String(tokenRow.guardian_email) },
    })
    await notifyJuniorStatusChange(c.env, db, junior, {
      type: 'junior_rejected',
      title: 'Junior Hiker approval rejected',
      body: 'The parent or guardian rejected this Junior Hiker registration. The Junior Hiker cannot join hikes.',
      link: '/settings',
      notifyAdmins: true,
    })
    return privateJson(c, { ok: true, status: 'rejected' })
  }

  if (action === 'withdraw') {
    await db.prepare(`UPDATE junior_approval_tokens SET used_at = ? WHERE id = ?`).bind(t, String(tokenRow.id)).run()
    await db.prepare(
      `UPDATE hikers SET junior_status = 'consent_withdrawn', junior_withdrawn_at = ?, updated_at = ? WHERE sub = ?`,
    )
      .bind(t, t, junior.sub)
      .run()
    await db.prepare(`UPDATE junior_alternative_consents SET withdrawn_at = ? WHERE hiker_sub = ? AND withdrawn_at IS NULL`).bind(t, junior.sub).run()
    await cancelFutureJuniorRsvps(db, junior.sub)
    await recordAudit(db, {
      actor: null,
      action: 'junior.consent_withdrawn',
      targetType: 'hiker',
      targetId: junior.sub,
      targetLabel: junior.name,
      details: { guardianEmail: String(tokenRow.guardian_email) },
    })
    await notifyJuniorStatusChange(c.env, db, junior, {
      type: 'junior_consent_withdrawn',
      title: 'Junior Hiker consent withdrawn',
      body: 'Parental consent was withdrawn. This Junior Hiker is no longer eligible for future hikes.',
      link: '/settings',
      notifyAdmins: true,
    })
    return privateJson(c, { ok: true, status: 'consent_withdrawn' })
  }

  // Approve: the guardian must confirm identity, relationship, the exact
  // confirmation statement, and an electronic signature.
  const guardianName = text(body.guardianName, 120)
  const relationship = text(body.relationship, 60)
  const signature = text(body.signature, 120)
  const guardianMobile = normalizePhone(text(body.mobile, 40) ?? '')
  const confirmed = body.confirmed === true
  if (!guardianName) return c.json({ error: 'Enter your full legal name.' }, 400)
  if (!relationship) return c.json({ error: 'Enter your relationship to the Junior Hiker.' }, 400)
  if (!signature) return c.json({ error: 'Type your full legal name as your electronic signature.' }, 400)
  if (!confirmed) return c.json({ error: 'Tick the confirmation statement to sign the consent.' }, 400)

  const consentId = crypto.randomUUID()
  const fileKey = `junior-consents/${junior.sub}/${consentId}.pdf`
  const pdf = buildConsentPdf(
    consentPdfLines({
      juniorName: juniorDisplayName(junior),
      dateOfBirth: junior.date_of_birth,
      guardianName,
      guardianEmail: String(tokenRow.guardian_email),
      guardianMobile,
      relationship,
      signature,
      consentedAt: t,
      documentVersion: JUNIOR_CONSENT_VERSION,
    }),
  )
  if (c.env.FILES) {
    await c.env.FILES.put(fileKey, pdf, { httpMetadata: { contentType: 'application/pdf' } })
  }
  await db.prepare(`UPDATE junior_approval_tokens SET used_at = ? WHERE id = ?`).bind(t, String(tokenRow.id)).run()
  await db
    .prepare(
      `INSERT INTO junior_consents (id, hiker_sub, parent_sub, guardian_name, guardian_email, guardian_mobile, relationship, signature, document_version, consent_file_key, consented_at, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'parent_link')`,
    )
    .bind(
      consentId, junior.sub, junior.parent_sub, guardianName, String(tokenRow.guardian_email), guardianMobile,
      relationship, signature, JUNIOR_CONSENT_VERSION, c.env.FILES ? fileKey : null, t,
    )
    .run()
  await db
    .prepare(
      `UPDATE hikers SET junior_status = 'approved', guardian_name = ?, guardian_relationship = ?, guardian_email = ?,
         guardian_mobile = ?, junior_approved_at = ?, junior_consent_version = ?, junior_withdrawn_at = NULL, updated_at = ?
       WHERE sub = ?`,
    )
    .bind(guardianName, relationship, String(tokenRow.guardian_email), guardianMobile, t, JUNIOR_CONSENT_VERSION, t, junior.sub)
    .run()
  await recordAudit(db, {
    actor: null,
    action: 'junior.approved',
    targetType: 'hiker',
    targetId: junior.sub,
    targetLabel: junior.name,
    details: { guardianEmail: String(tokenRow.guardian_email), relationship, documentVersion: JUNIOR_CONSENT_VERSION, consentId },
  })
  await notifyJuniorStatusChange(c.env, db, junior, {
    type: 'junior_approved',
    title: 'Junior Hiker approved',
    body: 'Parental consent was signed. This Junior Hiker may now register for eligible hikes.',
    link: '/settings',
    notifyAdmins: true,
  })
  return privateJson(c, { ok: true, status: 'approved', consentedAt: t, documentVersion: JUNIOR_CONSENT_VERSION })
})


// --- Hike-specific alternative supervision consent --------------------------
// A separate, single-use token link for ONE hike. Signing it never approves
// the arrangement on its own: the organiser must still approve the record,
// and the gate accepts the route only when both parts exist for that hike.

async function loadAlternativeTokenContext(db: D1Database, tokenRow: Record<string, unknown>) {
  const trip = await db
    .prepare(`SELECT id, title, meet_at, organizer_sub, supervision_version FROM trips WHERE id = ?`)
    .bind(String(tokenRow.trip_id))
    .first<Record<string, unknown>>()
  const arrangement = await db
    .prepare(`SELECT * FROM junior_alternative_supervision WHERE trip_id = ?`)
    .bind(String(tokenRow.trip_id))
    .first<Record<string, unknown>>()
  const junior = await loadFreshJunior(db, String(tokenRow.hiker_sub))
  return { trip, arrangement, junior }
}

function alternativeReviewPayload(
  junior: NonNullable<Awaited<ReturnType<typeof loadJunior>>>,
  trip: Record<string, unknown>,
  arrangement: Record<string, unknown>,
  tokenRow: Record<string, unknown>,
) {
  return {
    kind: 'alternative' as const,
    hiker: {
      sub: junior.sub,
      name: juniorDisplayName(junior),
      legalName: junior.name,
      age: ageYearsAt(junior.date_of_birth),
      status: effectiveJuniorStatus(junior),
      statusLabel: statusLabel(effectiveJuniorStatus(junior)),
    },
    guardian: {
      name: junior.guardian_name,
      relationship: junior.guardian_relationship,
      email: String(tokenRow.guardian_email),
      mobile: junior.guardian_mobile,
      parentSub: junior.parent_sub,
    },
    trip: {
      id: String(trip.id),
      title: String(trip.title ?? ''),
      meetAt: Number(trip.meet_at),
    },
    arrangement: {
      id: String(arrangement.id),
      reason: String(arrangement.reason ?? ''),
      supervisorName: String(arrangement.supervisor_name ?? ''),
      supervisorRole: (arrangement.supervisor_role as string | null) ?? null,
      ageAppropriateness: String(arrangement.age_appropriateness ?? ''),
      status: String(arrangement.status ?? 'pending'),
    },
    documentVersion: JUNIOR_ALTERNATIVE_CONSENT_VERSION,
    expiresAt: Number(tokenRow.expires_at),
  }
}

// GET /api/junior/alternative-approve?token=… — review screen data. Opening
// the link is not consent; nothing changes here.
juniorApproval.get('/alternative-approve', async (c) => {
  const db = c.get('db')
  const tokenRow = await validAlternativeTokenRow(db, c.req.query('token') ?? '')
  if (!tokenRow) {
    return c.json({ error: 'invalid_link', message: 'This consent link is invalid, expired, or has already been used. Ask ADVENTUR NEXT to resend it.' }, 400)
  }
  const { trip, arrangement, junior } = await loadAlternativeTokenContext(db, tokenRow)
  if (!trip || !arrangement || !junior) return c.json({ error: 'Not found.' }, 404)
  if (String(tokenRow.arrangement_id) !== String(arrangement.id) || Number(tokenRow.arrangement_version) !== Number(trip.supervision_version ?? 0)) {
    return c.json({ error: 'invalid_link', message: 'This arrangement has changed since the link was sent. Ask ADVENTUR NEXT for a new link.' }, 400)
  }
  return privateJson(c, alternativeReviewPayload(junior, trip, arrangement, tokenRow))
})

// POST /api/junior/alternative-approve — sign, refuse, or withdraw for this hike.
juniorApproval.post('/alternative-approve', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'Cross-origin request refused.' }, 403)
  const db = c.get('db')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const token = typeof body.token === 'string' ? body.token : ''
  const action = typeof body.action === 'string' ? body.action : 'approve'
  const tokenRow = await validAlternativeTokenRow(db, token)
  if (!tokenRow) {
    return c.json({ error: 'invalid_link', message: 'This consent link is invalid, expired, or has already been used. Ask ADVENTUR NEXT to resend it.' }, 400)
  }
  const { trip, arrangement, junior } = await loadAlternativeTokenContext(db, tokenRow)
  if (!trip || !arrangement || !junior) return c.json({ error: 'Not found.' }, 404)
  if (String(tokenRow.arrangement_id) !== String(arrangement.id) || Number(tokenRow.arrangement_version) !== Number(trip.supervision_version ?? 0)) {
    return c.json({ error: 'invalid_link', message: 'This arrangement has changed since the link was sent. Ask ADVENTUR NEXT for a new link.' }, 400)
  }
  const t = now()
  const tripId = String(tokenRow.trip_id)
  const spend = () => db.prepare(`UPDATE junior_alternative_tokens SET used_at = ? WHERE id = ?`).bind(t, String(tokenRow.id)).run()

  if (action === 'reject' || action === 'withdraw') {
    await spend()
    if (action === 'withdraw') {
      await db.prepare(`UPDATE junior_alternative_consents SET withdrawn_at = ? WHERE trip_id = ? AND hiker_sub = ? AND withdrawn_at IS NULL`).bind(t, tripId, junior.sub).run()
    }
    await recordAudit(db, {
      actor: null,
      action: action === 'reject' ? 'junior.alternative_consent_rejected' : 'junior.alternative_consent_withdrawn',
      targetType: 'trip', targetId: tripId, targetLabel: String(trip.title ?? ''),
      details: { hikerSub: junior.sub, guardianEmail: String(tokenRow.guardian_email) },
    })
    if (junior.parent_sub) {
      await createNotification(db, {
        recipientSub: junior.parent_sub, recipientRole: 'member',
        type: action === 'reject' ? 'junior_alternative_consent_rejected' : 'junior_alternative_consent_withdrawn',
        title: action === 'reject' ? 'Alternative supervision refused' : 'Alternative supervision consent withdrawn',
        body: action === 'reject'
          ? `The alternative supervision arrangement for ${juniorDisplayName(junior)} on "${String(trip.title ?? '')}" was refused. The Junior Hiker may join only with a parent or legal guardian on this hike.`
          : `Consent for the alternative supervision arrangement for ${juniorDisplayName(junior)} on "${String(trip.title ?? '')}" was withdrawn. The Junior Hiker may join only with a parent or legal guardian on this hike.`,
        link: `/schedule/${encodeURIComponent(tripId)}`,
      })
    }
    return privateJson(c, { ok: true, status: action })
  }

  const guardianName = text(body.guardianName, 120)
  const relationship = text(body.relationship, 60)
  const signature = text(body.signature, 120)
  const guardianMobile = normalizePhone(text(body.mobile, 40) ?? '')
  const confirmed = body.confirmed === true
  if (!guardianName) return c.json({ error: 'Enter your full legal name.' }, 400)
  if (!relationship) return c.json({ error: 'Enter your relationship to the Junior Hiker.' }, 400)
  if (!signature) return c.json({ error: 'Type your full legal name as your electronic signature.' }, 400)
  if (!confirmed) return c.json({ error: 'Tick the confirmation statement to sign the consent.' }, 400)

  const consentId = crypto.randomUUID()
  const fileKey = `junior-consents/${junior.sub}/alternative-${tripId}-${consentId}.pdf`
  const pdf = buildConsentPdf(
    alternativeConsentPdfLines({
      juniorName: juniorDisplayName(junior),
      tripTitle: String(trip.title ?? ''),
      tripMeetAt: Number(trip.meet_at),
      supervisorName: String(arrangement.supervisor_name ?? ''),
      reason: String(arrangement.reason ?? ''),
      ageAppropriateness: String(arrangement.age_appropriateness ?? ''),
      guardianName,
      guardianEmail: String(tokenRow.guardian_email),
      guardianMobile,
      relationship,
      signature,
      consentedAt: t,
      documentVersion: JUNIOR_ALTERNATIVE_CONSENT_VERSION,
    }),
  )
  if (c.env.FILES) {
    await c.env.FILES.put(fileKey, pdf, { httpMetadata: { contentType: 'application/pdf' } })
  }
  await spend()
  await db
    .prepare(
      `INSERT INTO junior_alternative_consents (id, trip_id, arrangement_id, hiker_sub, parent_sub, guardian_name, guardian_email, guardian_mobile, relationship, signature, document_version, arrangement_version, consented_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(consentId, tripId, String(arrangement.id), junior.sub, junior.parent_sub, guardianName, String(tokenRow.guardian_email), guardianMobile, relationship, signature, JUNIOR_ALTERNATIVE_CONSENT_VERSION, Number(trip.supervision_version ?? 0), t)
    .run()
  await recordAudit(db, {
    actor: null,
    action: 'junior.alternative_consent_signed',
    targetType: 'trip', targetId: tripId, targetLabel: String(trip.title ?? ''),
    details: { hikerSub: junior.sub, guardianEmail: String(tokenRow.guardian_email), relationship, documentVersion: JUNIOR_ALTERNATIVE_CONSENT_VERSION, consentId },
  })
  if (junior.parent_sub) {
    await createNotification(db, {
      recipientSub: junior.parent_sub, recipientRole: 'member', type: 'junior_alternative_consent_signed',
      title: 'Alternative supervision consent signed',
      body: `You signed the hike-specific alternative supervision consent for ${juniorDisplayName(junior)} on "${String(trip.title ?? '')}". It is valid for this hike only, once the organiser approves the record.`,
      link: `/schedule/${encodeURIComponent(tripId)}`,
    })
  }
  return privateJson(c, { ok: true, status: 'signed', consentedAt: t, documentVersion: JUNIOR_ALTERNATIVE_CONSENT_VERSION })
})

// POST /api/junior/withdraw — a signed-in parent/guardian withdraws consent.
juniorApproval.post('/withdraw', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const juniorSub = text(body.hikerSub, 120)
  // Token path: the approval link itself can withdraw (handled in /approve).
  // Signed-in path: only the recorded parent/guardian member may withdraw.
  if (juniorSub) {
    const junior = await loadJunior(db, juniorSub)
    if (!junior) return c.json({ error: 'Not found.' }, 404)
    const isParent = junior.parent_sub === user.sub
    const isMaster = isMasterAdmin(c.env, user)
    if (!isParent && !isMaster) return c.json({ error: 'forbidden', message: 'Only the parent or guardian on this record can withdraw consent.' }, 403)
    const t = now()
    await db
      .prepare(`UPDATE hikers SET junior_status = 'consent_withdrawn', junior_withdrawn_at = ?, updated_at = ? WHERE sub = ?`)
      .bind(t, t, junior.sub)
      .run()
    await db.prepare(`UPDATE junior_approval_tokens SET used_at = ? WHERE hiker_sub = ? AND used_at IS NULL`).bind(t, junior.sub).run()
    await db.prepare(`UPDATE junior_alternative_consents SET withdrawn_at = ? WHERE hiker_sub = ? AND withdrawn_at IS NULL`).bind(t, junior.sub).run()
    await cancelFutureJuniorRsvps(db, junior.sub)
    await recordAudit(db, {
      actor: user,
      action: 'junior.consent_withdrawn',
      targetType: 'hiker',
      targetId: junior.sub,
      targetLabel: junior.name,
      details: { via: 'signed_in' },
    })
    await notifyJuniorStatusChange(c.env, db, junior, {
      type: 'junior_consent_withdrawn',
      title: 'Junior Hiker consent withdrawn',
      body: 'Consent was withdrawn. This Junior Hiker is no longer eligible for future hikes.',
      link: '/settings',
      notifyAdmins: true,
    })
    return privateJson(c, { ok: true, status: 'consent_withdrawn' })
  }
  if (typeof body.token === 'string') {
    return c.json({ error: 'Use the approval link to withdraw.' }, 400)
  }
  return c.json({ error: 'hikerSub is required.' }, 400)
})


// GET /api/junior/my-junior — the junior record for the signed-in parent, plus
// the juniors this member is the recorded parent of (for Settings).
juniorApproval.get('/my-junior', async (c) => {
  const user = c.get('user')
  if (!user) return c.json({ error: 'Sign in required.' }, 401)
  const db = c.get('db')
  const mine = await loadJunior(db, user.sub)
  const children = (
    await db
      .prepare(`SELECT sub FROM hikers WHERE parent_sub = ? ORDER BY name COLLATE NOCASE`)
      .bind(user.sub)
      .all<{ sub: string }>()
  ).results ?? []
  const view = async (sub: string) => {
    const fresh = await loadFreshJunior(db, sub)
    if (!fresh) return null
    const hasConsent = await hasSignedJuniorConsent(db, sub)
    return {
      sub: fresh.sub,
      name: juniorDisplayName(fresh),
      legalName: fresh.name,
      dateOfBirth: fresh.date_of_birth,
      age: ageYearsAt(fresh.date_of_birth),
      status: effectiveJuniorStatus(fresh),
      statusLabel: statusLabel(effectiveJuniorStatus(fresh)),
      guardianName: fresh.guardian_name,
      guardianRelationship: fresh.guardian_relationship,
      guardianEmail: fresh.guardian_email,
      guardianMobile: fresh.guardian_mobile,
      approvedAt: fresh.junior_approved_at,
      consentVersion: fresh.junior_consent_version,
      withdrawnAt: fresh.junior_withdrawn_at,
      hasConsent,
    }
  }
  const self = mine && ageYearsAt(mine.date_of_birth) !== null && ageYearsAt(mine.date_of_birth)! < 18 ? await view(mine.sub) : null
  const kids = []
  for (const row of children) {
    const v = await view(row.sub)
    if (v) kids.push(v)
  }
  return privateJson(c, { self, children: kids })
})

// POST /api/junior/resend — the junior or the recorded parent asks for a fresh
// approval link. Only while still pending; a fresh link is also a reminder.
juniorApproval.post('/resend', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'Cross-origin request refused.' }, 403)
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const targetSub = text(body.hikerSub, 120) ?? user.sub
  const junior = await loadJunior(db, targetSub)
  if (!junior) return c.json({ error: 'Not found.' }, 404)
  const isSelf = junior.sub === user.sub
  const isParent = junior.parent_sub === user.sub
  if (!isSelf && !isParent && !isMasterAdmin(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the Junior Hiker or their parent/guardian can ask for a new link.' }, 403)
  }
  const fresh = (await loadFreshJunior(db, junior.sub)) ?? junior
  const status = effectiveJuniorStatus(fresh)
  if (!canResendJuniorLink(status)) {
    return c.json({ error: 'not_pending', message: 'This Junior Hiker is not waiting for parental approval.' }, 409)
  }
  const result = await sendJuniorApprovalEmail(c, db, fresh)
  await recordAudit(db, {
    actor: user,
    action: 'junior.invitation_resent',
    targetType: 'hiker',
    targetId: fresh.sub,
    targetLabel: fresh.name,
    details: { emailed: result.sent, via: 'member' },
  })
  // Mail off: hand the link to the requester so it can still be passed on.
  // Mail on: keep the link out of the response, as before.
  const link = result.reason === 'not_configured' ? result.link : undefined
  return privateJson(c, { ok: true, sent: result.sent, reason: result.reason, link })
})

// GET /api/junior/consent/:id/pdf — parent of that junior, the junior, or an
// admin/master downloads the signed PDF. Anyone else is refused.
juniorApproval.get('/consent/:id/pdf', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const row = await db
    .prepare(`SELECT * FROM junior_consents WHERE id = ?`)
    .bind(c.req.param('id'))
    .first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'Not found.' }, 404)
  const junior = await loadJunior(db, String(row.hiker_sub))
  const allowed =
    String(row.hiker_sub) === user.sub ||
    junior?.parent_sub === user.sub ||
    isAdminUser(c.env, user)
  if (!allowed) return c.json({ error: 'forbidden', message: 'Only the parent/guardian, the Junior Hiker, or an admin can download this consent.' }, 403)
  const pdfHeaders = {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="junior-consent-${String(row.hiker_sub)}.pdf"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  }
  if (c.env.FILES && row.consent_file_key) {
    const object = await c.env.FILES.get(String(row.consent_file_key))
    if (object) return new Response(object.body, { headers: pdfHeaders })
  }
  const pdf = buildConsentPdf(
    consentPdfLines({
      juniorName: junior ? juniorDisplayName(junior) : String(row.hiker_sub),
      dateOfBirth: junior?.date_of_birth ?? null,
      guardianName: String(row.guardian_name),
      guardianEmail: String(row.guardian_email),
      guardianMobile: (row.guardian_mobile as string | null) ?? null,
      relationship: String(row.relationship),
      signature: String(row.signature),
      consentedAt: Number(row.consented_at),
      documentVersion: String(row.document_version),
    }),
  )
  return new Response(pdf as BodyInit, { headers: pdfHeaders })
})

// --- Admin: Junior Hiker Management ---------------------------------------

function adminGuard(c: Parameters<typeof masterGuard>[0]) {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only admins can manage Junior Hikers.' }, 403)
  }
  if (!isAllowedOriginRequest(c.req.raw, c.env)) {
    return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  }
  return null
}


// Master-admin visibility: every hike-specific alternative record and its history.
juniorAdmin.get('/alternatives', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const rows = (
    await db
      .prepare(
        `SELECT a.*, t.title AS trip_title FROM junior_alternative_supervision a
         LEFT JOIN trips t ON t.id = a.trip_id
         ORDER BY a.updated_at DESC LIMIT 200`,
      )
      .all<Record<string, unknown>>()
  ).results ?? []
  const items = []
  for (const row of rows) {
    const consents = (
      await db
        .prepare(`SELECT hiker_sub, parent_sub, guardian_name, consented_at, withdrawn_at FROM junior_alternative_consents WHERE trip_id = ? ORDER BY consented_at DESC`).bind(String(row.trip_id)).all<Record<string, unknown>>()
      ).results ?? []
    items.push({
      id: String(row.id),
      tripId: String(row.trip_id),
      tripTitle: (row.trip_title as string | null) ?? '',
      reason: String(row.reason ?? ''),
      supervisorName: String(row.supervisor_name ?? ''),
      supervisorSub: (row.supervisor_sub as string | null) ?? null,
      ageAppropriateness: String(row.age_appropriateness ?? ''),
      status: String(row.status ?? 'pending'),
      proposedBy: String(row.proposed_by ?? ''),
      organiserApprovedBy: (row.organiser_approved_by as string | null) ?? null,
      organiserApprovedAt: row.organiser_approved_at == null ? null : Number(row.organiser_approved_at),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      consents: consents.map((r) => ({
        hikerSub: String(r.hiker_sub),
        parentSub: (r.parent_sub as string | null) ?? null,
        guardianName: String(r.guardian_name ?? ''),
        consentedAt: Number(r.consented_at),
        withdrawnAt: r.withdrawn_at == null ? null : Number(r.withdrawn_at),
      })),
    })
  }
  return privateJson(c, { items })
})

juniorAdmin.get('/juniors', async (c) => {
  const denied = adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const master = isMasterAdmin(c.env, c.get('user'))
  const rows = (
    await db
      .prepare(
        `SELECT h.*, p.name AS parent_name FROM hikers h
         LEFT JOIN hikers p ON p.sub = h.parent_sub
         WHERE h.date_of_birth IS NOT NULL AND h.date_of_birth <> ''
         ORDER BY h.name COLLATE NOCASE`,
      )
      .all<Record<string, unknown>>()
  ).results ?? []
  const items = []
  for (const row of rows) {
    const fresh = (await loadFreshJunior(db, String(row.sub))) ?? (row as never)
    const status = effectiveJuniorStatus(fresh)
    const age = ageYearsAt(fresh.date_of_birth)
    if (age === null || age >= 18) continue
    const consent = await db
      .prepare(`SELECT * FROM junior_consents WHERE hiker_sub = ? ORDER BY consented_at DESC LIMIT 1`)
      .bind(fresh.sub)
      .first<Record<string, unknown>>()
    const upcoming = (
      await db
        .prepare(
          `SELECT t.id, t.title, t.meet_at FROM rsvps r JOIN trips t ON t.id = r.trip_id
           WHERE r.hiker_sub = ? AND r.status IN ('accepted', 'checked_in', 'pending', 'waiting') AND t.meet_at >= ?
           ORDER BY t.meet_at ASC LIMIT 5`,
        )
        .bind(fresh.sub, now())
        .all<{ id: string; title: string; meet_at: number }>()
    ).results ?? []
    items.push({
      sub: fresh.sub,
      name: juniorDisplayName(fresh),
      legalName: fresh.name,
      dateOfBirth: fresh.date_of_birth,
      age,
      status,
      statusLabel: statusLabel(status),
      parentName: (row.parent_name as string | null) ?? null,
      // Guardian contact details are master-admin only.
      guardianName: master ? fresh.guardian_name : null,
      guardianRelationship: master ? fresh.guardian_relationship : null,
      guardianEmail: master ? fresh.guardian_email : null,
      guardianMobile: master ? fresh.guardian_mobile : null,
      registeredAt: fresh.registered_at,
      approvedAt: fresh.junior_approved_at,
      consentVersion: fresh.junior_consent_version,
      withdrawnAt: fresh.junior_withdrawn_at,
      hasConsent: Boolean(consent),
      consentId: master && consent ? String(consent.id) : null,
      upcoming: upcoming.map((u) => ({ id: u.id, title: u.title, meetAt: Number(u.meet_at) })),
    })
  }
  return privateJson(c, { items, isMasterAdmin: master })
})

juniorAdmin.post('/juniors/:sub/resend', async (c) => {
  const denied = adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const junior = await loadJunior(db, c.req.param('sub'))
  if (!junior) return c.json({ error: 'Not found.' }, 404)
  const fresh = (await loadFreshJunior(db, junior.sub)) ?? junior
  const status = effectiveJuniorStatus(fresh)
  if (!canResendJuniorLink(status) && status !== 'rejected') {
    return c.json({ error: 'not_pending', message: 'This Junior Hiker is not waiting for parental approval.' }, 409)
  }
  if (status === 'rejected') {
    await db.prepare(`UPDATE hikers SET junior_status = 'pending_parent_approval', updated_at = ? WHERE sub = ?`).bind(now(), fresh.sub).run()
  }
  const result = await sendJuniorApprovalEmail(c, db, (await loadFreshJunior(db, fresh.sub)) ?? fresh)
  await recordAudit(db, {
    actor: c.get('user'),
    action: 'junior.invitation_resent',
    targetType: 'hiker',
    targetId: fresh.sub,
    targetLabel: fresh.name,
    details: { emailed: result.sent },
  })
  // Mail off: hand the link to the organiser so it can still be passed on.
  // Mail on: keep the link out of the response, as before.
  const link = result.reason === 'not_configured' ? result.link : undefined
  return privateJson(c, { ok: true, sent: result.sent, reason: result.reason, link })
})

juniorAdmin.patch('/juniors/:sub/status', async (c) => {
  const denied = adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const junior = await loadJunior(db, c.req.param('sub'))
  if (!junior) return c.json({ error: 'Not found.' }, 404)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === 'string' ? body.action : ''
  const t = now()
  if (action === 'suspend' || action === 'reinstate') {
    const status = effectiveJuniorStatus(junior)
    if (action === 'suspend') {
      if (status === 'suspended') return c.json({ error: 'already_suspended' }, 409)
      await db.prepare(`UPDATE hikers SET junior_status = 'suspended', updated_at = ? WHERE sub = ?`).bind(t, junior.sub).run()
      await cancelFutureJuniorRsvps(db, junior.sub)
    } else {
      if (status !== 'suspended') return c.json({ error: 'not_suspended' }, 409)
      // Reinstate returns to the last consent truth: a signed consent row means
      // approved again; without one it goes back to pending approval.
      const next = (await hasSignedJuniorConsent(db, junior.sub)) ? 'approved' : 'pending_parent_approval'
      await db.prepare(`UPDATE hikers SET junior_status = ?, updated_at = ? WHERE sub = ?`).bind(next, t, junior.sub).run()
    }
    await recordAudit(db, {
      actor: user,
      action: action === 'suspend' ? 'junior.suspended' : 'junior.reinstated',
      targetType: 'hiker',
      targetId: junior.sub,
      targetLabel: junior.name,
    })
    await notifyJuniorStatusChange(c.env, db, junior, {
      type: action === 'suspend' ? 'junior_suspended' : 'junior_reinstated',
      title: action === 'suspend' ? 'Junior Hiker suspended' : 'Junior Hiker reinstated',
      body: action === 'suspend' ? 'This Junior Hiker is suspended and cannot join hikes.' : 'This Junior Hiker account is active again.',
      link: '/settings',
      notifyAdmins: true,
    })
    return privateJson(c, { ok: true })
  }
  if (action === 'override') {
    // Master-admin only, reason required, recorded. An override is NOT
    // parental consent: the join checks still refuse the protected hikes.
    const deniedMaster = masterGuard(c, false)
    if (deniedMaster) return deniedMaster
    const reason = text(body.reason, 500)
    if (!reason) return c.json({ error: 'A reason is required for an administrative override.' }, 400)
    await db.prepare(`UPDATE hikers SET junior_status = 'admin_override', updated_at = ? WHERE sub = ?`).bind(t, junior.sub).run()
    await recordAudit(db, {
      actor: user,
      action: 'junior.admin_override',
      targetType: 'hiker',
      targetId: junior.sub,
      targetLabel: junior.name,
      details: { reason, note: 'Override is recorded and is not a substitute for parental consent.' },
    })
    return privateJson(c, { ok: true })
  }
  return c.json({ error: 'Unknown action.' }, 400)
})

juniorAdmin.patch('/juniors/:sub/guardian', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const junior = await loadJunior(db, c.req.param('sub'))
  if (!junior) return c.json({ error: 'Not found.' }, 404)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const email = text(body.guardianEmail, 160)?.toLowerCase() ?? null
  const name = text(body.guardianName, 120)
  const relationship = text(body.relationship, 60)
  const mobile = normalizePhone(text(body.guardianMobile, 40) ?? '')
  if (email && !emailLike(email)) return c.json({ error: 'Enter a valid guardian email.' }, 400)
  if (!email && !name && !relationship && !mobile) return c.json({ error: 'Nothing to update.' }, 400)
  await db
    .prepare(
      `UPDATE hikers SET guardian_email = COALESCE(?, guardian_email), guardian_name = COALESCE(?, guardian_name),
         guardian_relationship = COALESCE(?, guardian_relationship), guardian_mobile = COALESCE(?, guardian_mobile), updated_at = ?
       WHERE sub = ?`,
    )
    .bind(email, name, relationship, mobile, now(), junior.sub)
    .run()
  await recordAudit(db, {
    actor: c.get('user'),
    action: 'junior.guardian_updated',
    targetType: 'hiker',
    targetId: junior.sub,
    targetLabel: junior.name,
    details: { guardianEmail: email },
  })
  const fresh = (await loadFreshJunior(db, junior.sub)) ?? junior
  const status = effectiveJuniorStatus(fresh)
  let emailed = false
  if (email && (canResendJuniorLink(status) || status === 'rejected')) {
    if (status === 'rejected') {
      await db.prepare(`UPDATE hikers SET junior_status = 'pending_parent_approval', updated_at = ? WHERE sub = ?`).bind(now(), junior.sub).run()
    }
    const sent = await sendJuniorApprovalEmail(c, db, (await loadFreshJunior(db, junior.sub)) ?? fresh)
    emailed = sent.sent
  }
  return privateJson(c, { ok: true, emailed })
})

juniorAdmin.get('/juniors/:sub/history', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const sub = c.req.param('sub')
  const consents = (
    await db
      .prepare(`SELECT id, guardian_name, guardian_email, guardian_mobile, relationship, document_version, consented_at, source FROM junior_consents WHERE hiker_sub = ? ORDER BY consented_at DESC`)
      .bind(sub)
      .all<Record<string, unknown>>()
  ).results ?? []
  const auditRows = (
    await db
      .prepare(`SELECT action, created_at, actor_email, details FROM audit_log WHERE target_type = 'hiker' AND target_id = ? AND action LIKE 'junior.%' ORDER BY created_at DESC LIMIT 50`)
      .bind(sub)
      .all<Record<string, unknown>>()
  ).results ?? []
  return privateJson(c, {
    consents: consents.map((row) => ({
      id: String(row.id),
      guardianName: row.guardian_name,
      guardianEmail: row.guardian_email,
      guardianMobile: row.guardian_mobile,
      relationship: row.relationship,
      documentVersion: row.document_version,
      consentedAt: Number(row.consented_at),
      source: row.source,
    })),
    audit: auditRows.map((row) => ({
      action: String(row.action),
      createdAt: Number(row.created_at),
      actorEmail: row.actor_email,
      details: row.details,
    })),
  })
})

// Admin download of the latest signed consent (PDF). Same rule as the
// junior list above: any admin may use it, and the list hides guardian
// contact details from non-master admins. This PDF shows those details, so
// every download is recorded. Cross-origin requests are refused.
juniorAdmin.get('/juniors/:sub/consent', async (c) => {
  const denied = adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const sub = c.req.param('sub')
  const row = await db
    .prepare(`SELECT * FROM junior_consents WHERE hiker_sub = ? ORDER BY consented_at DESC LIMIT 1`)
    .bind(sub)
    .first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'No signed consent found.' }, 404)
  if (!c.env.FILES || !row.consent_file_key) {
    // Consent was signed before file storage existed (or storage is off):
    // rebuild the document from the signed record so it stays downloadable.
    const junior = await loadJunior(db, sub)
    const pdf = buildConsentPdf(
      consentPdfLines({
        juniorName: junior ? juniorDisplayName(junior) : sub,
        dateOfBirth: junior?.date_of_birth ?? null,
        guardianName: String(row.guardian_name),
        guardianEmail: String(row.guardian_email),
        guardianMobile: (row.guardian_mobile as string | null) ?? null,
        relationship: String(row.relationship),
        signature: String(row.signature),
        consentedAt: Number(row.consented_at),
        documentVersion: String(row.document_version),
      }),
    )
    await recordAudit(db, {
      actor: c.get('user'),
      action: 'junior.consent_pdf_downloaded',
      targetType: 'hiker',
      targetId: sub,
      details: { consentId: String(row.id), rebuilt: true },
    })
    return new Response(pdf as BodyInit, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="junior-consent-${sub}.pdf"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }
  const object = await c.env.FILES.get(String(row.consent_file_key))
  if (!object) return c.json({ error: 'Consent file is missing from storage.' }, 404)
  await recordAudit(db, {
    actor: c.get('user'),
    action: 'junior.consent_pdf_downloaded',
    targetType: 'hiker',
    targetId: sub,
    details: { consentId: String(row.id) },
  })
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'application/pdf',
      'Content-Disposition': `attachment; filename="junior-consent-${sub}.pdf"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
})

