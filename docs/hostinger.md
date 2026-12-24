# Adventur Next on Hostinger — independent copy, readiness pack

**Status: ready for your review. Nothing is deployed. DNS is unchanged.
The live site is not touched.**

Live site (unchanged): https://www.adventurnext.com/
Old code (unchanged): https://github.com/nurulameenmjllc/Adventurnext
This copy: this folder (`Hostingerwebsite`), a separate Git project.
GitHub copy (private): https://github.com/nurulameenmjllc/ANHostinger

## 1. What was made

A complete, separate copy of the site's source code:

- React/Vite front end (`src/app/`, `src/shared/`)
- Hono backend (`src/worker/`)
- Node server entry (`src/server/`) — runs the same app on any Node host
- Local email + password sign-in (`src/worker/local-auth.ts`)
- Backup, restore, import and export tools
- Tests, scripts, Docker files, and public images

Copied as-is from the main project. No design change. No feature removed.

Not copied (by design — they are build output or caches, made again by the build):

- `node_modules/`, `dist/`, `dist-server/`, `.wrangler/`, `.freebuff/`
- `.dev.vars` and `.env` — secret files. They were **not** copied.

## 2. Git setup

This folder is its own Git project. It does not share history with the old
repository, and pushing it can never change the old one.

| Branch | Meaning |
|---|---|
| `main` | Development. Work here first. |
| `hostinger` | Production. Hostinger deploys **only** this branch. |

Permanent workflow:

```text
Freebuff (develop) → GitHub (push to main) → review → merge to hostinger → Hostinger (deploy)
```

Tested code reaches production. Untested code never does.

GitHub state (checked 11 December 2026):

- Repository: `nurulameenmjllc/ANHostinger`, **private**.
- `origin` here: `https://github.com/nurulameenmjllc/ANHostinger.git`
- Both branches are pushed and identical. History is one clean first
  commit plus small follow-up commits.
- CI passed on `main` (run 48865760790) and on `hostinger`
  (run 48866300492). Job: typecheck, tests and build.
- Branch protection is **not set**. The free plan returns HTTP 403:
  “Upgrade to GitHub Pro or make this repository public to enable
  this feature.” Do not make the repo public for this. Keep it
  private. Push with fast-forward only. After each push, verify
  with `git ls-remote origin main hostinger`. See
  `docs/github-publish.md`.
- Note the real name is `ANHostinger`. The name
  `Adventurnext-Hostinger` does not exist. Do not push to it.

## 3. Technology report

| Part | Live site | This copy on Hostinger |
|---|---|---|
| Pages | React + Vite | Same |
| API | Hono on Cloudflare Workers | Same Hono app, run by Node |
| Database | Cloudflare D1 | SQLite file on disk (same SQL, same tables) |
| Photos and files | Cloudflare R2 | A folder on disk, same file names |
| Sign-in | Freebuff account | Email + password in this site's own database |
| Email | Resend | Same (works anywhere) |
| Daily jobs | Cloudflare cron | Timers in the server + traffic catch-up + Hostinger cron |
| Live updates | Cloudflare Durable Objects | **Not available** — see §6 |

Hostinger facts used to plan this (Hostinger documentation):

- Node.js web apps run on Web and Cloud hosting plans. Choose Node **22**
  (the server uses Node's built-in SQLite, which needs version 22 or newer).
- Hono is a supported framework. Hostinger can deploy from GitHub.
- A request stops after **120 seconds**.
- **No inbound WebSockets** and **no always-running background workers**.

## 4. Cloudflare and Freebuff parts replaced

| Old part | Replacement in this copy |
|---|---|
| D1 database | SQLite file (`src/server/sqlite-db.ts`) |
| R2 file storage | Folder on disk (`src/server/file-store.ts`) |
| Freebuff sign-in | Local accounts, PBKDF2 password hashes (`src/worker/local-auth.ts`) |
| Workers cron | In-process timers + catch-up on traffic (`src/server/index.ts`) |
| Durable Objects (live updates) | Dropped. Pages refresh on navigation. |
| Sites deploy manifest | Not needed. Hostinger runs `node dist-server/server.mjs`. |

Everything else (Resend email, Sent WhatsApp, Sentry, Google/Instagram/YouTube
keys) already works on any host. Their keys keep the same names.

## 5. Database plan — SQLite file, not MySQL

**Do not move to MySQL.** All the app's SQL is SQLite SQL. The SQLite file
keeps all 45 tables, all record IDs, and all links between records exactly.

The three sign-in tables (`local_credentials`, `local_sessions`,
`password_reset_tokens`) are **not** in backups. A backup never carries
passwords, live sessions, or reset links.

Move steps (only after your approval, and only after a verified backup):

1. On the live site, as master admin: **Records backup → Export everything now**.
   Repeat until `pending` reads `0`. If images are missing, stop and fix first.
2. Download the JSON file. Copy the whole `backups/` folder from the live
   file storage (the JSON plus `backups/media/`).
3. On the new host, before the server starts:

```sh
node dist-server/restore.mjs <backup.json> --data-dir <DATA_DIR> --media-dir <exported-media-folder>
```

4. The tool refuses to finish if counts do not match or a photo is missing.
   It must exit with code `0`.
5. Start the server. Open `/api/health?deep=1`. Compare counts:
   hikers, trips, attendance, trails, logs.

The full procedure is in `docs/backup-restore.md` and `docs/hosting.md`.

## 6. File storage plan

- Source: the live `backups/media/` copies, made by the export in §5.
- Destination: `$DATA_DIR/files/`, with the **same file names**.
  No renaming. No broken links.
- The restore tool checks every referenced file. A partial copy fails loudly.

## 7. Sign-in and admin plan

There are no passwords to copy. Freebuff sign-in never gave this site any
password. So each member sets a new password **once**, on the new site:

1. You (master admin) send the person a password-request email from the
   admin screens, or members use **Forgot password** themselves.
2. The email link works for **1 hour**, once only.
3. The member chooses a password (at least 10 characters) and is signed in.
   Their old member record, history, and photos stay linked. Nothing is lost.
4. Admins and the master admin are recognised by email address
   (`ADMIN_EMAILS`, `MASTER_ADMIN_EMAIL`). Set these on Hostinger **before**
   the first sign-in.

Security: passwords are hashed (PBKDF2, 210,000 rounds, random salt).
Sessions are random secrets stored only as hashes. The session cookie is
`HttpOnly`, `SameSite=Lax`, and `Secure` on HTTPS. Sign-in errors never say
whether an email exists.

Note: reset emails need `RESEND_API_KEY` and `EMAIL_FROM` on Hostinger.
Without them, forgot-password answers cleanly but sends nothing.

## 8. Hostinger settings needed

| Setting | Value |
|---|---|
| Node version | 22 |
| Framework preset | Hono (or Other) |
| Build command | `bun run build` |
| Entry file | `dist-server/server.mjs` |
| Start command | `node dist-server/server.mjs` |
| `NODE_ENV` | `production` |
| `LOCAL_AUTH` | `on` |
| `APP_ORIGIN` | `https://www.adventurnext.com` (at cutover only) |
| `CORS_ALLOWED_ORIGINS` | Optional extra browser origins, comma separated |
| `DATA_DIR` | A folder that **survives deploys** — see warning below |
| `PORT` | Do not set. Hostinger assigns it. |
| `MASTER_ADMIN_EMAIL` | Your master admin email |
| `ADMIN_EMAILS` | Admin emails, comma separated |
| `RESEND_API_KEY`, `EMAIL_FROM` | Needed for password reset email |
| `BUILD_SHA` | Optional fallback commit for builds with no Git history. Git builds use the checked-out commit, so `/api/health` matches the deployed commit even if this value is stale. |
| Optional | `SENT_*`, `SENTRY_DSN`, Google/social keys — same names as live |

### Owner-controlled administrator settings

`ADMIN_EMAILS` and `MASTER_ADMIN_EMAIL` belong only to the site owner.

- Never change them from a script, workflow, build, migration, seed, or Freebuff session without the owner's explicit approval for that exact change.
- Show the variable name and the proposed change first. Do not print the value.
- Do not copy administrator addresses from `.env`, `.env.example`, local files, tests, or Freebuff settings into Hostinger.
- Do not use `hostinger hosting nodejs replace-environment-variables` to change one administrator variable. It replaces the full set and masks existing values. Edit only the named variable in the Hostinger panel.
- If a variable is missing, the server logs a clear warning and grants no default admin address. It never substitutes a fallback email.
- The repository must not track a root `.env` file; the prebuild guard refuses to build if one is tracked.

**Warning — check this one Hostinger fact before any data lands there:**
Hostinger replaces the build folder on every deploy. So `DATA_DIR` must point
to a writable folder **outside** the build folder and outside `public_html`,
one that survives deploys. The server now refuses to start when `DATA_DIR`,
`DB_PATH` or `FILES_DIR` is inside `public_html` or the static build folder
(`src/server/data-dir.ts`). If your plan cannot offer a safe folder, use a
Hostinger **VPS** instead, where the folder is yours (the `Dockerfile` and
`docker-compose.yml` in this project are made for that path).

Also set a Hostinger **cron job** every 30 minutes (UTC) that opens
`https://<your-domain>/api/health?deep=1`. This keeps the daily backup and
the sweeps running even in quiet weeks. The cron needs the URL only.

Turn on the free SSL certificate and force HTTPS before cutover.

**Entry file must stay on the Node server.** Hostinger stores the entry file in
hPanel. No file in this repository sets it. Hostinger detects it from
`package.json`; `main` and the `start` script both point to
`dist-server/server.mjs`, so detection picks the Node server.

Never use `dist/adventurnext/index.js` as the entry file. That file is the
Cloudflare Worker bundle, made from the `name` in `wrangler.jsonc`. Node starts
it, but it never calls `listen()`, so Hostinger stops it after 3 seconds. If the
Entry file field shows it, open **Deployments → Deployment settings** and set:

- Framework preset: **Hono** (or **Other**)
- Build script: **build** (`bun run build`)
- Entry file: **`dist-server/server.mjs`**

Click **Save and redeploy**. Do not click **Apply fix** on a failed build if it
suggests `dist/adventurnext/index.js`.

## 9. Deploy steps (for the day you approve)

1. Merge the tested code into the `hostinger` branch. Push to GitHub.
2. Hostinger panel → create a Web App from the GitHub repository,
   branch `hostinger`. Build: `bun run build`.
   Entry file: `dist-server/server.mjs`. Start: `node dist-server/server.mjs`.
   Node 22.
3. Set the variables in §8. Confirm `DATA_DIR` (warning above).
4. Restore the data (§5). Boot. Test on the temporary Hostinger URL (§10).
5. Take a **fresh** backup of the live site. Restore again if anything changed.
6. Test a password-set email on your own account first.
7. Lower the DNS TTL. Point `www.adventurnext.com` to Hostinger.
   Enable SSL / force HTTPS. Run §10 again on the real domain.
8. Send members the invitation to set their password.

**Rollback:** point DNS back to the live site. The live site is never
modified by any of this, so rollback is safe at any moment. Keep the live
site unchanged for a few days after cutover.

**Database backup after cutover:** the site backs itself up daily at 03:00
UTC into `DATA_DIR`. Copy the newest backup off the host regularly:

```sh
node dist-server/copy-backup.mjs --data-dir <DATA_DIR> --to <other-disk> --with-media
```

## 10. Testing checklist (on the temporary URL, before DNS)

- [ ] Homepage, navigation, public pages look right
- [ ] Register a new member; complete the hiking form
- [ ] Log in and log out; wrong password is refused
- [ ] Forgot password sends email; link works once, then fails
- [ ] Profile saves: name, photo, mobile, WhatsApp numbers
- [ ] Membership number saves; duplicate is refused
- [ ] Create a hike; edit an old hike; RSVP; mark attendance
- [ ] Past hike shows one "I Was on This Hike" button
- [ ] Trail library opens; add and edit a trail
- [ ] Social and urban events open
- [ ] Achievements and logbook match the restored history
- [ ] Admin and master admin screens have the right permissions
- [ ] Excel/CSV import and export work
- [ ] Photo upload and avatar display work on desktop and phone
- [ ] `/api/health?deep=1` shows the deployed commit and a fresh backup
- [ ] HTTPS works; session cookie is Secure
- [ ] No `freebuff` or `cloudflare` host names in responses

## 11. Costs and honest limits

**Costs:** your existing Hostinger plan (no new purchase was made) +
free SSL on Hostinger + Resend free tier for reset email. No Cloudflare or
Freebuff fees on the new host.

**Limits, stated plainly:**

1. Live updates are gone. Counts refresh when a member next opens a page.
2. Members set a new password once. Expect a few "I cannot log in" messages
   on day one. Plan the message to members.
3. The `DATA_DIR` warning in §8 is the one unverified Hostinger fact.
4. One server process only. The SQLite file must never be shared by two
   running copies.
5. Requests stop at 120 seconds on managed plans. Imports, exports and
   backups must stay well under that.

## 12. What was verified in this copy (11 December 2026)

- Type check: clean.
- Client build and Node server bundle: build OK.
- Tests pass: backup (27), auth (13), database SQL, file store, SQLite adapter.
- Live run with `LOCAL_AUTH=on`: register works, `/api/auth/status` answers
  `local`, `/api/me` reports admin rights for the master admin email,
  sign-out works, a wrong password is refused, forgot-password answers
  cleanly (503) until a mail key is set, and `/api/health` reports the
  deployed commit.
- One fix was made in this copy: the Node server bundle now stamps its own
  build commit (`scripts/build-server.mjs`), matching the client build.

**Not done — needs you:** the rehearsal restore from a real
production export, the Hostinger panel checks in §8, and every DNS
or deployment step. The GitHub repository is created, private,
pushed, and CI-green on both branches. Branch protection stays
blocked until the plan allows it (see §2).
