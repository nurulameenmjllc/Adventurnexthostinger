# Scheduled hikes and events migration

This page records the copy of the live schedule into this Hostinger copy.
It is a record of what was copied, and what is still missing.

## Source

- Live site: `https://www.adventurnext.com`
- Read from the public pages only: `/api/public/schedule` and `/api/public/trails`.
- The admin export, the backup download and the import routes answer HTTP 401
  without a signed-in master admin. No live login was used.

## What was copied

| Item | Live | Copied |
| --- | --- | --- |
| Hikes | 445 | 445 |
| Urban hikes | 9 | 9 |
| Other social events | 7 | 7 |
| Trails in the library | 60 | 94 trails created from the event rows |
| Gallery photos | 61 entries | 11 files |
| Trail photos | 2 | 2 |

The live rows keep their own id, title, date and time, meeting point, pace,
capacity, status, gear list, trail name and region, difficulty, distance,
elevation, duration, parking link, Wikiloc link and organizer name.

Existing rows were updated when the live row was newer. The same hike is never
added twice: the copy matches on the live id first and on title plus date second.

## What is missing

The public pages hide some fields on purpose. These fields were not copied,
because there is no way to read them without a live admin sign-in:

- Hike descriptions, notes and announcements (all 461 rows are empty on the web).
- Participant lists, RSVP answers and approval state.
- WhatsApp invite links.
- Member-only photos and attachments.
- Capacity and meeting point where the live row has none
  (369 rows have no capacity, 15 rows have no meeting point).

The live gallery has 61 entries, but 50 of their image files answer HTTP 404 on
the live site. Those files are broken at the source, so they were not copied.

## To finish the copy

The owner signs in to the live site as master admin and downloads the backup:
Master Administration (`/admin/dashboard`) → Records backup → Export everything now → Download. The JSON alone is not enough: also copy the whole `backups/` folder from the live file storage (`FILES`), because the JSON holds only the records and `backups/media/` holds the photo copies. That export carries the descriptions, participants and the private fields.

The full steps, with the checks before and after the restore, are in `docs/live-backup-restore-steps.md`.

Then run the restore into a clean data folder:

```bash
node dist-server/restore.mjs <backup.json> --data-dir <dir> --media-dir <media>
```

## Rows not on the live schedule

21 past hikes from 2022 to 2024 came from an earlier AllEvents import.
They are not on the live schedule. They were removed on 2026-12-12, so the
copy count matches the live site exactly: 445 hikes, 9 urban hikes and
7 social events (461 in total). A backup of the database was saved before
the delete, so the 21 rows can be brought back if needed.
