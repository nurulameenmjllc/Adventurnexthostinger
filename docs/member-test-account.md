# Regular-member test account

Use one separate Freebuff account only for member-view tests.
Do not use your admin account for these checks.

## Setup

1. Create the test account with Google, GitHub, or Apple.
2. Use a display name that shows it is a test account, for example `Test Member (do not use)`.
3. Do not add the test email to `ADMIN_EMAILS` or `MASTER_ADMIN_EMAIL`.
4. Do not promote the test account in the site admin settings.
5. Sign in to the live site with the test account.
6. Complete the hiking registration once.
   - Use clearly fake test data.
   - Use `None` for medical notes unless a test needs another value.
   - Do not enter a real person's phone number or medical details.

## Member-view check

1. Open a past hike that the organiser has marked Completed (a past hike with no
   Completed marker shows no `I Was on This Hike` button).
2. Confirm `I Was on This Hike` is visible.
3. Tap `I Was on This Hike`.
4. Reload the page.
5. Confirm the waiting message is shown:
   `Your attendance confirmation is waiting for admin verification.`
   with a `Cancel Request` button.
6. Check the page data for the same hike while the request is pending:
   - `myAttendance` must be `false`.
   - `myAttendanceVerification` must be `'pending'`.
   - `attendance` must be `null`.
   - `attendance` must not contain names or times for non-admin members.
7. Confirm the hike does not count toward Passport, badges, or attendance
   statistics yet. Attendance is written only after an admin approves.
8. Ask an admin to approve the request in
   Admin Panel → Requests & Notifications. Open the hike page and reload.
9. Confirm the page now shows `Already confirmed your participation` with a
   `Cancel Confirmation` button.
10. Check the page data again:
    - `myAttendance` must be `true`.
    - `myAttendanceVerification` must be `'approved'`.
    - `attendance` must still be `null` for non-admin members.
11. Confirm the hike now counts toward Passport, badges, and attendance
    statistics.
12. Also check a second pending request:
    - Tap `I Was on This Hike` on another completed hike.
    - Reload and confirm the waiting message and `Cancel Request` are shown.
    - Tap `Cancel Request` and reload.
    - Confirm the `I Was on This Hike` button is shown again, and the request is
      gone from the admin request list.
13. Check a rejected request:
    - Tap `I Was on This Hike` on a completed hike.
    - Ask an admin to reject the request.
    - Reload and confirm the page shows
      `Your attendance request was not approved.`
      with the `I Was on This Hike` button so the member can ask again.
    - Confirm `myAttendance` is still `false` and the hike does not count.
14. Confirm no list of other members who marked the hike is visible.

## Cleanup

- Cancel pending test requests after each check. Existing verified attendance cannot be cancelled by the member; remove it through the normal admin tools.
- Remove test RSVPs, claims, logs, photos, and comments created by the test account.
- Delete the test hiker profile when the test account is no longer needed.
  Deleting the profile removes its logs, sign-ups, marks, and files through the
  normal hiker-delete flow.
- Keep the Freebuff account only if you will reuse it for later member tests.
- If you reuse it, reset its profile data before the next test round.
- Never give the test account admin rights.
- Never use a real member's account for tests without that member's clear permission.

## Automated production smoke check

Use the script after a production deploy that includes the attendance flow changes.
It uses a dedicated disposable member and a master admin session.

1. Set a master admin login in your shell (do not save it in a file):
   `SMOKE_ADMIN_EMAIL="master@example.com"` and `SMOKE_ADMIN_PASSWORD="..."`.
   A saved browser session cookie works too with `SMOKE_ADMIN_COOKIE`.
2. Run `npm run smoke:attendance`.
   To test another address, add `-- --base-url https://your-test-host` or set
   `SMOKE_BASE_URL`. Plain HTTP is accepted only on loopback.
3. The script signs in as the master admin, checks `auth mode` is local, checks
   health, and calls the cleanup endpoint with `dryRun` before changing anything.
   An older deployment that does not have the cleanup endpoint fails here and
   leaves production unchanged.
4. It registers a new test member named `attendance-smoke+<runId>@example.com`,
   completes the test registration, and creates a completed test hike titled
   `SMOKE TEST attendance flow <runId>` with the admin session.
5. It checks the flow: pending request, reject with a reason, the member sees
   the reason, resubmission keeps rejected history, and approval shows approved
   attendance. It also checks that a non-admin member gets `attendance: null`.
6. In `finally`, it calls `POST /api/admin/smoke/cleanup` with the run id. Only a
   master admin can call it, and it refuses a member or hike without the run
   markers. It deletes the test member, login rows, test hike, claims, attendance
   rows and related notifications. It then confirms the hike is gone and the
   member session is refused.
7. If cleanup fails, the script prints the run id and record ids for manual
   cleanup and exits non-zero. Audit log entries are kept on purpose.

Do not put admin credentials in the repository, workflow files, or chat.
The script never uses a real member account and refuses non-HTTPS remote targets.

## Quick live check after each deploy

Run the shorter deploy check after each production deploy:

```sh
SMOKE_ADMIN_COOKIE="..." npm run smoke:deploy
```

It checks the pending join, WhatsApp link hidden before approval, WhatsApp link
shown after approval, the admin or hike organiser confirming their own
attendance directly with no pending request, and attendance request approval.
After approval it also checks the member notification, audit entry, Hall awards
and Passport awards. It creates one disposable member and one disposable hike,
then removes both through the smoke cleanup endpoint. The run does not touch
real member data or real hikes.

The GitHub workflow `.github/workflows/deploy-smoke.yml` runs this check
automatically after each push to `main`, once the live site reports the new
commit. Add one repository secret to enable it:

- `SMOKE_ADMIN_COOKIE`, or
- `SMOKE_ADMIN_EMAIL` and `SMOKE_ADMIN_PASSWORD` for a master admin account.

If no secret is set, the workflow skips the live check and shows a notice. It
does not fail the push.

## Why this is safe

- Admin rights come only from `ADMIN_EMAILS`, `MASTER_ADMIN_EMAIL`, or a
  promotion stored in the site. A new test account has none of these.
- The server sends `myAttendance` to every signed-in member.
- The server sends the full marked list only to an admin or the hike organiser.
- For other members, the server sends `attendance: null`, so names and times do
  not leave the server.
- Profile deletion removes the test member's rows, so cleanup does not touch
  real member data.
