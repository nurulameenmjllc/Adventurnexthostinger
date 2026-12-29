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
//     admin approves it. The disposable hike is assigned to the test member as
//     organiser and closed as completed, so the approval must create a real
//     active Hall award (Trail Leader) for the member. After approval it checks
//     the member notification, audit entry, Hall award and Passport award.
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

  const closing = await api(`${tripPath}/closing`, {
    method: 'PUT',
    cookie: adminCookie,
    body: { allAccounted: true, outcome: 'completed' },
  })
  check(
    closing.status === 200 && closing.json?.closing?.outcome === 'completed',
    'test hike closing saved as completed',
    show(closing),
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

  // Hall counts led hikes from the organiser. Hand the completed hike to the
  // test member after the pending request exists, so admin approval creates a
  // real active Hall award (Trail Leader) for them.
  const assignOrganizer = await api('/api/admin/smoke/hike-organizer', {
    method: 'POST',
    cookie: adminCookie,
    body: { runId, tripId, memberSub },
  })
  check(
    assignOrganizer.status === 200 &&
      assignOrganizer.json?.ok === true &&
      assignOrganizer.json?.organizerSub === memberSub,
    'test member is the organiser of the disposable hike',
    show(assignOrganizer),
  )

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

  const memberNotifications = await api('/api/notifications?limit=50', { cookie: memberCookie })
  const notificationItems = memberNotifications.json?.items ?? []
  const attendanceNotice = notificationItems.find(
    (item) =>
      item?.type === 'attendance_verified' &&
      item?.link === `/schedule/${encodeURIComponent(tripId)}`,
  )
  check(
    memberNotifications.status === 200 &&
      attendanceNotice?.title === 'Attendance verified' &&
      String(attendanceNotice?.body ?? '').includes(tripTitle),
    'member received the attendance verified notification',
    show(memberNotifications),
  )

  const audit = await api('/api/admin/audit?limit=100', { cookie: adminCookie })
  const auditEntry = (audit.json?.items ?? []).find(
    (item) =>
      item?.action === 'trip.attendance_verified' &&
      item?.targetId === tripId &&
      String(item?.details ?? '').includes(memberSub),
  )
  check(
    audit.status === 200 && Boolean(auditEntry),
    'audit log recorded the attendance approval',
    auditEntry ? `action=${auditEntry.action}` : show(audit),
  )

  const hallProfile = await api(`/api/hall/members/${encodeURIComponent(memberSub)}`, {
    cookie: adminCookie,
  })
  const hallAdmin = await api('/api/hall/admin', { cookie: adminCookie })
  const hallCounts = {
    hikes: hallProfile.json?.verifiedHikes,
    leaders: hallProfile.json?.ledHikes,
    explorers: hallProfile.json?.distinctTrails,
  }
  const expectedHallKeys = (hallAdmin.json?.milestones ?? [])
    .filter((milestone) => milestone?.active === true && typeof hallCounts[milestone.category] === 'number')
    .filter((milestone) => hallCounts[milestone.category] >= Number(milestone.threshold))
    .map((milestone) => milestone.key)
    .sort()
  const actualHallKeys = (hallProfile.json?.awards ?? [])
    .filter((award) => award?.status !== 'revoked')
    .map((award) => award.awardKey)
    .sort()
  check(
    hallProfile.status === 200 &&
      hallAdmin.status === 200 &&
      hallProfile.json?.verifiedHikes === 1 &&
      hallProfile.json?.ledHikes === 1 &&
      typeof hallProfile.json?.firstHikeAt === 'number' &&
      Array.isArray(hallProfile.json?.awards) &&
      Array.isArray(hallAdmin.json?.milestones) &&
      actualHallKeys.includes('leaders-1') &&
      expectedHallKeys.length > 0 &&
      expectedHallKeys.length === actualHallKeys.length &&
      expectedHallKeys.every((key) => actualHallKeys.includes(key)),
    'Hall profile shows the verified hike and creates the Trail Leader award',
    `verifiedHikes=${hallProfile.json?.verifiedHikes ?? 'unknown'} ledHikes=${hallProfile.json?.ledHikes ?? 'unknown'} awards=${actualHallKeys.join(',') || 'none'}`,
  )

  const passportProfile = await api(`/api/passport/${encodeURIComponent(memberSub)}`, {
    cookie: memberCookie,
  })
  const firstHikeBadge = (passportProfile.json?.badges ?? []).find((badge) => badge?.key === 'first-hike')
  const badgeNotice = notificationItems.find(
    (item) => item?.type === 'badge_earned' && String(item?.title ?? '').includes('First Hike'),
  )
  check(
    passportProfile.status === 200 &&
      passportProfile.json?.stats?.hikes === 1 &&
      Boolean(firstHikeBadge?.earnedOn) &&
      Boolean(badgeNotice),
    'Passport shows the First Hike award from the approval',
    `hikes=${passportProfile.json?.stats?.hikes ?? 'unknown'} badge=${firstHikeBadge?.key ?? 'none'}`,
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
    ? '\nRESULT: PASS — join, approval, WhatsApp link, direct self-confirm, attendance and Hall award work at the target.'
    : `\nRESULT: FAIL — ${reporter.failures} check(s) failed.`,
)
process.exit(reporter.failures === 0 ? 0 : 1)
