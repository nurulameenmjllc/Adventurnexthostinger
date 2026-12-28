import { Hono } from 'hono'

import { adminGuard } from '../admin'
import type { AppContext } from '../env'
import { now } from '../db'
import {
  adminRequestStatusLabel,
  ADMIN_REQUEST_TYPE_LABEL,
  type AdminNotificationItem,
  type AdminRequestCentreData,
  type AdminRequestCounts,
  type AdminRequestItem,
  type AdminRequestStatus,
  type AdminRequestType,
} from '../../shared/admin-requests'
import { decidePastHikeClaim, decideAttendanceVerification, changeAttendanceVerification } from './trips'

export const adminRequests = new Hono<AppContext>()

const REQUEST_TYPES: AdminRequestType[] = ['hike_credit', 'join_request', 'achievement', 'attendance_verification']

function asRequestType(value: unknown): AdminRequestType | null {
  return typeof value === 'string' && (REQUEST_TYPES as string[]).includes(value) ? (value as AdminRequestType) : null
}

function asRequestStatus(value: unknown): AdminRequestStatus | null {
  if (value === 'pending' || value === 'approved' || value === 'rejected' || value === 'resolved') return value
  return null
}

function mapHikeClaimStatus(raw: unknown): AdminRequestStatus {
  if (raw === 'accepted' || raw === 'approved') return 'approved'
  if (raw === 'rejected') return 'rejected'
  return 'pending'
}

function mapJoinStatus(raw: unknown): AdminRequestStatus {
  if (raw === 'pending') return 'pending'
  if (raw === 'rejected') return 'rejected'
  return 'approved'
}

function emptyCounts(): AdminRequestCounts {
  return {
    all: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    resolved: 0,
    byType: { hike_credit: 0, join_request: 0, achievement: 0, attendance_verification: 0 },
    pendingByType: { hike_credit: 0, join_request: 0, achievement: 0, attendance_verification: 0 },
  }
}

function countItems(items: AdminRequestItem[]): AdminRequestCounts {
  const counts = emptyCounts()
  for (const item of items) {
    counts.all += 1
    counts[item.status] += 1
    counts.byType[item.type] += 1
    if (item.status === 'pending') counts.pendingByType[item.type] += 1
  }
  return counts
}

type CentreUser = { sub?: string | null; email?: string | null }

/**
 * The one read used by both the Admin Requests & Notifications Centre and the
 * bell. Both surfaces use the same request rows and the same shared request
 * notification rows, so their statuses never disagree.
 */
export async function loadAdminRequestCentre(
  db: D1Database,
  user: CentreUser,
  filters: { status?: string | null; type?: string | null } = {},
): Promise<AdminRequestCentreData> {
  const [claimRows, joinRows, achievementRows, attendanceVerificationRows, notificationRows] = await Promise.all([
        db.prepare(
        `SELECT c.id, c.trip_id, c.hiker_sub, c.status, c.created_at, c.reviewed_at, c.reviewed_by,
                h.name AS hiker_name, h.membership_number, h.email AS hiker_email,
                p.title AS trip_title, p.meet_at AS trip_meet_at, p.status AS trip_status,
                t.name AS trail_name, t.region AS trail_region,
                EXISTS(SELECT 1 FROM logs l WHERE l.trip_id = c.trip_id AND l.hiker_sub = c.hiker_sub) AS has_log
         FROM ascent_claims c
         LEFT JOIN hikers h ON h.sub = c.hiker_sub
         LEFT JOIN trips p ON p.id = c.trip_id
         LEFT JOIN trails t ON t.id = p.trail_id
         WHERE c.request_type = 'hike_credit' OR c.request_type IS NULL
         ORDER BY c.created_at DESC LIMIT 400`,
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT r.id, r.trip_id, r.hiker_sub, r.status, r.note, r.created_at,
                h.name AS hiker_name, h.membership_number, h.email AS hiker_email,
                p.title AS trip_title, p.meet_at AS trip_meet_at, p.status AS trip_status, p.approval_required,
                t.name AS trail_name, t.region AS trail_region
         FROM rsvps r
         LEFT JOIN hikers h ON h.sub = r.hiker_sub
         LEFT JOIN trips p ON p.id = r.trip_id
         LEFT JOIN trails t ON t.id = p.trail_id
         WHERE r.status IN ('pending', 'rejected')
            OR (COALESCE(p.approval_required, 0) = 1 AND r.status IN ('accepted', 'checked_in', 'waiting'))
         ORDER BY r.created_at DESC LIMIT 400`,
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT a.id, a.title, a.category, a.status, a.created_at,
                h.sub AS hiker_sub, h.name AS hiker_name, h.membership_number, h.email AS hiker_email
         FROM achievements a
         LEFT JOIN hikers h ON h.sub = a.author_sub
         WHERE a.status IN ('pending', 'submitted')
         ORDER BY a.created_at DESC LIMIT 200`,
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT v.id, v.trip_id, v.hiker_sub, v.status, v.note, v.created_at, v.reviewed_at, v.reviewed_by,
                h.name AS hiker_name, h.membership_number, h.email AS hiker_email,
                p.title AS trip_title, p.meet_at AS trip_meet_at, p.status AS trip_status,
                t.name AS trail_name, t.region AS trail_region
         FROM ascent_claims v
         LEFT JOIN hikers h ON h.sub = v.hiker_sub
         LEFT JOIN trips p ON p.id = v.trip_id
         LEFT JOIN trails t ON t.id = p.trail_id
         WHERE v.request_type = 'attendance_verification'
         ORDER BY v.created_at DESC LIMIT 400`,
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT id, type, title, body, link, created_at, read_at, request_type, request_id, request_status, resolved_at
         FROM notifications n
         WHERE recipient_role = 'admin'
           AND (
             recipient_sub = 'admins'
             OR lower(recipient_sub) = lower(?)
             OR recipient_sub = ?
             OR request_type IS NOT NULL
           )
           AND (
             request_type IS NULL
             OR request_type <> 'attendance_verification'
             OR EXISTS (
               SELECT 1 FROM ascent_claims c
               WHERE c.id = n.request_id AND c.request_type = 'attendance_verification'
             )
           )
         ORDER BY created_at DESC LIMIT 300`,
      )
      .bind(user.email ?? '', user.sub ?? '')
      .all<Record<string, unknown>>(),
  ])

  const items: AdminRequestItem[] = []

  for (const row of claimRows.results ?? []) {
    const status = mapHikeClaimStatus(row.status)
    const id = String(row.id)
    const membership = (row.membership_number as string | null) ?? null
    const email = (row.hiker_email as string | null) ?? null
    const memberName = (row.hiker_name as string | null) ?? 'Unknown member'
    const tripTitle = (row.trip_title as string | null) ?? 'Hike not found'
    const details = [
      { label: 'Membership number', value: membership ?? 'Not set' },
      { label: 'Member email', value: email ?? 'Not set' },
      { label: 'Hike', value: tripTitle },
      { label: 'Trail', value: [row.trail_name, row.trail_region].filter(Boolean).join(' · ') || 'Not set' },
      { label: 'Hike status', value: String(row.trip_status ?? 'unknown') },
      { label: 'Already in hike history', value: Number(row.has_log ?? 0) === 1 ? 'Yes' : 'No' },
    ]
    if (row.reviewed_by) details.push({ label: 'Reviewed by', value: String(row.reviewed_by) })
    items.push({
      key: `hike_credit:${id}`,
      type: 'hike_credit',
      typeLabel: ADMIN_REQUEST_TYPE_LABEL.hike_credit,
      id,
      status,
      statusLabel: adminRequestStatusLabel(status),
      member: { sub: String(row.hiker_sub), name: memberName, membershipNumber: membership, email },
      record: {
        kind: 'hike',
        id: String(row.trip_id),
        title: tripTitle,
        subtitle: [row.trail_name, row.trail_region].filter(Boolean).join(' · ') || null,
        date: row.trip_meet_at == null ? null : Number(row.trip_meet_at),
        link: `/schedule/${encodeURIComponent(String(row.trip_id))}`,
      },
      submittedAt: Number(row.created_at),
      reviewedAt: row.reviewed_at == null ? null : Number(row.reviewed_at),
      reviewedBy: (row.reviewed_by as string | null) ?? null,
      details,
      canApprove: status === 'pending',
      canReject: status === 'pending',
    })
  }

  for (const row of joinRows.results ?? []) {
    const status = mapJoinStatus(row.status)
    const id = String(row.id)
    const membership = (row.membership_number as string | null) ?? null
    const email = (row.hiker_email as string | null) ?? null
    const memberName = (row.hiker_name as string | null) ?? 'Unknown member'
    const tripTitle = (row.trip_title as string | null) ?? 'Hike not found'
    const details = [
      { label: 'Membership number', value: membership ?? 'Not set' },
      { label: 'Member email', value: email ?? 'Not set' },
      { label: 'Hike', value: tripTitle },
      { label: 'Trail', value: [row.trail_name, row.trail_region].filter(Boolean).join(' · ') || 'Not set' },
      { label: 'Hike status', value: String(row.trip_status ?? 'unknown') },
      { label: 'Current place status', value: String(row.status ?? 'unknown') },
    ]
    if (row.note) details.push({ label: 'Member note', value: String(row.note) })
    items.push({
      key: `join_request:${id}`,
      type: 'join_request',
      typeLabel: ADMIN_REQUEST_TYPE_LABEL.join_request,
      id,
      status,
      statusLabel: adminRequestStatusLabel(status),
      member: { sub: String(row.hiker_sub), name: memberName, membershipNumber: membership, email },
      record: {
        kind: 'hike',
        id: String(row.trip_id),
        title: tripTitle,
        subtitle: [row.trail_name, row.trail_region].filter(Boolean).join(' · ') || null,
        date: row.trip_meet_at == null ? null : Number(row.trip_meet_at),
        link: `/schedule/${encodeURIComponent(String(row.trip_id))}`,
      },
      submittedAt: Number(row.created_at),
      reviewedAt: status === 'pending' ? null : Number(row.created_at),
      reviewedBy: null,
      details,
      canApprove: status === 'pending',
      canReject: status === 'pending',
    })
  }

  for (const row of achievementRows.results ?? []) {
    const id = String(row.id)
    const membership = (row.membership_number as string | null) ?? null
    const email = (row.hiker_email as string | null) ?? null
    const memberName = (row.hiker_name as string | null) ?? 'Unknown member'
    items.push({
      key: `achievement:${id}`,
      type: 'achievement',
      typeLabel: ADMIN_REQUEST_TYPE_LABEL.achievement,
      id,
      status: 'pending',
      statusLabel: adminRequestStatusLabel('pending'),
      member: { sub: String(row.hiker_sub ?? ''), name: memberName, membershipNumber: membership, email },
      record: {
        kind: 'achievement',
        id,
        title: String(row.title ?? 'Adventure Story'),
        subtitle: row.category == null ? null : String(row.category),
        date: null,
        link: `/achievements/${encodeURIComponent(id)}`,
      },
      submittedAt: Number(row.created_at),
      reviewedAt: null,
      reviewedBy: null,
      details: [
        { label: 'Membership number', value: membership ?? 'Not set' },
        { label: 'Member email', value: email ?? 'Not set' },
        { label: 'Story category', value: String(row.category ?? 'Not set') },
      ],
      canApprove: true,
      canReject: true,
    })
  }

  // Attendance verification requests: member clicked "I Was on This Hike"
  // and the request is pending admin review.
  for (const row of attendanceVerificationRows.results ?? []) {
    const rawStatus = String(row.status ?? '')
    const status = rawStatus === 'accepted' || rawStatus === 'approved'
      ? 'approved'
      : rawStatus === 'rejected' || rawStatus === 'revoked'
        ? 'rejected'
        : 'pending'
    const id = String(row.id)
    const membership = (row.membership_number as string | null) ?? null
    const email = (row.hiker_email as string | null) ?? null
    const memberName = (row.hiker_name as string | null) ?? 'Unknown member'
    const tripTitle = (row.trip_title as string | null) ?? 'Hike not found'
    const details = [
      { label: 'Membership number', value: membership ?? 'Not set' },
      { label: 'Member email', value: email ?? 'Not set' },
      { label: 'Hike', value: tripTitle },
      { label: 'Trail', value: [row.trail_name, row.trail_region].filter(Boolean).join(' · ') || 'Not set' },
      { label: 'Hike status', value: String(row.trip_status ?? 'unknown') },
    ]
    if (row.note) {
      details.push({
        label:
          rawStatus === 'revoked'
            ? 'Revoked reason'
            : rawStatus === 'rejected'
              ? 'Rejection reason'
              : 'Admin note',
        value: String(row.note),
      })
    }
    items.push({
      key: `attendance_verification:${id}`,
      type: 'attendance_verification',
      typeLabel: ADMIN_REQUEST_TYPE_LABEL.attendance_verification,
      id,
      status,
      statusLabel: adminRequestStatusLabel(status),
      member: { sub: String(row.hiker_sub), name: memberName, membershipNumber: membership, email },
      record: {
        kind: 'hike',
        id: String(row.trip_id),
        title: tripTitle,
        subtitle: [row.trail_name, row.trail_region].filter(Boolean).join(' · ') || null,
        date: row.trip_meet_at == null ? null : Number(row.trip_meet_at),
        link: `/schedule/${encodeURIComponent(String(row.trip_id))}`,
      },
      submittedAt: Number(row.created_at),
      reviewedAt: row.reviewed_at == null ? null : Number(row.reviewed_at),
      reviewedBy: (row.reviewed_by as string | null) ?? null,
      details,
      canApprove: status === 'pending',
      canReject: status === 'pending',
      canRevoke: status === 'approved',
    })
  }

  const counts = countItems(items)
  const statusFilter = filters.status && filters.status !== 'all' ? asRequestStatus(filters.status) : null
  const typeFilter = asRequestType(filters.type)

  const filteredItems = items.filter((item) => {
    // Past-hike credit requests stay visible regardless of the status filter:
    // a reviewed request is still part of the centre's history and must not
    // disappear behind a pending filter. Attendance verification follows the
    // standard status filter.
    if (item.type !== 'hike_credit' && statusFilter && item.status !== statusFilter) return false
    if (typeFilter && item.type !== typeFilter) return false
    return true
  })

  const notifications: AdminNotificationItem[] = (notificationRows.results ?? []).map((row) => ({
    id: String(row.id),
    type: String(row.type ?? 'admin_notice'),
    title: String(row.title ?? ''),
    body: (row.body as string | null) ?? null,
    link: (row.link as string | null) ?? null,
    createdAt: Number(row.created_at),
    readAt: row.read_at == null ? null : Number(row.read_at),
    resolvedAt: row.resolved_at == null ? null : Number(row.resolved_at),
    requestType: asRequestType(row.request_type),
    requestId: (row.request_id as string | null) ?? null,
    requestStatus: asRequestStatus(row.request_status),
  }))

  const filteredNotifications = notifications.filter((n) => {
    if (typeFilter && n.requestType !== typeFilter) return false
    if (!statusFilter) return true
    // Past-hike credit request notifications stay visible regardless of the
    // status filter, matching the claim rows above.
    if (n.requestType === 'hike_credit') return true
    if (statusFilter === 'pending') return n.requestStatus === 'pending' || (!n.requestType && !n.resolvedAt)
    if (statusFilter === 'resolved') return n.resolvedAt != null || n.requestStatus === 'resolved'
    return n.requestStatus === statusFilter
  })

  return { items: filteredItems, notifications: filteredNotifications, counts }
}

// GET /api/admin/requests - the whole centre, optionally filtered.
adminRequests.get('/', async (c) => {
  const denied = adminGuard(c, false)
  if (denied) return denied
  const data = await loadAdminRequestCentre(c.get('db'), c.get('user'), {
    status: c.req.query('status'),
    type: c.req.query('type'),
  })
  return c.json(data)
})

// GET /api/admin/requests/summary - lightweight pending count for the bell badge.
adminRequests.get('/summary', async (c) => {
  const denied = adminGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const [claims, joins, achievements, attendanceVerifications] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE request_type = 'hike_credit' AND status = 'pending'`).first<{ n: number }>(),
    db.prepare(`SELECT COUNT(*) AS n FROM rsvps WHERE status = 'pending'`).first<{ n: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS n FROM achievements WHERE status IN ('pending', 'submitted')`)
      .first<{ n: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE request_type = 'attendance_verification' AND status = 'pending'`)
      .first<{ n: number }>(),
  ])
  const pendingByType = {
    hike_credit: Number(claims?.n ?? 0),
    join_request: Number(joins?.n ?? 0),
    achievement: Number(achievements?.n ?? 0),
    attendance_verification: Number(attendanceVerifications?.n ?? 0),
  }
  const pendingCount = pendingByType.hike_credit + pendingByType.join_request + pendingByType.achievement + pendingByType.attendance_verification
  return c.json({ pendingCount, pendingByType })
})

// PATCH /api/admin/requests/:type/:id - approve or reject a request.
adminRequests.patch('/:type/:id', async (c) => {
  const denied = adminGuard(c)
  if (denied) return denied
  const type = asRequestType(c.req.param('type'))
  const id = c.req.param('id')
  const body = (await c.req.json().catch(() => ({}))) as { action?: string; reason?: string; status?: string }
  const action = body.action
  if (action !== 'approve' && action !== 'reject' && action !== 'revoke' && action !== 'correct') {
    return c.json({ error: 'Choose approve, reject, revoke or correct.' }, 400)
  }
  if (type !== 'hike_credit' && type !== 'attendance_verification') {
    return c.json(
      {
        error: 'use_record_action',
        message: 'Use the related hike or Adventure Story action for this request type.',
      },
      400,
    )
  }
  const db = c.get('db')

  if (type === 'hike_credit') {
    if (action === 'revoke' || action === 'correct') {
      return c.json(
        { error: 'unsupported_action', message: 'Only an approved attendance verification can be revoked or corrected.' },
        400,
      )
    }
    const claim = await db
      .prepare(`SELECT trip_id, hiker_sub, status FROM ascent_claims WHERE id = ? AND request_type = 'hike_credit'`)
      .bind(id)
      .first<{ trip_id: string; hiker_sub: string; status: string }>()
    if (!claim) return c.json({ error: 'not_found', message: 'That request was not found.' }, 404)
    if (claim.status !== 'pending') {
      const pastStatus =
        claim.status === 'accepted' || claim.status === 'approved'
          ? 'approved'
          : claim.status === 'revoked'
            ? 'revoked'
            : 'rejected'
      return c.json({ error: 'already_reviewed', message: `This request was already ${pastStatus}.` }, 409)
    }
    const result = await decidePastHikeClaim(
      db,
      c.env,
      c.get('user'),
      claim.trip_id,
      claim.hiker_sub,
      action === 'approve' ? 'accepted' : 'rejected',
    )
    if (!result.ok) return c.json({ error: result.error, ...(result.message ? { message: result.message } : {}) }, result.httpStatus as 400)
    return c.json({ ok: true, status: result.status === 'accepted' ? 'approved' : 'rejected', reviewedAt: result.reviewedAt, reviewedBy: result.reviewedBy })
  }

  // attendance_verification
  if (action === 'revoke' || action === 'correct') {
    const result = await changeAttendanceVerification(
      db,
      c.env,
      c.get('user'),
      id,
      action === 'revoke'
        ? { action: 'revoke', reason: String(body.reason ?? '') }
        : { action: 'correct', reason: String(body.reason ?? ''), status: String(body.status ?? '') },
    )
    if (!result.ok) return c.json({ error: result.error, ...(result.message ? { message: result.message } : {}) }, result.httpStatus as 400)
    return c.json({
      ok: true,
      status: result.status,
      reviewedAt: result.reviewedAt,
      reviewedBy: result.reviewedBy,
      attendance: result.attendance,
      badgesRevoked: result.badgesRevoked,
      hallAwardsRevoked: result.hallAwardsRevoked,
    })
  }
  const request = await db
    .prepare(`SELECT trip_id, hiker_sub, status FROM ascent_claims WHERE request_type = 'attendance_verification' AND id = ?`)
    .bind(id)
    .first<{ trip_id: string; hiker_sub: string; status: string }>()
  if (!request) return c.json({ error: 'not_found', message: 'That request was not found.' }, 404)
  if (request.status !== 'pending') {
    const pastStatus =
      request.status === 'accepted' || request.status === 'approved'
        ? 'approved'
        : request.status === 'revoked'
          ? 'revoked'
          : 'rejected'
    return c.json({ error: 'already_reviewed', message: `This request was already ${pastStatus}.` }, 409)
  }
  const result = await decideAttendanceVerification(
    db,
    c.env,
    c.get('user'),
    request.trip_id,
    request.hiker_sub,
    action === 'approve' ? 'accepted' : 'rejected',
    action === 'reject' && typeof body.reason === 'string' ? body.reason : null,
  )
  if (!result.ok) return c.json({ error: result.error, ...(result.message ? { message: result.message } : {}) }, result.httpStatus as 400)
  return c.json({ ok: true, status: result.status === 'accepted' ? 'approved' : 'rejected', reviewedAt: result.reviewedAt, reviewedBy: result.reviewedBy })
})

async function findVisibleAdminNotification(db: D1Database, id: string, user: CentreUser): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare(
      `SELECT id, recipient_sub, recipient_role, request_type, request_id, request_status, read_at, resolved_at
       FROM notifications WHERE id = ?`,
    )
    .bind(id)
    .first<Record<string, unknown>>()
  if (!row) return null
  if (String(row.recipient_role) !== 'admin') return null
  const recipient = String(row.recipient_sub ?? '').toLowerCase()
  const email = String(user.email ?? '').trim().toLowerCase()
  const sub = String(user.sub ?? '')
  const visible = recipient === 'admins' || recipient === email || String(row.recipient_sub ?? '') === sub || row.request_type != null
  return visible ? row : null
}

// PATCH /api/admin/requests/notifications/:id/read - mark read only. The
// underlying request stays pending and still counts on the bell.
adminRequests.patch('/notifications/:id/read', async (c) => {
  const denied = adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const id = c.req.param('id')
  const row = await findVisibleAdminNotification(db, id, c.get('user'))
  if (!row) return c.json({ error: 'not_found', message: 'Notification not found.' }, 404)
  await db.prepare(`UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?`).bind(now(), id).run()
  return c.json({ ok: true })
})

// PATCH /api/admin/requests/notifications/:id/resolve - resolve a general
// notification. A request-linked notification cannot be resolved before the
// request itself is approved or rejected.
adminRequests.patch('/notifications/:id/resolve', async (c) => {
  const denied = adminGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const id = c.req.param('id')
  const row = await findVisibleAdminNotification(db, id, c.get('user'))
  if (!row) return c.json({ error: 'not_found', message: 'Notification not found.' }, 404)
  if (row.request_type != null && row.request_status === 'pending') {
    return c.json(
      {
        error: 'request_pending',
        message: 'Respond to the request first. Resolving or reading the notification does not decide the request.',
      },
      409,
    )
  }
  if (row.resolved_at == null) {
    const at = now()
    await db
      .prepare(`UPDATE notifications SET resolved_at = ?, read_at = COALESCE(read_at, ?) WHERE id = ?`)
      .bind(at, at, id)
      .run()
  }
  return c.json({ ok: true })
})
