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
5. Confirm the button now shows `Marked — undo`.
6. Open the hike detail page.
7. Confirm the marked state is still correct.
8. Confirm no list of other members who marked the hike is visible.
9. Check the page data for the same hike:
   - `myAttendance` must be `true` after marking.
   - `attendance` must be `null`.
   - `attendance` must not contain names or times for non-admin members.
10. Tap undo.
11. Reload the page.
12. Confirm the unmarked state is correct.

## Cleanup

- Undo test marks after each check.
- Remove test RSVPs, claims, logs, photos, and comments created by the test account.
- Delete the test hiker profile when the test account is no longer needed.
  Deleting the profile removes its logs, sign-ups, marks, and files through the
  normal hiker-delete flow.
- Keep the Freebuff account only if you will reuse it for later member tests.
- If you reuse it, reset its profile data before the next test round.
- Never give the test account admin rights.
- Never use a real member's account for tests without that member's clear permission.

## Why this is safe

- Admin rights come only from `ADMIN_EMAILS`, `MASTER_ADMIN_EMAIL`, or a
  promotion stored in the site. A new test account has none of these.
- The server sends `myAttendance` to every signed-in member.
- The server sends the full marked list only to an admin or the hike organiser.
- For other members, the server sends `attendance: null`, so names and times do
  not leave the server.
- Profile deletion removes the test member's rows, so cleanup does not touch
  real member data.
