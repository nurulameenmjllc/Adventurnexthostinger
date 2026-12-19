# Security overview

This document summarizes the security patterns used in the Adventur Next codebase so
future developers can follow the same conventions when adding new features.

## IDOR (Insecure Direct Object Reference) protection

### Ownership checks

Every route that reads or modifies a user-scoped resource must verify that the
requesting user owns the resource, or is an admin. The established pattern is:

```typescript
if (resource.owner_sub !== user.sub && !isAdminUser(c.env, user)) {
  return c.json({ error: 'Forbidden' }, 403)
}
```

Examples in the codebase:
- `src/worker/routes/trips.ts` — trip organizer checks (`trip.organizer_sub !== user.sub`)
- `src/worker/routes/trails.ts` — trail creator checks (`existing.created_by !== owner`)
- `src/worker/routes/logs.ts` — log owner checks
- `src/worker/routes/achievements.ts` — author checks (`row.author_sub !== user.sub`)

### User-scoped queries

When querying user-specific data, always bind the user's `sub` as a query parameter
rather than interpolating it into SQL. The `sub` value comes from the authenticated
session (`c.get('user').sub`), never from request parameters.

```typescript
// Correct: parameterized query with session-derived sub
const row = await db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(userSub).first()

// Incorrect: using request param directly
const row = await db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(c.req.param('sub')).first()
```

### Public route data minimization

Public routes (in `src/worker/routes/public.ts`) explicitly map database rows to
minimal public representations. Fields like `sub`, `avatarKey`, `whatsappUrl`,
`details`, `email`, and `phone` are explicitly stripped or nulled in the mapping
functions (`mapPublicTrip`, `mapPublicHiker`, `mapPublicTrail`). Adding a new column
to a table will not automatically leak to public endpoints.

## Input validation

### Query parameter validation

Public routes validate query parameters with explicit type and range checks:
- `q` (search): max 200 characters (search), 80 characters (hikers, news)
- `limit`: 1-100 range
- `page`: 1-1000 range
- `year`: 2000-2100 range
- `scope`: enum ('past' | 'upcoming')
- `category`: validated against `TRIP_CATEGORIES`
- `id` (route params): max 100 characters

### File upload validation

All file upload endpoints validate:
- MIME type must be in the allowed set (PNG, JPEG, WebP, GIF for avatars)
- File size must not exceed the configured limit (4 MB avatars, 12 MB gallery)

## Security headers

All responses include the following security headers (configured in
`src/worker/security-headers.ts` and applied by `src/worker/index.ts`):
- `Content-Security-Policy`: same-origin default; scripts from the site and
  Google Analytics; inline styles for React; frames only for Instagram,
  YouTube and Wikiloc; no framing of this site (`frame-ancestors 'none'`).
- `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `X-XSS-Protection: 0` (disabled — modern recommendation)

The shell has no inline scripts: theme setup is `/theme-init.js` and GA4 setup
is `/ga-init.js`, so `script-src` needs no `'unsafe-inline'`. A route can set a
stricter `Content-Security-Policy`; the middleware keeps it.

## Rate limiting

Per-caller fixed-window limits run in memory per server process or Worker
isolate (`src/worker/rate-limit.ts`):

- Every `/api/*` route: 300 requests per minute.
- Every `/auth/*` route: 30 requests per minute.
- Local sign-in (`POST /auth/local/signin`): 10 attempts per 5 minutes.
- Local registration: 5 attempts per 10 minutes.
- Forgot password: 3 requests per 15 minutes.
- Reset password: 10 requests per 15 minutes.
- Freebuff auth (`/auth/freebuff/*`): 30 requests per minute.

The caller key is `cf-connecting-ip`, then `x-forwarded-for`, then
`x-real-ip`. Over-limit requests answer `429` with a `Retry-After` header
and `{ error: 'too_many_requests' }`.

## CORS

Cross-origin access uses an exact origin allowlist (`src/worker/cors.ts`):

- `APP_ORIGIN` is always allowed.
- `CORS_ALLOWED_ORIGINS` adds extra origins as a comma-separated list.
- When `APP_ORIGIN` is unset, the request's own origin is the only default.
- No wildcard `*` is ever sent. `Origin: null` is refused.

Allowed origins get `Access-Control-Allow-Origin` with the exact origin,
`Access-Control-Allow-Credentials: true`, and `Vary: Origin`. Preflight
`OPTIONS` requests answer `204` with fixed allowed methods and headers. A
preflight from an unknown origin answers `403` with `cors_origin_denied`.

Same-origin checks for browser writes in auth, admin, junior, photo-month and
trip routes use the same allowlist. They still accept `Sec-Fetch-Site:
same-origin` when an `Origin` header is absent.

## Audit logging

Audit rows live in the append-only `audit_log` table (`src/worker/audit.ts`).
They record the actor, action, target, outcome, client IP, user agent, method,
path, status and request ID. The master admin reads recent entries from
`GET /api/admin/audit`.

What is recorded:

- Business actions call `recordAudit()` directly, for example trip changes,
  admin actions, moderation, backup and restore.
- `auditApiRequests()` logs every mutating `/api/*` request and every refused or
  failed API request (`401`, `403`, `429` and `5xx`). Telemetry endpoints
  (`/api/client-errors`, `/api/signin-analytics`) are excluded.
- Local authentication logs sign-in success and failure, registration,
  sign-out, password reset requests and completion, and rate-limit refusals.
- Freebuff authentication logs `/auth/freebuff/*` sign-in, callback, sign-out
  and rate-limit events. The session lookup endpoint is not logged.

Redaction rules:

- Request bodies, cookies, query strings, passwords, tokens, session values,
  API keys, OTPs and similar secrets are never written to the audit row.
- Sensitive field names are replaced with `[REDACTED]`. This includes password,
  token, secret, authorization, cookie, session, API key, email, phone, address,
  medical, allergy, medication, insurance, emergency contact, guardian and
  membership number fields.
- Free text is masked for bearer tokens, JWTs, token query parameters,
  `password=...` pairs, email addresses and long hex secrets.
- Rows are redacted again when read, so old entries written before these rules
also return safe output.
- Error monitoring messages, stacks, URLs and extra fields use the same
  redaction.

## Data directory safety

On Hostinger the server checks `DATA_DIR`, `DB_PATH` and `FILES_DIR` before it
creates any folder or opens the database (`src/server/data-dir.ts`). It refuses
to start when a path is inside `public_html` or the static build folder,
because Hostinger replaces those folders on each deploy.

## Admin access

Admin access is determined by `isAdminUser()` in `src/worker/admin.ts`, which
checks both the environment allowlist (`ADMIN_EMAILS`) and the stored admin list in
D1. Master admin is determined by `MASTER_ADMIN_EMAIL`.

## Error handling

Production error responses never include stack traces, file paths, or internal
details. The `app.onError()` handler in `src/worker/index.ts` returns a generic
"Something went wrong." message. Full error details are logged internally via
`logServerError()` and `reportError()`.

## Avatars

Avatar images are served from R2 storage via `GET /api/avatars/:sub`. They are
viewable by any authenticated user (community feature). If avatar data becomes
sensitive in the future, add an ownership check:

```typescript
if (sub !== c.get('user').sub) return c.json({ error: 'Forbidden' }, 403)
```

## Webhooks

The WhatsApp STOP webhook (`POST /api/me/stop`) accepts `{ to, event }` payloads.
Webhook signature verification is not currently implemented; if needed, verify
using the `SENT_WEBHOOK_SECRET` environment variable.