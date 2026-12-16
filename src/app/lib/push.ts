/**
 * Client-side push notification helpers.
 * 
 * Wraps the browser's Push API to manage subscriptions and
 * send them to the server for storage.
 */

export interface PushSubscriptionData {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
}

/** Check if push notifications are supported in the browser. */
export function isPushSupported(): boolean {
  return 'PushManager' in window && 'serviceWorker' in navigator
}

/** Request push notification permission. */
export async function requestPushPermission(): Promise<NotificationPermission> {
  if (!isPushSupported()) return 'denied'
  return await Notification.requestPermission()
}

/** Subscribe the user to push notifications for a trip.
 *  Returns the subscription data to send to the server.
 */
export async function subscribeToPush(vapidPublicKey: string): Promise<PushSubscriptionData | null> {
  if (!isPushSupported()) return null
  if (Notification.permission !== 'granted') return null

  try {
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
    })

    const json = subscription.toJSON()
    if (!json.endpoint || !json.keys) return null

    return {
      endpoint: json.endpoint,
      keys: {
        p256dh: json.keys.p256dh ?? '',
        auth: json.keys.auth ?? '',
      },
    }
  } catch (error) {
    console.error('[push] subscription failed:', error)
    return null
  }
}

/** Unsubscribe from push notifications. */
export async function unsubscribeFromPush(): Promise<boolean> {
  if (!isPushSupported()) return false

  try {
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription) return true
    await subscription.unsubscribe()
    return true
  } catch (error) {
    console.error('[push] unsubscribe failed:', error)
    return false
  }
}

/** Convert a base64 URL-safe string to Uint8Array for the applicationServerKey. */
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const output = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i)
  }
  return output
}

/** Send a subscription to the server. */
export async function sendSubscriptionToServer(
  subscription: PushSubscriptionData,
  tripId?: string
): Promise<{ ok: boolean; id?: string }> {
  try {
    const response = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        tripId,
      }),
    })
    if (!response.ok) return { ok: false }
    return await response.json()
  } catch (error) {
    console.error('[push] failed to send subscription to server:', error)
    return { ok: false }
  }
}

/** Remove a subscription from the server. */
export async function removeSubscriptionFromServer(endpoint: string): Promise<boolean> {
  try {
    const response = await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ endpoint }),
    })
    return response.ok
  } catch (error) {
    console.error('[push] failed to remove subscription from server:', error)
    return false
  }
}