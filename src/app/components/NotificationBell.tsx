import { Bell, X } from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'

import {
  markAdminNotificationRead,
  useAdminRequestCentre,
  useAdminRequestSummary,
} from '../lib/api'
import { cx } from '../lib/cx'
import { formatDateTimeDMY } from '../lib/format'

export function NotificationBell() {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  // The summary count runs always; the full centre list loads when opened.
  const { data: summary } = useAdminRequestSummary(true)
  const { data: centre } = useAdminRequestCentre(open)
  const panelRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const pendingCount = summary?.pendingCount ?? 0
  const pendingItems = (centre?.items ?? []).filter((item) => item.status === 'pending')
  // Pending requests have their own pinned section, so the history below does
  // not repeat them. Resolved request notifications stay in history.
  const historyItems = (centre?.notifications ?? []).filter(
    (item) => !(item.requestType && item.requestStatus === 'pending'),
  )

  // Close panel when clicking outside.
  useEffect(() => {
    if (!open) return
    function handleClick(e: MouseEvent) {
      const target = e.target as Node
      if (!panelRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  const handleNotificationClick = async (id: string) => {
    setOpen(false)
    try {
      await markAdminNotificationRead(id)
      queryClient.invalidateQueries({ queryKey: ['admin', 'requests'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'requests', 'summary'] })
    } catch {
      // Navigation still works if the read stamp fails.
    }
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label={pendingCount > 0 ? `Requests and notifications, ${pendingCount} pending` : 'Requests and notifications'}
        title="Requests & Notifications"
        onClick={() => setOpen((v) => !v)}
        className="relative grid size-9 place-items-center rounded-control text-muted transition-colors hover:bg-raised/50 hover:text-fg"
      >
        <Bell className="size-4.5" />
        {pendingCount > 0 && (
          <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-pine px-1 text-[10px] font-bold text-white">
            {pendingCount > 99 ? '99+' : pendingCount}
          </span>
        )}
      </button>

      {open && createPortal(
        <div ref={menuRef} className="fixed right-0 top-4 left-1/2 -translate-x-1/2 max-h-[calc(100vh-4rem)] overflow-y-auto rounded-card border border-line bg-bg shadow-dialog z-50 w-[min(22rem,calc(100vw-1.5rem))]">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-[13px] font-semibold">Requests &amp; Notifications</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="grid size-6 place-items-center rounded-control text-muted hover:text-fg"
              aria-label="Close"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {pendingItems.length > 0 && (
            <div className="border-b border-line">
              <p className="px-3 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-warning">
                Pending requests ({pendingItems.length})
              </p>
              <ul className="mt-1 divide-y divide-line/50">
                {pendingItems.slice(0, 5).map((item) => (
                  <li key={item.key}>
                    <Link
                      to={`/admin?tab=requests&request=${encodeURIComponent(item.key)}`}
                      onClick={() => setOpen(false)}
                      className="block px-3 py-2.5 transition-colors hover:bg-raised/40"
                    >
                      <div className="flex items-start gap-2">
                        <span className="mt-1 size-2 shrink-0 rounded-full bg-warning" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[12.5px] font-medium leading-snug">{item.typeLabel}</p>
                          <p className="mt-0.5 truncate text-[12px] text-muted">
                            {item.member?.name ?? 'Unknown member'} · {item.record.title}
                          </p>
                          <p className="mt-1 text-[11px] text-faint">{formatDateTimeDMY(item.submittedAt)}</p>
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
              {pendingItems.length > 5 && (
                <Link
                  to="/admin?tab=requests&status=pending"
                  onClick={() => setOpen(false)}
                  className="block border-t border-line/50 px-3 py-2 text-[12px] font-medium text-pine hover:underline"
                >
                  View all {pendingItems.length} pending requests →
                </Link>
              )}
            </div>
          )}

          <div>
            <p className="px-3 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">
              Notification history
            </p>
            {historyItems.length === 0 ? (
              <div className="px-3 py-5 text-center text-[12.5px] text-muted">
                {pendingItems.length > 0 ? 'No other notifications yet.' : 'No notifications yet.'}
              </div>
            ) : (
              <ul className="mt-1 divide-y divide-line/50">
                {historyItems.slice(0, 10).map((n) => (
                  <li key={n.id}>
                    <Link
                      to={n.link || '/admin?tab=requests'}
                      onClick={() => void handleNotificationClick(n.id)}
                      className="block px-3 py-2.5 transition-colors hover:bg-raised/40"
                    >
                      <div className="flex items-start gap-2">
                        <span
                          className={cx(
                            'mt-1 size-2 shrink-0 rounded-full',
                            n.readAt ? 'bg-transparent' : 'bg-pine',
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[12.5px] font-medium leading-snug">{n.title}</p>
                          {n.body && (
                            <p className="mt-0.5 text-[12px] text-muted leading-snug">{n.body}</p>
                          )}
                          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-faint">
                            {n.requestStatus && (
                              <span
                                className={cx(
                                  'rounded-[5px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                                  n.requestStatus === 'approved'
                                    ? 'bg-accent-soft text-accent'
                                    : n.requestStatus === 'rejected'
                                      ? 'bg-surface-2 text-muted'
                                      : n.resolvedAt != null
                                        ? 'bg-surface-2 text-muted'
                                        : 'bg-warning-soft text-warning',
                                )}
                              >
                                {n.requestStatus}
                              </span>
                            )}
                            {formatDateTimeDMY(n.createdAt)}
                          </p>
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Link
              to="/admin?tab=requests"
              onClick={() => setOpen(false)}
              className="block border-t border-line px-3 py-2 text-[12px] font-medium text-pine hover:underline"
            >
              Open Requests &amp; Notifications →
            </Link>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
