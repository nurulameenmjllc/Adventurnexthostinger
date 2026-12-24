# Adventur Next on Hostinger — readiness assessment and run-book

This document is the deliverable for the Hostinger independence project. It
records what was prepared, what it replaces, and the exact steps that remain
for the owner to approve before anything touches production. **Nothing in it
has been deployed.** The live site (`www.adventurnext.com` on Freebuff) is
unchanged and keeps running normally.

## 1. The independent copy

- Local branch **`hostinger`**, created from `main` at `ad9cc5f`
  (which already contained the sign-out fix, the settings fix and the
  past-hike fix). The original repository and its `main` branch are untouched.
- The branch carries one new feature and nothing else: **local email + password
  sign-in**, switched on only by `LOCAL_AUTH=on`. On the live site the flag is
  absent, so every local-auth route answers 404 and the Freebuff sign-in is
  exactly as before.
- No commit, push or deployment was made for this work. The code sits in the
  working tree on the `hostinger` branch, ready for the owner's review.

### GitHub

There is **no** remote branch yet and **no** second repository. Reasons:

- `gh` (GitHub CLI) is not installed on this computer and no GitHub
  credentials are available here, so a repository cannot be created or pushed
  from Freebuff's terminal.
- Creating `Adventurnext-Hostinger` needs the owner to either create the empty
  repository on github.com (one click, name it `Adventurnext-Hostinger`, do
  not add a README) or invite the agent's account. After that, one command
  pushes the branch:

```bash
git push origin hostinger:main
# or, into the second repository once it exists:
git remote add hostinger https://github.com/<OWNER>/Adventurnext-Hostinger.git
git push hostinger hostinger:main
```

Recommended long-term shape: keep **one** repository. `main` = development
(merged from Freebuff work), `hostinger` = the tested production branch that
Hostinger deploys from. Two repositories double the sync work and nothing else
is gained. If a second repository is preferred anyway, use the commands above.

## 2. Technology and dependencies

| Part | Live site | Hostinger copy |
|---|---|---|
| Frontend | React + Vite (`dist/client`) | Same build, served by the Node server |
| API | Hono on a Cloudflare Worker | Same Hono app under `@hono/node-server` (`dist-server/server.mjs`) |
| Database | Cloudflare D1 (SQLite) | SQLite file on disk via `node:sqlite` (`src/server/sqlite-db.ts`) |
| Files | Cloudflare R2 (`FILES` bucket) | A plain folder on disk (`src/server/file-store.ts`) |
| Sign-in | Freebuff OAuth (`@freebuff/auth`) | Local email + password (`src/worker/local-auth.ts`), gated by `LOCAL_AUTH=on` |
| Email | Resend (`RESEND_API_KEY`, `EMAIL_FROM`) | Same — works on any host |
| Realtime | Cloudflare Durable Object (live updates) | **Not available** — see §4 |
| Background jobs | Worker cron / traffic catch-up | In-process timers + Hostinger cron hitting `/api/health?deep=1` |

Build commands (Bun-free, so a plain Node host can run them):

- `npm run build:hostinger` — client build + `dist-server` bundles.
- `npm run build` / `npm run build:server` — the two halves separately.

There is a **Dockerfile and `docker-compose.yml`** in the repo as the other
supported path (useful on a Hostinger VPS, not needed for managed Node).

## 3. Dependencies that had to be replaced

1. **Freebuff authentication** → local accounts. Passwords are hashed with
   PBKDF2-SHA256 (210,000 iterations, random salt); sessions and reset tokens
   are random secrets stored only as SHA-256 hashes in the database. Nothing
   plaintext is stored or emailed. The 30-day session cookie is `HttpOnly`,
   `SameSite=Lax`, and `Secure` whenever the site is HTTPS.
2. **Cloudflare D1** → the same SQLite schema on a file. The portable server
   already speaks the D1-shaped API (`prepare/bind/run/all/first/batch`), so
   no query rewrites were needed. Three small tables were added for local
   sign-in (`local_credentials`, `local_sessions`, `password_reset_tokens`);
   they are deliberately **not** in the backup export, so a backup never
   carries live sessions or reset tokens.
3. **Cloudflare R2** → a folder on disk. Upload keys are unchanged
   (`<sub>/avatar/<uuid>`, `backups/media/<key>`), so restored files line up
   with their database keys with no renaming.
4. **Cloudflare Workers runtime** → Node 22. The Hono app is unchanged; the
   Node entry (`src/server/index.ts`) provides `DB` and `FILES` bindings, the
   `PORT` the host assigns, HTTPS-aware origin handling, and timers.
5. **Durable Object realtime** → dropped. Pages refresh on navigation and on
   their own polls; see §4.

Everything else already runs anywhere: the app reads all secrets from
environment variables and needs no Cloudflare-only API outside those four.

## 4. Known losses and limits on Hostinger managed Node

Confirm the plan type before buying time on these; managed Web/Cloud plans
and a VPS differ.

- **Realtime live updates are lost.** Managed Node has no inbound WebSockets.
  RSVP and attendance counts update when the member next navigates or the page
  polls, not instantly for everyone watching. Acceptable for a hike club;
  flag it to members if it matters.
- **No always-on background worker.** Timers in the Node process stop on
  deploy/restart. The daily backup already has a catch-up path on traffic;
  Hostinger cron (every 30 min, UTC) hitting `/api/health?deep=1` keeps it
  fresh. Cron commands are limited in length and get no environment
  inheritance, so the cron must carry its own URL only.
- **Requests stop at 120 seconds** on managed plans. Imports, exports and
  backup runs must stay well under that; the current ones do.
- **The build folder is replaced on every deploy** (`hbuilds/current/nodejs`),
  and static files are synced to `public_html`. Therefore `DATA_DIR` (the
  SQLite file and uploads) **must** point outside the build folder and outside
  `public_html` — to a persistent writable folder that survives deploys. This
  is the one Hostinger fact to verify in the panel before cutover. If managed
  hosting cannot offer it, use a VPS (or Docker) where the folder is yours.
- **No inbound WebSockets and host-assigned `PORT`** — the server already
  binds `process.env.PORT`.

## 5. Database migration plan

Do **not** use MySQL. The whole app speaks SQLite-flavoured SQL (it ran on
Cloudflare D1, which is SQLite). A MySQL port would mean rewriting every
query for zero benefit. The SQLite file keeps every table, ID and
relationship exactly as they are — 45 backed-up tables, unchanged.

Order of operations for a real move (owner-run, after approval):

1. **Verified backup first.** On the live site: Admin → Download a backup
   (the 45-table JSON), and copy the whole `backups/media/` tree from the
   production bucket (name in the storage panel, not in this repo; prefix
   `backups/`). The counts and `pending` must be checked before trusting it.
   Keep these files off the live host as well.
2. **Restore on the new host (or a laptop):**

   ```bash
   node dist-server/restore.mjs <backup.json> --data-dir <DATA_DIR> --media-dir <exported-media-folder>
   ```

   The restore refuses to finish if a referenced image is missing, and it
   writes into a fresh folder only.
3. **Boot and compare.** Start the server with that `DATA_DIR`, sign in as
   master admin, and compare counts (hikers, trips, attendance, trails) with
   the export. Run the checklist in §8.
4. **Cut over** only after the rehearsal passes (see §7).

Members keep their existing `sub` IDs: a restored `hikers.sub` is the same
value, and the local credential created at first password reset points at it.
New Hostinger registrations get a fresh `local_…` sub.

## 6. File storage migration plan

- Source: the `backups/media/` tree in the production R2 bucket (same keys
  the app uses: `<sub>/avatar/<uuid>` etc.).
- Destination: `$DATA_DIR/files`, same relative keys — no renaming, no
  re-linking needed. Restored rows point at the same keys.
- `restore.mjs` verifies every referenced file exists and stops if one is
  missing, so a partial copy cannot silently break avatars or galleries.

## 7. Authentication migration plan

There are no passwords to copy — Freebuff sign-in never gave the site any.
So the migration is: **every member sets a new password once**, on the new
host, through the reset email. That is the safe path and needs no secret
handling.

1. After the data restore, the owner (master admin) opens each member — or
   sends a bulk "set your password" mail from the admin tools — and uses the
   existing **password-request** action. In local mode it emails a real
   one-hour `/reset-password?token=…` link (this is the one behaviour the
   branch adds to the admin screen; on the live site it still sends the
   Freebuff text).
2. The member opens the link, chooses a password (10+ characters), and is
   signed in. A credential row is created against their existing `sub` if
   they never had one.
3. Members can also use **Forgot password** on the sign-in page themselves;
   the reply is generic whether or not the email has an account.
4. Admins and the master admin are recognised by email (`ADMIN_EMAILS`,
   `MASTER_ADMIN_EMAIL`), exactly as now — set those variables on Hostinger
   before the first sign-in. Env values are not in the backup file.
5. Backups never include `local_credentials`, `local_sessions` or
   `password_reset_tokens`. A restore therefore forces fresh sign-ins, which
   is the secure default after a move.

Security notes:

- Passwords: PBKDF2-SHA256, 210k iterations, per-password salt. Session and
  reset tokens: 256-bit random, stored hashed, single-use reset, 1-hour
  expiry, reset kills all existing sessions.
- Sign-in, register and reset require a same-origin request; sign-in failure
  text does not reveal whether the email exists.

## 8. Hostinger configuration

Required environment variables (set in the Hostinger Node panel, never in
git):

| Variable | Value / purpose |
|---|---|
| `NODE_ENV` | `production` |
| `LOCAL_AUTH` | `on` — switches sign-in to local accounts |
| `APP_ORIGIN` | `https://www.adventurnext.com` (after cutover) |
| `DATA_DIR` | Persistent writable folder **outside** the build dir and `public_html` |
| `PORT` | Assigned by Hostinger — do not set |
| `MASTER_ADMIN_EMAIL` | The master admin's email |
| `ADMIN_EMAILS` | Admin emails, comma separated |
| `RESEND_API_KEY` + `EMAIL_FROM` | Needed for password-reset emails |
| Optional | `SENT_*` WhatsApp, `SENTRY_DSN`, Google/social keys — same names as the live site |

Build/start for the Hostinger Git deployment:

- Build command: `npm run build:hostinger`
- Start command: `node dist-server/server.mjs`
- Node version: 22 LTS (`node:sqlite` needs 22.5+; Hostinger documents 22 LTS)
- SSL: enable the free certificate for the domain and force HTTPS before
  cutover. The app marks the session cookie `Secure` on HTTPS automatically.

Build stamp: `scripts/postbuild.mjs` and `scripts/build-server.mjs` stamp the
SHA of the checked-out Git commit (`git rev-parse HEAD`) first, so each Git
deployment reports the commit it actually built. `BUILD_SHA` is used only as a
fallback when the build has no Git history (for example a source archive). A
stale `BUILD_SHA` value from an older deployment does not override the checkout.

## 9. Deployment instructions (for the approved cutover day)

1. Merge rehearsed changes into the `hostinger` branch; push to GitHub.
2. Hostinger panel → create the Node app from the GitHub repo/branch above,
   build command `npm run build:hostinger`, start `node dist-server/server.mjs`.
3. Set the variables in §8. Point `DATA_DIR` at the persistent folder.
4. Restore data into that folder (§5) and boot. Do the §10 checklist on the
   temporary `*.hostingersite.com` / preview URL **before** touching DNS.
5. Take a fresh verified backup of the live site (§5 step 1).
6. Send the password-setup emails (§7) on a test account first.
7. Lower DNS TTL, then point `www.adventurnext.com` at Hostinger, enable
   SSL/force HTTPS, and re-run §10 on the real domain.
8. Freebuff → GitHub → Hostinger is then the permanent loop: develop on
   Freebuff, commit/push to GitHub `main`, merge to `hostinger`, deploy from
   GitHub. **Untested code never reaches production** — the deploy only ever
   runs from the reviewed `hostinger` branch.
9. Keep the Freebuff site deployed (unchanged) for a settling period.
   Rollback = point DNS back; no data on Hostinger is lost in that step, and
   the live database was never touched by the rehearsal.

## 10. Testing checklist (run before cutover, on the preview URL)

- [ ] Homepage, navigation, public pages render; member shell matches the live design.
- [ ] Register a new member (email + password), complete the hiking form.
- [ ] Log in / log out; "Forgot password" sends a reset email; reset works once.
- [ ] Profile editing saves name, photo, mobile and WhatsApp numbers.
- [ ] Membership number field saves and rejects duplicates.
- [ ] Create a hike; edit a historical hike; RSVP and attendance marking work.
- [ ] Past hike shows exactly one "I Was on This Hike" button; marked state shows after marking.
- [ ] Trail library opens; create/edit a trail; social/urban events work.
- [ ] Achievements and logbook reflect restored history.
- [ ] Admin and master-admin screens open with the right permissions.
- [ ] Excel/CSV import and export run without error.
- [ ] Admin "Download backup" produces the 45-table file; restore count matches.
- [ ] Photo upload and avatar display work on desktop and phone.
- [ ] Sign-out button sits beside the name at bottom left; big tap area on mobile.
- [ ] Settings has no technical "Access check" section.
- [ ] Mobile layout: navigation, forms and buttons usable one-handed.
- [ ] `/api/health?deep=1` reports the `hostinger` commit, fresh backup.
- [ ] HTTPS + Secure cookie confirmed; no Freebuff/Cloudflare hostnames in responses.

## 11. Costs and remaining risks

**Costs:** Hostinger Node hosting (existing plan, no new purchase made for
this assessment) + the domain's existing SSL (free on Hostinger) + Resend
free tier for reset mail (falls back gracefully if unset, but reset email
needs it). No Cloudflare or Freebuff usage fees are involved on the new host.
The live site keeps its own (free) Freebuff limits while it runs.

**Risks, in order:**

1. Persistent `DATA_DIR` outside the build folder — the one unverified
   Hostinger fact. Verify in the panel before any data lands there.
2. Members must set a new password once. Plan the comms and the admin-led
   sending; expect a few "I cannot log in" messages on day one.
3. Realtime updates are gone on managed Node (acceptable, but visible).
4. Managed-plan timers stop on deploy; rely on the backup catch-up + cron.
5. Plan type unknown (managed vs VPS). If it is a VPS, Docker + the compose
   file is the simpler path and removes risks 1, 3 (partly) and 4.

## 12. What was verified here

- `tsc --noEmit` clean; `npm run build:hostinger` passes (via Bun locally,
  same scripts under Node).
- `backup.test.ts` (27) and `routes.test.ts` (3) pass; `auth.test.ts` (13)
  passes.
- Live smoke against the built server with `LOCAL_AUTH=on`: register, `/me`
  capabilities `auth: "local"`, sign-out, 401 after sign-out, wrong password
  refused, correct password accepted, forgot-password returns a clean 503
  without a mail key, `/reset-password` and `/signin` serve the app shell.
- Not done (needs the owner): a rehearsal restore from a real production
  export, the Hostinger panel checks in §4/§8, creating the GitHub
  repository/branch, and any DNS or deployment step.
