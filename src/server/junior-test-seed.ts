// Test-only seed for a local test database.
//
// This file is never called by the server and never by the Worker. It runs
// only when a person runs the built tool by hand:
//
//   node dist-server/junior-test-seed.mjs --data-dir <test-folder>
//
// It makes three fixed test people in the database file it is pointed at:
//
//   - Test Parent (test-parent) — an adult with a local sign-in. The sign-in
//     password is fixed so a test can type it: TestPass12345.
//   - Test Junior Approved (test-junior-approved) — a Junior Hiker with status
//     approved and one signed consent row, plus the signed PDF file the
//     download pages serve. The PDF download works with no hand signing.
//   - Test Junior Pending (test-junior-pending) — a Junior Hiker with status
//     pending_parent_approval and one live approval link. The tool prints the
//     link once. The link is single-use and lasts 7 days, like a real one.
//
// Safety: the seed refuses to run unless the database file name contains
// "test" (for example test.db) and the app address is a local one. That stops
// the fixed accounts and the fixed password from ever landing on the live
// database by a slip. Run it again any time: it updates the same three people
// and prints a fresh pending link. Old pending links are spent first.
//
// Usage:
//   node dist-server/junior-test-seed.mjs --data-dir <test-folder>
//
// Settings (environment): DATA_DIR, DB_PATH, FILES_DIR (same as the server).
// APP_ORIGIN sets the address in the printed link. Default is
// http://localhost:3000. The server must use the same APP_ORIGIN, or the
// printed link points at the wrong place.

import { basename, join, resolve } from 'node:path'

import { ensureSchema } from '../worker/db'
import { JUNIOR_CONSENT_VERSION } from '../shared/junior'
import { buildConsentPdf, consentPdfLines, mintJuniorToken } from '../worker/junior'
import { hashPassword } from '../worker/local-auth'
import { openSqliteDatabase } from './sqlite-db'
import { openFileStore } from './file-store'
import { DAY_MS, dateYearsAgo } from '../worker/test-d1'
export const PARENT_SUB = 'test-parent'
export const APPROVED_SUB = 'test-junior-approved'
export const PENDING_SUB = 'test-junior-pending'
export const APPROVED_CONSENT_ID = 'test-consent-approved'
export const GUARDIAN_EMAIL = 'test-parent@example.com'
export const PARENT_PASSWORD = 'TestPass12345'
const GUARDIAN_NAME = 'Test Parent'
const GUARDIAN_MOBILE = '+971500000001'
const RELATIONSHIP = 'Mother'

function parseArgs(argv: string[]): { dataDir: string } {
  const dataDir = process.env.DATA_DIR?.trim() || join(process.cwd(), 'data')
  let chosen = dataDir
  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--data-dir') chosen = argv[++index] ?? chosen
    else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`)
    else throw new Error(`Unexpected argument: ${arg}`)
  }
  return { dataDir: resolve(chosen) }
}

/** Local addresses only: localhost, 127.0.0.0/8, or a name with no dot. */
function isLocalOrigin(origin: string): boolean {
  let host = ''
  try {
    host = new URL(origin).hostname.toLowerCase()
  } catch {
    return false
  }
  if (host === 'localhost' || host === '::1') return true
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true
  return host.length > 0 && !host.includes('.') && !host.includes(':')
}

async function upsertHiker(
  db: D1Database,
  sub: string,
  name: string,
  dateOfBirth: string,
  extra: Record<string, unknown>,
  t: number,
): Promise<void> {
  const cols = ['name', 'date_of_birth', 'registration_complete', 'updated_at', ...Object.keys(extra)]
  const vals: unknown[] = [name, dateOfBirth, 1, t, ...Object.values(extra)]
  cols.push('created_at')
  vals.push(t)
  // created_at is set only on insert, so a re-run keeps the first time.
  const updates = cols
    .filter((c) => c !== 'created_at')
    .map((c) => `${c} = excluded.${c}`)
    .join(', ')
  await db
    .prepare(
      `INSERT INTO hikers (sub, ${cols.join(', ')})
       VALUES (?, ${cols.map(() => '?').join(', ')})
       ON CONFLICT(sub) DO UPDATE SET ${updates}`,
    )
    .bind(sub, ...vals)
    .run()
}

/**
 * Writes the three fixed test people into `db` and the signed PDF into
 * `files`. Returns the one live approval token for the pending junior (the
 * plain token, once — the database holds only its hash).
 *
 * The caller owns the safety checks (a test database name, a local address).
 * This step itself touches nothing else and sends no mail.
 */
export async function seedJuniorTestData(db: D1Database, files: R2Bucket): Promise<{ token: string }> {
  const t = Date.now()
  await ensureSchema(db)

  // The parent: an adult member who can sign in with the fixed test password.
  await upsertHiker(db, PARENT_SUB, GUARDIAN_NAME, dateYearsAgo(38), {}, t)
  const passwordHash = await hashPassword(PARENT_PASSWORD)
  await db
    .prepare(
      `INSERT INTO local_credentials (sub, email, display_name, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub) DO UPDATE SET email = excluded.email, display_name = excluded.display_name,
         password_hash = excluded.password_hash, updated_at = excluded.updated_at`,
    )
    .bind(PARENT_SUB, GUARDIAN_EMAIL, GUARDIAN_NAME, passwordHash, t, t)
    .run()

  const guardianFields = {
    guardian_name: GUARDIAN_NAME,
    guardian_relationship: RELATIONSHIP,
    guardian_email: GUARDIAN_EMAIL,
    guardian_mobile: GUARDIAN_MOBILE,
    parent_sub: PARENT_SUB,
  }

  // The approved junior: status approved, one signed consent, and the PDF file.
  const approvedDob = dateYearsAgo(15)
  await upsertHiker(db, APPROVED_SUB, 'Test Junior Approved', approvedDob, {
    ...guardianFields,
    junior_status: 'approved',
    junior_approved_at: t - DAY_MS,
    junior_consent_version: JUNIOR_CONSENT_VERSION,
    junior_withdrawn_at: null,
  }, t)

  const consentedAt = t - DAY_MS
  const fileKey = `junior-consents/${APPROVED_SUB}/${APPROVED_CONSENT_ID}.pdf`
  const pdf = buildConsentPdf(
    consentPdfLines({
      juniorName: 'Test Junior Approved Jr.',
      dateOfBirth: approvedDob,
      guardianName: GUARDIAN_NAME,
      guardianEmail: GUARDIAN_EMAIL,
      guardianMobile: GUARDIAN_MOBILE,
      relationship: RELATIONSHIP,
      signature: GUARDIAN_NAME,
      consentedAt,
      documentVersion: JUNIOR_CONSENT_VERSION,
    }),
  )
  await files.put(fileKey, pdf, { httpMetadata: { contentType: 'application/pdf' } })
  await db
    .prepare(
      `INSERT INTO junior_consents (id, hiker_sub, parent_sub, guardian_name, guardian_email, guardian_mobile, relationship, signature, document_version, consent_file_key, consented_at, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'parent_link')
       ON CONFLICT(id) DO UPDATE SET hiker_sub = excluded.hiker_sub, parent_sub = excluded.parent_sub,
         guardian_name = excluded.guardian_name, guardian_email = excluded.guardian_email,
         guardian_mobile = excluded.guardian_mobile, relationship = excluded.relationship,
         signature = excluded.signature, document_version = excluded.document_version,
         consent_file_key = excluded.consent_file_key, consented_at = excluded.consented_at,
         source = excluded.source`,
    )
    .bind(
      APPROVED_CONSENT_ID, APPROVED_SUB, PARENT_SUB, GUARDIAN_NAME, GUARDIAN_EMAIL, GUARDIAN_MOBILE,
      RELATIONSHIP, GUARDIAN_NAME, JUNIOR_CONSENT_VERSION, fileKey, consentedAt,
    )
    .run()

  // The pending junior: status pending, one live approval link.
  await upsertHiker(db, PENDING_SUB, 'Test Junior Pending', dateYearsAgo(17), {
    ...guardianFields,
    junior_status: 'pending_parent_approval',
    junior_approved_at: null,
    junior_consent_version: null,
    junior_withdrawn_at: null,
  }, t)
  const token = await mintJuniorToken(db, PENDING_SUB, GUARDIAN_EMAIL, PARENT_SUB)
  return { token }
}

async function main(): Promise<void> {
  const { dataDir } = parseArgs(process.argv)
  const dbPath = process.env.DB_PATH?.trim() || join(dataDir, 'test.db')
  const filesDir = process.env.FILES_DIR?.trim() || join(dataDir, 'files')
  const origin = (process.env.APP_ORIGIN?.trim() || 'http://localhost:3000').replace(/\/+$/, '')

  const fileName = basename(dbPath).toLowerCase()
  if (!fileName.includes('test')) {
    throw new Error(
      `Refusing to seed: the database file name has no "test" in it (${dbPath}). ` +
        'Point --data-dir or DB_PATH at a test database, for example test.db.',
    )
  }
  if (!isLocalOrigin(origin)) {
    throw new Error(
      `Refusing to seed: APP_ORIGIN is not a local address (${origin}). ` +
        'Use a local test server address, for example http://localhost:3000.',
    )
  }

  const db = openSqliteDatabase(dbPath)
  const files = openFileStore({ dir: filesDir })
  const { token } = await seedJuniorTestData(db, files)

  console.log('[junior-test-seed] test database seeded.')
  console.log(`[junior-test-seed] parent sign-in: ${GUARDIAN_EMAIL} / ${PARENT_PASSWORD}`)
  console.log(`[junior-test-seed] approved junior: ${APPROVED_SUB} (consent ${APPROVED_CONSENT_ID})`)
  console.log(`[junior-test-seed] pending junior:  ${PENDING_SUB}`)
  console.log(`[junior-test-seed] pending consent link (one use, 7 days): ${origin}/junior-approve?token=${token}`)
  console.log('[junior-test-seed] the database holds only the token hash. Keep this link in this output only.')
}

const isMain = process.argv[1] && basename(process.argv[1]).startsWith('junior-test-seed')
if (isMain) {
  main().catch((error) => {
    console.error(`[junior-test-seed] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
