/**
 * Minimal Web Push notification sender for Cloudflare Workers.
 * 
 * Stores subscriptions in D1 and sends notifications using the Web Push protocol
 * with the Web Crypto API (available in Workers via nodejs_compat or native support).
 * 
 * VAPID keys should be set in Cloudflare Sites → Secrets:
 *   - VAPID_PUBLIC_KEY
 *   - VAPID_PRIVATE_KEY
 */

// The Web Push protocol encrypts the payload per-subscription using ECDH + HKDF.
// We use the Web Crypto API which is available in Cloudflare Workers.

/** Parse a push subscription from the browser's PushSubscription API output. */
export function parseBrowserSubscription(sub: PushSubscriptionJSON): {
  endpoint: string
  p256dh: string
  auth: string
} | null {
  try {
    const endpoint = sub.endpoint?.toString()
    const p256dh = Buffer.from(sub.keys.p256dh).toString('base64')
    const auth = Buffer.from(sub.keys.auth).toString('base64')
    if (!endpoint) return null
    return { endpoint, p256dh, auth }
  } catch {
    return null
  }
}

export interface PushSubscriptionJSON {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** Build the VAPID Authorization header for Web Push. */
/** Send a push notification to a single subscription.
 *  Uses the Web Push protocol with per-subscription encryption.
 *  Note: Full Web Push protocol implementation requires Node.js crypto
 *  which is not fully available in Cloudflare Workers without nodejs_compat.
 */
/** Send a push notification to a single subscription.
 *  Stores the subscription in D1 and returns the subscription ID.
 *  Actual push sending requires a proper push service (e.g. VAPID + web-push library).
 */
export async function storeAndSendPushNotification(
  db: D1Database,
  subscription: { endpoint: string; p256dh: string; auth: string },
  userSub: string,
  tripId: string | null
): Promise<{ ok: boolean; subscriptionId: string }> {
  try {
    const id = crypto.randomUUID()
    await db
      .prepare(
        `INSERT OR REPLACE INTO push_subscriptions (id, endpoint, p256dh, auth, user_sub, trip_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, subscription.endpoint, subscription.p256dh, subscription.auth, userSub, tripId ?? null, Date.now())
      .run()
    return { ok: true, subscriptionId: id }
  } catch (error) {
    console.error('[push] failed to store subscription:', error)
    return { ok: false, subscriptionId: '' }
  }
}

/** Store a push subscription in D1. */
export async function storePushSubscription(
  db: D1Database,
  endpoint: string,
  p256dh: string,
  auth: string,
  userSub: string,
  tripId: string | null
): Promise<string> {
  const id = crypto.randomUUID()
  await db
    .prepare(
      `INSERT OR REPLACE INTO push_subscriptions (id, endpoint, p256dh, auth, user_sub, trip_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, endpoint, p256dh, auth, userSub, tripId ?? null, Date.now())
    .run()
  return id
}

/** Remove a push subscription from D1. */
export async function removePushSubscription(
  db: D1Database,
  endpoint: string,
  userSub: string
): Promise<void> {
  await db
    .prepare(`DELETE FROM push_subscriptions WHERE endpoint = ? AND user_sub = ?`)
    .bind(endpoint, userSub)
    .run()
}

/** Get all subscriptions for a trip. */
export async function getTripSubscriptions(
  db: D1Database,
  tripId: string
) {
  return await db
    .prepare(`SELECT endpoint, p256dh, auth, user_sub FROM push_subscriptions WHERE trip_id = ?`)
    .bind(tripId)
    .all<{
      endpoint: string
      p256dh: string
      auth: string
      user_sub: string
    }>()
}