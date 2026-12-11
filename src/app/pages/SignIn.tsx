import { useState, type FormEvent } from 'react'
import { ArrowRight, ClipboardList, Database, LogIn } from 'lucide-react'
import { useNavigate } from 'react-router'

import { BrandMark } from '../components/Brand'
import { MountainScene } from '../components/trail'
import { localForgotPassword, localRegister, localResetPassword, localSignIn, useAuthMode } from '../lib/local-auth'

// Shown when /api/me returns 401, or when the session check times out.
// On the live site authentication is handled by Sign in with Freebuff; on the
// Hostinger copy (LOCAL_AUTH=on) this page carries the local email + password
// form instead, and the Freebuff cards never render.
export function SignIn({ notice }: { notice?: string } = {}) {
  const navigate = useNavigate()
  const { data: mode } = useAuthMode()
  const local = mode === 'local'
  // Come back to the page that sent the visitor here, but not to this page: a
  // return to /signin would land a freshly signed-in member on the sign-in form
  // again. The schedule is the club's front page.
  const from = `${window.location.pathname}${window.location.search}`
  const rawReturn = new URLSearchParams(window.location.search).get('returnTo')
  const returnPath = rawReturn && rawReturn.startsWith('/') && !rawReturn.startsWith('//') ? rawReturn : from === '/signin' || from === '/signin/' ? '/schedule' : from
  const returnTo = encodeURIComponent(returnPath)
  const registerTo = encodeURIComponent('/register')

  const [tab, setTab] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [forgotEmail, setForgotEmail] = useState('')
  const [showForgot, setShowForgot] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setInfo('')
    setBusy(true)
    try {
      const isRegister = tab === 'register'
      const result = isRegister
        ? await localRegister(name.trim(), email.trim(), password, returnPath)
        : await localSignIn(email.trim(), password, returnPath)
      // A new registration lands on the hiking details form; a sign-in returns
      // to the page that sent the visitor here.
      navigate(isRegister ? '/register' : result.returnTo || '/schedule', { replace: true })
      window.location.reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not sign in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function sendReset(event: FormEvent) {
    event.preventDefault()
    setError('')
    setInfo('')
    setBusy(true)
    try {
      const result = await localForgotPassword(forgotEmail.trim())
      setInfo(result.message)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not send the reset email. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const localForm = (
    <div className="mt-8">
      <div className="flex gap-2" role="tablist" aria-label="Sign in or register">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'login'}
          onClick={() => setTab('login')}
          className={`rounded-control border px-3.5 py-2 text-[13px] font-medium ${tab === 'login' ? 'border-pine bg-pine text-white' : 'border-line bg-surface text-muted hover:bg-surface-2'}`}
        >
          Member log in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'register'}
          onClick={() => setTab('register')}
          className={`rounded-control border px-3.5 py-2 text-[13px] font-medium ${tab === 'register' ? 'border-pine bg-pine text-white' : 'border-line bg-surface text-muted hover:bg-surface-2'}`}
        >
          Register as a member
        </button>
      </div>

      <form onSubmit={submit} className="mt-4 grid gap-3">
        {tab === 'register' && (
          <label className="grid gap-1.5 text-[13px] font-medium">
            Full name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              required
              className="h-11 rounded-control border border-line-strong bg-surface px-3 text-[14px] font-normal"
              placeholder="Your name"
            />
          </label>
        )}
        <label className="grid gap-1.5 text-[13px] font-medium">
          Email
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            autoComplete="email"
            required
            className="h-11 rounded-control border border-line-strong bg-surface px-3 text-[14px] font-normal"
            placeholder="you@example.com"
          />
        </label>
        <label className="grid gap-1.5 text-[13px] font-medium">
          Password
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
            required
            minLength={10}
            className="h-11 rounded-control border border-line-strong bg-surface px-3 text-[14px] font-normal"
            placeholder={tab === 'register' ? 'At least 10 characters' : 'Your password'}
          />
        </label>
        {error && (
          <p className="rounded-control border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] leading-snug text-fg">{error}</p>
        )}
        {info && (
          <p className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[12.5px] leading-snug text-muted">{info}</p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-control bg-pine px-4 text-[14px] font-semibold text-white transition-colors hover:bg-pine-2 disabled:opacity-60"
        >
          {tab === 'register' ? 'Create account and continue' : 'Sign in'} <ArrowRight className="size-4" />
        </button>
      </form>

      <div className="mt-3 text-[12.5px]">
        <button type="button" onClick={() => setShowForgot((v) => !v)} className="font-medium text-accent hover:underline">
          Forgot password?
        </button>
        {showForgot && (
          <form onSubmit={sendReset} className="mt-2 flex gap-2">
            <input
              value={forgotEmail}
              onChange={(e) => setForgotEmail(e.target.value)}
              type="email"
              required
              placeholder="Email for the reset link"
              className="h-10 min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-3 text-[13px]"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-10 shrink-0 items-center rounded-control border border-line-strong bg-surface px-3 text-[13px] font-medium hover:bg-surface-2 disabled:opacity-60"
            >
              Email reset link
            </button>
          </form>
        )}
      </div>
      <p className="mt-4 text-[12.5px] text-faint">
        New members then complete a short hiking registration (emergency contact, fitness details and an optional photo) so hike
        leaders can keep everyone safe.
      </p>
    </div>
  )

  return (
    <div className="grid h-full lg:grid-cols-[1fr_1fr]">
      <div className="flex flex-col justify-between p-8 sm:p-12">
        <div className="flex items-center gap-2.5">
          <BrandMark size={34} />
          <span className="display text-[17px] font-semibold">Adventur Next</span>
        </div>

        <div className="animate-rise max-w-md">
          <h1 className="display text-balance text-[36px] leading-[1.05] tracking-[-0.025em]">
            Join the hike. Log in or register as a member.
          </h1>
          <p className="mt-3 text-[14.5px] leading-relaxed text-muted">
            {local
              ? 'Sign in with your email and password. New members then complete a short hiking registration (emergency contact, fitness details and an optional photo) so hike leaders can keep everyone safe.'
              : 'Sign in with your Freebuff account. New members then complete a short hiking registration (emergency contact, fitness details and an optional photo) so hike leaders can keep everyone safe.'}
          </p>

          {notice && (
            <p className="mt-5 rounded-control border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] leading-snug text-fg">
              {notice}
            </p>
          )}

          {local ? (
            localForm
          ) : (
            <>
              <div className="mt-8 grid gap-3 sm:grid-cols-2">
                <a
                  href={`/auth/freebuff/signin?returnTo=${registerTo}`}
                  className="flex flex-col rounded-card border border-line-strong bg-pine p-4 text-white transition-colors hover:bg-pine-2"
                >
                  <span className="grid size-8 place-items-center rounded-control bg-white/15">
                    <ClipboardList className="size-4" />
                  </span>
                  <span className="mt-3 text-[14px] font-semibold">Register as a member</span>
                  <span className="mt-1 text-[12.5px] leading-relaxed text-white/80">
                    New here? Create your member profile with required hiking details and a photo.
                  </span>
                  <span className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium">
                    Start registration <ArrowRight className="size-3.5" />
                  </span>
                </a>

                <a
                  href={`/auth/freebuff/signin?returnTo=${returnTo}`}
                  className="flex flex-col rounded-card border border-line bg-surface p-4 transition-colors hover:bg-surface-2"
                >
                  <span className="grid size-8 place-items-center rounded-control bg-accent-soft text-accent">
                    <LogIn className="size-4" />
                  </span>
                  <span className="mt-3 text-[14px] font-semibold">Member log in</span>
                  <span className="mt-1 text-[12.5px] leading-relaxed text-muted">
                    Already registered? Sign in to your profile, hikes and the community logbook.
                  </span>
                  <span className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-accent">
                    Sign in <ArrowRight className="size-3.5" />
                  </span>
                </a>
              </div>

              <p className="mt-4 text-[12.5px] text-faint">
                Uses your Freebuff account for secure sign-in — no separate password for this site.
              </p>
            </>
          )}

          <a
            href="/discover"
            className="mt-4 flex items-center justify-between gap-3 rounded-card border border-line bg-surface-2 px-4 py-3 transition-colors hover:border-line-strong"
          >
            <span>
              <span className="block text-[13px] font-semibold">Just looking?</span>
              <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">
                See the upcoming hikes and the trail library without signing in.
              </span>
            </span>
            <ArrowRight className="size-4 shrink-0 text-faint" />
          </a>
        </div>

        <p className="text-[12.5px] text-faint">© {new Date().getFullYear()} Adventur Next</p>
      </div>

      <div className="relative hidden overflow-hidden bg-bg lg:block">
        <MountainScene hue={146} seed="adventur-next-signin" className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-0 bg-gradient-to-t from-pine/55 via-transparent to-transparent" />
        <div className="animate-rise absolute inset-x-10 bottom-10 rounded-card bg-surface/95 p-5 shadow-dialog backdrop-blur [animation-delay:150ms]">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-semibold">Member registration includes</p>
            <span className="text-[11.5px] text-faint">For every hike</span>
          </div>
          <ul className="mt-3 space-y-2 text-[12.5px] text-muted">
            {[
              'Your contact details and hiking experience',
              'Emergency contact name and phone number',
              'Medical / allergy notes for hike leaders (or “None”)',
              'An optional profile photo',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

/** The page the reset email links to (Hostinger copy). One hour, one use. */
export function ResetPassword() {
  const navigate = useNavigate()
  const token = new URLSearchParams(window.location.search).get('token') ?? ''
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const result = await localResetPassword(token, password, '/schedule')
      navigate(result.returnTo || '/schedule', { replace: true })
      window.location.reload()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not reset the password. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid h-full place-items-center p-6">
      <form onSubmit={submit} className="grid w-full max-w-md gap-3">
        <div className="flex items-center gap-2.5">
          <BrandMark size={34} />
          <span className="display text-[17px] font-semibold">Adventur Next</span>
        </div>
        <h1 className="display mt-2 text-[24px] font-semibold tracking-tight">Choose a new password</h1>
        <p className="text-[14px] leading-relaxed text-muted">
          This link works once and expires after 1 hour. Use at least 10 characters.
        </p>
        {!token && (
          <p className="rounded-control border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] leading-snug text-fg">
            This link is missing its token. Open the link from the reset email, or ask for a new one on the sign-in page.
          </p>
        )}
        <label className="grid gap-1.5 text-[13px] font-medium">
            New password
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            disabled={!token}
            className="h-11 rounded-control border border-line-strong bg-surface px-3 text-[14px] font-normal"
            placeholder="At least 10 characters"
          />
        </label>
        {error && (
          <p className="rounded-control border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] leading-snug text-fg">{error}</p>
        )}
        <button
          type="submit"
          disabled={busy || !token}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-control bg-pine px-4 text-[14px] font-semibold text-white hover:bg-pine-2 disabled:opacity-60"
        >
          Set new password <ArrowRight className="size-4" />
        </button>
        <a href="/signin" className="text-[13px] font-medium text-accent hover:underline">
          Back to sign in
        </a>
      </form>
    </div>
  )
}

export function SetupNeeded({ message }: { message: string }) {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="max-w-md text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-card bg-surface-2 text-muted">
          <Database className="size-5" />
        </div>
        <h1 className="display mt-4 text-[22px] font-semibold tracking-tight">Almost there</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">{message}</p>
        <p className="mt-4 text-[13px] text-faint">
          In Freebuff, ask the agent to add D1 storage named DB and R2 storage named FILES, then deploy again.
        </p>
      </div>
    </div>
  )
}
