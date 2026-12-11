# Records backup and restore

Production holds the community's only copy of its trails, hikes, RSVPs, logbook,
hikers and site settings. This page is the whole procedure: how to take a backup,
where it lives, how to get a copy off the platform, and how to put the records back.

Everything here needs the **master admin** account (`MASTER_ADMIN_EMAIL`, and
`ADMIN_EMAILS` for ordinary admin access). Ordinary members and admins cannot
export or restore.

## What a backup contains

One JSON file with all 45 tables the application creates, so a restore brings
every record back:

| Table | Why |
| --- | --- |
| `trails` | the library, including routes, difficulty, GPS and creator |
| `trips`, `hikes`, `urban_hikes`, `social_events` | every scheduled hike, walk and meetup, including cancelled ones and the older event tables |
| `rsvps` | who said yes, no, checked in — a trip without these is not the record |
| `logs` | the logbook, and the trail credits and stats computed from it |
| `log_totals` | the running totals the logbook triggers keep |
| `hikers` | profiles, emergency contacts and medical notes |
| `site_settings` | copy, colours, menu toggles, stored admin list |
| `trail_reports`, `trail_report_confirmations`, `hike_reviews` | what members found on the ground and what they said after a hike |
| `gallery_photos`, `trip_photos`, `trip_photo_tags`, `hidden_gallery_photos` | the shared photos, their tags and the ones an admin hid |
| `achievements`, `achievement_media`, `achievement_reactions`, `achievement_comments`, `achievement_bookmarks` | member achievements with their media, reactions, comments and bookmarks |
| `ascent_claims`, `safety_alerts`, `safety_nudges`, `roster_summaries`, `heat_alerts` | hike claims and the one-time reminders each hike sends |
| `waiver_acceptances`, `whatsapp_consent_events`, `notifications`, `push_subscriptions` | consent history, the notices members received and their browser notification subscriptions |
| `audit_log`, `digest_state`, `export_tokens`, `community_meta` | master-admin history, email state, export links and one-off schema claims |
| `rss_feeds`, `rss_articles`, `rss_filtered`, `rss_feed_status`, `manual_news` | the news feeds, their articles and the rules that filtered them |
| `social_posts`, `social_sync`, `social_profile` | the social hub’s stored copy of what each platform published |
| `signin_funnel_daily` | the sign-in funnel counts, one row per day, stage and target |

`src/worker/backup.test.ts` compares this list with the live schema, so a table
added later cannot be left out of a backup without a failing test.

Shape:

```json
{
  "format": "adventur-next-backup",
  "version": 1,
  "createdAt": 1763300000000,
  "counts": { "trails": 97, "trips": 240, "logs": 1200, "hikers": 310 },
  "tables": { "trails": [{ "id": "…", "name": "…" }], "…": [] }
}
```

The file holds the R2 object keys that photos, avatars, trail photos, achievement
media, the uploaded brand images and registration uploads in `custom_fields`
point at. The bytes themselves are copied
next to it, once per file, under the same prefix:

```
backups/backup-<ISO timestamp>.json   the records
backups/media/trails/<trail>/<id>    a copy of each trail photo
backups/media/achievements/<id>/<id> a copy of each achievement photo
backups/media/brand/logo             the uploaded logo
backups/media/brand/hero             the uploaded homepage hero
backups/media/gallery/<id>           a copy of each photo
backups/media/<sub>/avatar/<id>      a copy of each avatar
backups/media/<sub>/custom_<field>/<file> a copy of each registration upload
```

That is what makes a restore whole: before any row is replaced, the restore puts
back every referenced image the bucket no longer has, so a restore into an empty
bucket ends with working photos rather than a database full of broken links. The
copies are only ever added to and never pruned with old backups, so an image
deleted from the site stays recoverable.

A copy is refreshed when the live file has changed. The logo and the hero keep
their key, so a new upload replaces the old bytes under the same name. An export
compares the size and the upload time of the live file with the copy, and writes
a new copy when they differ. The run reports those as `refreshed`, so a replaced
logo reaches the next backup and a moved site shows the current image.

Check this before overwriting anything: the dry run below reports how many keys
the bucket has, how many the backup can put back, and which are gone for good.

## Take a backup

1. Sign in as the master admin and open **Master Administration**.
2. Under **Records backup**, click **Export everything now**.
3. The file is written to the site's file storage as
   `backups/backup-<ISO timestamp>.json`, listed underneath with its size and time.
   The run also copies every photo, avatar and brand image it does not already hold into
   `backups/media/`; the panel reports how many, and `pending` images finish on
   the next export.
4. Click **Download** on any listed file to keep the records on your own machine.
   Do this at least monthly, and before any bulk change: imports, merges, a theme
   reset, a schema change. The download is the records only — for the images too,
   copy the bucket's `backups/` prefix (the JSON plus `backups/media/`).

   On the live site (www.adventurnext.com), the code calls the file store `FILES`.
   The production bucket behind `FILES` is named
   `site-b9eb62b4c3304f7eb1f47147906a4df6`. Copy `backups/` from that bucket,
   not from the preview bucket and not from `wrangler.jsonc` (which has no R2
   entry for the Sites production bucket).

Only the newest 30 JSON files are kept; older ones are deleted automatically on
the next export. The `backups/media/` copies are never pruned: they are what lets
a restore bring a deleted photo back.

Equivalent from the API, using the signed-in browser session:

```
POST /api/admin/backups
GET  /api/admin/backups
GET  /api/admin/backups/<name>          # download
```

## The daily backup

A backup now takes itself at **03:00 UTC every day**, so the community no longer
depends on an admin remembering to click export. It is the same `runBackup` the
button calls — same file, same image copies, same prune, same recorded timestamp —
and the only difference is that a scheduled run is labelled `cron` while a button
press is labelled `manual`.

The timer is the `triggers.crons` entry in `wrangler.jsonc`:

```jsonc
"triggers": { "crons": ["0 3 * * *"] }
```

Nothing in the application schedules it: the Worker exports a `scheduled()`
handler and the platform calls it. Deploy with that entry present and the cron
travels with the deployment; remove it and no scheduled run ever happens again.

The 30-file retention covers both kinds of run. Every export writes
`backups/backup-<ISO timestamp>.json`, then deletes the oldest beyond the newest
30, so the daily run keeps roughly a month of history and the files sort
chronologically by name. `backups/media/` is never pruned, so an image deleted
from the site stays recoverable no matter how many daily runs go by.

### Confirming it actually fired

A missing trigger looks exactly like a healthy site — no error, no file, nothing
to notice — so check after the first deploy and whenever the schedule changes.

1. **Ask the Worker.** `GET /api/health?deep=1` reports the last success:

   ```json
   "backup": { "at": 1764039600000, "ageHours": 1, "stale": false, "source": "cron" }
   ```

   Read `source` first: `"cron"` means the timer ran, `"manual"` means only an
   export button has moved the timestamp. `stale` turns true after 48 hours
   without a run (or when none has ever run), which is two missed days — the
   number that should page someone rather than wait for the next audit. The
   plain `/api/health` reads nothing and reports no backup state.

2. **Look at the bucket.** `GET /api/admin/backups` lists files newest first.
   A scheduled file appears shortly after 03:00 UTC, with a size in the same
   range as the previous day's unless the community grew.

3. **Read the log line.** `npx wrangler tail` shows
   `[backup] daily backup backup-… <bytes> … images copied … pruned` on success,
   and `[backup] daily backup failed` (also reported to Sentry) when it does not.
   A failed run leaves the previous timestamp in place, so it ages into `stale`
   instead of disappearing.

### On Sites the cron may not be installed

`freebuff.manifest.json`, the manifest the Sites deployer reads, has fields for the
entrypoint, compatibility date, modules and assets — and none for triggers.
Publishing through Sites therefore does **not** attach the `wrangler.jsonc`
cron, and a `scheduled()` handler that is never called cannot run. The code being
deployed is not evidence that the backup is running.

After any publish, open the Worker's **Triggers** page in the Cloudflare
dashboard and look for the `0 3 * * *` cron on `adventurnext.freebuff.site`;
`wrangler deployments` does not list triggers, so the dashboard (or the
`scheduled` log line while tailing) is the check. If no cron is listed, either
add it there on the Worker itself, or accept that backups happen only when
someone presses **Export everything now** — and check that someone still does,
because `backup.source` will read `"manual"` forever otherwise.

## Check a backup before restoring it

A restore replaces the live records, so check first:

```
GET /api/admin/backups/<name>/dry-run
```

It reports the image coverage of the backup and a reconciliation summary: total
logbook rows and how many of them do not join a library trail. Nothing is
written. Row counts are not part of the preview — the restore response reports
per-table counts and whether they match, which is the check that matters once
the data is back. Trail ascents are `logs - unlinked` by definition, so they are
not reported separately.

Image coverage comes from one paged listing of the bucket, not a lookup per
image, so it is exact rather than a sample and costs one subrequest per 1000
objects. It reads:

| Field | Meaning |
| --- | --- |
| `images.referenced` | image keys the backup's rows point at |
| `images.present` | how many of those the bucket can serve right now |
| `images.recoverable` | missing now, but held in `backups/media/` — the restore puts these back |
| `images.missing` | missing with no copy anywhere: those bytes are gone for good |
| `images.missingKeys` | up to 20 of the keys in `missing` |
| `images.complete` | false if the bucket was too large to index in one request |

`recoverable` above zero is normal after photos were deleted: the restore heals
them. `missing` above zero means part of the gallery was never captured — export
again from a healthy bucket, and from then on it cannot happen.

## Restore a backup

A restore **replaces** the live records: every table the file carries is emptied
and rewritten from it. It does not merge, so anything created after the backup is
gone. A table the file does not carry keeps its live rows: that is what makes an
older file safe to restore, because it cannot empty a table added after it was
written.

Images are handled **before** the records: missing objects are copied back from
`backups/media/` first, so a bucket that cannot be healed fails the restore with
the live site untouched. If any referenced image has no bytes in the bucket and
no copy under `backups/media/`, the restore refuses with `images_missing` (409)
and changes nothing — this is what stops a restore from handing back records full
of broken photos. Put the media copies in the bucket and restore again, or, if
the records matter more than the missing images, send `allowBrokenImages: true`
to restore them anyway; the button for that appears in the panel after a refusal.
Only then is the pre-restore snapshot written and the tables replaced.

1. **Master Administration → Records backup**, pick the file, click **Restore**.
2. Confirm. Before anything is deleted, the current state is exported as a new
   backup (the *safety copy*, named in the success message), so a restore chosen
   by mistake can itself be restored away.
3. Reload the site and spot-check: the trail count, one hike with its attendee
   list, your own logbook, and the site copy.

From the API:

```
POST /api/admin/backups/<name>/restore
Content-Type: application/json

{ "confirm": "REPLACE" }
```

The confirmation string is required; without it the endpoint refuses and changes
nothing. Add `"allowBrokenImages": true` to restore the records even when some
images have no bytes anywhere.

Every restore also returns a `verification` block: whether the post-restore counts
match the rows the file holds, how many images had to be put back (`images.restored`),
how many are still missing, and the same reconciliation summary. Read it before
assuming the restore succeeded — a count mismatch or a missing-image number means
the bucket, not just the database, needs attention.

### Restoring into a fresh deployment

1. Deploy the app and attach the database and file bucket.
2. Set `MASTER_ADMIN_EMAIL` (and `ADMIN_EMAILS`) to a mailbox you can sign in with.
3. Copy the whole `backups/` prefix into the new bucket — the JSON **and**
   `backups/media/` — through the storage dashboard, or restore the records with
   the script below. The JSON without the media restores records with no images,
   which the dry run reports as `images.missing`.
4. Sign in, open Master Administration and restore from the list. The restore
   writes the photos and avatars back into the new bucket as part of the run.

### Moving to a Node host

A move to a Node server does not need a sign-in on the new host. The restore
tool runs the same restore code as the button above, from the command line.
The full move is in `docs/hosting.md`; the tool itself is:

```sh
node dist-server/restore.mjs export/backups/<name>.json \
  --data-dir /data --media-dir export/backups/media
```

It copies the `backups/media/` tree into the new file folder, restores every
table the file carries, and prints a JSON verification line. It exits
non-zero when the counts do not match or when a referenced file has no bytes
anywhere, so a partial move cannot pass as a finished one. Before the move,
export on Cloudflare until the run reports `pending` as `0`. After it, the
Node server boots on the restored folder exactly as a fresh install would.
The move proof in `src/server/move.integration.test.ts` seeds a copy, runs
this tool into a fresh folder, and compares every row and every file byte for
byte; `bun run test:smoke` runs it.

After the move, the daily backups sit in the data volume with the database. To
keep a copy off the host, run `node dist-server/copy-backup.mjs --to <folder>`
after them; `docs/hosting.md` has the Docker command and a cron line.

### If the app itself cannot run

The last resort, and the reason the download matters: turn a downloaded backup
into SQL and load it straight into D1.

```bash
node scripts/backup-to-sql.mjs adventur-next-backup.json > restore.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=restore.sql
```

The script empties each table and re-inserts every row inside one transaction. It
prints a per-table count to stderr; check it against the backup's `counts` before
loading. `<DATABASE_NAME>` is the D1 binding from `wrangler.jsonc` / the Sites
storage panel, not the display name.

## Limits worth knowing

- A restore is not atomic end-to-end. Each batch of 200 inserts is, but a failure
  part-way leaves the records incomplete: fix the cause and restore again from the
  same file, or from the safety copy.
- The export runs in the Worker: tables are read in pages of 400 rows, so a very
  large logbook means a longer request (seconds, not minutes at current size).
  If it ever times out, the download path above still works from an existing file.
- An export copies at most 200 new images into `backups/media/` per run, so a
  large gallery finishes over a few exports. The export response says how many
  were copied and how many are `pending`; images already copied are never
  copied again.
- Image coverage is exact up to 50,000 objects in the bucket (50 list pages).
  Past that, `images.complete` is false and the coverage numbers are a floor.
- A restore rewrites one object per missing image, on top of the table writes. A
  gallery of thousands of photos makes the request longer; a timeout fails it
  before the records are touched, so it is safe to retry.
- Backups live in the same platform bucket as the photos. A copy downloaded to
  your own machine is the only copy that survives losing the account or the site.
