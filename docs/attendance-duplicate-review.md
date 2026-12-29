# Attendance Verification — Duplicate Request Review (Stage 1)

Review-only report. No production records were deleted, merged, revoked or
modified. All figures come from the live admin API on 29 December 2026.

## Summary

- 22 duplicate pairs were found. Each pair is one original request plus one
  `recovered-attendance:*` request for the same member and hike.
- Both rows in every pair have status `approved`.
- The original request carries the approval history (reviewer, reviewed_at,
  note). The recovered row was created by `recoverHistoricalAttendanceConfirmations`
  and has note "Recovered from an earlier confirmation".
- Retain the original request in every case. The recovered row is the duplicate
  and is the candidate for a future cleanup stage.

## Original request type

For 18 of the 22 pairs the original request has a `req:hike_credit:` notification,
so its stored type is `hike_credit` (legacy). For the remaining 4 pairs the
original request has no notification at all (bulk-approved historical rows).

The recovered request type is always `attendance_verification`.

## Duplicate pairs

| # | Original request ID | Original type | Recovered request ID | Recovered type | Member | Hike ID | Original status | Recovered status | Retain | Reason |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | b2cd4e25-74b6-4556-9db0-228354d19594 | hike_credit | recovered-attendance:34d8dd5f-a983-4139-bf1b-5b42bdff2498 | attendance_verification | Gulnara Frantsuzova | d8ba2d00-5c4a-4a61-8e14-0552bbcd1088 | approved | approved | Original | Carries reviewer and reviewed_at |
| 2 | 543166f3-037d-4510-9ef5-89f625ceee2e | hike_credit | recovered-attendance:41d0b2d2-9a60-41b6-99bd-0ea089bae977 | attendance_verification | Nurul Ameen | historical-past-2026-07-12 | approved | approved | Original | Carries reviewer and reviewed_at |
| 3 | 41873e61-92ce-4247-9535-3cae02cfe042 | hike_credit | recovered-attendance:eeca9269-4a12-4957-a608-b78eff88dbd0 | attendance_verification | Nurul Ameen | 87e6f58e-eefd-411b-bb82-a64c8d459be0 | approved | approved | Original | Carries reviewer and reviewed_at |
| 4 | 64328b8b-3dfe-40c3-80a9-7bc03acf6510 | hike_credit | recovered-attendance:82149676-e1d6-4f77-b77d-a3a126071cb8 | attendance_verification | Nurul Ameen | historical-past-2026-07-26 | approved | approved | Original | Carries reviewer and reviewed_at |
| 5 | d809e65d-3829-4d5b-b2db-5635a4d38a53 | (no notification) | recovered-attendance:aad85d76-1afe-4ec4-a5c1-6f32aa076015 | attendance_verification | Nurul Ameen | historical-past-2026-08-02 | approved | approved | Original | Carries reviewed_at |
| 6 | 9d349a90-1133-48b6-895f-83f758265f5b | hike_credit | recovered-attendance:d4009aa9-c215-4930-9ed0-e9a2864e9f6f | attendance_verification | Nurul Ameen | historical-past-2026-08-23 | approved | approved | Original | Carries reviewer and reviewed_at |
| 7 | 02f7da76-f104-4421-8459-e5ae2d67c55a | hike_credit | recovered-attendance:41cf078e-9c18-4611-8191-a2e113bc4f8d | attendance_verification | Nurul Ameen | historical-past-2026-08-09 | approved | approved | Original | Carries reviewer and reviewed_at |
| 8 | a2490524-131f-46e0-b36f-752278a3d179 | hike_credit | recovered-attendance:152f17a5-b831-4f14-8093-550567a0edf7 | attendance_verification | Nurul Ameen | historical-past-2026-08-16 | approved | approved | Original | Carries reviewer and reviewed_at |
| 9 | 62e1b541-4626-4dd8-b3f7-f3bbdeb83485 | hike_credit | recovered-attendance:bfeb6fb8-5c06-4a01-bf6e-1c7249a99ea2 | attendance_verification | Nurul Ameen | ae-trip-80002540283261 | approved | approved | Original | Carries reviewer and reviewed_at |
| 10 | 9ae34054-3ec0-4858-8bbd-2a6f96d5fc88 | hike_credit | recovered-attendance:2e22eec8-3edb-4773-b2bc-d95af63e6e10 | attendance_verification | Nurul Ameen | ae-trip-80003117176297 | approved | approved | Original | Carries reviewer and reviewed_at |
| 11 | 9e98a354-3529-4825-a6d7-671342970afa | hike_credit | recovered-attendance:2892706a-6d01-4c40-b6ce-83ffefacb08e | attendance_verification | Nurul Ameen | ae-trip-80001097734829 | approved | approved | Original | Carries reviewer and reviewed_at |
| 12 | 90eeba37-fa7b-4807-bb39-4ba8a0791082 | hike_credit | recovered-attendance:5d224b79-89c4-4271-9c43-4abc513e0583 | attendance_verification | Nurul Ameen | ae-trip-al-ghail-dam-2026-10-18 | approved | approved | Original | Carries reviewer and reviewed_at |
| 13 | cb19b956-a06d-4612-b5e6-911ec76b2c30 | hike_credit | recovered-attendance:8f4c92f2-d2f5-44e5-9a48-f1d487ef6d63 | attendance_verification | Nurul Ameen | historical-past-2026-10-25 | approved | approved | Original | Carries reviewer and reviewed_at |
| 14 | 4c2c844e-9579-430f-b7ea-8d4715fad874 | hike_credit | recovered-attendance:e04f059a-52b4-4488-a271-a23f106be907 | attendance_verification | Nurul Ameen | ae-trip-80002727950461 | approved | approved | Original | Carries reviewer and reviewed_at |
| 15 | 06b5dad1-27bc-4260-b9d0-a0800da4f482 | hike_credit | recovered-attendance:ef5f0332-baf3-4a3a-87ad-2b94e88a9486 | attendance_verification | Nurul Ameen | ae-trip-wadi-shawkha-dam-2026-11-08 | approved | approved | Original | Carries reviewer and reviewed_at |
| 16 | e765acde-6a09-453f-9e22-8eb5d16aafd7 | (no notification) | recovered-attendance:23952b54-c5cc-46d2-b7b7-3f003ee48547 | attendance_verification | Nurul Ameen | a954bf11-23ff-47f5-9aee-6e6cce7f5a54 | approved | approved | Original | Carries reviewed_at |
| 17 | d4f1fac2-b17e-42e5-836c-147c83c81185 | (no notification) | recovered-attendance:66731294-0635-4ebe-b9be-2a80755a0ada | attendance_verification | Nurul Ameen | ae-trip-80003572094665 | approved | approved | Original | Carries reviewed_at |
| 18 | bcf65ba3-0c10-4710-8e56-d248fb2c9ad9 | (no notification) | recovered-attendance:0663c43f-e6a6-4270-82da-9aefde86c971 | attendance_verification | Nurul Ameen | historical-past-2026-11-22 | approved | approved | Original | Carries reviewed_at |
| 19 | 8bdbf01c-f681-4be3-89db-1a6dfea392ac | hike_credit | recovered-attendance:2e4e56e2-499e-4a1b-a489-9df899a24111 | attendance_verification | Nurul Ameen | ae-trip-wadi-al-madeeq-2026-09-20 | approved | approved | Original | Carries reviewer and reviewed_at |
| 20 | 28999019-ed3b-437d-8c2f-382ecd9691c2 | hike_credit | recovered-attendance:961fb5ef-ee57-4e61-8533-b95bb96894c6 | attendance_verification | Nurul Ameen | ae-trip-wadi-borak-2026-09-13 | approved | approved | Original | Carries reviewer and reviewed_at |
| 21 | 9425eeec-83f1-437d-bcea-d2d622622344 | hike_credit | recovered-attendance:5b0ac35d-3997-4d5e-9bbe-5c324db21b10 | attendance_verification | Nurul Ameen | historical-past-2026-09-06 | approved | approved | Original | Carries reviewer and reviewed_at |
| 22 | 853695a5-452b-4c1f-bc56-e8d0df594671 | hike_credit | recovered-attendance:81cd6f67-86a0-4b05-a67c-e6c691afe325 | attendance_verification | Nurul Ameen | historical-past-2026-08-30 | approved | approved | Original | Carries reviewer and reviewed_at |

## Retention rule

Retain the original request in every pair. It holds the approval decision, reviewer identity, timestamp and any note. The recovered request is a system-generated duplicate and carries no additional approval information. A future cleanup stage may remove the recovered rows after review; this stage does not touch them.
