import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'react-router'

import { DISCLAIMER_REVIEW_NOTE, DISCLAIMER_SECTIONS, DISCLAIMER_TITLE, DISCLAIMER_VERSION } from '../../shared/disclaimer'
import type { Hiker } from '../../shared/types'
import { api, useApiMutation, useMe } from '../lib/api'
import { Button, Dialog, useToast } from './ui'

/** The clauses themselves, shared by the registration page, the prompt and the
 *  read-only view, so no copy of the wording can drift from the source. */
export function UndertakingSections({ compact }: { compact?: boolean }) {
  return (
    <div className={compact ? 'text-[12px] leading-relaxed text-muted' : 'text-[13.5px] leading-[1.75] text-muted'}>
      {DISCLAIMER_SECTIONS.map((s) => (
        <div key={s.heading} className={compact ? 'mb-3 last:mb-0' : 'mb-5 border-b border-line pb-4 last:mb-0 last:border-0 last:pb-0'}>
          <p className="font-semibold text-fg">{s.heading}</p>
          <p className="mt-1.5">{s.body}</p>
        </div>
      ))}
    </div>
  )
}

/**
 * Reviewing and accepting a version after registration: either a new wording
 * came into force, or the member registered before acceptances were recorded.
 * Accepting writes a row against the current version with the moment it
 * happened, which is what an admin sees on the member's record.
 */
export function UndertakingDialog({
  open,
  onClose,
  readOnly = false,
}: {
  open: boolean
  onClose: () => void
  /** A reader for a page that collects the tick itself, so accepting twice is not offered. */
  readOnly?: boolean
}) {
  const toast = useToast()
  const accept = useApiMutation(
    () => api<{ hiker: Hiker }>('/me', { method: 'PATCH', json: { acceptUndertaking: true } }),
    ['me', 'hikers', 'hiker'],
    {
      onSuccess: () => {
        toast(`Undertaking version ${DISCLAIMER_VERSION} accepted`)
        onClose()
      },
    },
  )
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={DISCLAIMER_TITLE}
      description={`Version ${DISCLAIMER_VERSION}`}
      width={760}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {!readOnly && (
            <Button variant="primary" loading={accept.isPending} onClick={() => accept.mutate()}>
              I accept version {DISCLAIMER_VERSION}
            </Button>
          )}
        </>
      }
    >
      <p className="rounded-tile border-l-2 border-warning bg-warning-soft px-3 py-2 text-[12px] leading-relaxed text-fg">
        {DISCLAIMER_REVIEW_NOTE}
      </p>
      <div className="scrollbar-thin mt-3 max-h-[52vh] overflow-y-auto rounded-tile border border-line bg-surface p-4">
        <UndertakingSections />
      </div>
      {accept.error && <p className="mt-2 text-[12.5px] text-danger">{accept.error.message}</p>}
    </Dialog>
  )
}

/**
 * A banner for members who are registered but accepted an older version. The
 * wording itself changes rarely, so this is one prompt rather than a permanent
 * nag: accepting it once clears the banner for good.
 */
export function UndertakingPrompt() {
  const { data: me } = useMe()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const accepted = me?.hiker.undertakingVersion ?? null
  const stale = Boolean(me?.hiker.registrationComplete) && accepted !== DISCLAIMER_VERSION
  // The registration page collects acceptance itself and Settings carries the
  // same action inline; repeating the banner there would just be noise.
  if (!stale || location.pathname === '/register' || location.pathname === '/settings') return null
  return (
    <>
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-warning/25 bg-warning-soft px-4 py-2 sm:px-6">
        <ShieldAlert className="size-4 shrink-0 text-warning" />
        <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-fg">
          <span className="font-semibold">The participant undertaking has been updated.</span>{' '}
          <span className="text-muted">
            {accepted
              ? `You accepted version ${accepted}; version ${DISCLAIMER_VERSION} is now in force.`
              : 'Accept it to record your informed consent for the hikes you join.'}
          </span>
        </p>
        <Button size="sm" onClick={() => setOpen(true)}>
          Review and accept
        </Button>
      </div>
      <UndertakingDialog open={open} onClose={() => setOpen(false)} />
    </>
  )
}
