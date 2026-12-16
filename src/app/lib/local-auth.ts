import { useQuery } from '@tanstack/react-query'

import { ApiError } from './api'

/**
 * Hostinger copy only: local email + password sign-in (LOCAL_AUTH=on).
 * On the live Freebuff site `/api/auth/status` answers `freebuff` (or
 * `development` on loopback), these helpers are never used, and the normal
 * Freebuff links render exactly as before.
 */
export type AuthMode = 'freebuff' | 'development' | 'local' | 'off'

export const useAuthMode = () =>
  useQuery({
    queryKey: ['auth-status'],
    queryFn: async (): Promise<AuthMode> => {
      const response = await fetch('/api/auth/status', { credentials: 'same-origin' })
      if (!response.ok) return 'off'
      const body = (await response.json()) as { mode?: string }
      return body.mode === 'local' || body.mode === 'freebuff' || body.mode === 'development' ? body.mode : 'off'
    },
    staleTime: 60_000,
    retry: false,
  })

async function postJson<T>(path: string, json: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(json),
  })
  if (!response.ok) {
    let message = response.statusText
    try {
      const body = (await response.json()) as { error?: string; message?: string }
      message = body.message ?? body.error ?? message
    } catch {
      /* no body */
    }
    throw new ApiError(response.status, message)
  }
  return (await response.json()) as T
}

export const localSignIn = (email: string, password: string, returnTo: string) =>
  postJson<{ ok: true; returnTo: string }>('/auth/local/signin', { email, password, returnTo })

export const localRegister = (name: string, email: string, password: string, returnTo: string) =>
  postJson<{ ok: true; returnTo: string }>('/auth/local/register', { name, email, password, returnTo })

export const localForgotPassword = (email: string) =>
  postJson<{ ok: true; message: string }>('/auth/local/forgot-password', { email })

export const localResetPassword = (token: string, password: string, returnTo: string) =>
  postJson<{ ok: true; returnTo: string }>('/auth/local/reset-password', { token, password, returnTo })
