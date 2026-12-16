import type { Env } from './env'

export type EmailResult = { ok: true; to: string } | { ok: false; reason: 'not_configured' | 'failed'; message: string }

/**
 * Sends one transactional email through Resend's HTTP API, which needs nothing
 * but an API key (no Node runtime). Configure RESEND_API_KEY and, once the
 * sending domain is verified, EMAIL_FROM in Sites → Secrets.
 */
export async function sendEmail(
  env: Env,
  message: { to: string | string[]; subject: string; text: string },
): Promise<EmailResult> {
  const key = env.RESEND_API_KEY?.trim()
  if (!key) {
    return {
      ok: false,
      reason: 'not_configured',
      message: 'Email is not configured yet. Add RESEND_API_KEY (and EMAIL_FROM) in Sites → Secrets to send this email.',
    }
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM?.trim() || 'Adventur Next <onboarding@resend.dev>',
        to: Array.isArray(message.to) ? message.to : [message.to],
        subject: message.subject,
        text: message.text,
      }),
    })
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300)
      console.error('[email] send failed', response.status, detail)
      return { ok: false, reason: 'failed', message: `The email service rejected the message (${response.status}).` }
    }
    return { ok: true, to: Array.isArray(message.to) ? message.to.join(', ') : message.to }
  } catch (error) {
    console.error('[email] send error', error)
    return { ok: false, reason: 'failed', message: 'Could not reach the email service.' }
  }
}
