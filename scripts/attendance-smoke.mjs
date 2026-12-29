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
import {
  cleanupSmokeRun,
  createApiClient,
  createReporter,
  createRunId,
  loadAttendanceItems,
  prepareAdminSession,
  registerTestMember,
  resolveBaseUrl,
} from './smoke-helpers.mjs'

const reporter = createReporter()
const { report, check } = reporter
const base = resolveBaseUrl()
const { api, show } = createApiClient(base)

let adminCookie = process.env.SMOKE_ADMIN_COOKIE?.trim() || ''
let memberCookie = ''
let memberSub = ''
let tripId = ''
let runId = ''
let cleanupNeeded = false

async function attendanceItems() {
  const items = await loadAttendanceItems({ api, adminCookie, show })
  return items.filter(
    (item) =>
      item?.type === 'attendance_verification' &&
      item?.member?.sub === memberSub &&
      item?.record?.id === tripId,
  )
}

async function main() {
  console.log(`Smoke target: ${base}`)

  const admin = await prepareAdminSession({
    api,
    show,
    check,
    adminCookie,
    adminEmail: process.env.SMOKE_ADMIN_EMAIL?.trim() || '',
    adminPassword: process.env.SMOKE_ADMIN_PASSWORD || '',
  })
  adminCookie = admin.cookie

  runId = createRunId()
  cleanupNeeded = true
  const member = await registerTestMember({
    api,
    show,
    check,
    runId,
    namePrefix: 'Attendance Smoke',
    passwordPrefix: 'AttendanceSmoke',
  })
  memberSub = member.sub
  memberCookie = member.cookie
  const tripTitle = `SMOKE TEST attendance flow ${runId}`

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
      await cleanupSmokeRun({
        api,
        report,
        show,
        adminCookie,
        runId,
        memberSub,
        tripId,
        memberCookie,
      })
    } catch (error) {
      report(false, 'cleanup after the run', error instanceof Error ? error.message : String(error))
      console.log(`Manual cleanup data: runId=${runId} memberSub=${memberSub || 'n/a'} tripId=${tripId || 'n/a'}`)
    }
  } else {
    console.log('No test data was created, so no cleanup was needed.')
  }
}

if (runId && reporter.failures === 0) console.log(`Smoke run ${runId} passed and was cleaned up.`)
console.log(
  reporter.failures === 0
    ? '\nRESULT: PASS — attendance flow works at the target and test data was removed.'
    : `\nRESULT: FAIL — ${reporter.failures} check(s) failed.`,
)
process.exit(reporter.failures === 0 ? 0 : 1)
