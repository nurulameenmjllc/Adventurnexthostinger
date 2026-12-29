import type { Env } from './env'
import type { D1Database } from '@cloudflare/workers-types'

export interface NotificationInput {
  recipientSub: string
  recipientRole?: string
  type: string
  title: string
  body?: string
  link?: string
}

/**
 * Create a notification for a specific admin user.
 * Writes to the D1 notifications table. If the DB write fails,
 * the error is logged and null is returned. Callers must handle null.
 */
export async function createNotification(
  db: D1Database,
  input: NotificationInput,
): Promise<string | null> {
  try {
    const id = crypto.randomUUID()
    await db
      .prepare(
        `INSERT INTO notifications (id, recipient_sub, recipient_role, type, title, body, link, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, input.recipientSub, input.recipientRole ?? 'admin', input.type, input.title ?? '', input.body ?? '', input.link ?? '', Date.now())
      .run()
    return id
  } catch (error) {
    console.error('[notifications] could not create notification', error)
    return null
  }
}

/**
 * Notify a specific admin by sub/email.
 * Writes one notification. Does not throw; callers handle errors.
 */
export async function notifySpecificAdmin(
  db: D1Database,
  recipientSub: string,
  input: Omit<NotificationInput, 'recipientSub' | 'recipientRole'>,
): Promise<void> {
  await createNotification(db, {
    recipientSub,
    recipientRole: 'admin',
    type: input.type,
    title: input.title,
    body: input.body,
    link: input.link,
  })
}

/**
 * Unique admin and master admin emails from env.ADMIN_EMAILS,
 * env.MASTER_ADMIN_EMAIL and the site_settings 'admin_emails' key.
 */
export async function collectAdminEmails(db: D1Database, env: Env): Promise<string[]> {
  const emails = new Set<string>()

  if (env.ADMIN_EMAILS) {
    for (const e of env.ADMIN_EMAILS.split(',')) {
      const t = e.trim().toLowerCase()
      if (t) emails.add(t)
    }
  }

  if (env.MASTER_ADMIN_EMAIL) {
    for (const e of env.MASTER_ADMIN_EMAIL.split(',')) {
      const t = e.trim().toLowerCase()
      if (t) emails.add(t)
    }
  }

  // Also check site_settings table for any additional admins.
  try {
    const row = await db.prepare(`SELECT value FROM site_settings WHERE key = 'admin_emails'`).first<{ value: string }>()
    if (row?.value) {
      for (const e of row.value.split(',')) {
        const t = e.trim().toLowerCase()
        if (t) emails.add(t)
      }
    }
  } catch {
    // If we can't read site_settings, we still have the env-sourced emails.
  }

  return [...emails]
}

/**
 * Notify all known admins and master admins.
 * Reads admin emails from env.ADMIN_EMAILS, env.MASTER_ADMIN_EMAIL,
 * and the site_settings 'admin_emails' key.
 * Each admin receives one notification. Best-effort: if any single
 * admin's write fails, others still succeed.
 */
export async function notifyAllAdmins(
  db: D1Database,
  env: Env,
  input: Omit<NotificationInput, 'recipientSub' | 'recipientRole'>,
): Promise<void> {
  // Collect unique admin emails/ids from all sources.
  const emails = await collectAdminEmails(db, env)

  // Write one notification per admin email.
  for (const email of emails) {
    try {
      await createNotification(db, {
        recipientSub: email,
        recipientRole: 'admin',
        type: input.type,
        title: input.title,
        body: input.body,
        link: input.link,
      })
    } catch (error) {
      // Log but continue notifying other admins.
      console.error(`[notifications] could not notify admin ${email}`, error)
    }
  }
}

/** A shared admin notification id, so a request can never create duplicates. */
export function requestNotificationId(requestType: string, requestId: string): string {
  return `req:${requestType}:${requestId}`
}

/** The central page URL that opens one request. */
export function adminRequestLink(requestType: string, requestId: string): string {
  return `/admin/requests?request=${encodeURIComponent(`${requestType}:${requestId}`)}`
}

/**
 * Create or update the one shared admin notification for a request. One row is
 * shared by all Admins and Master Admins, so two Admins cannot see conflicting
 * statuses and the same request can never create duplicate notifications.
 */
export async function upsertRequestNotification(
  db: D1Database,
  input: {
    requestType: string
    requestId: string
    type: string
    title: string
    body?: string
    link?: string
    status?: 'pending' | 'approved' | 'rejected' | 'resolved'
    createdAt?: number
  },
): Promise<string | null> {
  try {
    const id = requestNotificationId(input.requestType, input.requestId)
    const status = input.status ?? 'pending'
    const at = Date.now()
    const createdAt = input.createdAt ?? at
    const link = input.link ?? adminRequestLink(input.requestType, input.requestId)
    const resolvedAt = status === 'pending' ? null : at
    await db
      .prepare(
        `INSERT INTO notifications
           (id, recipient_sub, recipient_role, type, title, body, link, created_at, read_at, request_type, request_id, request_status, resolved_at)
         VALUES (?, 'admins', 'admin', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           type = excluded.type,
           title = excluded.title,
           body = excluded.body,
           link = excluded.link,
           request_status = excluded.request_status,
           resolved_at = excluded.resolved_at,
           read_at = CASE
             WHEN excluded.request_status = 'pending' AND notifications.request_status <> 'pending' THEN NULL
             ELSE notifications.read_at
           END`,
      )
      .bind(
        id,
        input.type,
        input.title,
        input.body ?? '',
        link,
        createdAt,
        input.requestType,
        input.requestId,
        status,
        resolvedAt,
      )
      .run()
    return id
  } catch (error) {
    console.error('[notifications] could not save request notification', error)
    return null
  }
}

/**
 * Generate "attention" notifications for a specific admin.
 * Called when an admin fetches their notifications.
 * Deduplicates by type+title within the last 24 hours to avoid spam.
 *
 * @param db D1Database connection
 * @param recipientSub The admin's sub (email from Freebuff auth)
 */
export async function generateAttentionNotifications(
  db: D1Database,
  recipientSub: string,
): Promise<void> {
  const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000

  // Check for pending achievements.
  try {
    const pending = await db
      .prepare(`SELECT COUNT(*) AS n FROM achievements WHERE status = 'pending' OR status = 'submitted'`)
      .first<{ n: number }>()
    const count = Number(pending?.n ?? 0)
    if (count > 0) {
      const existing = await db
        .prepare(`SELECT id FROM notifications WHERE recipient_sub = ? AND type = 'pending_achievements' AND created_at > ?`)
        .bind(recipientSub, oneDayAgo)
        .first<{ id: string }>()
      if (!existing) {
        await createNotification(db, {
          recipientSub,
          recipientRole: 'admin',
          type: 'pending_achievements',
          title: count === 1 ? `${count} achievement pending approval` : `${count} achievements pending approval`,
          body: 'Review and approve or reject submitted achievements.',
          link: '/achievements?status=pending',
        })
      }
    }
  } catch {
    // achievements table may not exist yet; skip silently.
  }

  // Check for members with incomplete registration.
  try {
    const incomplete = await db
      .prepare(`SELECT COUNT(*) AS n FROM hikers WHERE registration_complete = 0 OR registration_complete IS NULL`)
      .first<{ n: number }>()
    const count = Number(incomplete?.n ?? 0)
    if (count > 0) {
      const existing = await db
        .prepare(`SELECT id FROM notifications WHERE recipient_sub = ? AND type = 'incomplete_registration' AND created_at > ?`)
        .bind(recipientSub, oneDayAgo)
        .first<{ id: string }>()
      if (!existing) {
        await createNotification(db, {
          recipientSub,
          recipientRole: 'admin',
          type: 'incomplete_registration',
          title: count === 1 ? `${count} member with incomplete registration` : `${count} members with incomplete registration`,
          body: 'Members who have not completed their registration details.',
          link: '/admin',
        })
      }
    }
  } catch {
    // hikers table may not exist yet; skip silently.
  }

  // Check for members missing emergency contacts.
  try {
    const missing = await db
      .prepare(`SELECT COUNT(*) AS n FROM hikers WHERE registration_complete = 1 AND (emergency_name IS NULL OR emergency_name = '' OR emergency_phone IS NULL OR emergency_phone = '')`)
      .first<{ n: number }>()
    const count = Number(missing?.n ?? 0)
    if (count > 0) {
      const existing = await db
        .prepare(`SELECT id FROM notifications WHERE recipient_sub = ? AND type = 'missing_emergency' AND created_at > ?`)
        .bind(recipientSub, oneDayAgo)
        .first<{ id: string }>()
      if (!existing) {
        await createNotification(db, {
          recipientSub,
          recipientRole: 'admin',
          type: 'missing_emergency',
          title: count === 1 ? `${count} member missing emergency contacts` : `${count} members missing emergency contacts`,
          body: 'Members who have registered but have not added emergency contact details.',
          link: '/admin',
        })
      }
    }
  } catch {
    // hikers table may not exist yet; skip silently.
  }
}