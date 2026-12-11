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
}

export interface AuditInput {
  actor?: AuditActor | FreebuffUser | null
  action: string
  targetType: string
  targetId: string
  targetLabel?: string | null
  details?: string | Record<string, unknown> | null
}

/** Append one row. Failures are logged but never block the action that triggered them. */
export async function recordAudit(db: D1Database, input: AuditInput): Promise<void> {
  const actor = (input.actor ?? null) as AuditActor | null
  try {
    await db
      .prepare(
        `INSERT INTO audit_log (id, created_at, actor_sub, actor_email, action, target_type, target_id, target_label, details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        Date.now(),
        actor?.sub ?? null,
        (actor?.email ?? '').trim() || 'unknown',
        input.action,
        input.targetType,
        input.targetId,
        input.targetLabel ?? null,
        typeof input.details === 'string' || input.details == null
          ? (input.details ?? null)
          : JSON.stringify(input.details),
      )
      .run()
  } catch (error) {
    console.error('[audit] could not record entry', input.action, error)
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
    details: (row.details as string | null) ?? null,
  }
}
