import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { check, watchForNewBuild } from './version-check'

/**
 * An open tab keeps the chunk names it loaded. A deploy changes those names,
 * so the check must reload once — and only once per commit pair — when the
 * live commit moves. In the test environment the client stamp is the
 * placeholder (`__BUILD_SHA__`), so no reload is expected here; the reload
 * itself is exercised by the watcher tests once a real stamp is in place.
 */

function fakeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, String(value)),
    clear: () => map.clear(),
  }
}

describe('the build version check', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        setInterval: vi.fn(() => 1),
        clearInterval: vi.fn(),
        location: { reload: vi.fn() },
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'sessionStorage', { value: fakeStorage(), configurable: true })
    Object.defineProperty(globalThis, 'document', {
      value: { addEventListener: vi.fn(), removeEventListener: vi.fn(), visibilityState: 'visible' },
      configurable: true,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('does not reload while the client stamp is the placeholder', async () => {
    const reload = window.location.reload as ReturnType<typeof vi.fn>
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ commit: 'abcdef0123456789' }), {
        headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch

    await check(fetchImpl)

    expect(reload).not.toHaveBeenCalled()
  })

  it('installs no watcher while the stamp is the placeholder', () => {
    const cleanup = watchForNewBuild()
    expect(typeof cleanup).toBe('function')
    expect(window.setInterval).not.toHaveBeenCalled()
  })
})
