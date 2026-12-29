// Production smoke check for the core deploy flows.
//
// Safe by design:
//   - Defaults to the live site but also takes --base-url / SMOKE_BASE_URL.
//     Plain HTTP is refused except on loopback (127.0.0.1 / localhost).
//   - Needs a master admin session: SMOKE_ADMIN_EMAIL + SMOKE_ADMIN_PASSWORD,
//     or a saved browser session in SMOKE_ADMIN_COOKIE.
//   - Creates one disposable member and one disposable hike whose title uses
//     the existing smoke marker, then removes both through the cleanup route.
//   - Checks: member joins with approval required, admin approves the join,
//     the WhatsApp link stays hidden before approval and shows after approval,
//     the admin or hike organiser confirms their own attendance directly with
//     no pending request, the member marks attendance on the past hike, and
//     admin approves it.
//
// Usage:
//   SMOKE_ADMIN_EMAIL="master@example.com" SMOKE_ADMIN_PASSWORD="..." npm run smoke:deploy
//   SMOKE_ADMIN_COOKIE="..." npm run smoke:deploy
import { randomBytes } from 'node:crypto'

const DEFAULT_BASE = 'https://www.adventurnext.com'
const args = process.argv.slice(2)
const flag = (name) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

let failures = 0
function report(ok, label, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures += 1
}
function check(condition, label, detail = '') {
  if (!condition) throw new Error(`${label}${detail ? ` — ${detail}` : ''}`)
  report(true, label, detail)
}

const rawBase = flag('--base-url') || process.env.SMOKE_BASE_URL || DEFAULT_BASE
const parsedBase = new URL(rawBase)
const loopback = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsedBase.hostname)
if (parsedBase.protocol !== 'https:' && !(parsedBase.protocol === 'http:' && loopback)) {
  throw new Error('Use HTTPS for a remote smoke check, or plain HTTP only on loopback.')
}
const base = parsedBase.origin

const adminEmail = process.env.SMOKE_ADMIN_EMAIL?.trim() || ''
const adminPassword = process.env.SMOKE_ADMIN_PASSWORD || ''
let adminCookie = process.env.SMOKE_ADMIN_COOKIE?.trim() || ''
let memberCookie = ''
let memberSub = ''
let tripId = ''
let runId = ''
let cleanupNeeded = false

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

async function main() {
  console.log(`Deploy smoke target: ${base}`)

  const auth = await api('/api/auth/status', { origin: false })
  check(
    auth.status === 200 && auth.json?.mode === 'local' && auth.json?.database === true,
    'auth mode is local and the database is attached',
    `mode=${auth.json?.mode ?? 'unknown'}`,
  )

  if (!adminCookie) {
    if (!adminEmail || !adminPassword) {
      throw new Error('Set SMOKE_ADMIN_EMAIL and SMOKE_ADMIN_PASSWORD, or SMOKE_ADMIN_COOKIE, for a master admin account.')
    }
    const signin = await api('/auth/local/signin', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword, returnTo: '/' },
    })
    check(signin.status === 200, 'admin signed in', `HTTP ${signin.status}`)
    adminCookie = signin.cookie
    if (!adminCookie) throw new Error('Admin sign-in returned no session cookie.')
  }

  const adminMe = await api('/api/me', { cookie: adminCookie })
  check(
    adminMe.status === 200 && adminMe.json?.user?.isAdmin === true && adminMe.json?.user?.isMasterAdmin === true,
    'admin session is a master admin',
    `HTTP ${adminMe.status}`,
  )
  const adminSub = typeof adminMe.json?.user?.sub === 'string' ? adminMe.json.user.sub : ''

  const health = await api('/api/health?deep=1', { origin: false })
  check(
    health.status === 200 && health.json?.ok === true && health.json?.db === 'ok',
    'health check is ok',
    `commit=${health.json?.commit ?? 'unknown'}`,
  )

  const preflight = await api('/api/admin/smoke/cleanup', {
    method: 'POST',
    body: { dryRun: true },
    cookie: adminCookie,
  })
  check(
    preflight.status === 200 && preflight.json?.ok === true && preflight.json?.dryRun === true,
    'cleanup endpoint is deployed and accepts this admin session',
    show(preflight),
  )

  runId = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
  const memberEmail = `attendance-smoke+${runId}@example.com`
  const memberPassword = `DeploySmoke!${randomBytes(8).toString('hex')}`
  const memberName = `Deploy Smoke ${runId}`
  const tripTitle = `SMOKE TEST attendance flow ${runId}`
  const whatsappUrl = `https://chat.whatsapp.com/SmokeTest${runId.replace(/-/g, '')}`
  cleanupNeeded = true

  const register = await api('/auth/local/register', {
    method: 'POST',
    body: { name: memberName, email: memberEmail, password: memberPassword },
  })
  check(
    register.status === 200 && typeof register.json?.sub === 'string' && Boolean(register.cookie),
    'dedicated test member registered',
    `HTTP ${register.status}`,
  )
  memberSub = register.json.sub
  memberCookie = register.cookie

  const profile = {
    name: memberName,
    email: memberEmail,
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
  const publishedForm = await api('/api/registration-form', { cookie: memberCookie }).catch(() => null)
  const fields = publishedForm?.json?.form?.fields
  if (Array.isArray(fields)) {
    const customFields = {}
    for (const field of fields) {
      if (!field || !field.enabled || !field.required || !String(field.key).startsWith('custom_')) continue
      customFields[field.key] = smokeFieldValue(field, memberEmail)
    }
    if (Object.keys(customFields).length) profile.customFields = customFields
  }
  const completedProfile = await api('/api/me', { method: 'PATCH', body: profile, cookie: memberCookie })
  check(
    completedProfile.status === 200 && completedProfile.json?.hiker?.registrationComplete === true,
    'dedicated test member registration is complete',
    show(completedProfile),
  )

  const tomorrow = Date.now() + 24 * 60 * 60 * 1000
  const tripCreate = await api('/api/trips', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      title: tripTitle,
      category: 'hike',
      meetAt: tomorrow,
      endsAt: tomorrow + 60 * 60 * 1000,
      whatsappUrl,
      pace: 'steady',
      capacity: 2,
      under18: 'not_allowed',
      approvalRequired: true,
      recurrence: 'none',
      meetingPoint: 'Smoke test only',
      details: `Automated production deploy smoke check ${runId}. Safe to delete.`,
    },
  })
  check(
    tripCreate.status === 201 && typeof tripCreate.json?.trip?.id === 'string',
    'dedicated test hike created with approval required and a WhatsApp link',
    `HTTP ${tripCreate.status}`,
  )
  tripId = tripCreate.json.trip.id
  const tripPath = `/api/trips/${encodeURIComponent(tripId)}`

  const join = await api(`${tripPath}/join`, { method: 'POST', cookie: memberCookie, body: {} })
  check(
    join.status === 200 && join.json?.trip?.myRsvpStatus === 'pending',
    'member joined the hike and the request is pending',
    show(join),
  )

  const pendingDetail = await api(tripPath, { cookie: memberCookie })
  check(
    pendingDetail.status === 200 &&
      pendingDetail.json?.myRsvpStatus === 'pending' &&
      pendingDetail.json?.trip?.whatsappUrl === null,
    'WhatsApp link is hidden while the join request is pending',
    show(pendingDetail),
  )

  const approveJoin = await api(`${tripPath}/attendees/${encodeURIComponent(memberSub)}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { status: 'accepted' },
  })
  check(approveJoin.status === 200, 'admin approved the join request', show(approveJoin))

  const acceptedDetail = await api(tripPath, { cookie: memberCookie })
  check(
    acceptedDetail.status === 200 &&
      acceptedDetail.json?.myRsvpStatus === 'accepted' &&
      acceptedDetail.json?.trip?.whatsappUrl === whatsappUrl,
    'WhatsApp link shows to the confirmed participant after approval',
    show(acceptedDetail),
  )

  const pastMeet = Date.now() - 3 * 60 * 60 * 1000
  const moveToPast = await api(tripPath, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { meetAt: pastMeet, endsAt: pastMeet + 60 * 60 * 1000 },
  })
  check(moveToPast.status === 200, 'test hike moved to the past for attendance', show(moveToPast))

  // The admin is also the organiser of this test hike. A privileged member must
  // confirm directly, with no pending request. Run this before `complete` so the
  // test hike cannot create a new leader award for the admin.
  const selfConfirm = await api(`${tripPath}/attendance`, {
    method: 'POST',
    cookie: adminCookie,
    body: {},
  })
  check(
    selfConfirm.status === 200 &&
      selfConfirm.json?.ok === true &&
      selfConfirm.json?.myAttendance === true &&
      selfConfirm.json?.verificationStatus === 'approved',
    'admin/hike organiser confirmed own attendance directly',
    show(selfConfirm),
  )

  const selfConfirmDetail = await api(tripPath, { cookie: adminCookie })
  check(
    selfConfirmDetail.status === 200 &&
      selfConfirmDetail.json?.myAttendance === true &&
      selfConfirmDetail.json?.myAttendanceVerification == null,
    'admin/hike organiser sees confirmed attendance with no request',
    show(selfConfirmDetail),
  )

  const centreAfterSelfConfirm = await api('/api/admin/requests?type=attendance_verification', {
    cookie: adminCookie,
  })
  const adminAttendanceRequest = (centreAfterSelfConfirm.json?.items ?? []).find(
    (item) =>
      item?.type === 'attendance_verification' &&
      item?.member?.sub === adminSub &&
      item?.record?.id === tripId,
  )
  check(
    Boolean(adminSub) &&
      centreAfterSelfConfirm.status === 200 &&
      Array.isArray(centreAfterSelfConfirm.json?.items) &&
      !adminAttendanceRequest,
    'admin/hike organiser self-confirm created no attendance request',
    show(centreAfterSelfConfirm),
  )

  const complete = await api(`${tripPath}/complete`, {
    method: 'POST',
    cookie: adminCookie,
    body: { completed: true },
  })
  check(
    complete.status === 200 && typeof complete.json?.completedAt === 'number',
    'test hike marked completed',
    show(complete),
  )

  const markAttendance = await api(`${tripPath}/attendance`, {
    method: 'POST',
    cookie: memberCookie,
    body: {},
  })
  check(
    markAttendance.status === 200 &&
      markAttendance.json?.myAttendance === false &&
      markAttendance.json?.verificationStatus === 'pending',
    'member marked attendance and the request is pending',
    show(markAttendance),
  )

  const centre = await api('/api/admin/requests?type=attendance_verification', { cookie: adminCookie })
  const request = (centre.json?.items ?? []).find(
    (item) =>
      item?.type === 'attendance_verification' &&
      item?.member?.sub === memberSub &&
      item?.record?.id === tripId &&
      item?.status === 'pending',
  )
  check(Boolean(request), 'admin request centre shows the pending attendance request', show(centre))

  const approveAttendance = await api(`/api/admin/requests/attendance_verification/${encodeURIComponent(request.id)}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { action: 'approve' },
  })
  check(
    approveAttendance.status === 200 && approveAttendance.json?.status === 'approved',
    'admin approved the attendance request',
    show(approveAttendance),
  )

  const finalDetail = await api(tripPath, { cookie: memberCookie })
  check(
    finalDetail.status === 200 &&
      finalDetail.json?.myAttendance === true &&
      finalDetail.json?.myAttendanceVerification === 'approved',
    'member sees verified attendance after approval',
    show(finalDetail),
  )
}

try {
  await main()
} catch (error) {
  report(false, 'deploy smoke ran to completion', error instanceof Error ? error.message : String(error))
} finally {
  if (cleanupNeeded) {
    try {
      if (!adminCookie) throw new Error('No admin session is available for cleanup.')
      const cleanup = await api('/api/admin/smoke/cleanup', {
        method: 'POST',
        cookie: adminCookie,
        body: { runId, memberSub: memberSub || null, tripId: tripId || null },
      })
      const cleaned = cleanup.status === 200 && cleanup.json?.ok === true
      report(cleaned, 'cleanup removed the smoke member, hike and requests', show(cleanup))
      if (cleaned && tripId) {
        const goneTrip = await api(`/api/trips/${encodeURIComponent(tripId)}`, { cookie: adminCookie })
        report(goneTrip.status === 404, 'cleanup verified: test hike is gone', `HTTP ${goneTrip.status}`)
      }
      if (cleaned && memberCookie) {
        const goneMember = await api('/api/me', { cookie: memberCookie })
        report(goneMember.status === 401, 'cleanup verified: test member session is gone', `HTTP ${goneMember.status}`)
      }
    } catch (error) {
      report(false, 'cleanup after the run', error instanceof Error ? error.message : String(error))
      console.log(`Manual cleanup data: runId=${runId} memberSub=${memberSub || 'n/a'} tripId=${tripId || 'n/a'}`)
    }
  } else {
    console.log('No test data was created, so no cleanup was needed.')
  }
}

if (runId && failures === 0) console.log(`Deploy smoke run ${runId} passed and was cleaned up.`)
console.log(
  failures === 0
    ? '\nRESULT: PASS — join, approval, WhatsApp link, direct self-confirm and attendance work at the target.'
    : `\nRESULT: FAIL — ${failures} check(s) failed.`,
)
process.exit(failures === 0 ? 0 : 1)
