import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import type { AppContext } from './env'
import { VISITOR_COOKIE, visitorId } from './visitor'

// The Worker signs in a development user on loopback, so the anonymous branch of
// the ticket route cannot be reached over HTTP there. This mounts the identity
// alone, which is the part that must never hand two visitors the same id.
const app = new Hono<AppContext>()
app.get('/ticket', (c) => c.json({ id: visitorId(c) }))

async function ticket(cookie?: string) {
  const res = await app.request('http://worker.local/ticket', cookie ? { headers: { cookie } } : undefined)
  const body = (await res.json()) as { id: string }
  return { id: body.id, setCookie: res.headers.get('set-cookie') }
}

describe('anonymous visitor identity', () => {
  it('gives two visitors different ids', async () => {
    const [first, second] = await Promise.all([ticket(), ticket()])
    expect(first.id).toMatch(/^anon_[0-9a-f-]{36}$/)
    expect(second.id).toMatch(/^anon_[0-9a-f-]{36}$/)
    expect(first.id).not.toBe(second.id)
  })

  it('keeps one visitor on one id while they carry the cookie back', async () => {
    const first = await ticket()
    const again = await ticket(`${VISITOR_COOKIE}=${first.id}`)
    expect(again.id).toBe(first.id)
    // Nothing to rewrite, so a reconnect does not churn the cookie.
    expect(again.setCookie).toBeNull()
  })

  it('issues a new id when the cookie holds a shared placeholder', async () => {
    const replaced = await ticket(`${VISITOR_COOKIE}=anonymous`)
    expect(replaced.id).not.toBe('anonymous')
    expect(replaced.id).toMatch(/^anon_[0-9a-f-]{36}$/)
    expect(replaced.setCookie).toContain(`${VISITOR_COOKIE}=${replaced.id}`)
  })

  it('sets an HttpOnly, SameSite=Lax cookie that outlives the ticket', async () => {
    const { setCookie } = await ticket()
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')
    expect(setCookie).toContain('Max-Age=2592000')
    expect(setCookie).toContain('Path=/')
  })
})
