// Shared helpers for the production smoke scripts.
//
// These helpers keep the scripts safe: they refuse non-HTTPS remote targets,
// use a master admin session, register a disposable member with the smoke
// marker, and remove test data through the cleanup endpoint.
import { randomBytes } from 'node:crypto'

const DEFAULT_BASE = 'https://www.adventurnext.com'

/** Create one PASS/FAIL reporter for a smoke run. */
export function createReporter() {
  let failures = 0
  const report = (ok, label, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
    if (!ok) failures += 1
  }
  const check = (condition, label, detail = '') => {
    if (!condition) throw new Error(`${label}${detail ? ` — ${detail}` : ''}`)
    report(true, label, detail)
  }
  return {
    report,
    check,
    get failures() {
      return failures
    },
  }
}

/** Read the target address and require HTTPS unless it is loopback. */
export function resolveBaseUrl(argv = process.argv.slice(2)) {
  const flag = (name) => {
    const index = argv.indexOf(name)
    return index >= 0 ? argv[index + 1] : undefined
  }
  const rawBase = flag('--base-url') || process.env.SMOKE_BASE_URL || DEFAULT_BASE
  const parsedBase = new URL(rawBase)
  const loopback = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsedBase.hostname)
  if (parsedBase.protocol !== 'https:' && !(parsedBase.protocol === 'http:' && loopback)) {
    throw new Error('Use HTTPS for a remote smoke check, or plain HTTP only on loopback.')
  }
  return parsedBase.origin
}

function cookieHeader(response) {
  const lines =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? '']
  return lines
    .map((line) => line.split(';')[0].trim())
    .filter(Boolean)
    .join('; ')
}

/** Create the JSON API client for one smoke target. */
export function createApiClient(base) {
  async function api(path, { method = 'GET', body, cookie, origin = true } = {}) {
    const headers = {}
    if (origin) headers.Origin = base
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (cookie) headers.Cookie = cookie
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    })
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // Not JSON (for example a redirect page); callers report the status.
    }
    return { status: response.status, json, text, cookie: cookieHeader(response) }
  }
  const show = (result) =>
    `HTTP ${result.status}${result.json ? ` ${JSON.stringify(result.json).slice(0, 180)}` : ''}`
  return { api, show }
}

export function createRunId() {
  return `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
}

/** Check auth mode, admin rights, health and the cleanup endpoint before writes. */
export async function prepareAdminSession({
  api,
  show,
  check,
  adminCookie = '',
  adminEmail = '',
  adminPassword = '',
}) {
  const auth = await api('/api/auth/status', { origin: false })
  check(
    auth.status === 200 && auth.json?.mode === 'local' && auth.json?.database === true,
    'auth mode is local and the database is attached',
    `mode=${auth.json?.mode ?? 'unknown'}`,
  )

  let cookie = adminCookie
  if (!cookie) {
    if (!adminEmail || !adminPassword) {
      throw new Error('Set SMOKE_ADMIN_EMAIL and SMOKE_ADMIN_PASSWORD, or SMOKE_ADMIN_COOKIE, for a master admin account.')
    }
    const signin = await api('/auth/local/signin', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword, returnTo: '/' },
    })
    check(signin.status === 200, 'admin signed in', `HTTP ${signin.status}`)
    cookie = signin.cookie
    if (!cookie) throw new Error('Admin sign-in returned no session cookie.')
  }

  const adminMe = await api('/api/me', { cookie })
  check(
    adminMe.status === 200 && adminMe.json?.user?.isAdmin === true && adminMe.json?.user?.isMasterAdmin === true,
    'admin session is a master admin',
    `HTTP ${adminMe.status}`,
  )

  const health = await api('/api/health?deep=1', { origin: false })
  check(
    health.status === 200 && health.json?.ok === true && health.json?.db === 'ok',
    'health check is ok',
    `commit=${health.json?.commit ?? 'unknown'}`,
  )

  const preflight = await api('/api/admin/smoke/cleanup', {
    method: 'POST',
    body: { dryRun: true },
    cookie,
  })
  check(
    preflight.status === 200 && preflight.json?.ok === true && preflight.json?.dryRun === true,
    'cleanup endpoint is deployed and accepts this admin session',
    show(preflight),
  )

  return {
    cookie,
    adminMe,
    adminSub: typeof adminMe.json?.user?.sub === 'string' ? adminMe.json.user.sub : '',
    health,
    preflight,
  }
}

function smokeFieldValue(field, email) {
  const options = Array.isArray(field.options) ? field.options : []
  switch (field.type) {
    case 'checkbox':
      return true
    case 'multi_select':
      return options.length ? [options[0]] : ['Smoke test']
    case 'number':
      return field.min ?? 0
    case 'date':
      return '1990-01-01'
    case 'email':
      return email
    case 'phone_international':
    case 'whatsapp_international':
      return '+971500000000'
    case 'select':
    case 'radio':
    case 'yes_no':
      return options[0] ?? 'Yes'
    default:
      return 'Smoke test'
  }
}

/** Register one disposable member and complete its hiking profile. */
export async function registerTestMember({
  api,
  show,
  check,
  runId,
  namePrefix,
  passwordPrefix,
}) {
  const email = `attendance-smoke+${runId}@example.com`
  const password = `${passwordPrefix}!${randomBytes(8).toString('hex')}`
  const name = `${namePrefix} ${runId}`

  const register = await api('/auth/local/register', {
    method: 'POST',
    body: { name, email, password },
  })
  check(
    register.status === 200 && typeof register.json?.sub === 'string' && Boolean(register.cookie),
    'dedicated test member registered',
    `HTTP ${register.status}`,
  )
  const sub = register.json.sub
  const cookie = register.cookie

  const profile = {
    name,
    email,
    completeRegistration: true,
    acceptUndertaking: true,
    dateOfBirth: '1990-01-01',
    gender: 'male',
    nationality: 'United Arab Emirates',
    mobileNumber: '+971500000000',
    whatsappNumber: '+971500000000',
    homeBase: 'Dubai',
    emergencyName: 'Smoke Test Emergency Contact',
    emergencyPhone: '+971500000001',
    emergencyRelation: 'Friend',
    medicalNotes: 'None',
    allergies: 'None',
    medications: 'None',
    whatsappOptIn: false,
  }
  const publishedForm = await api('/api/registration-form', { cookie }).catch(() => null)
  const fields = publishedForm?.json?.form?.fields
  if (Array.isArray(fields)) {
    const customFields = {}
    for (const field of fields) {
      if (!field || !field.enabled || !field.required || !String(field.key).startsWith('custom_')) continue
      customFields[field.key] = smokeFieldValue(field, email)
    }
    if (Object.keys(customFields).length) profile.customFields = customFields
  }
  const completedProfile = await api('/api/me', { method: 'PATCH', body: profile, cookie })
  check(
    completedProfile.status === 200 && completedProfile.json?.hiker?.registrationComplete === true,
    'dedicated test member registration is complete',
    show(completedProfile),
  )

  return { sub, cookie, email, password, name }
}

/** Read all attendance verification items from the admin request centre. */
export async function loadAttendanceItems({ api, adminCookie, show }) {
  const response = await api('/api/admin/requests?type=attendance_verification', {
    cookie: adminCookie,
  })
  if (response.status !== 200 || !Array.isArray(response.json?.items)) {
    throw new Error(`could not read the admin request centre (${show(response)})`)
  }
  return response.json.items
}

/** Delete one smoke run and verify that its hike and member session are gone. */
export async function cleanupSmokeRun({
  api,
  report,
  show,
  adminCookie,
  runId,
  memberSub,
  tripId,
  memberCookie,
}) {
  if (!adminCookie) throw new Error('No admin session is available for cleanup.')
  const cleanup = await api('/api/admin/smoke/cleanup', {
    method: 'POST',
    cookie: adminCookie,
    body: { runId, memberSub: memberSub || null, tripId: tripId || null },
  })
  const cleaned = cleanup.status === 200 && cleanup.json?.ok === true
  report(cleaned, 'cleanup removed the smoke member, hike and requests', show(cleanup))
  if (cleaned) {
    if (tripId) {
      const goneTrip = await api(`/api/trips/${encodeURIComponent(tripId)}`, { cookie: adminCookie })
      report(goneTrip.status === 404, 'cleanup verified: test hike is gone', `HTTP ${goneTrip.status}`)
    }
    if (memberSub) {
      const goneHall = await api(`/api/hall/members/${encodeURIComponent(memberSub)}`, { cookie: adminCookie })
      report(goneHall.status === 404, 'cleanup verified: test member Hall profile is gone', `HTTP ${goneHall.status}`)
    }
    if (memberCookie) {
      const goneMember = await api('/api/me', { cookie: memberCookie })
      report(goneMember.status === 401, 'cleanup verified: test member session is gone', `HTTP ${goneMember.status}`)
    }
  } else {
    console.log(`Manual cleanup data: runId=${runId} memberSub=${memberSub || 'n/a'} tripId=${tripId || 'n/a'}`)
  }
}
