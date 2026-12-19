# Adventur Next — Hostinger cutover sheet

Short sheet for the move day. Full detail is in `docs/hostinger.md` (§5–§10)
and `docs/backup-restore.md`. Use the temporary Hostinger address for every
check first. Change DNS only after every check passes.

**Stop rules**

- A failed check means: stop. Do not change DNS.
- Do not point DNS at Hostinger until Gate 0 and the DATA_DIR test pass
  (`docs/hostinger-data-dir-test-runbook.md`).
- Keep the live site running and unchanged until the settling period ends.

## 1. Backup

1. On the live site, as master admin: **Records backup → Export everything now.**
   Repeat until `pending` reads `0`.
2. Download the JSON file. Keep it off the live host (local folder).
3. Copy the whole `backups/` folder from the live file storage: the JSON plus
   `backups/media/`. The media files carry the same names as the photo keys.
4. Check the JSON against the file it came from: same date, same size class.
   If images are missing, stop and fix the export. Do not continue.

Pass means: one fresh JSON, one complete `backups/media/` tree, `pending: 0`.

## 2. Deploy to the temporary address

1. Push the tested code to the `hostinger` branch on GitHub.
2. Hostinger panel: create the Node app from that branch.
   - Build: `npm run build:hostinger`
   - Start: `node dist-server/server.mjs`
   - Node version: 22
3. Set the panel variables: `NODE_ENV=production`, `LOCAL_AUTH=on`,
   `APP_ORIGIN=https://www.adventurnext.com` (set at cutover; use the
   temporary address before), `DATA_DIR` (folder outside the build folder and
   outside `public_html`), `MASTER_ADMIN_EMAIL`, `ADMIN_EMAILS`,
   `RESEND_API_KEY`, `EMAIL_FROM`, `BUILD_SHA`. Do not set `PORT`.
4. Restore the backup into `DATA_DIR` before the server takes traffic:

   ```sh
   node dist-server/restore.mjs <backup.json> --data-dir <DATA_DIR> --media-dir <exported-media-folder>
   ```

   The restore exits `0` only when counts match and every photo file exists.
5. Open the temporary address. Check `/api/health?deep=1`:
   `ok: true`, and `commit` starts with the deployed commit.

Pass means: restore exit `0`, health `ok: true`, correct commit.

## 3. Count checks

Compare the new site with the backup counts. All must match exactly.

| Check | How |
|---|---|
| Hikers | Admin member list count vs backup `hikers` rows |
| Hikes, urban, social | Schedule pages vs backup `trips` rows by category |
| RSVPs / attendance | RSVP count on a sample hike vs backup rows |
| Trails | Trail library count vs backup `trails` rows |
| Logs | Logbook totals vs backup `logs` rows |

Pass means: every count matches. One mismatch means stop and find the cause.

## 4. Photo checks

1. Open the gallery. Every photo must load.
2. Open two trail pages and one hike page. Photos must load.
3. Open three member profiles. Avatars must load.
4. Open the home page. The brand logo and hero image must load.
5. Upload one small test photo. It must appear after upload.

Pass means: no broken image anywhere. One broken image means stop.

Local rehearsal helper (checks the restored copy on this computer):
`node scripts/copy-live-media.mjs` reports `Photo links that work: X of N stored file keys`.

## 5. Sign-in checks (temporary address)

- [ ] Master admin signs in with email + password.
- [ ] A new member can register and finish the hiking form.
- [ ] Wrong password is refused.
- [ ] Forgot password sends one email; the link works once, then fails.
- [ ] Admin and master admin screens show the right permissions.

Pass means: every box ticks. Test the password email on your own account
first. Members set a new password once, on the new site.

## 6. DNS change

Do this last, and only after sections 1–5 pass.

1. Lower the DNS TTL for `www.adventurnext.com` to 300 seconds. Wait for the
   old value to expire.
2. Point `www.adventurnext.com` at the Hostinger app.
3. Enable the free SSL certificate. Force HTTPS.
4. Set `APP_ORIGIN` to `https://www.adventurnext.com`. Restart the app.
5. Re-run sections 3, 4 and 5 on the real domain.
6. Set a Hostinger cron job every 30 minutes (UTC) that opens
   `https://www.adventurnext.com/api/health?deep=1`.

Pass means: the real domain serves the new site, HTTPS works, checks pass.

## 7. Roll back

Rollback is always safe. The live site was never changed by the move.

- **Before the DNS change:** just stop. Delete or leave the test app empty.
  Nothing points at it.
- **After the DNS change:** point DNS back to the live site. The old address
  (Cloudflare `104.21.23.142`, `172.67.211.164` at last check) serves the
  untouched live site again. Data on Hostinger stays where it is; nothing
  is deleted.
- **If members already used the new site:** take a fresh backup from
  Hostinger first, then point DNS back. New sign-ups and new records made
  on Hostinger after cutover live only there until you restore that backup.

Keep the live site unchanged for a few days after cutover. Only then stop it.

## After cutover

- Copy the newest daily backup off the host regularly:

  ```sh
  node dist-server/copy-backup.mjs --data-dir <DATA_DIR> --to <other-disk> --with-media
  ```

- Send members the "set your new password" message. Expect a few
  "I cannot log in" messages on day one.
- Live updates are gone on Hostinger (see `docs/hostinger.md` §11).
  Counts refresh when a member next opens a page.
