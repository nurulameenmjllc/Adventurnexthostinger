import { useEffect, useRef, useState } from 'react'

export type LiveNotice = 'reconnecting' | 'restored' | null

/**
 * Turns raw realtime statuses into two friendly messages a visitor can act on:
 * "Reconnecting…" while the connection is being retried, and "Connection
 * restored" for a few seconds after a connection comes back. A first connect
 * shows nothing, so a page that never lost its link stays quiet.
 */
export function useLiveNotice(status: string): LiveNotice {
  const [notice, setNotice] = useState<LiveNotice>(null)
  const wasDown = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (status === 'connected') {
      if (wasDown.current) {
        wasDown.current = false
        setNotice('restored')
        timer.current = setTimeout(() => setNotice(null), 4000)
      } else {
        setNotice(null)
      }
      return
    }
    if (status === 'disconnected' || (status === 'connecting' && wasDown.current)) {
      wasDown.current = true
      setNotice('reconnecting')
      return
    }
    if (status === 'closed' || status === 'unauthorized' || status === 'unavailable') {
      wasDown.current = false
      setNotice(null)
    }
  }, [status])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  return notice
}

/** Small polite status pill. Renders nothing when the connection is healthy. */
export function LiveStatus({ notice, className }: { notice: LiveNotice; className?: string }) {
  if (!notice) return null
  const restored = notice === 'restored'
  return (
    <p
      role="status"
      aria-live="polite"
      className={
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium ' +
        (restored ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning') +
        (className ? ` ${className}` : '')
      }
    >
      <span
        className={'size-1.5 rounded-full ' + (restored ? 'bg-success' : 'bg-warning')}
        aria-hidden
      />
      {restored ? 'Connection restored' : 'Reconnecting…'}
    </p>
  )
}
