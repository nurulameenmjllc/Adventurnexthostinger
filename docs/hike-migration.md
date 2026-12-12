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
`Admin` → `Import / export` → download the backup JSON and the hike CSV.
That export carries the descriptions, participants and the private fields.

Then run the restore into a clean data folder:

```bash
node dist-server/restore.mjs <backup.json> --data-dir <dir> --media-dir <media>
```

## Rows not on the live schedule

21 past hikes from 2022 to 2024 are in this copy but are not on the live
schedule today. They come from an earlier AllEvents import. They were kept, not
deleted, because they are real records.
