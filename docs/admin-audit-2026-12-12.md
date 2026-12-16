# Admin and Master Admin audit — 12 December 2026

## Source checked

The link given for the live site, `https://wealth-management-platform-2a7od3.freebuff.site/`,
returns a generic “Your workspace” page. It is not Adventur Next and holds no
admin screens to copy.

The real live site is `https://www.adventurnext.com/`. Its health check reports
commit `e0f5590` (11 December 2026). That commit is not in this repository, so
the live build is ahead of the local Hostinger copy (`5f8d568` on `main` and
`hostinger`). The admin routes return 401/404 without a master sign-in, so the
audit compares the code that is here with the public surface of the live site.
Nothing on the live site was changed.

## What the Hostinger copy already had

Both admin levels are decided by email lists, not by a role column:

- **Admin** — the deployment `ADMIN_EMAILS` list plus the stored list in
  `site_settings.admin_emails` (`src/worker/admin.ts`, `isAdminUser`).
- **Master Admin** — the deployment `MASTER_ADMIN_EMAIL` list
  (`isMasterAdmin`). A master is an admin everywhere.

Screens present before this audit:

| Screen | Route | Who |
|---|---|---|
| Customize site | `/admin/site` | Admin + Master |
| Master Administration dashboard | `/admin/dashboard` | Master only |
| Analytics dashboard | `/admin/analytics` | Master only |
| Hikes import and export | `/admin/import-export` | Master only |
| Hiker Registration Form builder | `/admin/registration-form` | Admin + Master |
| Settings (profile, safety, branding, demo removal, master links) | `/settings` | Signed-in member, admin sections gated |

Master dashboard panels already present: hiker / trail / upcoming-hike / safety-gap /
gender-gap counts, missing emergency contacts, duplicate-hike merge, records
backup (export, list, download, dry-run, restore), reconciliation and logbook
repair, hidden-trail restore, audit log, quick actions.

Admin surface already present elsewhere: plan / edit / cancel hikes (Schedule),
trail create/edit and photo upload (Trails), RSVP and waitlist management
(hike detail), attendance and claims, leadership ranks (master only), hiker
profile editing and deletion (master only), achievements approval, news and
RSS feeds (`AdminNewsPanel`), Google reviews sync diagnostics
(`AdminReviewsPanel`), social feed curation, gallery management, notifications
bell for admins, and the WhatsApp test + weekly digest.

## Gaps found and fixed in this pass

These backend routes existed and were tested, but had no screen, or the screen
was unreachable:

1. **Admin account management** — `GET /api/admin/list`, `POST /api/admin/promote`,
   `POST /api/admin/demote` — no UI. Added to the master dashboard
   (`AdminMasterPanel`): current admin list, promote by email, remove admin
   with a confirm dialog. The visitor’s own master address cannot be removed.
2. **Leftover (orphan) records** — `GET /api/admin/orphans`,
   `POST /api/admin/orphans/clean` — no UI. Added a report table per table with
   counts and profile names, and a clean action for the rows that are not kept
   as history.
3. **Duplicate profile merge** — `POST /api/admin/hikers/:source/merge-into/:target`
   — no UI. Added two hiker pickers with a confirm dialog; the moved counts
   are reported back.
4. **Demo profile removal** — listed in Settings, but the master dashboard had
   no view of what removing them touches. Added the counted list with counts
   per profile and a remove action; profiles that created trails stay disabled
   with the reason on the server (count shown, button disabled).
5. **Sign-in funnel** — `GET /api/analytics/signin-funnel` — no UI. Added the
   30-day totals (starts, completions, abandonments, rates) and the daily rows
   to the master panel.
6. **Analytics unreachable** — `/admin/analytics` had a route and a page but no
   link anywhere, and no prefetch loader entry. Linked from the master
   dashboard quick actions, and added `/admin/analytics` and
   `/admin/registration-form` to the prefetch map in `App.tsx`.

## Settings compared

`Settings → Customize site` (`/admin/site`, `src/shared/site-content.ts`) is
the settings surface. Its 12 groups are editable and saved to
`site_settings` through the admin-only `PUT /api/site-settings`:

Brand & hero, Colours, Homepage, Trails, Schedule, Reviews, Gallery, About,
Contact & links, Social media, Menu Management, Features & availability
(hidden features with scheduled reactivation).

`PUT` keeps only known fields, coerces toggles to `1`/`0`, accepts only hex
colours, and clips text to each field’s limit. `DELETE` (Restore shipped
copy) clears every saved field except brand images and the stored admin list.
The registration-form builder (`/admin/registration-form`) saves a draft,
publishes it (keeping the previous version as the restore point), restores the
previous version, and discards the draft — all admin-gated, all persisted in
`site_settings`.

**Not present on either site, so nothing to migrate:** payment processing
(there is a `payment_info` column on social events and a `membership_number`
on hikers, but no payment flow), certificates, a general email-configuration
screen (mail is sent with the deployment `RESEND_API_KEY` / `EMAIL_FROM`), and
a security settings screen (sessions live in `local_sessions`; password
changes are per-member). If the live site has any of these behind its master
sign-in, they are not in this codebase and cannot be copied from here.

## Database and backend

One schema serves both sites (`src/worker/db.ts`, `ensureSchema`); the
Node/SQLite host on Hostinger runs the same schema, so there is no second
database definition to keep in step. Tables: `community_meta`, `hikers`,
`trails`, `trail_reports`, `trail_report_confirmations`, `trips`, `hikes`,
`urban_hikes`, `social_events`, `ascent_claims`, `rsvps`, `hike_attendance`,
`notifications`, `push_subscriptions`, `heat_alerts`, `waiver_acceptances`,
`whatsapp_consent_events`, `signin_funnel_daily`, `logs`, `hike_reviews`,
`gallery_photos`, `trip_photos`, `trip_photo_tags`, `hidden_gallery_photos`,
`achievements`, `achievement_media`, `achievement_reactions`,
`achievement_comments`, `achievement_bookmarks`, `site_settings`,
`export_tokens`, `digest_state`, `safety_alerts`, `roster_summaries`,
`safety_nudges`, `audit_log`, `log_totals`, `rss_feeds`, `rss_filtered`,
`rss_articles`, `rss_feed_status`, `manual_news`, `social_posts`,
`social_sync`, `social_profile`, and the local-auth tables
`local_credentials`, `local_sessions`, `password_reset_tokens`.

Records backup (`src/worker/backup.ts`) exports 45 of these tables — every
table except the three local-auth ones, which hold password hashes and live
sessions and must never travel. A test compares the backup list with the
schema, so a new table cannot be added without joining the backup.

Backend admin routes (`src/worker/admin.ts`, `backup.ts`, `log-repair.ts`,
`routes/hike-transfer.ts`, `routes/reviews-admin.ts`,
`routes/analytics.ts`, `routes/registration-form.ts`,
`routes/site-settings.ts`) are all master- or admin-gated as listed above and
covered by `admin-guards.test.ts`, which asserts a non-master gets 403 on
every master route.

## Checks run

- `npm run typecheck` — passes.
- `npm run build:hostinger` — passes. The build is stamped `b744fe6` and
  reports build time `2026-12-12T07:03:47Z`.
- `npx vitest run` on `admin-guards`, `admin.master`, `admin.stored`,
  `admin-promote` — 50 tests pass. (One expected log line from the stored-admin
  read-failure test.)
- The local preview was re-run against the new screens, signed in with the
  master test account (`MASTER_ADMIN_EMAIL=nurulameen.mjllc@gmail.com`). All
  five master sections load. Promote and demote, profile merge, demo-profile
  removal, leftover-record cleanup, and the sign-in funnel were exercised
  through the screen. The cleanup confirmation stays visible after the
  cleanable count reaches zero. All temporary test data was then removed by
  restoring the preview database from its backup.
- Live site (`https://www.adventurnext.com/api/health`) — 200, commit
  `e0f5590`. Public site-content matches the local defaults apart from saved
  copy. Admin routes return 401 unauthenticated, as expected.
- 40-address live-versus-local probe (no sign-in, read-only): every admin
  and technical address in the local server code was requested from both
  the live site and the local preview. Admin addresses: audit, backups
  and backup dry-run, demo profiles, duplicate hikes, hidden trails,
  hike export / import-history / import-template, admin list, leftover
  records, reconciliation, registration-form admin, reviews admin,
  analytics (hikers, overview, sign-in funnel, trails, trip stats),
  brand images (galleries, hero, hero photo, home photos, info, lockup,
  logo), missing emergency contacts, missing gender, RSS feeds, social
  admin, and site settings. Public addresses: auth status, health,
  site content, registration form, reviews, public trails and trips,
  `robots.txt`, and the sitemap. Result: all 40 matched — admin
  addresses 401 on both sites, public addresses 200 on both, 0
  differences. This does not rule out a live-only address with no local
  counterpart, or screens visible only after sign-in.

## Commit and push state

- The audit fixes are committed on `main` as `b744fe6` ("Add master admin
  panel and admin audit notes"). A follow-up commit, `5f8d568` ("Keep cleanup
  result visible and trim unused admin types"), holds the result-message fix
  and the unused-type trims, on top of it. The local `hostinger` branch
  points at the same commit, `5f8d568`.
- `main` and `hostinger` were pushed to the private `origin` at `b744fe6`;
  both remote branches stand at `b744fe6`. The follow-up commit `5f8d568` is
  committed locally only and is not pushed yet.
- Hostinger sign-in is done: the Hostinger CLI reports "OAuth sign-in: signed
  in, access token valid until Sat, 12 Dec 2026 11:56:47 +04". The account as
  signed in has no hosting plan, so no test app could be created yet. No app
  was created and nothing was deployed.

## Still open

- The live build (`e0f5590`) is ahead of this copy. Any admin change made on
  the live site after `1b3071d` is not in this repository and cannot be
  audited from here — it needs the live code or a master sign-in on the live
  site to compare screen by screen. This gap is unchanged by the commits
  above.
- Hostinger is not deployed yet (no app created, `DATA_DIR` persistence not
  proven), so none of this is live on Hostinger. The fixes above are
  committed locally and on `origin` at `b744fe6`; `5f8d568` is local only.
  A test app on the temporary URL still needs a sign-in with the account
  that owns a hosting plan, or a new plan on this account.
