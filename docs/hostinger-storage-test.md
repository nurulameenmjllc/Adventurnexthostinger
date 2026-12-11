# Hostinger storage test

What it proves: the site's data folder (`DATA_DIR`) keeps the database
file and uploaded files across an app restart **and** across a redeploy
that replaces the build folder. Hostinger replaces the build folder on
every deploy, so `DATA_DIR` must point to a folder outside it. This
test is the check.

## How it works

`scripts/storage-check.mjs` creates one test account, uploads one small
image as its avatar, and checks both again by exact file hash
(sha256). The database row and the file on disk must still match after
each event.

## Run it first on this computer (already passes)

```sh
npm run build:hostinger
npm run storage:check
```

Expected: every line starts `PASS`, then `RESULT: PASS`. The script
stops/restarts the server and does a full rebuild on the same data
folder. Temp data is deleted afterwards.

## Run it on Hostinger (10 minutes, before any real data)

Set `LOCAL_AUTH=on` on the test app first, so the test account can
sign in. Use the temporary Hostinger URL, not the live domain.

1. Write the test data:

   ```sh
   node scripts/storage-check.mjs write --base-url https://<TEMP_URL>
   ```

2. In the Hostinger panel, check these points (see list below).
3. **Restart** the app in the panel. Then run:

   ```sh
   node scripts/storage-check.mjs check --base-url https://<TEMP_URL>
   ```

4. In the panel, **Deploy again**. Then run the check command again.
5. Both checks must print `PASS` lines and `RESULT: PASS`.
6. Delete the test account (`storage-check@example.com`) when done.

## What to check in the Hostinger panel

- [ ] **Node version is 22** (Web hosting → Websites → Dashboard →
      Runtime settings, or the app settings). The server needs Node 22
      for its built-in SQLite.
- [ ] **Environment variables / .env**: `DATA_DIR` is set, and the path
      is **outside** the build folder and outside `public_html`. Good:
      `/home/<user>/adventur-data`. Bad: anything under the app folder,
      `public_html`, `dist`, or `dist-server`.
- [ ] **File manager**: open the `DATA_DIR` folder. After the `write`
      step it must show `adventurnext.db` and a `files/` folder.
      After restart and after redeploy, both must still be there with
      the same names. If the folder is empty after a deploy, the
      folder does not survive — stop and fix the path, or use a VPS.
- [ ] **Restart works**: panel → Restart. The app comes back and
      `https://<TEMP_URL>/api/health?deep=1` answers `ok: true`.
- [ ] **Second deploy works**: Deploy again without changing
      `DATA_DIR`. The folder and files above are still present.
- [ ] **Logs**: panel → Logs (or app logs). Look for a line like
      `[server] database <path>/adventurnext.db`. The path must match
      your `DATA_DIR`. A path inside the build folder means the
      setting did not take effect.
- [ ] **URL stays on the temp address**: `APP_ORIGIN` equals the temp
      URL while testing. Change it only at real cutover.

## If a check fails

- Empty after restart only: the panel is starting a fresh copy. Check
  that `DATA_DIR` points at the persistent folder, not a temp path.
- Empty after redeploy: `DATA_DIR` is inside the replaced build
  folder. Move it outside, update the variable, redeploy, retest.
- Folder not offered by the plan: use a Hostinger VPS instead. The
  `Dockerfile` and `docker-compose.yml` in this project are made for
  that path, with `DATA_DIR=/data` on its own volume.

Never put real member data on Hostinger until both `check` runs pass.
