import { formatDmyDate } from '../shared/date'
import { masterEmails } from './admin'
import { now } from './db'
import { sendEmail } from './email'
import type { Env } from './env'

/**
 * The weekly "who still has no emergency contact" digest for the master admin.
 *
 * This host has no cron trigger, so the schedule is driven by traffic: every
 * API request offers to check, the check is throttled per isolate, and a send
 * is further gated to at most one per week by a row in `digest_state`. If the
 * site is never visited the digest waits; it never sends twice in a week.
 */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const CHECK_INTERVAL_MS = 60 * 60 * 1000
const STATE_KEY = 'missing-emergency'

/** Anyone a hike leader could not reach in an emergency. */
export const MISSING_EMERGENCY_SQL = `
  SELECT h.sub, h.name, h.home_base AS homeBase,
    COALESCE(h.emergency_name, '') AS emergencyName,
    COALESCE(h.emergency_phone, '') AS emergencyPhone,
    COALESCE(h.emergency_relation, '') AS emergencyRelation
  FROM hikers h
  WHERE h.emergency_name IS NULL OR h.emergency_name = ''
     OR h.emergency_phone IS NULL OR h.emergency_phone = ''
  ORDER BY h.name COLLATE NOCASE
  LIMIT 200`

export interface MissingEmergencyItem {
  sub: string
  name: string
  homeBase: string | null
  emergencyName: string
  emergencyPhone: string
  emergencyRelation: string
  isMissingName: boolean
  isMissingPhone: boolean
}

/** The report itself, shared by the admin API and the digest so they cannot drift. */
export async function missingEmergencyReport(db: D1Database): Promise<MissingEmergencyItem[]> {
  const rows = await db.prepare(MISSING_EMERGENCY_SQL).all<Record<string, unknown>>()
  return (rows.results ?? []).map((row) => {
    const emergencyName = String(row.emergencyName ?? '')
    const emergencyPhone = String(row.emergencyPhone ?? '')
    return {
      sub: String(row.sub),
      name: String(row.name),
      homeBase: (row.homeBase as string | null) ?? null,
      emergencyName,
      emergencyPhone,
      emergencyRelation: String(row.emergencyRelation ?? ''),
      isMissingName: !emergencyName,
      isMissingPhone: !emergencyPhone,
    }
  })
}

function missingList(item: MissingEmergencyItem): string {
  const missing = [item.isMissingName ? 'name' : null, item.isMissingPhone ? 'phone number' : null].filter(Boolean)
  return missing.join(' and ')
}

/** Plain-text digest. Kept pure so the wording is testable without an email service. */
export function missingEmergencyDigest(
  items: MissingEmergencyItem[],
  sentAt: number,
  origin?: string,
): { subject: string; text: string } {
  const day = formatDmyDate(sentAt, 'Asia/Dubai')
  const report = origin ? `${origin.replace(/\/$/, '')}/admin/dashboard` : null

  if (items.length === 0) {
    return {
      subject: 'Emergency contacts: everyone is covered',
      text: [
        `Weekly check, ${day}`,
        '',
        'Every member has an emergency contact name and phone number on file.',
        '',
        'This is the weekly emergency-contact digest for the master admin.',
      ].join('\n'),
    }
  }

  const lines = items.map(
    (item) => `- ${item.name}${item.homeBase ? ` — ${item.homeBase}` : ''}: missing ${missingList(item)}`,
  )
  return {
    subject: `Emergency contacts: ${items.length} hiker${items.length === 1 ? '' : 's'} to follow up`,
    text: [
      `Weekly check, ${day}`,
      '',
      `${items.length} member${items.length === 1 ? ' has' : 's have'} no complete emergency contact on file. A hike leader needs a name and phone number for every hiker, so please follow up:`,
      '',
      ...lines,
      ...(report ? ['', `Open the report: ${report}`] : []),
      '',
      'Hikers can fill this in themselves under Settings → Safety, or you can complete it on their profile.',
      'This digest is sent at most once a week to the master admins.',
    ].join('\n'),
  }
}

export type DigestResult =
  | { sent: true; count: number }
  | { sent: false; reason: 'already-sent' | 'no-master-admin' | 'not_configured' | 'failed'; count?: number }

/**
 * Sends the digest if a week has passed since the last one. `force` skips the
 * week check (used by tests and by a manual trigger).
 */
export async function sendMissingEmergencyDigest(
  env: Env,
  db: D1Database,
  options: { force?: boolean } = {},
): Promise<DigestResult> {
  const t = now()
  const last = await db
    .prepare(`SELECT last_sent_at FROM digest_state WHERE key = ?`)
    .bind(STATE_KEY)
    .first<{ last_sent_at: number }>()
  if (!options.force && last && t - Number(last.last_sent_at) < WEEK_MS) {
    return { sent: false, reason: 'already-sent' }
  }

  // Every configured master receives the digest, so a retired mailbox does not
  // silently swallow the weekly safety report.
  const to = Array.from(masterEmails(env))
  if (!to.length) return { sent: false, reason: 'no-master-admin' }

  const items = await missingEmergencyReport(db)
  const { subject, text } = missingEmergencyDigest(items, t, env.APP_ORIGIN)
  const result = await sendEmail(env, { to, subject, text })
  if (!result.ok) return { sent: false, reason: result.reason, count: items.length }

  await db
    .prepare(
      `INSERT INTO digest_state (key, last_sent_at) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET last_sent_at = excluded.last_sent_at`,
    )
    .bind(STATE_KEY, t)
    .run()
  return { sent: true, count: items.length }
}

// Isolates are short-lived, so this only keeps one request burst from each
// isolate hitting D1 for the schedule row.
let lastCheckAt = 0

/** Called after an API request; never throws into the response. */
export async function maybeSendWeeklyDigest(env: Env, db: D1Database): Promise<void> {
  if (!masterEmails(env).size || !env.RESEND_API_KEY) return
  const t = Date.now()
  if (t - lastCheckAt < CHECK_INTERVAL_MS) return
  lastCheckAt = t
  try {
    const result = await sendMissingEmergencyDigest(env, db)
    if (result.sent) console.log('[digest] sent the missing-emergency digest', result.count)
  } catch (error) {
    console.error('[digest] could not send the missing-emergency digest', error)
    lastCheckAt = 0
  }
}
