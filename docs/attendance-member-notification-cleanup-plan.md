# Attendance Verification — Orphan Member Notification Cleanup (Stage 3 Plan)

Planning only. No data has been changed. No production records were deleted, merged, revoked or modified.

## 1. Background

Stage 2 (approved) removes 18 redundant recovered `attendance_verification` request rows (and, per the latest approval, also resolves the 4 manual-review pairs by copying the recovered reviewer/timestamp onto the original and then deleting the recovered row). After those deletions, the admin notification rows become orphans and are auto-cleaned by the existing `recoverHistoricalAttendanceConfirmations` orphan-notification cleanup on the next schema run.

The **member** notifications are different. Each recovered approval created one `attendance_verified` notification for the member (recipient_role = 'member', type = 'attendance_verified', link = the hike schedule page). These notifications are **not keyed to the request ID**, so they are not removed automatically. They remain as duplicates: one from the original approval, one from the recovered approval, for the same member and hike.

## 2. Scope

- **In scope**: remove the duplicate member `attendance_verified` notification that was created by each recovered approval.
- **Out of scope**: admin notifications (auto-cleaned), audit log, attendance marks, Passport awards, badges, Hall of Fame, genuine approval history, and any notification that is the only one for its (member, hike).

## 3. How duplicates are identified

A member notification is a duplicate when **all** of these hold:

1. `recipient_role = 'member'`
2. `type = 'attendance_verified'`
3. The same `(recipient_sub, link)` pair appears more than once.
4. The extra rows are the ones created by the recovered approvals.

Because the notification does not store a request ID, the recovered-approval notification is identified by its later `created_at`: the recovered request was created (and approved) after the original approval, so its member notification has a later `created_at`.

For each `(recipient_sub, link)` group with more than one row, keep the **earliest** `created_at` row (the original approval's notification) and remove the rest.

## 4. Expected counts (after Stage 2 + Stage 3)

| Metric | Before Stage 2 | After Stage 2 | After Stage 3 |
|---|---|---|---|
| Recovered request rows | 22 | 0 | 0 |
| Duplicate member notifications | 22 | 22 | 0 |
| Member `attendance_verified` notifications (total) | current + 22 | same | current |

(Exact "current" baseline to be captured from the live DB before execution.)

## 5. Safeguards

- Run inside a single transaction (`BEGIN IMMEDIATE` ... `COMMIT`).
- Pre-check: count the duplicate groups and confirm the number of rows to delete matches the expected count (22 if only Stage 2's 18 were done, or 22 if all 22 pairs were resolved).
- Post-check: verify no `(recipient_sub, link)` group has more than one `attendance_verified` notification, and that the total count dropped by the expected number.
- If any pre-check or post-check fails, `ROLLBACK` and report.
- Do not touch admin notifications, audit log, attendance, Passport, badges, or Hall.

## 6. SQL (draft, for review)

```sql
BEGIN IMMEDIATE;

-- Pre-check: number of duplicate rows to remove.
-- For each (recipient_sub, link) group with > 1 attendance_verified notification,
-- keep the earliest created_at row; delete the rest.
-- Expected: 22 (or 18 if only Stage 2's safe rows were removed).
SELECT COUNT(*) AS to_delete
FROM notifications n
WHERE n.recipient_role = 'member'
  AND n.type = 'attendance_verified'
  AND EXISTS (
    SELECT 1 FROM notifications o
    WHERE o.recipient_sub = n.recipient_sub
      AND o.link = n.link
      AND o.type = 'attendance_verified'
      AND o.recipient_role = 'member'
      AND o.created_at < n.created_at
  );

-- Delete the duplicate (later) rows, keeping the earliest per group.
DELETE FROM notifications
WHERE id IN (
  SELECT n.id
  FROM notifications n
  WHERE n.recipient_role = 'member'
    AND n.type = 'attendance_verified'
    AND EXISTS (
      SELECT 1 FROM notifications o
      WHERE o.recipient_sub = n.recipient_sub
        AND o.link = n.link
        AND o.type = 'attendance_verified'
        AND o.recipient_role = 'member'
        AND o.created_at < n.created_at
    )
);

-- Post-check: no duplicate groups remain.
-- SELECT recipient_sub, link, COUNT(*) FROM notifications
-- WHERE recipient_role='member' AND type='attendance_verified'
-- GROUP BY recipient_sub, link HAVING COUNT(*) > 1;
-- (must return 0 rows)

COMMIT;
```

## 7. Not done in this stage

- No data was changed. Execution awaits approval and DB access.
- Admin notification orphans are handled automatically by the existing schema-run cleanup.
- The 4 manual-review pairs (if not yet resolved) would leave 4 additional duplicate member notifications.

## 8. Dependency

This stage depends on Stage 2 being executed first (the recovered request rows must be deleted before the member notifications are cleaned, so the counts reconcile). If Stage 2 is not yet executed, Stage 3 should not run.