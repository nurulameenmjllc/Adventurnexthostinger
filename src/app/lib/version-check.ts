import { BUILD_SHA } from '../../shared/build-info'

/**
 * A tab that stays open keeps the code it loaded first. After a deploy, the
 * client bundle may name chunk files that no longer exist, so the page breaks
 * until the next load. This check notices when the live commit differs from
 * the one this page was built from, and reloads once so the new shell loads.
 *
 * The stamp is `__BUILD_SHA__` in the browser: Vite does not stamp the client
 * bundle. `scripts/postbuild.mjs` replaces it in `dist/client` too. A live
 * check that still carries the placeholder (a local dev server, or an older
 * deploy) never triggers a reload.
 */

const RELOAD_KEY = 'adventur-next:build-reload'
const PLACEHOLDER = '__BUILD_SHA__'

type HealthBody = { commit?: unknown }

function liveCommit(): string | null {
  return BUILD_SHA && BUILD_SHA !== PLACEHOLDER ? BUILD_SHA : null
}

function reloadOnce(next: string, here: string): void {
  try {
    // A second reload to the same commit means the new shell did not take. Stop
    // instead of looping: the visitor gets the page as it is, with its new code.
    if (sessionStorage.getItem(RELOAD_KEY) === `${here}->${next}`) return
    sessionStorage.setItem(RELOAD_KEY, `${here}->${next}`)
  } catch {
    // Storage can be blocked. The reload still happens once below; without the
    // record a loop is possible, so fall through only when storage is unusable.
  }
  window.location.reload()
}

export async function check(fetchImpl: typeof fetch): Promise<void> {
  const here = liveCommit()
  if (!here) return
  let body: HealthBody
  try {
    const response = await fetchImpl('/api/health', { cache: 'no-store' })
    if (!response.ok) return
    body = (await response.json()) as HealthBody
  } catch {
    return
  }
  const next = typeof body.commit === 'string' ? body.commit : ''
  if (!next || next === PLACEHOLDER || next === here) return
  reloadOnce(next, here)
}

export function watchForNewBuild(fetchImpl: typeof fetch = fetch): () => void {
  if (!liveCommit()) return () => {}

  // One ask every 15 minutes, and only in a tab the person can see. An open
  // tab left for hours must not spend the daily request allowance. Coming
  // back to the tab (focus, or visible again) still checks at once.
  const run = () => {
    if (document.visibilityState === 'visible') void check(fetchImpl)
  }
  const onFocus = run
  const onVisible = run
  const timer = window.setInterval(run, 15 * 60_000)

  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

/**
 * Vite fires `vite:preloadError` when a dynamic import cannot load its chunk.
 * That is the signature of a deploy that replaced the hashed files under an
 * open tab. Reload once: the new shell names the new chunks. The same
 * sessionStorage guard stops a loop if the chunk is gone for another reason.
 */
export function installPreloadErrorReload(): void {
  window.addEventListener('vite:preloadError', () => {
    const here = liveCommit() ?? 'unknown'
    try {
      // A chunk that fails straight after one reload will fail again; show the
      // page as it is instead of looping. Keying on the build pairs the guard
      // with the commit that caused it, so the next deploy can reload again.
      const key = `${RELOAD_KEY}:preload`
      if (sessionStorage.getItem(key) === here) return
      sessionStorage.setItem(key, here)
    } catch {
      // Storage blocked: reload once anyway (see reloadOnce). Without the
      // record a missing chunk can loop, but that needs a broken deploy.
    }
    window.location.reload()
  })
}
