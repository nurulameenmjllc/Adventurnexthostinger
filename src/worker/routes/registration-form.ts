import { Hono } from 'hono'

import { requireRegisteredMember } from '../access'
import { isAdminUser } from '../admin'
import { now, requireDb } from '../db'
import type { AppContext } from '../env'
import {
  DEFAULT_REGISTRATION_STATE,
  REGISTRATION_FORM_KEY,
  parseRegistrationState,
  sanitizeRegistrationForm,
  serializeRegistrationState,
  type RegistrationFormConfig,
  type RegistrationFormState,
} from '../../shared/registration-form'

export const registrationForm = new Hono<AppContext>()

async function readState(db: D1Database): Promise<RegistrationFormState> {
  const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?`).bind(REGISTRATION_FORM_KEY).first<{ value: string }>()
  return parseRegistrationState(row?.value)
}

async function writeState(db: D1Database, state: RegistrationFormState) {
  await db
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(REGISTRATION_FORM_KEY, serializeRegistrationState(state), now())
    .run()
}

/**
 * The form members fill in: published only, the draft stays in the admin
 * panel. Members only: signed in (finished or still registering), never
 * a signed-out visitor.
 */
registrationForm.get('/', requireRegisteredMember, requireDb, async (c) => {
  const state = await readState(c.get('db'))
  return c.json({ form: state.published, updatedAt: state.publishedAt }, 200, { 'Cache-Control': 'private, max-age=60' })
})

/** Admin view: published form, working draft and the previous published form. */
registrationForm.get('/admin', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only admins can open the registration form builder.' }, 403)
  const state = await readState(c.get('db'))
  return c.json(state)
})

/** Save the working draft. Nothing members see changes until publish. */
registrationForm.put('/draft', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only admins can edit the registration form.' }, 403)
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'bad_request', message: 'Send the draft as JSON.' }, 400)
  }
  const form = sanitizeRegistrationForm((body as Record<string, unknown>)?.form ?? body)
  if (!form) return c.json({ error: 'bad_request', message: 'That form draft is not valid. Check each field name and type.' }, 400)
  const db = c.get('db')
  const state = await readState(db)
  const next: RegistrationFormState = { ...state, draft: form, updatedAt: now() }
  await writeState(db, next)
  return c.json(next)
})

/** Publish the draft, keeping the outgoing published form as the restore point. */
registrationForm.post('/publish', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only admins can publish the registration form.' }, 403)
  const db = c.get('db')
  const state = await readState(db)
  const draft = sanitizeRegistrationForm(state.draft) ?? state.published
  const published: RegistrationFormConfig = { ...draft, version: state.published.version + 1 }
  const next: RegistrationFormState = {
    published,
    draft: published,
    previous: state.published,
    updatedAt: now(),
    publishedAt: now(),
  }
  await writeState(db, next)
  return c.json(next)
})

/** Restore the last published form. The current published form becomes the draft, unsaved. */
registrationForm.post('/restore', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only admins can restore a form version.' }, 403)
  const db = c.get('db')
  const state = await readState(db)
  if (!state.previous) return c.json({ error: 'bad_request', message: 'There is no previous version to restore.' }, 400)
  const restored: RegistrationFormConfig = { ...state.previous, version: state.published.version + 1 }
  const next: RegistrationFormState = {
    published: restored,
    draft: restored,
    previous: state.published,
    updatedAt: now(),
    publishedAt: now(),
  }
  await writeState(db, next)
  return c.json(next)
})

/** Discard the draft and start again from the published form. */
registrationForm.delete('/draft', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only admins can reset the draft.' }, 403)
  const db = c.get('db')
  const state = await readState(db)
  const next: RegistrationFormState = { ...state, draft: state.published, updatedAt: null }
  await writeState(db, next)
  return c.json(next)
})

export { DEFAULT_REGISTRATION_STATE }
