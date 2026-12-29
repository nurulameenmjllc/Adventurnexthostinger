# Attendance Verification — Duplicate Cleanup Dry-Run (Stage 2)

Dry-run only. No production records were deleted, merged, revoked or modified.
Counts come from the live admin API on 29 December 2026.

## 1. Dependency inspection

For each of the 22 recovered requests (`recovered-attendance:*`):

- **hike_attendance**: none remains for the recovered request. The row was deleted
  when it was recovered. The (trip, hiker) attendance mark, if any, belongs to
  the original approval and is shared. Deleting the recovered request does not
  remove any hike_attendance row.
- **trip_attendance_status**: recovery only runs when no status row exists for
  that (trip, hiker). So the recovered request owns no status row. The status
  row, if any, is shared with the original. Deleting the recovered request does
  not remove it.
- **Passport awards / badges**: not tied to a request ID. They are computed
  from hike_attendance and trip_attendance_status. Deleting the recovered
  request does not change them.
- **Hall recognitions**: refreshed on approval but driven by attendance marks,
  not request IDs. Deleting the recovered request does not change them.
- **Admin notifications**: one `req:attendance_verification:recovered-...`
  notification per recovered request (22 total), all status `approved`. These
  would become orphans. The existing orphan-cleanup in
  `recoverHistoricalAttendanceConfirmations` deletes orphan admin notifications
  on the next schema run, so they would be removed automatically after cleanup.
- **Member notifications**: one `attendance_verified` notification per recovered
  approval (22 total), recipient = the member. These are not keyed to the
  request ID and would remain as duplicates unless cleaned in a later stage.
- **Audit log**: entries are keyed to (trip, hiker), not to the request ID.
  No audit history is tied to the recovered request. The recovered row's own
  `reviewed_at` / `reviewed_by` is lost when the row is deleted; this is the
  only audit data on the row.
- **Other tables**: no foreign key references `ascent_claims.id`. No other
  table references the recovered request ID.

## 2. Records safe to remove (18 pairs)

These 18 originals already carry a reviewer (`nurulameen.mjllc@gmail.com`) and
timestamp. The recovered row is fully redundant: same status, same reviewer,
same hike. Deleting it loses only the duplicate approval action.

| # | Original request ID | Recovered request ID | Member | Hike ID |
|---|---|---|---|---|
| 1 | b2cd4e25-74b6-4556-9db0-228354d19594 | recovered-attendance:34d8dd5f-a983-4139-bf1b-5b42bdff2498 | Gulnara Frantsuzova | d8ba2d00-5c4a-4a61-8e14-0552bbcd1088 |
| 2 | 543166f3-037d-4510-9ef5-89f625ceee2e | recovered-attendance:41d0b2d2-9a60-41b6-99bd-0ea089bae977 | Nurul Ameen | historical-past-2026-07-12 |
| 3 | 41873e61-92ce-4247-9535-3cae02cfe042 | recovered-attendance:eeca9269-4a12-4957-a608-b78eff88dbd0 | Nurul Ameen | 87e6f58e-eefd-411b-bb82-a64c8d459be0 |
| 4 | 64328b8b-3dfe-40c3-80a9-7bc03acf6510 | recovered-attendance:82149676-e1d6-4f77-b77d-a3a126071cb8 | Nurul Ameen | historical-past-2026-07-26 |
| 5 | 9d349a90-1133-48b6-895f-83f758265f5b | recovered-attendance:d4009aa9-c215-4930-9ed0-e9a2864e9f6f | Nurul Ameen | historical-past-2026-08-23 |
| 6 | 02f7da76-f104-4421-8459-e5ae2d67c55a | recovered-attendance:41cf078e-9c18-4611-8191-a2e113bc4f8d | Nurul Ameen | historical-past-2026-08-09 |
| 7 | a2490524-131f-46e0-b36f-752278a3d179 | recovered-attendance:152f17a5-b831-4f14-8093-550567a0edf7 | Nurul Ameen | historical-past-2026-08-16 |
| 8 | 62e1b541-4626-4dd8-b3f7-f3bbdeb83485 | recovered-attendance:bfeb6fb8-5c06-4a01-bf6e-1c7249a99ea2 | Nurul Ameen | ae-trip-80002540283261 |
| 9 | 9ae34054-3ec0-4858-8bbd-2a6f96d5fc88 | recovered-attendance:2e22eec8-3edb-4773-b2bc-d95af63e6e10 | Nurul Ameen | ae-trip-80003117176297 |
| 10 | 9e98a354-3529-4825-a6d7-671342970afa | recovered-attendance:2892706a-6d01-4c40-b6ce-83ffefacb08e | Nurul Ameen | ae-trip-80001097734829 |
| 11 | 90eeba37-fa7b-4807-bb39-4ba8a0791082 | recovered-attendance:5d224b79-89c4-4271-9c43-4abc513e0583 | Nurul Ameen | ae-trip-al-ghail-dam-2026-10-18 |
| 12 | cb19b956-a06d-4612-b5e6-911ec76b2c30 | recovered-attendance:8f4c92f2-d2f5-44e5-9a48-f1d487ef6d63 | Nurul Ameen | historical-past-2026-10-25 |
| 13 | 4c2c844e-9579-430f-b7ea-8d4715fad874 | recovered-attendance:e04f059a-52b4-4488-a271-a23f106be907 | Nurul Ameen | ae-trip-80002727950461 |
| 14 | 06b5dad1-27bc-4260-b9d0-a0800da4f482 | recovered-attendance:ef5f0332-baf3-4a3a-87ad-2b94e88a9486 | Nurul Ameen | ae-trip-wadi-shawkha-dam-2026-11-08 |
| 15 | 8bdbf01c-f681-4be3-89db-1a6dfea392ac | recovered-attendance:2e4e56e2-499e-4a1b-a489-9df899a24111 | Nurul Ameen | ae-trip-wadi-al-madeeq-2026-09-20 |
| 16 | 28999019-ed3b-437d-8c2f-382ecd9691c2 | recovered-attendance:961fb5ef-ee57-4e61-8533-b95bb96894c6 | Nurul Ameen | ae-trip-wadi-borak-2026-09-13 |
| 17 | 9425eeec-83f1-437d-bcea-d2d622622344 | recovered-attendance:5b0ac35d-3997-4d5e-9bbe-5c324db21b10 | Nurul Ameen | historical-past-2026-09-06 |
| 18 | 853695a5-452b-4c1f-bc56-e8d0df594671 | recovered-attendance:81cd6f67-86a0-4b05-a67c-e6c691afe325 | Nurul Ameen | historical-past-2026-08-30 |

Action if approved: delete these 18 recovered rows. Retain the original. No change to
attendance, Passport, badges, Hall, audit history or member notifications.

## 3. Records requiring manual review (4 pairs)

These 4 originals have `reviewed_by = null` (reviewed_at is set). The recovered
row carries the only reviewer identity (`nurulameen.mjllc@gmail.com`). Deleting
the recovered row would lose that reviewer. Decide per pair whether to:

- copy the recovered reviewer/timestamp onto the original and then delete the
  recovered row, or
- retain the recovered row instead and delete the original, or
- keep both.

| # | Original request ID | Recovered request ID | Member | Hike ID | Original reviewed_at | Recovered reviewed_by |
|---|---|---|---|---|---|---|
| 1 | d809e65d-3829-4d5b-b2db-5635a4d38a53 | recovered-attendance:aad85d76-1afe-4ec4-a5c1-6f32aa076015 | Nurul Ameen | historical-past-2026-08-02 | 1797011794029 | nurulameen.mjllc@gmail.com |
| 2 | e765acde-6a09-453f-9e22-8eb5d16aafd7 | recovered-attendance:23952b54-c5cc-46d2-b7b7-3f003ee48547 | Nurul Ameen | a954bf11-23ff-47f5-9aee-6e6cce7f5a54 | 1797011744774 | nurulameen.mjllc@gmail.com |
| 3 | d4f1fac2-b17e-42e5-836c-147c83c81185 | recovered-attendance:66731294-0635-4ebe-b9be-2a80755a0ada | Nurul Ameen | ae-trip-80003572094665 | 1797011874418 | nurulameen.mjllc@gmail.com |
| 4 | bcf65ba3-0c10-4710-8e56-d248fb2c9ad9 | recovered-attendance:0663c43f-e6a6-4270-82da-9aefde86c971 | Nurul Ameen | historical-past-2026-11-22 | 1797011853876 | nurulameen.mjllc@gmail.com |

Until a decision is made, these 4 pairs keep 2 approved requests each.

## 4. Expected approved-count change

| Metric | Now | After removing 18 safe rows | After also resolving 4 manual pairs |
|---|---|---|---|
| Approved attendance-verification requests | 165 | 147 | 143 |
| Total attendance-verification requests | 170 | 152 | 148 |
| Unique (member, hike) approved pairs | 143 | 143 | 143 |
| Duplicate pairs remaining | 22 | 4 | 0 |

## 5. Verification after cleanup (when approved)

- Each of the 18 (or 22) member/hike pairs has one effective approved request.
- Original approval history (reviewer, timestamp, notes) remains intact.
- Verified attendance (hike_attendance, trip_attendance_status) unchanged.
- Passport and badge records unchanged.
- Hall recognitions unchanged.
- No new duplicates can be created: `recoverHistoricalAttendanceConfirmations` now
  blocks recovery when any equivalent request exists for the same (trip, hiker).
- Orphan admin notifications auto-cleaned on next schema run.
- 22 (or 18) member notifications remain as duplicates; handle in a later stage.

## 6. Not done in this stage

No data was changed. Cleanup awaits approval. Notification cleanup is deferred.
