# Schema history

The database is created and migrated in code (`src/worker/db.ts`): `CREATE TABLE`
for new databases, an `*_ALTERS` list for columns added to databases that already
exist, and `RETIRED_COLUMNS`, keyed by table, for columns that were removed from
the app. Every statement is guarded, so applying this file to an up-to-date
database is a no-op.

When a column stops being read and written, it is deleted from `CREATE TABLE`
and from the matching `*_ALTERS` list, and its name is added to `RETIRED_COLUMNS`
so existing databases drop it on the next start. Record it below so the schema
history is not only visible in code.

## Retired columns

| Date | Table | Column | Reason |
| --- | --- | --- | --- |
| 2026-11-15 | `trip_photos` | `uploader_name` | Name copied from `hikers` at upload time. It was written on both photo uploads, selected and returned as `uploaderName`, but no screen ever read that field and the uploader's name is available from `uploader_sub`. |
| 2026-11-14 | `hikers` | `badges` | Stored copy of a hiker's badges from before badges were derived. Its only writer was a master-admin endpoint no screen called, and its only reader (the hikers directory) could never show anything. Badges are derived from the logbook on every read in `badges.ts`. |
| before 2026-11-14 | `hikers` | `emergency_name_2`, `emergency_phone_2`, `emergency_relation_2` | Secondary emergency contact, removed from every form and payload; the primary contact columns remain. |

## Columns kept on purpose

| Table | Column | Why |
| --- | --- | --- |
| `hikers` | `updated_at` | Written on every profile and avatar change as a row audit stamp, but never displayed. |
| `trips` | `series_id` | The only link between the events of one repeating plan. It is written when a repeating plan is created and returned by the API, but no screen groups or lists a series yet, so nothing reads it today. Kept because no other column carries the grouping and dropping it would lose the information for good. |
| `trip_photos` | `uploader_sub` | Not displayed either, but it is not dead: the photos are found by it when a hiker's account is deleted, and it is the source of `createdBy` on every photo. |
| `trips` | `created_at`, `updated_at` | Row audit stamps, returned by the API but never displayed. |
| `trips` | `under_18` | Whether under-18s may join a hike. One of the values `'allowed'`, `'not_allowed'` or `NULL`. New plans default to `'not_allowed'`, and a row that predates the choice still carries `NULL` and reads as unset on every page. | 
| `trails` | `created_at`, `updated_at` | Row audit stamps, returned by the API but never displayed. |

## Adding a migration

1. Add the `ALTER TABLE … ADD COLUMN` statement to the table's `*_ALTERS` list.
2. Add the same column to the table's `CREATE TABLE` so new databases get it too.
3. To retire one: remove it from both lists, add it to `RETIRED_COLUMNS` under
   its table, and delete the code that read and wrote it.
4. Add a row to the table above with the date and the reason.
