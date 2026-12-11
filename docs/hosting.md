# Hosting Adventur Next anywhere

The site runs in two ways from the same code:

1. **Cloudflare Workers + Freebuff Sites** (the current production setup). Fast, managed, no server to own.
2. **Any Node host** — a VPS, a Docker container, Render, Railway, Fly.io, or your own server. The site owns its database and files as plain files on disk.

Both run the same routes, the same sign-in, and the same database schema. Only the storage underneath changes.

## What changes between hosts

| Need | Cloudflare | Node host |
|---|---|---|
| Web address → app | Worker `fetch` | Node server (`src/server/index.ts`) |
| Pages and scripts | Static assets | Files in `dist/client`, served by the same server |
| Database | D1 (managed SQLite) | One SQLite file (`src/server/sqlite-db.ts`) |
| Uploads and photos | R2 bucket | Folder on disk (`src/server/file-store.ts`) |
| Sign-in | Freebuff account | Same Freebuff account |
| Scheduled jobs | Cron trigger | Timers inside the server |
| Live updates (realtime) | Durable Objects | Not available; the site works without it |

## Which hosts work

These hosts work:

- **Cloudflare Workers + Freebuff Sites.** The live setup: D1 database, R2 file
  storage, cron triggers and live updates.
- **Any Node host with Node 22 or newer and a persistent disk.** A VPS, Docker,
  Render, Railway, Fly.io, or your own server.

These hosts do not work:

- **Static-only hosting.** The app needs a server, not only files.
- **Serverless hosting with no disk**, such as Vercel or AWS Lambda. The
  database file and the uploads vanish on each restart.
- **Node older than 22.** The server uses the built-in `node:sqlite` module.

Two rules hold on every Node host:

- **One process only.** The database is one SQLite file. Two servers against
  one file corrupt it. Scale up with a bigger host, not more copies.
- **A persistent disk.** The database, the uploads and the backups live under
  `DATA_DIR`. Keep that folder across restarts and deploys, and copy backups
  off it (see **Keep a backup copy off the host**).

## Run on a Node host

You need Node 22 or newer.

```sh
bun install
bun run build          # builds the static site into dist/client
bun run build:server   # bundles the Node server into dist-server/server.mjs
bun run start          # starts it (node dist-server/server.mjs)
```

Defaults: port 3000, data in `./data`, site files in `./dist/client`. Set
`PORT`, `HOST`, `DATA_DIR`, `CLIENT_DIR`, `APP_ORIGIN` to change them. A list
of every setting is in `.env.example`.

On first start the server creates the database tables itself and seeds the
starter content, exactly as the Cloudflare deployment does. There is no
separate migration step.

To move the live data over, use the site's own backup: a master admin exports
a backup file from the admin screens, and restores it on the new host. The
procedure is in `docs/backup-restore.md`. The uploaded photos travel inside
that backup file.

## Move a live site from Cloudflare to Node

Nothing changes on Cloudflare. Keep the site live there until the Node copy
is checked. The move uses the site's own backup, so the records and the
uploaded files travel together.

1. **Export on Cloudflare.** Sign in as the master admin. Open **Master
   Administration → Records backup** and click **Export everything now**.
   The run writes one JSON file and copies every referenced photo, avatar,
   brand image and registration upload into `backups/media/`, at most 200
   new files per run. Look at the result. Repeat the export until
   `pending` reads `0`. If it reports missing images, stop and fix the
   bucket first; a move must not start with missing files.
2. **Download both parts.** Click **Download** on the new backup file. The
   JSON file is the records. Then copy the bucket's whole `backups/` prefix,
   not only `backups/media/`: the JSON files sit beside it.

   On the live site (www.adventurnext.com), the code calls the file store
   `FILES`. The production bucket behind `FILES` is named
   `site-b9eb62b4c3304f7eb1f47147906a4df6`. Copy `backups/` from that
   bucket, not from the preview bucket.

   In the Cloudflare
   or Freebuff storage panel, make a folder on the new host (or on your own
   computer) with the same shape:

   ```
   export/
     backups/
       backup-<timestamp>.json
       media/<same keys as the live files>
   ```

   With Wrangler, one object at a time works, for example:

   ```sh
   "$FREEBUFF_BUN" x wrangler r2 object get site-b9eb62b4c3304f7eb1f47147906a4df6/backups/<name>.json --file export/backups/<name>.json
   "$FREEBUFF_BUN" x wrangler r2 object get site-b9eb62b4c3304f7eb1f47147906a4df6/backups/media/<key> --file "export/backups/media/<key>"
   ```

   There is no bulk-download command in Wrangler. Use the storage panel, or
   copy each key. The restore tool below also accepts files already placed
   at their own keys, so a whole-bucket copy works too.
3. **Build the bundles on the Node host.** `bun run build:server` writes
   `dist-server/server.mjs` and `dist-server/restore.mjs`. In Docker, the
   image carries both; run the tool inside the container with the export
   folder mounted, or build the bundles in a checkout on the host.
4. **Restore into a fresh data folder, before starting the server.**

   ```sh
   node dist-server/restore.mjs export/backups/<name>.json \
     --data-dir /data --media-dir export/backups/media
   ```

   The tool uses the site's own restore code. It copies the media files
   in, restores the records, checks every table count, and prints one
   JSON line. It exits `0` only when the counts match and no referenced
   file is missing. A non-zero exit means the move is not done: read the
   `images_missing` or count report, fix the export, and run it again.
   To restore the records even when some files are genuinely gone, add
   `--allow-broken-images`; the report still names every missing file.
5. **Check the copy.** Start the server on the Node host (`bun run start`). Check:

   - `GET /api/health?deep=1` reports `ok` with a working database.
   - The public trail list shows the same trails. Open one trail photo.
   - One gallery photo opens. One avatar opens. The logo opens at
     `/brand/logo`.
   - Sign in with a member account. Open your own logbook.

   The move proof test does all of this automatically against a seeded
   copy: `bun run build:server` then `bun run test:smoke`. It compares
   every table row for row and every referenced file byte for byte, and
   it checks that a restore with missing files is refused.
6. **Cut over.** Point the domain name (DNS) at the Node host. Set
   `APP_ORIGIN` to the public address. Set `FREEBUFF_CLIENT_ID` (and
   `FREEBUFF_ISSUER` if shown) from your Freebuff account. Restart the
   server.
7. **Keep Cloudflare as the fallback.** Do not delete the Cloudflare site
   or its bucket until the Node site has run for a few days. If anything
   is wrong, point DNS back. The Cloudflare copy still holds the records
   up to the export moment; anything written there after the export is
   not on Node, so export again before a second attempt.

## Run in Docker

The ready-made compose file is the easiest way. It sets the volume, the
restart rule, and port 3000 for you. No settings file is needed: every value
has a default, so the site starts on `http://localhost:3000`.

```sh
docker compose up -d --build
docker compose logs -f
```

To set your public address, your sign-in keys, or an optional feature, copy
`.env.example` to `.env` in the same folder and run `docker compose up -d`
again. Compose reads that file for the values in `docker-compose.yml`. Stop
with `docker compose down`. The data volume stays.

The same image also runs with plain Docker commands:

```sh
docker build -t adventurnext .
docker run -p 3000:3000 -v adventurnext-data:/data adventurnext
```

## Keep a backup copy off the host

The daily backup writes into the data volume, beside the database and the
uploads. If that volume is lost, every copy goes with it. Copy the newest file
to another disk or machine after the daily run.

In Docker, mount the volume and the folder that should hold the copy. That
folder must be writable for the user inside the image (uid 1000). The image
carries the tool as `copy-backup.mjs`:

```sh
docker run --rm -v adventurnext-data:/data -v /srv/offsite:/out adventurnext \
  node copy-backup.mjs --to /out --with-media
```

On a plain Node host, run it from the project folder:

```sh
node dist-server/copy-backup.mjs --data-dir /data --to /srv/offsite --with-media
```

It copies the newest `backups/backup-*.json` and, with `--with-media`, the
`backups/media/` image copies that a restore needs. The file keeps its name,
so a later run adds a newer file and does not replace the copy. It exits
non-zero when there is no backup yet or the copy is short, so a failed cron job
can send a warning.

Once a day, half an hour after the backup, on the host's own clock:

```
30 3 * * * cd /srv/adventurnext && node dist-server/copy-backup.mjs --data-dir /data --to /srv/offsite --with-media
```

The media folder is copied whole, and it grows only when new images are added.
Keep the copy on another machine or storage account: a second folder on the
same disk does not survive a disk failure.

The `/data` volume holds the database and the uploads. Keep it. Without a
volume, a restart starts empty.

## Put it behind your own domain

1. Point your domain name (DNS) at the host.
2. Set `APP_ORIGIN` to your public address before you start, for example
   `https://www.adventurnext.com`. Sign-in and shared links use it.
3. Put a reverse proxy with HTTPS in front (Caddy, Nginx, or your host's
   built-in proxy). The app itself serves plain HTTP on `PORT`.
4. Set `FREEBUFF_CLIENT_ID` (and `FREEBUFF_ISSUER` if shown) from your
   Freebuff account settings, then restart. Without it, sign-in works only
   on your own computer.

### Proxy example

The proxy must pass the public `Host` header. Without it the app sees
`127.0.0.1`, so links and sign-in callbacks use the wrong address. Set
`APP_ORIGIN` too, as in step 2.

Nginx:

```nginx
server {
  listen 443 ssl;
  server_name www.adventurnext.com;
  # ssl_certificate and ssl_certificate_key go here.

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

The development user stays off in a public host even with a wrong proxy. The
server refuses it when the request carries `X-Forwarded-*`, `X-Real-IP` or
`Forwarded` headers, or when the host runs with `NODE_ENV=production` (the
Docker image sets it). For a local Docker test, set `FREEBUFF_CLIENT_ID`, or
start the image with `NODE_ENV=development`.

## Settings you may add later

All optional. Each one turns a feature on; unset means off.

- `ADMIN_EMAILS`, `MASTER_ADMIN_EMAIL` — admin mailboxes.
- `SENT_*`, `ADMIN_WHATSAPP_NUMBER` — WhatsApp alerts through Sent.
- `RESEND_API_KEY`, `EMAIL_FROM` — email reminders.
- `VAPID_PUBLIC_KEY` — browser push notifications.
- `SENTRY_DSN` — error reports.
- `GOOGLE_PLACES_API_KEY`, `GOOGLE_PLACE_ID` — live Google reviews.
- `INSTAGRAM_*`, `YOUTUBE_CHANNEL_ID` — the social hub feeds.

## Notes

- **Back up `/data`.** The daily backup job writes a dated backup file into
  the uploads folder, inside the same volume. Copy it off the host every day;
  see **Keep a backup copy off the host**.
- **Realtime** (live updates on the page) needs Cloudflare. On a Node host
  the pages still work; they refresh when the member loads them again.
- **Keep the folder private.** The database holds member details. Do not
  serve the `data` folder as static files.
