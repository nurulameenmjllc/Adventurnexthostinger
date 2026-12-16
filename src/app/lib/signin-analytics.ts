/**
 * Sign-in funnel analytics.
 *
 * Stages are recorded only where this origin can actually observe them: the
 * click that leaves for the provider, the first authenticated render after a
 * pending redirect, and first-party cookie availability. The provider's own
 * pages and the browser's storage-permission UI are outside the page, so they
 * are deliberately not faked here.
 */

export const PENDING_KEY = 'adventur-next:signin-pending'
export const ATTEMPT_ID_KEY = 'adventur-next:signin-attempt-id'

export function v4(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    return String(c === 'x' ? r : (r & 0x3) | 0x8)
  })
}

export type SigninTarget = 'register' | 'login'

export interface SigninPending {
  target: SigninTarget
  startedAt: number
  attemptId: string
}

/** Fire-and-forget POST; analytics must never delay or break the sign-in UI. */
export async function trackSigninEvent(event: string, extra?: Record<string, unknown>): Promise<void> {
  try {
    await fetch('/api/signin-analytics', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event,
        timestamp: new Date().toISOString(),
        url: window.location.pathname + window.location.search,
        extra,
      }),
      // A click navigates away immediately; keepalive lets the POST finish
      // instead of being cancelled with the page.
      keepalive: true,
    })
  } catch {
    /* analytics must not break the UI */
  }
}

/** For pagehide, where an ordinary fetch is often cancelled. */
export function beaconSigninEvent(event: string, extra?: Record<string, unknown>): void {
  try {
    const payload = JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
      url: window.location.pathname + window.location.search,
      extra,
    })
    navigator.sendBeacon('/api/signin-analytics', new Blob([payload], { type: 'application/json' }))
  } catch {
    /* analytics must not break the UI */
  }
}

/**
 * Record the click that leaves for the provider: the pending marker lets the
 * return be paired with it, and the two events keep the named funnel stages.
 */
export function beginSignin(target: SigninTarget): void {
  markSigninStarted(target)
  if (target === 'login') void trackSigninEvent('member_login_click')
  void trackSigninEvent('oauth_redirect_start', { target })
}

/** Remember that this tab left for the provider, so a return can be paired. */
export function markSigninStarted(target: SigninTarget): void {
  try {
    const attemptId = v4()
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ target, startedAt: Date.now(), attemptId } satisfies SigninPending))
    window.sessionStorage.setItem(ATTEMPT_ID_KEY, attemptId)
  } catch {
    // Storage disabled: the start is still recorded, but the return cannot be
    // paired with it, so completion is measured as starts minus completions.
  }
}

/** Read the pending redirect without consuming it. */
export function peekSigninPending(): SigninPending | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SigninPending>
    if (typeof parsed?.startedAt !== 'number' || (parsed.target !== 'register' && parsed.target !== 'login')) return null
    return { target: parsed.target, startedAt: parsed.startedAt, attemptId: parsed.attemptId ?? '' }
  } catch {
    return null
  }
}

/** Consume the pending redirect so a reload cannot emit completion twice. */
export function takeSigninPending(): SigninPending | null {
  const pending = peekSigninPending()
  try {
    window.sessionStorage.removeItem(PENDING_KEY)
    window.sessionStorage.removeItem(ATTEMPT_ID_KEY)
  } catch {
    /* nothing else to do */
  }
  return pending
}

/** The per-attempt ID, if one was stored (e.g. after a sign-in click). */
export function getAttemptId(): string | null {
  try {
    const raw = window.sessionStorage.getItem(ATTEMPT_ID_KEY)
    if (!raw) return null
    return raw
  } catch {
    return null
  }
}

/** Whether this browser will keep a first-party cookie. This is the closest
 * client-side proxy for the storage result: there is no API that reports
 * whether the browser showed (or how the visitor answered) a storage prompt,
 * so prompt-shown is not emitted at all.
 */
export function cookieStorageAvailable(): boolean {
  try {
    const probe = `an_probe_${Math.random().toString(36).slice(2)}`
    document.cookie = `${probe}=1; path=/; max-age=60; SameSite=Lax`
    const ok = document.cookie.includes(`${probe}=1`)
    document.cookie = `${probe}=; path=/; max-age=0; SameSite=Lax`
    return ok
  } catch {
    return false
  }
}
