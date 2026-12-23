import type { FreebuffUser } from '@freebuff/auth'
import type { RealtimeHub } from '../shared/realtime'

export interface Env {
  ASSETS: Fetcher
  // Attached by Freebuff Sites when the environment has realtime enabled. It is
  // optional so a deployment without it still serves the rest of the app.
  REALTIME?: DurableObjectNamespace
  // Plain Node hosts (Hostinger, VPS, Docker): in-process live updates. Set by
  // src/server/index.ts. Polling through this hub replaces WebSockets there.
  REALTIME_HUB?: RealtimeHub
  // Attached by Freebuff Sites once provisioned (sites_add_storage). Optional so
  // the app can explain what is missing instead of crashing.
  DB?: D1Database
  FILES?: R2Bucket
  // Injected on deploy once Sign in with Freebuff is enabled (sites_enable_auth).
  FREEBUFF_CLIENT_ID?: string
  FREEBUFF_ISSUER?: string
  APP_ORIGIN?: string
  // Optional: comma-separated browser origins allowed to call the API cross-origin.
  // APP_ORIGIN (or the request's own origin when unset) is always allowed.
  // Use exact origins only; a wildcard is never sent.
  CORS_ALLOWED_ORIGINS?: string
  // Optional: 'off' refuses the local development user. The Node server sets it
  // when NODE_ENV is production, so a container never signs a visitor in as one.
  DEV_SIGN_IN?: 'on' | 'off'
  // Hostinger copy only: 'on' switches sign-in to local email + password
  // accounts stored in this site's own database (src/worker/local-auth.ts).
  // Unset or anything else keeps the live site's Freebuff sign-in untouched.
  LOCAL_AUTH?: string
  // Optional: enables live Google reviews on the Reviews tab (set via Sites → Secrets).
  GOOGLE_PLACES_API_KEY?: string
  GOOGLE_PLACE_ID?: string
  // Optional: Google Search Console HTML-tag verification token. When set,
  // every server-rendered page carries the google-site-verification meta tag.
  GOOGLE_SITE_VERIFICATION?: string
  // Optional: Google Analytics 4 measurement ID (G-XXXXXXXXXX). The admin
  // Analytics settings in site content win; this is the deployment fallback.
  GA_MEASUREMENT_ID?: string
  // Optional: comma-separated admin emails. No default is used when unset;
  // admin access is denied until the host sets this variable with owner approval.
  ADMIN_EMAILS?: string
  // Optional: comma-separated master admin emails — they can edit/delete hikers
  // and promote admins. No default is used when unset. List two mailboxes so one lost account is not a lockout.
  MASTER_ADMIN_EMAIL?: string
  // Optional: WhatsApp change alerts through Sent (https://sent.dm). Set all
  // three to switch alerts on; any missing value means no alert is sent.
  // SENT_API_KEY and SENT_TEMPLATE_ID come from the Sent dashboard, and the
  // template's body must contain a {{message}} variable. The number is the
  // admin's phone in E.164 form, e.g. +9715XXXXXXXX.
  SENT_API_KEY?: string
  SENT_TEMPLATE_ID?: string
  // Optional: a separate Sent template approved for utility messages to
  // members. It carries safety reminders and event notices (waitlist places,
  // cancellations, hike changes and heat warnings). WhatsApp does not allow
  // reusing one template for every purpose, and member messages require the
  // member's opt-in. Unset means those member notices are email-only.
  SENT_REMINDER_TEMPLATE_ID?: string
  // Optional: webhook signing secret from the Sent dashboard (whsec_...). Used to
  // verify that incoming webhook requests (e.g. STOP/optout) genuinely come
  // from Sent, not from an attacker.
  SENT_WEBHOOK_SECRET?: string
  ADMIN_WHATSAPP_NUMBER?: string
  // Optional: public key for Web Push subscriptions (Sites → Secrets). Unset
  // means the browser cannot subscribe; the route answers 503.
  VAPID_PUBLIC_KEY?: string
  // Optional: Resend API key used to email hikers (password change requests).
  RESEND_API_KEY?: string
  // Optional: verified sender for those emails, e.g. "Adventur Next <hello@example.com>".
  EMAIL_FROM?: string
  // Optional: Sentry DSN for error monitoring. Unset means reporting is off;
  // a malformed value is ignored rather than breaking the app.
  SENTRY_DSN?: string
  // The social hub reads the club's own Instagram account through the official
  // Graph API, and its YouTube channel through the public channel feed. These
  // are server-side values (Sites → Secrets): a token in the browser would let
  // anyone post as the club. Without them the hub shows the account links and
  // says what an admin still has to connect.
  INSTAGRAM_USER_ID?: string
  INSTAGRAM_ACCESS_TOKEN?: string
  INSTAGRAM_API_VERSION?: string
  YOUTUBE_CHANNEL_ID?: string
}

export type Variables = {
  user: FreebuffUser
  db: D1Database
}

export type AppContext = { Bindings: Env; Variables: Variables }
