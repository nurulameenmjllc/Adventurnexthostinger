export interface AdminEnvConfig {
  ADMIN_EMAILS?: string
  MASTER_ADMIN_EMAIL?: string
}

export type AdminEnvName = 'ADMIN_EMAILS' | 'MASTER_ADMIN_EMAIL'

function hasConfiguredEmail(value: string | null | undefined): boolean {
  return Boolean(value && value.split(',').some((part) => part.trim() !== ''))
}

/**
 * Lists administrator variables that are missing or blank.
 *
 * It returns variable names only. It never returns a value and never suggests
 * or substitutes a default email address.
 */
export function missingAdminEnvVariables(env: AdminEnvConfig): AdminEnvName[] {
  const missing: AdminEnvName[] = []
  if (!hasConfiguredEmail(env.ADMIN_EMAILS)) missing.push('ADMIN_EMAILS')
  if (!hasConfiguredEmail(env.MASTER_ADMIN_EMAIL)) missing.push('MASTER_ADMIN_EMAIL')
  return missing
}

/** Clear startup messages for missing administrator variables. Values are never printed. */
export function missingAdminEnvWarnings(env: AdminEnvConfig): string[] {
  return missingAdminEnvVariables(env).map(
    (name) =>
      `[server] WARNING: ${name} is not set or is blank. No default administrator email is used. Set ${name} in the host environment with owner approval.`,
  )
}
