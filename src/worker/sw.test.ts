import { describe, expect, it } from 'vitest'

import type { Env } from './env'
import { app } from './index'
import { serviceWorkerVersion } from './sw-script'

/**
 * The service worker script must always name the current build in its cache
 * name, so a deploy retires the old cache, and must never be cached long
 * enough to keep serving an old worker. It is fetched without a session.
 */
describe('GET /sw.js', () => {
  it('answers signed out with the current cache version and no long cache', async () => {
    const response = await app.request('/sw.js', {}, {} as Env)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/javascript')
    expect(response.headers.get('cache-control')).toBe('no-cache, must-revalidate')

    const body = await response.text()
    expect(body).not.toContain('__CACHE_VERSION__')
    expect(body).not.toContain('__BUILD_SHA__')
    expect(body).toContain(`const CACHE_VERSION = '${serviceWorkerVersion()}';`)
    expect(body).toContain("if (url.pathname.startsWith('/api/')) return;")
  })
})
