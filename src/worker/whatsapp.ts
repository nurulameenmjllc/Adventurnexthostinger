import type { MiddlewareHandler } from 'hono'

import { formatDmyDateTime } from '../shared/date'
import type { AppContext, Env } from './env'

/**
 * Site-change alerts over WhatsApp.
 *
 * Every change a visitor or admin makes is a mutating API request, so one
 * middleware covers the whole site instead of an alert call in every route.
 * The message says what changed in plain words ("New hike added"), adding the
 * item's name when the response carries one, plus who made the change and when.
 * Delivery goes through Sent's v3 HTTP API, which needs no Node runtime:
 * create a WhatsApp template whose body contains `{{message}}`, then set
 * SENT_API_KEY, SENT_TEMPLATE_ID and ADMIN_WHATSAPP_NUMBER as Worker secrets.
 * With any of them unset this is a silent no-op, so local development and a
 * deployment without credentials work exactly as before.
 */

/** Only these methods change something. Reads never notify. */
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** A successful response is the only proof the change was saved. */
function saved(status: number): boolean {
  return status >= 200 && status < 300
}

/**
 * Noise: these paths are tooling rather than site content. A client-error report
 * is already monitored, and an alert for every one would bury the real changes.
 */
const IGNORED_PATHS = new Set(['/api/client-errors', '/api/admin/whatsapp-test'])

type Verbs = { created: string; updated: string; removed: string }

/** Plain-language actions for the resources the site exposes. */
const RESOURCES: Record<string, Verbs> = {
  trips: { created: 'New hike added', updated: 'Hike updated', removed: 'Hike deleted' },
  trails: { created: 'New trail added', updated: 'Trail updated', removed: 'Trail deleted' },
  hikers: { created: 'Member profile added', updated: 'Hiker profile updated', removed: 'Hiker profile deleted' },
  me: { created: 'Profile created', updated: 'Your profile updated', removed: 'Profile updated' },
  avatars: { created: 'Profile photo updated', updated: 'Profile photo updated', removed: 'Profile photo removed' },
  gallery: { created: 'Gallery photo added', updated: 'Gallery photo updated', removed: 'Gallery photo removed' },
  logs: { created: 'Logbook entry added', updated: 'Logbook entry updated', removed: 'Logbook entry removed' },
  reviews: { created: 'Review posted', updated: 'Review updated', removed: 'Review removed' },
  brand: { created: 'Branding updated', updated: 'Branding updated', removed: 'Branding reset' },
  'rss-feeds': { created: 'News feed added', updated: 'News feed updated', removed: 'News feed removed' },
  'site-settings': { created: 'Site content updated', updated: 'Site content updated', removed: 'Site content reset' },
  'site-content': { created: 'Site content updated', updated: 'Site content updated', removed: 'Site content reset' },
  community: { created: 'Community content added', updated: 'Community content updated', removed: 'Community content removed' },
}

/** Sub-resources whose wording would otherwise be too generic. */
const TRIP_PARTS: Record<string, Verbs> = {
  rsvp: { created: 'Hike sign-up added', updated: 'Hike sign-up updated', removed: 'Hike sign-up removed' },
  photos: { created: 'Hike photo added', updated: 'Hike photo updated', removed: 'Hike photo removed' },
  poster: { created: 'Hike poster changed', updated: 'Hike poster changed', removed: 'Hike poster removed' },
  claims: { created: 'Summit claim submitted', updated: 'Summit claim reviewed', removed: 'Summit claim removed' },
}

/** The master-only tools, named by what they actually do. */
const ADMIN_TOOLS: Record<string, Verbs> = {
  backups: { created: 'Database backup created', updated: 'Database backup changed', removed: 'Database backup removed' },
  'duplicate-trips': { created: 'Duplicate hikes merged', updated: 'Duplicate hikes merged', removed: 'Duplicate hikes cleaned up' },
  hikers: { created: 'Member profiles merged', updated: 'Member profiles merged', removed: 'Member profile cleaned up' },
  orphans: { created: 'Orphan records cleaned up', updated: 'Orphan records cleaned up', removed: 'Orphan records cleaned up' },
  logs: { created: 'Logbook repaired', updated: 'Logbook repaired', removed: 'Logbook entry removed' },
  'demo-profiles': { created: 'Demo profiles changed', updated: 'Demo profiles changed', removed: 'Demo profiles removed' },
  trails: { created: 'Trail library updated', updated: 'Trail library updated', removed: 'Trail library updated' },
  promote: { created: 'Admin promoted', updated: 'Admin updated', removed: 'Admin removed' },
  reconciliation: { created: 'Records reconciled', updated: 'Records reconciled', removed: 'Records reconciled' },
}

function verbFor(method: string, verbs: Verbs): string {
  if (method === 'POST') return verbs.created
  if (method === 'DELETE') return verbs.removed
  return verbs.updated
}

/** Turns `PATCH /api/trips/abc` into "Hike updated". */
export function describeChange(method: string, path: string): string {
  const parts = path.split('/').filter(Boolean)
  // parts[0] is always "api" for the paths this middleware sees.
  const resource = parts[1] ?? ''
  const rest = parts.slice(2)

  if (resource === 'admin') {
    const tool = rest[0] ?? ''
    const verbs = ADMIN_TOOLS[tool]
    return verbs ? verbFor(method, verbs) : 'Admin setting changed'
  }

  if (resource === 'trips' && rest.length > 1) {
    const part = rest[1]
    const verbs = TRIP_PARTS[part]
    if (verbs) return verbFor(method, verbs)
  }

  const verbs = RESOURCES[resource]
  if (verbs) return verbFor(method, verbs)

  // Anything new still gets a readable sentence instead of a raw path.
  const label = (resource ? resource.replace(/[-_]/g, ' ') : 'site content').replace(/s$/, '')
  const pretty = label.charAt(0).toUpperCase() + label.slice(1)
  if (method === 'POST') return `New ${label} added`
  if (method === 'DELETE') return `${pretty} removed`
  return `${pretty} updated`
}

const NAME_KEYS = ['title', 'name', 'trailName', 'caption', 'label']
const CONTAINERS = ['trip', 'hiker', 'trail', 'log', 'photo', 'review', 'item', 'event', 'content']

/** Finds the changed item's human name in a JSON response, if there is one. */
function findName(value: unknown, depth = 0): string | null {
  if (!value || typeof value !== 'object' || depth > 3) return null
  const object = value as Record<string, unknown>
  for (const key of CONTAINERS) {
    const inner = object[key]
    if (inner && typeof inner === 'object') {
      const found = findName(inner, depth + 1)
      if (found) return found
    }
  }
  for (const key of NAME_KEYS) {
    const candidate = object[key]
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().slice(0, 80)
  }
  return null
}

/** Reads a cloned response only when it is small JSON; never blocks the caller. */
async function responseItemName(response: Response): Promise<string | null> {
  try {
    if (!(response.headers.get('content-type') ?? '').includes('application/json')) return null
    const length = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(length) && length > 100_000) return null
    return findName(await response.clone().json())
  } catch {
    return null
  }
}

/** The message sent to the admin's phone. Kept short enough for a lock screen. */
export function changeAlertText(input: { actor: string; description: string; at?: number }): string {
  const when = `${formatDmyDateTime(input.at ?? Date.now(), 'Asia/Dubai')} (UAE)`
  return [
    'Adventur Next — website change',
    input.description,
    `by ${input.actor}`,
    when,
  ].join('\n')
}

export type WhatsAppResult =
  | { ok: true }
  | { ok: false; reason: 'not_configured' | 'failed'; message: string }

export async function sendWhatsApp(env: Env, text: string): Promise<WhatsAppResult> {
  return sendWhatsAppTo(env, env.ADMIN_WHATSAPP_NUMBER?.trim() ?? '', text)
}

/**
 * A Sent template, addressed to a member instead of the admin. Used for
 * pre-hike safety reminders and for event notices a member opted into, such as
 * waitlist places, cancellations, changes to a joined hike and heat warnings.
 * `templateId` is explicit because WhatsApp only sends approved templates, and
 * the member template has to be approved for these utility messages.
 */
export interface MemberWhatsAppTarget {
  phone?: string | null
  whatsappOptIn?: boolean | number | null
}

/**
 * A member-facing event notice. It uses the utility template approved for
 * member messages, never the admin change-alert template, and only sends when
 * the member opted in. Callers treat every failure as best-effort.
 */
export async function sendMemberWhatsApp(
  env: Env,
  member: MemberWhatsAppTarget,
  text: string,
): Promise<WhatsAppResult> {
  const phone = member.phone?.trim()
  if (!phone || !member.whatsappOptIn) {
    return { ok: false, reason: 'not_configured', message: 'This member has not opted in to WhatsApp messages.' }
  }
  const template = env.SENT_REMINDER_TEMPLATE_ID?.trim()
  if (!template) {
    return {
      ok: false,
      reason: 'not_configured',
      message: 'Add SENT_REMINDER_TEMPLATE_ID (approved for utility messages) to send member WhatsApp notices.',
    }
  }
  return sendWhatsAppTo(env, phone, text, template)
}

export async function sendWhatsAppTo(
  env: Env,
  to: string,
  text: string,
  templateId = env.SENT_TEMPLATE_ID,
): Promise<WhatsAppResult> {
  const apiKey = env.SENT_API_KEY?.trim()
  const template = templateId?.trim()
  const target = to.trim()
  if (!apiKey || !template || !target) {
    return {
      ok: false,
      reason: 'not_configured',
      message: 'Add SENT_API_KEY and an approved Sent template in Sites → Secrets (plus a recipient number) to send WhatsApp messages.',
    }
  }
  try {
    const response = await fetch('https://api.sent.dm/v3/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        to: [target],
        template: { id: template, parameters: { message: text } },
        channel: ['whatsapp'],
      }),
    })
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300)
      console.error('[whatsapp] send failed', response.status, detail)
      return { ok: false, reason: 'failed', message: `The WhatsApp service rejected the message (${response.status}).` }
    }
    return { ok: true }
  } catch (error) {
    // A notification must never break the request that caused it.
    console.error('[whatsapp] send error', error)
    return { ok: false, reason: 'failed', message: 'Could not reach the WhatsApp service.' }
  }
}

/** Mounted before the API routes, so every change passes through it. */
export function changeAlerts(): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    await next()
    if (!c.req.path.startsWith('/api/')) return
    if (!MUTATING_METHODS.has(c.req.method)) return
    if (IGNORED_PATHS.has(c.req.path)) return
    if (!saved(c.res.status)) return

    let actor = 'visitor'
    try {
      const user = c.get('user')
      if (user?.email) actor = user.email
    } catch {
      // Public routes have no session; "visitor" is the right label there.
    }

    const method = c.req.method
    const path = c.req.path
    // Clone before scheduling: the original response is still being returned.
    const snapshot = c.res.clone()
    const notify = async () => {
      const name = await responseItemName(snapshot)
      const description = describeChange(method, path)
      await sendWhatsApp(c.env, changeAlertText({ actor, description: name ? `${description}: ${name}` : description }))
    }

    try {
      c.executionCtx.waitUntil(notify())
    } catch (error) {
      // No ExecutionContext (tests, unusual hosts): send inline rather than drop.
      console.error('[whatsapp] no execution context, sending inline', error)
      await notify()
    }
  }
}
