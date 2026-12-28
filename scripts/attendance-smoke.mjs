// Production smoke check for the admin-verified attendance flow.
//
// Safe by design:
//   - Defaults to the live site but also takes --base-url / SMOKE_BASE_URL.
//     Plain HTTP is refused except on loopback (127.0.0.1 / localhost).
//   - Needs a master admin session: SMOKE_ADMIN_EMAIL + SMOKE_ADMIN_PASSWORD,
//     or a saved browser session in SMOKE_ADMIN_COOKIE.
//   - Creates a disposable member (attendance-smoke+<runId>@example.com) and a
//     disposable completed hike (title "SMOKE TEST attendance flow <runId>").
//   - Runs a preflight dry-run of the cleanup endpoint before changing any
//     data, so an older deployment cannot be left with test rows.
//   - Always cleans the member, hike, claims, attendance rows, sessions and
//     notifications in a finally block through that endpoint.
//
// Usage:
//   SMOKE_ADMIN_EMAIL="master@example.com" SMOKE_ADMIN_PASSWORD="..." npm run smoke:attendance
//   node scripts/attendance-smoke.mjs --base-url http://127.0.0.1:8787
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

async function attendanceItems() {
  const response = await api('/api/admin/requests?type=attendance_verification', { cookie: adminCookie })
  if (response.status !== 200 || !Array.isArray(response.json?.items)) {
    throw new Error(`could not read the admin request centre (${show(response)})`)
  }
  return response.json.items.filter(
    (item) =>
      item?.type === 'attendance_verification' &&
      item?.member?.sub === memberSub &&
      item?.record?.id === tripId,
  )
}

async function main() {
  console.log(`Smoke target: ${base}`)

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

  const health = await api('/api/health?deep=1', { origin: false })
  check(
    health.status === 200 && health.json?.ok === true && health.json?.db === 'ok',
    'health check is ok',
    `commit=${health.json?.commit ?? 'unknown'}`,
  )

  // Nothing is changed until this succeeds: an older deployment without the
  // cleanup endpoint must fail here and leave production untouched.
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
  const memberPassword = `AttendanceSmoke!${randomBytes(8).toString('hex')}`
  const memberName = `Attendance Smoke ${runId}`
  const tripTitle = `SMOKE TEST attendance flow ${runId}`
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

  const yesterday = Date.now() - 2 * 24 * 60 * 60 * 1000
  const tripCreate = await api('/api/trips', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      title: tripTitle,
      category: 'hike',
      meetAt: yesterday,
      endsAt: yesterday + 60 * 60 * 1000,
      pace: 'steady',
      capacity: 1,
      under18: 'not_allowed',
      approvalRequired: false,
      recurrence: 'none',
      meetingPoint: 'Smoke test only',
      details: `Automated production attendance smoke check ${runId}. Safe to delete.`,
    },
  })
  check(
    tripCreate.status === 201 && typeof tripCreate.json?.trip?.id === 'string',
    'dedicated test hike created',
    `HTTP ${tripCreate.status}`,
  )
  tripId = tripCreate.json.trip.id

  const complete = await api(`/api/trips/${encodeURIComponent(tripId)}/complete`, {
    method: 'POST',
    cookie: adminCookie,
    body: { completed: true },
  })
  check(
    complete.status === 200 && typeof complete.json?.completedAt === 'number',
    'dedicated test hike marked completed',
    show(complete),
  )

  const tripPath = `/api/trips/${encodeURIComponent(tripId)}`
  const before = await api(tripPath, { cookie: memberCookie })
  check(
    before.status === 200 &&
      before.json?.myAttendance === false &&
      before.json?.myAttendanceVerification == null &&
      before.json?.myAttendanceVerificationReason == null &&
      before.json?.attendance === null,
    'member sees a fresh completed hike without an attendance list',
    show(before),
  )

  const submit = await api(`${tripPath}/attendance`, {
    method: 'POST',
    cookie: memberCookie,
    body: {},
  })
  check(
    submit.status === 200 &&
      submit.json?.myAttendance === false &&
      submit.json?.verificationStatus === 'pending',
    'member submits an attendance verification request',
    show(submit),
  )

  const pendingDetail = await api(tripPath, { cookie: memberCookie })
  check(
    pendingDetail.status === 200 &&
      pendingDetail.json?.myAttendance === false &&
      pendingDetail.json?.myAttendanceVerification === 'pending' &&
      pendingDetail.json?.myAttendanceVerificationReason === null &&
      pendingDetail.json?.attendance === null,
    'member sees the pending state and no attendance list',
    show(pendingDetail),
  )

  const afterSubmit = await attendanceItems()
  const pendingItem = afterSubmit.find((item) => item.status === 'pending')
  check(
    afterSubmit.length === 1 && Boolean(pendingItem) && pendingItem.canApprove === true && pendingItem.canReject === true,
    'admin centre shows one pending request',
    `count=${afterSubmit.length}`,
  )
  const firstRequestId = pendingItem.id

  const rejectionReason = `Smoke check rejection reason ${runId}`
  const reject = await api(`/api/admin/requests/attendance_verification/${encodeURIComponent(firstRequestId)}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { action: 'reject', reason: rejectionReason },
  })
  check(
    reject.status === 200 && reject.json?.status === 'rejected',
    'admin rejects the request with an optional reason',
    show(reject),
  )

  const rejectedDetail = await api(tripPath, { cookie: memberCookie })
  check(
    rejectedDetail.status === 200 &&
      rejectedDetail.json?.myAttendance === false &&
      rejectedDetail.json?.myAttendanceVerification === 'rejected' &&
      rejectedDetail.json?.myAttendanceVerificationReason === rejectionReason &&
      rejectedDetail.json?.attendance === null,
    'member sees the rejection reason',
    show(rejectedDetail),
  )

  const afterReject = await attendanceItems()
  const rejectedItem = afterReject.find((item) => item.id === firstRequestId)
  check(
    rejectedItem?.status === 'rejected' &&
      Array.isArray(rejectedItem.details) &&
      rejectedItem.details.some((detail) => detail.label === 'Rejection reason' && detail.value === rejectionReason),
    'admin centre shows the rejection reason',
    `count=${afterReject.length}`,
  )

  const resubmit = await api(`${tripPath}/attendance`, {
    method: 'POST',
    cookie: memberCookie,
    body: {},
  })
  check(
    resubmit.status === 200 &&
      resubmit.json?.myAttendance === false &&
      resubmit.json?.verificationStatus === 'pending',
    'member resubmits the attendance request',
    show(resubmit),
  )

  const afterResubmit = await attendanceItems()
  const keptRejected = afterResubmit.find((item) => item.id === firstRequestId)
  const newPending = afterResubmit.find((item) => item.id !== firstRequestId && item.status === 'pending')
  check(
    afterResubmit.length === 2 &&
      keptRejected?.status === 'rejected' &&
      keptRejected.details?.some((detail) => detail.label === 'Rejection reason' && detail.value === rejectionReason) &&
      Boolean(newPending),
    'resubmission adds a pending request and keeps the rejected history',
    `count=${afterResubmit.length}`,
  )

  const approve = await api(`/api/admin/requests/attendance_verification/${encodeURIComponent(newPending.id)}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { action: 'approve' },
  })
  check(
    approve.status === 200 && approve.json?.status === 'approved',
    'admin approves the resubmitted request',
    show(approve),
  )

  const approvedDetail = await api(tripPath, { cookie: memberCookie })
  check(
    approvedDetail.status === 200 &&
      approvedDetail.json?.myAttendance === true &&
      approvedDetail.json?.myAttendanceVerification === 'approved' &&
      approvedDetail.json?.myAttendanceVerificationReason === null &&
      approvedDetail.json?.attendance === null,
    'member sees approved attendance without the private attendance list',
    show(approvedDetail),
  )
}

try {
  await main()
} catch (error) {
  report(false, 'smoke check ran to completion', error instanceof Error ? error.message : String(error))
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
      if (cleaned) {
        if (tripId) {
          const goneTrip = await api(`/api/trips/${encodeURIComponent(tripId)}`, { cookie: adminCookie })
          report(goneTrip.status === 404, 'cleanup verified: test hike is gone', `HTTP ${goneTrip.status}`)
        }
        if (memberCookie) {
          const goneMember = await api('/api/me', { cookie: memberCookie })
          report(goneMember.status === 401, 'cleanup verified: test member session is gone', `HTTP ${goneMember.status}`)
        }
      } else {
        console.log(`Manual cleanup data: runId=${runId} memberSub=${memberSub || 'n/a'} tripId=${tripId || 'n/a'}`)
      }
    } catch (error) {
      report(false, 'cleanup after the run', error instanceof Error ? error.message : String(error))
      console.log(`Manual cleanup data: runId=${runId} memberSub=${memberSub || 'n/a'} tripId=${tripId || 'n/a'}`)
    }
  } else {
    console.log('No test data was created, so no cleanup was needed.')
  }
}

if (runId && failures === 0) console.log(`Smoke run ${runId} passed and was cleaned up.`)
console.log(
  failures === 0
    ? '\nRESULT: PASS — attendance flow works at the target and test data was removed.'
    : `\nRESULT: FAIL — ${failures} check(s) failed.`,
)
process.exit(failures === 0 ? 0 : 1)
