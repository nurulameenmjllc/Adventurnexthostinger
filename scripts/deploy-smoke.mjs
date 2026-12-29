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
import {
  cleanupSmokeRun,
  createApiClient,
  createReporter,
  createRunId,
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

async function main() {
  console.log(`Deploy smoke target: ${base}`)

  const admin = await prepareAdminSession({
    api,
    show,
    check,
    adminCookie,
    adminEmail: process.env.SMOKE_ADMIN_EMAIL?.trim() || '',
    adminPassword: process.env.SMOKE_ADMIN_PASSWORD || '',
  })
  adminCookie = admin.cookie
  const adminSub = admin.adminSub

  runId = createRunId()
  cleanupNeeded = true
  const member = await registerTestMember({
    api,
    show,
    check,
    runId,
    namePrefix: 'Deploy Smoke',
    passwordPrefix: 'DeploySmoke',
  })
  memberSub = member.sub
  memberCookie = member.cookie
  const tripTitle = `SMOKE TEST attendance flow ${runId}`
  const whatsappUrl = `https://chat.whatsapp.com/SmokeTest${runId.replace(/-/g, '')}`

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

if (runId && reporter.failures === 0) console.log(`Deploy smoke run ${runId} passed and was cleaned up.`)
console.log(
  reporter.failures === 0
    ? '\nRESULT: PASS — join, approval, WhatsApp link, direct self-confirm and attendance work at the target.'
    : `\nRESULT: FAIL — ${reporter.failures} check(s) failed.`,
)
process.exit(reporter.failures === 0 ? 0 : 1)
