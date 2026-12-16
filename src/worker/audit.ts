import type { FreebuffUser } from '@freebuff/auth'

export interface AuditActor {
  sub?: string | null
  email?: string | null
}

export interface AuditEntry {
  id: string
  createdAt: number
  actorSub: string | null
  actorEmail: string
  action: string
  targetType: string
  targetId: string
  targetLabel: string | null
  details: string | null
  ip: string | null
  userAgent: string | null
  method: string | null
  path: string | null
  status: number | null
  requestId: string | null
  outcome: string | null
}

export interface AuditInput {
  actor?: AuditActor | FreebuffUser | null
  action: string
  targetType: string
  targetId: string
  targetLabel?: string | null
  details?: string | Record<string, unknown> | unknown[] | null
  ip?: string | null
  userAgent?: string | null
  method?: string | null
  path?: string | null
  status?: number | null
  requestId?: string | null
  outcome?: string | null
}

export const REDACTED = '[REDACTED]'
const MAX_DEPTH = 8
const MAX_STRING = 2000
const MAX_ITEMS = 100
const MAX_DETAILS = 16000

const SECRET_WORDS = new Set([
  'password',
  'passwd',
  'passphrase',
  'passcode',
  'secret',
  'token',
  'authorization',
  'cookie',
  'session',
  'sessionid',
  'credential',
  'credentials',
  'otp',
  'mfa',
  'totp',
  'pin',
  'bearer',
  'jwt',
  'signature',
  'salt',
  'hash',
])

const SECRET_COMPOUNDS = [
  'apikey',
  'accesskey',
  'privatekey',
  'secretkey',
  'signingkey',
  'encryptionkey',
  'clientsecret',
  'passwordhash',
  'resetpassword',
  'newpassword',
  'currentpassword',
  'oldpassword',
  'authtoken',
  'accesstoken',
  'refreshtoken',
  'sessiontoken',
  'sessioncookie',
  'csrftoken',
  'verificationcode',
  'authcode',
  'resetcode',
  'onetime',
]

const PII_WORDS = new Set([
  'email',
  'phone',
  'mobile',
  'whatsapp',
  'address',
  'medical',
  'medicalnotes',
  'allergy',
  'allergies',
  'medication',
  'medications',
  'bloodtype',
  'insurance',
  'insurancepolicy',
  'emergency',
  'guardian',
  'dob',
  'dateofbirth',
  'birthdate',
  'birth',
  'nationality',
  'gender',
])

const PII_COMPOUNDS = [
  'membershipnumber',
  'passportnumber',
  'parentemail',
  'parentphone',
  'parentname',
  'homeaddress',
  'cardnumber',
  'creditcard',
  'bankaccount',
  'iban',
]

function keyParts(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** True when this field name may carry a secret or personal data. */
export function isSensitiveKey(key: string): boolean {
  const parts = keyParts(key)
  const compact = parts.join('')
  if (!compact) return false
  if (parts.some((part) => SECRET_WORDS.has(part) || PII_WORDS.has(part))) return true
  if (SECRET_COMPOUNDS.some((word) => compact.includes(word))) return true
  if (PII_COMPOUNDS.some((word) => compact.includes(word))) return true
  return false
}

/**
 * Mask secrets and personal data in free text before it reaches a log.
 * It protects bearer tokens, JWT values, token query parameters, key=value
 * pairs, email addresses and long hex secrets.
 */
export function redactText(value: string): string {
  let out = value
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`)
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, REDACTED)
  out = out.replace(
    /([?&](?:token|password|passcode|passphrase|secret|session|api[_-]?key|reset[_-]?token|access[_-]?token|refresh[_-]?token|code)=)[^&#\s]*/gi,
    `$1${REDACTED}`,
  )
  out = out.replace(
    /\b(password|passcode|passphrase|secret|token|api[_-]?key|authorization|cookie|session|otp|pin)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;&]+)/gi,
    `$1=${REDACTED}`,
  )
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, REDACTED)
  out = out.replace(/\b[a-f0-9]{32,}\b/gi, REDACTED)
  return out.length > MAX_STRING ? `${out.slice(0, MAX_STRING)}…[truncated]` : out
}

export function redactValue(value: unknown, key: string | null, depth: number, seen: WeakSet<object>): unknown {
  if (key && isSensitiveKey(key)) return REDACTED
  if (value == null) return value
  if (typeof value === 'string') return redactText(value)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  if (depth >= MAX_DEPTH) return '[TRUNCATED]'
  if (typeof value === 'object') {
    if (seen.has(value)) return '[Circular]'
    seen.add(value)
    if (Array.isArray(value)) {
      const items = value.slice(0, MAX_ITEMS).map((item) => redactValue(item, null, depth + 1, seen))
      if (value.length > MAX_ITEMS) items.push('[TRUNCATED]')
      return items
    }
    const out: Record<string, unknown> = {}
    const entries = Object.entries(value as Record<string, unknown>)
    for (const [entryKey, entryValue] of entries.slice(0, MAX_ITEMS)) {
      if (entryKey === '__proto__' || entryKey === 'constructor' || entryKey === 'prototype') continue
      out[entryKey] = redactValue(entryValue, entryKey, depth + 1, seen)
    }
    if (entries.length > MAX_ITEMS) out.truncated = true
    return out
  }
  return redactText(String(value))
}

/** Redact an object value, for structured logs such as error monitoring. */
export function redactObject(value: Record<string, unknown>): Record<string, unknown> {
  const redacted = redactValue(value, null, 0, new WeakSet())
  return redacted && typeof redacted === 'object' && !Array.isArray(redacted)
    ? (redacted as Record<string, unknown>)
    : {}
}

/** Redact an audit details value and turn it into the stored JSON or text. */
export function redactDetails(
  details: string | Record<string, unknown> | unknown[] | null | undefined,
): string | null {
  if (details == null) return null
  if (typeof details === 'string') return redactText(details)
  const redacted = redactValue(details, null, 0, new WeakSet())
  try {
    const text = JSON.stringify(redacted)
    if (text.length <= MAX_DETAILS) return text
    return JSON.stringify({ truncated: true, reason: 'details_too_large' })
  } catch {
    return JSON.stringify({ truncated: true, reason: 'unserializable' })
  }
}

function redactStoredDetails(raw: unknown): string | null {
  if (raw == null) return null
  const text = String(raw)
  try {
    return redactDetails(JSON.parse(text) as Record<string, unknown>)
  } catch {
    return redactText(text)
  }
}

export interface AuditRequestMeta {
  ip: string | null
  userAgent: string | null
  method: string
  path: string
  requestId: string | null
}

/** Request metadata for an audit row. It never includes cookies or query strings. */
export function requestAuditMeta(request: Request): AuditRequestMeta {
  let path = ''
  try {
    path = new URL(request.url).pathname
  } catch {
    path = ''
  }
  const ip =
    request.headers.get('cf-connecting-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    null
  const userAgent = request.headers.get('user-agent')?.trim()
  return {
    ip: ip ? ip.slice(0, 100) : null,
    userAgent: userAgent ? redactText(userAgent).slice(0, 300) : null,
    method: request.method.toUpperCase().slice(0, 10),
    path: redactText(path).slice(0, 500),
    requestId: request.headers.get('cf-ray')?.trim().slice(0, 100) || null,
  }
}

const FULL_COLUMNS = `id, created_at, actor_sub, actor_email, action, target_type, target_id, target_label, details, ip, user_agent, method, path, status, request_id, outcome`
const LEGACY_COLUMNS = `id, created_at, actor_sub, actor_email, action, target_type, target_id, target_label, details`

/** Append one row. Failures are logged but never block the action that triggered them. */
export async function recordAudit(db: D1Database, input: AuditInput): Promise<void> {
  const actor = (input.actor ?? null) as AuditActor | null
  const id = crypto.randomUUID()
  const createdAt = Date.now()
  const actorSub = actor?.sub ?? null
  const actorEmail = (actor?.email ?? '').trim().slice(0, 320) || 'unknown'
  const action = redactText(input.action).slice(0, 120)
  const targetType = redactText(input.targetType).slice(0, 80)
  const targetId = redactText(String(input.targetId ?? '')).slice(0, 300)
  const targetLabel = input.targetLabel ? redactText(input.targetLabel).slice(0, 300) : null
  const details = redactDetails(input.details)
  const legacyBinds = [id, createdAt, actorSub, actorEmail, action, targetType, targetId, targetLabel, details]
  try {
    await db
      .prepare(`INSERT INTO audit_log (${FULL_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        ...legacyBinds,
        input.ip ? String(input.ip).slice(0, 100) : null,
        input.userAgent ? redactText(String(input.userAgent)).slice(0, 300) : null,
        input.method ? String(input.method).toUpperCase().slice(0, 10) : null,
        input.path ? redactText(String(input.path)).slice(0, 500) : null,
        input.status == null || !Number.isFinite(Number(input.status)) ? null : Math.trunc(Number(input.status)),
        input.requestId ? String(input.requestId).slice(0, 100) : null,
        input.outcome ? String(input.outcome).slice(0, 40) : null,
      )
      .run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // A database that has not run the new schema yet still keeps the core row.
    if (/no column named|has no column|no such column/i.test(message)) {
      try {
        await db
          .prepare(`INSERT INTO audit_log (${LEGACY_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(...legacyBinds)
          .run()
        return
      } catch (legacyError) {
        console.error('[audit] could not record entry', action, legacyError)
        return
      }
    }
    console.error('[audit] could not record entry', action, error)
  }
}

export function rowToAuditEntry(row: Record<string, unknown>): AuditEntry {
  return {
    id: String(row.id),
    createdAt: Number(row.created_at),
    actorSub: (row.actor_sub as string | null) ?? null,
    actorEmail: String(row.actor_email ?? 'unknown'),
    action: String(row.action),
    targetType: String(row.target_type),
    targetId: String(row.target_id),
    targetLabel: (row.target_label as string | null) ?? null,
    // Old rows were stored before redaction existed, so redact again on read.
    details: redactStoredDetails(row.details),
    ip: (row.ip as string | null) ?? null,
    userAgent: (row.user_agent as string | null) ?? null,
    method: (row.method as string | null) ?? null,
    path: (row.path as string | null) ?? null,
    status: row.status == null ? null : Number(row.status),
    requestId: (row.request_id as string | null) ?? null,
    outcome: (row.outcome as string | null) ?? null,
  }
}
