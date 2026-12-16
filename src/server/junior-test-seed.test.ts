// The test-only junior seed: one approved Junior Hiker with a signed consent
// and one pending one, so a consent page or the PDF download can be checked
// without hand signing each time. Runs in process against an in-memory
// database and a temp file folder (deleted after).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { effectiveJuniorStatus, hasSignedJuniorConsent } from '../worker/junior'
import { verifyPassword } from '../worker/local-auth'
import { buildConsentPdf, consentPdfLines } from '../worker/junior'
import { JUNIOR_CONSENT_VERSION } from '../shared/junior'
import { sqliteD1 } from '../worker/test-d1'
import { LocalFileStore } from './file-store'
import {
  APPROVED_CONSENT_ID,
  APPROVED_SUB,
  PARENT_PASSWORD,
  PARENT_SUB,
  PENDING_SUB,
  seedJuniorTestData,
} from './junior-test-seed'

let dir: string
let db: DatabaseSync
let store: LocalFileStore
let token: string

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'an-junior-seed-'))
  db = new DatabaseSync(':memory:')
  store = new LocalFileStore(join(dir, 'files'))
  token = (await seedJuniorTestData(sqliteD1(db), store as unknown as R2Bucket)).token
})

afterAll(() => {
  try {
    db.close()
  } catch {
    // Already closed.
  }
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    // A stray lock file can linger on Windows; the OS temp cleaner gets it.
  }
})

describe('junior test seed', () => {
  it('makes one approved junior with a signed consent and one pending junior', async () => {
    const approved = db
      .prepare(`SELECT junior_status, date_of_birth, parent_sub FROM hikers WHERE sub = ?`)
      .get(APPROVED_SUB) as { junior_status: string; date_of_birth: string; parent_sub: string }
    expect(approved).toBeDefined()
    expect(effectiveJuniorStatus(approved as never)).toBe('approved')
    expect(await hasSignedJuniorConsent(sqliteD1(db), APPROVED_SUB)).toBe(true)

    const pending = db
      .prepare(`SELECT junior_status, date_of_birth, parent_sub FROM hikers WHERE sub = ?`)
      .get(PENDING_SUB) as { junior_status: string; date_of_birth: string; parent_sub: string }
    expect(effectiveJuniorStatus(pending as never)).toBe('pending_parent_approval')
    expect(await hasSignedJuniorConsent(sqliteD1(db), PENDING_SUB)).toBe(false)

    const live = db
      .prepare(`SELECT COUNT(*) AS n FROM junior_approval_tokens WHERE hiker_sub = ? AND used_at IS NULL`)
      .get(PENDING_SUB) as { n: number }
    expect(live.n).toBe(1)
    expect(token).toBeTruthy()
  })

  it('stores the signed PDF the download serves, with a real consent row', async () => {
    const row = db
      .prepare(`SELECT consent_file_key, document_version FROM junior_consents WHERE id = ?`)
      .get(APPROVED_CONSENT_ID) as { consent_file_key: string; document_version: string }
    expect(row.document_version).toBe(JUNIOR_CONSENT_VERSION)

    const object = await store.get(row.consent_file_key)
    expect(object).not.toBeNull()
    const bytes = Buffer.from(await object!.arrayBuffer())
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')

    // The file is the same document the sign flow builds, not a stub.
    const expected = buildConsentPdf(
      consentPdfLines({
        juniorName: 'Test Junior Approved Jr.',
        dateOfBirth: (db.prepare(`SELECT date_of_birth FROM hikers WHERE sub = ?`).get(APPROVED_SUB) as { date_of_birth: string }).date_of_birth,
        guardianName: 'Test Parent',
        guardianEmail: 'test-parent@example.com',
        guardianMobile: '+971500000001',
        relationship: 'Mother',
        signature: 'Test Parent',
        consentedAt: Number((db.prepare(`SELECT consented_at FROM junior_consents WHERE id = ?`).get(APPROVED_CONSENT_ID) as { consented_at: number }).consented_at),
        documentVersion: JUNIOR_CONSENT_VERSION,
      }),
    )
    expect(bytes.length).toBe(expected.length)
  })

  it('gives the parent a sign-in with the fixed test password', async () => {
    const cred = db
      .prepare(`SELECT password_hash FROM local_credentials WHERE sub = ?`)
      .get(PARENT_SUB) as { password_hash: string }
    expect(cred).toBeDefined()
    expect(await verifyPassword(PARENT_PASSWORD, cred.password_hash)).toBe(true)
  })

  it('keeps exactly one live pending link when run again', async () => {
    const again = await seedJuniorTestData(sqliteD1(db), store as unknown as R2Bucket)
    expect(again.token).toBeTruthy()
    expect(again.token).not.toBe(token)
    const live = db
      .prepare(`SELECT COUNT(*) AS n FROM junior_approval_tokens WHERE hiker_sub = ? AND used_at IS NULL`)
      .get(PENDING_SUB) as { n: number }
    expect(live.n).toBe(1)
    const consents = db.prepare(`SELECT COUNT(*) AS n FROM junior_consents WHERE hiker_sub = ?`).get(APPROVED_SUB) as { n: number }
    expect(consents.n).toBe(1)
  })
})
