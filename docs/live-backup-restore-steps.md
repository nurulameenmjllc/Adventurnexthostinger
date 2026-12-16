# Steps: live backup JSON and restore into this copy

This page gives you the exact steps. It does not run the restore.
Nothing is restored yet. The live site at www.adventurnext.com is not changed.

The backup JSON has what the public pages hide, so the copy can get:

- hike descriptions, notes and announcements
- participant lists, RSVP answers and approval state
- WhatsApp invite links
- member-only photos, avatars and registration uploads
- capacity and meeting point where the live row has them

The export makes two parts. You need both parts for a full copy:

1. The JSON file: the records.
2. The `backups/media/` files: a copy of every photo, avatar and brand image.

The public pages alone gave this copy 445 hikes, 9 urban hikes and 7 social events, and 60 live trails. The restore replaces all tables the file carries. It does not merge rows. So this copy will match the backup file exactly.

## Part A: download the live backup

You need the master admin account. A normal admin or a member cannot do this step.

1. Open https://www.adventurnext.com/ and sign in as the master admin.
2. Open Master Administration. You can go to https://www.adventurnext.com/admin/dashboard
3. Find the section "Records backup".
4. Click "Export everything now".
5. Read the result line. It tells you how many images are in place, how many were copied, and how many are still pending.
6. If the line says images are pending, click "Export everything now" again. Repeat until pending is 0.
7. If the line says images are missing, stop. Do not continue. Tell me, and we fix the live storage first. A restore with missing images gives broken photos in this copy.
8. When the line is clean, click "Download" next to the newest file in the list under the button. The file name looks like `backup-2026-12-12T...json`. Save it in your Downloads folder.
9. The JSON file alone is not the full backup. The photos also live in the live file storage, in the folder `backups/media/`. The download on the page gives only the JSON. To get the photos, go to the storage panel for the live site: the file store that the live site calls `FILES`. Copy the whole `backups/` folder, not only `backups/media/`. The JSON files sit beside the media.
10. Put the two parts in one folder on this computer. Suggested shape:

   ```text
   C:\Users\NURUL\Documents\AdventurNext-Backups\live-full-backup\
     backup-<timestamp>.json
     media\...        (every file from backups/media/)
   ```

11. Do not put either part in this git folder. The records hold member details. The repo is private, but the backup does not belong in source code.

Note: the daily backup runs at 03:00 UTC. If the page already lists a new file from today, you may not need step 4. But a fresh export in step 4 also copies any photos that are still pending, so it is the safer step.

## Part B: check the files before any restore

Do these checks first. They write nothing.

1. Confirm the JSON file opens and is not empty. On Windows, open the folder and look at the size. A backup for this site is normally some megabytes, not a few kilobytes.
2. Confirm the media folder has files in it, not only empty folders.
3. Check the counts in the JSON. Open the file in a text editor, or run this in Git Bash in the folder that holds the file:

   ```bash
   node -e "const b=require('./backup-XXXX.json'); console.log(b.format, b.version); console.log(b.counts)"
   ```

   You should see `adventur-next-backup`, version `1`, and counts for `trips`, `trails`, `hikers` and `rsvps`. Write these numbers down. The restore must give the same numbers back.

4. Make a copy of the current local database, before the restore. The current preview database is at:

   ```text
   C:\Users\NURUL\AppData\Local\Temp\an-hostinger-preview\adventurnext.db
   ```

   Stop the local preview server first. Then copy the three files `adventurnext.db`, `adventurnext.db-wal` and `adventurnext.db-shm` to the backups folder with today's date in the name. If you copy only the `.db` file while the server is running, the copy can miss recent rows.

## Part C: restore into this copy

Do not restore over the current preview database. Restore into a new, empty folder. Then check it. Only then make it the live preview database.

1. Stop the local preview server if it is running.
2. Build the restore tool in this folder, if it is not built already. In Git Bash, from the Hostingerwebsite folder:

   ```bash
   npm run build:hostinger
   ```

   This makes `dist-server/restore.mjs`. Check it exists: `ls dist-server/`.
3. Run the restore into a new folder. Replace the two paths with yours:

   ```bash
   node dist-server/restore.mjs "C:/Users/NURUL/Documents/AdventurNext-Backups/live-full-backup/backup-<timestamp>.json" --data-dir "C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data" --media-dir "C:/Users/NURUL/Documents/AdventurNext-Backups/live-full-backup/media"
   ```

   - `--data-dir` is the new folder. The tool creates `adventurnext.db` and `files/` inside it.
   - `--media-dir` is the folder that holds the media files, step A10.
   - If some photos are truly gone for good and you still want the records, add `--allow-broken-images`. The tool still lists every missing file. Do not use this flag unless Part B step 3 and the export line both say the files are gone.
4. Read the last line the tool prints. It is one JSON line. The move is done only when the tool exits with code 0 and the line says `"ok": true`.
5. Check these fields in that line:
   - `countsMatch` must be `true`.
   - `images.missing` must be `0`, unless you used `--allow-broken-images`.
   - `restored.trips` must equal `counts.trips` from Part B step 3.
6. If the tool stops with `images_missing`, nothing was changed in the new folder. That is by design. Fix the media folder, or re-export on the live site, then run step 3 again.

Example of a good last line (numbers are examples only):

```json
{"ok":true,"backup":"backup-2026-12-12T03-00-00.json","mediaCopied":312,"countsMatch":true,"images":{"referenced":312,"present":312,"missing":0}}
```

## Part D: check the restored copy

1. Start the local server on the restored folder. In Git Bash, from the Hostingerwebsite folder:

   ```bash
   PORT=3107 DATA_DIR="C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data" APP_ORIGIN=http://127.0.0.1:3107 LOCAL_AUTH=on node dist-server/server.mjs
   ```

2. Open http://127.0.0.1:3107/ and check:
   - The schedule list opens. The counts are the Part B counts: hikes, urban hikes and social events.
   - Open one past hike. The description is now present, not blank.
   - Open one upcoming hike. The participant list and the WhatsApp link are present.
   - Open the trail library. One trail photo opens.
   - Open the gallery. The photos open.
   - Open one member profile. The avatar opens.
3. Check the health page: http://127.0.0.1:3107/api/health?deep=1 . It must say the database works.
4. Check the page at 390 pixels wide for no sideways scroll and no squeezed rows.
5. If all checks pass, you may point the preview at the restored folder. Keep the old preview database folder until the copy is proven. Do not delete it yet.

## What the restore does not bring

- Passwords. The backup never holds passwords, live sessions or reset links. Members on this copy set a new password once, by the forgot-password email. That needs `RESEND_API_KEY` and `EMAIL_FROM` on the host.
- Rows created after the export. If the live site changed after you exported, export again before you trust the copy.
- Photos that answer 404 on the live site and have no copy in `backups/media/`. The export copies at most 200 new images per run. Repeat Part A step 6 until pending is 0.

## If something goes wrong

- The restore tool exits non-zero: the new folder is not a finished copy. Stop. Read the JSON line. Fix the cause. Run Part C step 3 again into a new empty folder.
- The counts do not match: do not use the copy. Compare `counts.trips` from Part B step 3 with `restored.trips`.
- A photo does not open: check `images.missing` in the last line. If it is not 0, the file was not in the media folder. Re-copy `backups/media/` from the live storage, then restore again.
- You want the old copy back: the old preview database still exists in the Temp folder, and Part B step 4 saved a dated copy. Start the server with that folder again.

## One line for the record

After a good restore, write the date, the backup file name, and the counts in `docs/hike-migration.md`, in the section "To finish the copy". Do not write member details there.
