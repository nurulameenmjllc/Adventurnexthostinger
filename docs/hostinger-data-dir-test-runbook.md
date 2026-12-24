# Hostinger DATA_DIR test — exact run sheet

Status: **prepared, not run.** No app was created. Nothing was deployed.
The live site is not touched. DNS is not changed by this test.

## What this proves

The site keeps its database file and its uploaded files after:

1. an app restart, and
2. a new deploy that replaces the build folder.

Hostinger replaces the build folder on every deploy. So `DATA_DIR` must
point to a folder outside the build folder and outside `public_html`.
This test is the proof. Do not put real member data on Hostinger until
both checks below pass.

## Gate 0 — the plan check (must pass first)

Run these on this computer. In Git Bash, `hostinger` is not on the
path, so use the full path.

```sh
HOSTINGER="C:/Users/NURUL/AppData/Local/Programs/hostinger/hostinger.exe"
"$HOSTINGER" auth status
"$HOSTINGER" hosting orders list
"$HOSTINGER" agency-hosting orders list
"$HOSTINGER" billing subscriptions list
```

Pass means: the sign-in is valid **and** at least one order exists
(`total` greater than 0, or a non-empty subscriptions list).

Today (12 Dec 2026) this gate **fails**:
sign-in valid until Sat 12 Dec 2026 11:56:47 +04, but hosting orders
`total: 0`, agency orders `total: 0`, subscriptions `[]`.
So: sign in with the account that owns a Web or Cloud plan, or buy
or activate a plan on this account. Then re-run Gate 0.

**Stop here if Gate 0 fails. Do not create an app.**

## Placeholders — fill these in before Step 1

| Name | Meaning | Example |
|---|---|---|
| `<ORDER_ID>` | The plan number from Gate 0 (`id` in `hosting orders list`) | `12345678` |
| `<TEMP_DOMAIN>` | The temporary host name the create step returns, for example `something.hostingersite.com` | filled in Step 2 |
| `<DATA_DIR>` | A writable folder **outside** the build folder and outside `public_html` | `/home/<user>/adventur-data` |
| `<MASTER_EMAIL>` | Your master admin email | your own address |

`<DATA_DIR>` is the one Hostinger fact to confirm in the panel before
the first deploy. Good: `/home/<user>/adventur-data`.
Bad: anything under the app folder, `public_html`, `dist`, or
`dist-server`. If the plan offers no such folder, stop and use a
Hostinger VPS instead (the `Dockerfile` and `docker-compose.yml`
in this project are made for that path, with `DATA_DIR=/data`).

## Step 1 — build and local proof (on this computer)

```sh
git switch hostinger
git pull --ff-only origin hostinger
npm run build:hostinger
npm run storage:check
```

Pass means: every line starts `PASS`, then `RESULT: PASS`.
This proves the same test passes locally. It does not prove Hostinger.

## Step 2 — create the app on a temporary host name

This uses the CLI create path. It needs `--order-id` because it runs
in Git Bash (no terminal prompts).

```sh
"$HOSTINGER" hosting websites create <ORDER_ID> --no-input --format json
```

Omit `--order-id` only if the account has exactly one plan.

Read the returned setup. It gives the free temporary domain. Write
that value as `<TEMP_DOMAIN>` above. Poll until ready
(every 10–15 seconds):

```sh
"$HOSTINGER" hosting websites list-setups --domain <TEMP_DOMAIN>
```

Wait for `status: completed` before you deploy. While it runs,
other calls for this website may answer 404 or 409.

## Step 3 — set the settings, then deploy once

Set the full variable set first. The set command **replaces** the
whole set, so send every key the test app needs. Values are masked
in list output and cannot be read back — always send real values
from here, never copy masked values back in.

```sh
"$HOSTINGER" hosting nodejs replace-environment-variables <TEMP_DOMAIN> --env-vars '[
  {"key":"NODE_ENV","value":"production"},
  {"key":"LOCAL_AUTH","value":"on"},
  {"key":"APP_ORIGIN","value":"https://<TEMP_DOMAIN>"},
  {"key":"DATA_DIR","value":"<DATA_DIR>"},
  {"key":"MASTER_ADMIN_EMAIL","value":"<MASTER_EMAIL>"},
  {"key":"BUILD_SHA","value":"1509d81"}
]'
```

Notes:

- Do not set `PORT`. Hostinger assigns it.
- `APP_ORIGIN` must be the temporary address during the test.
  Change it to the real domain only at real cutover.
- `BUILD_SHA` is a fallback for builds without Git history. Git builds use the
  checked-out commit, so `/api/health` reports the deployed commit even when
  this value is stale.
- Optional keys (`RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_EMAILS`,
  `SENT_*`, `SENTRY_DSN`, Google/social keys) are not needed for
  this test. Add them only for the real site.

Verify the keys are present (values stay masked):

```sh
"$HOSTINGER" hosting nodejs list-environment-variables <TEMP_DOMAIN>
```

Then deploy from this folder. First run a dry run — it prints what
would go where and sends nothing:

```sh
"$HOSTINGER" up --dry-run --create=false --type nodejs \
  --root-directory . --output-directory dist/client \
  --entry-file dist-server/server.mjs --build-script "npm run build:hostinger" \
  --node-version 22 --source upload --domain <TEMP_DOMAIN>
```

Then the real deploy:

```sh
"$HOSTINGER" up --type nodejs \
  --root-directory . --output-directory dist/client \
  --entry-file dist-server/server.mjs --build-script "npm run build:hostinger" \
  --node-version 22 --source upload --domain <TEMP_DOMAIN> --yes \
  --message "DATA_DIR test, first deploy (1509d81)"
```

Build settings this sets: Node 22, build script
`npm run build:hostinger`, entry `dist-server/server.mjs`,
output `dist/client`, root `.`.

Wait for the build, then check the site answers:

```sh
curl -s https://<TEMP_DOMAIN>/api/health?deep=1
```

Pass means: `ok: true` and `commit` starts with `1509d81`.

Check the stored settings if the build picks the wrong file:

```sh
"$HOSTINGER" hosting nodejs build <TEMP_DOMAIN>
"$HOSTINGER" hosting nodejs build-settings <TEMP_DOMAIN>
"$HOSTINGER" hosting nodejs runtime-logs <TEMP_DOMAIN> --period 1h
```

The log must contain a line like
`[server] database <DATA_DIR>/adventurnext.db`.
If the path is inside the build folder, the `DATA_DIR` setting did
not take effect. Fix it and redeploy before Step 4.

## Step 4 — write one test record

The test script registers one test account and uploads one small
image as its avatar. It then reads the image back and compares the
exact hash (sha256). Defaults: email `storage-check@example.com`,
password `StorageCheck!1234`. Override with `--email` /
`--password` if you like.

```sh
node scripts/storage-check.mjs write --base-url https://<TEMP_DOMAIN>
```

Pass means: a `PASS` line for `write: uploaded file reads back`.
This creates one database row and one uploaded file.

## Step 5 — restart, then check

```sh
"$HOSTINGER" hosting nodejs restart-application <TEMP_DOMAIN> --yes
curl -s https://<TEMP_DOMAIN>/api/health?deep=1
node scripts/storage-check.mjs check --base-url https://<TEMP_DOMAIN>
```

Pass means: `ok: true`, then `RESULT: PASS`.

## Step 6 — deploy again, then check

```sh
"$HOSTINGER" up --type nodejs \
  --root-directory . --output-directory dist/client \
  --entry-file dist-server/server.mjs --build-script "npm run build:hostinger" \
  --node-version 22 --source upload --domain <TEMP_DOMAIN> --yes \
  --message "DATA_DIR test, second deploy"
curl -s https://<TEMP_DOMAIN>/api/health?deep=1
node scripts/storage-check.mjs check --base-url https://<TEMP_DOMAIN>
```

Pass means: `ok: true`, then `RESULT: PASS` again.
Now the proof is complete: the record and the file survived a
restart **and** a new deploy.

## Step 7 — clean up the test data

Delete the test account on the test site
(`storage-check@example.com`), as master admin. Then remove the
test app or leave it empty. To remove it (this deletes the app,
its files and its data; the plan stays):

```sh
"$HOSTINGER" hosting websites delete <TEMP_DOMAIN> --yes
```

Do not run the delete until you are sure no real data is on the
test app. It cannot be undone.

## If a check fails

- **Empty after restart only:** the panel started a fresh copy.
  Check that `DATA_DIR` points at the persistent folder, not a
  temp path.
- **Empty after redeploy:** `DATA_DIR` is inside the replaced
  build folder. Move it outside, update the variable, redeploy,
  retest from Step 4.
- **Log path inside the build folder:** the setting did not take
  effect. Re-send the full variable set (Step 3), restart, retest.
- **No outside folder offered by the plan:** use a Hostinger VPS
  instead. `Dockerfile` and `docker-compose.yml` are ready, with
  `DATA_DIR=/data` on its own volume.

Never put real member data on Hostinger until both `check` runs
(after restart and after redeploy) print `RESULT: PASS`.

## What this test does not change

- No DNS change. The test uses only the temporary host name.
- No change to `https://www.adventurnext.com/`.
- No real member data is written. The only record is the test
  account from Step 4, and Step 7 deletes it.
