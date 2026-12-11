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
`src/worker/index.ts`):
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`
- `X-XSS-Protection: 0` (disabled — modern recommendation)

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