# Adventur Next

A hiking community: every member keeps a hiker profile and a logbook of the
hikes they have finished, the community maintains a shared trail library, and
anyone can put a group hike on the calendar for others to join.

Built on Freebuff Sites: Hono API on Cloudflare Workers, D1 for data, R2 for
profile photos, and Sign in with Freebuff for accounts.

## What is in it

- **Home** — community totals, the next three scheduled hikes, a live logbook
  feed and the most-walked trails.
- **Trails** — a searchable library (distance, ascent, time, difficulty,
  terrain, season, route notes) with an optional seeded catalogue of
  well-known routes. Any member can add a trail and edit their own.
- **Scheduled hikes** — date, time, meeting point, pace, spaces and a plan,
  hosted by a member. Upcoming / I'm going / Past tabs, joining and leaving,
  capacity limits, and cancellation by the organiser.
- **Hikers** — member directory and public profiles with lifetime totals,
  badges, logbook, upcoming hikes and trails they added.
- **Logbook** — add, edit and delete entries, optionally linked to a trail
  (numbers fill in automatically) or freeform. Every entry feeds the profile
  totals and the trail's ascent count.
- **Settings** — name, home base, experience, bio, photo upload, connections
  and sample-data controls.

Hiker profiles and logbooks are visible to all signed-in members (it is a
community); writes are always scoped to the owner.

## Run it

**Preferred: use bun**
```sh
bun install          # install deps with bun (preferred over `npm ci`)
bun run dev          # http://localhost:5173 with local D1 and R2 (Miniflare)
bun run build        # dist/client (assets) + dist/trailhead/index.js (Worker)
```

You can still use npm, but mixing npm and bun may corrupt node_modules. A preinstall check (`scripts/check-package-manager.mjs`) will warn if node_modules was modified by npm, and `.bunfig.toml` pins bun as the package manager.
```sh
npm ci               # fallback (not recommended)
```

---
**Package manager pin**
The project uses [.bunfig.toml](.bunfig.toml) to pin bun as the package manager. This ensures:
- `bun install` is the default for installing dependencies
- `bun run build` is the standard build command
- Lockfile is `bun.lockb` instead of `package-lock.json`
- A preinstall hook validates node_modules origin before installs proceed
---

On localhost without a `FREEBUFF_CLIENT_ID`, the app signs you in as a local
development hiker so everything works before auth is provisioned. A fresh
database is seeded once with five members, ten trails, their logbooks and a few
upcoming group hikes.

## Browser checks (Browserless)

`scripts/browser-check.mjs` loads one public page in a Browserless managed
Chromium and fails when the response is not 2xx or the page has no title. It
connects over CDP with `playwright-core`, so no browser is downloaded or
installed locally, and it is unrelated to the app build.

1. Create an API token in the [Browserless dashboard](https://browserless.io/account/).
2. Put it in your local `.dev.vars` (git-ignored) as `BROWSERLESS_TOKEN`; the
   variable is declared empty in `.dev.vars.example`.
3. Run it against the default public page, or against any URL:

```sh
node --env-file=.dev.vars scripts/browser-check.mjs
node --env-file=.dev.vars scripts/browser-check.mjs https://adventurnext.freebuff.site/
npm run browser:check        # same as the first line, with the token already exported
```

`BROWSERLESS_ENDPOINT` selects another region; the default is
`wss://production-sfo.browserless.io`. The token is never logged.

## Connect it to Freebuff

1. `sites_create`, then `sites_add_storage` for D1 named `DB` and R2 named `FILES`.
2. `sites_enable_auth` (pass `http://localhost:5173` as the local origin while
   developing). Copy the development variables into `.dev.vars` (see
   `.dev.vars.example`) to use real accounts locally.
3. `npm run build`, then `sites_deploy` with `freebuff.manifest.json`. The deploy injects
   `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` and `APP_ORIGIN`, and attaches the
   `DB` and `FILES` bindings.

If a binding is missing the app says so instead of failing: Settings shows what
is connected, and photo uploads are hidden until R2 is attached.

## Where things are

- `src/worker/` is the Hono API. `db.ts` owns the schema (created on first
  request), mappers and SQL fragments; `seed.ts` the starter community;
  `auth.ts` the Freebuff integration and the loopback-only development user;
  `routes/*` the endpoints (`me`, `community`, `trails`, `trips`, `hikers`,
  `logs`).
- `src/app/` is the React app. `components/ui.tsx` holds the primitives;
  `components/trail.tsx` the trail artwork, cards and elevation profile;
  `components/forms.tsx` the trail / group hike / logbook dialogs;
  `pages/*` the screens; `lib/api.ts` the TanStack Query hooks.
- `src/shared/types.ts` is the contract between the two.
- `docs/backup-restore.md` is the records backup and restore procedure: the
  one-click export in Master Administration, where the JSON file lives, and how
  to put it back (including `scripts/backup-to-sql.mjs` when the app cannot run).
- `src/styles.css` holds the design tokens (warm paper, forest ink, pine
  accent, Fraunces display serif). Everything rounded is a squircle via
  `corner-shape`; true circles use the `round` class.

## Data model

`hikers` (profile, keyed by the auth `sub`), `trails` (library, `created_by`),
`trips` (scheduled hikes, `trail_id` + `organizer_sub`), `rsvps`
(`trip_id` + `hiker_sub`) and `logs` (logbook entries; `trail_id` is optional
and the trail name is snapshotted so entries survive a trail being removed).

Sample content uses `seed-` / `seed:` identifiers, so Settings can remove or
restore it without touching real members' records.

## Security notes

Every `/api/*` route requires a signed-in member and scopes mutations by the
signed-in `sub`: only a trail's creator can edit or remove it, only an
organiser can edit or cancel a trip, and only the owner can change a logbook
entry. Mutations must be same-origin (`isSameOriginRequest`). Avatars are
addressed by hiker, never by R2 key, and personalised responses are
`Cache-Control: private, no-store`.
