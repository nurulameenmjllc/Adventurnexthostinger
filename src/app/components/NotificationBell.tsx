import { Bell, X } from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import {
  api,
  useAdminNotifications,
  useAdminUnreadCount,
  type AdminNotification,
} from '../lib/api'
import { useQueryClient } from '@tanstack/react-query'
import { cx } from '../lib/cx'

export function NotificationBell() {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  // The list loads only when the panel is open. The count check runs always.
  const { data: notifications } = useAdminNotifications(open)
  const { data: unreadData } = useAdminUnreadCount(true)
  const panelRef = useRef<HTMLDivElement>(null)

  const unreadCount = unreadData?.count ?? 0
  const items = notifications?.items ?? []

  // Close panel when clicking outside.
  useEffect(() => {
    if (!open) return
    function handleClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  // Mark all as read when the panel opens.
  useEffect(() => {
    if (!open || unreadCount === 0) return
    ;(async () => {
      try {
        await api('/notifications/read-all', { method: 'PATCH' })
        queryClient.invalidateQueries({ queryKey: ['admin', 'notifications'] })
        queryClient.invalidateQueries({ queryKey: ['admin', 'notifications', 'unread-count'] })
      } catch {
        // Best effort; badge will retry on next count check.
      }
    })()
  }, [open, unreadCount, queryClient])

  const handleMarkRead = async (id: string) => {
    try {
      await api(`/notifications/${id}/read`, { method: 'PATCH' })
      queryClient.invalidateQueries({ queryKey: ['admin', 'notifications'] })
      queryClient.invalidateQueries({ queryKey: ['admin', 'notifications', 'unread-count'] })
    } catch {
      // Best effort.
    }
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label="Notifications"
        onClick={() => setOpen((v) => !v)}
        className="relative grid size-9 place-items-center rounded-control text-muted transition-colors hover:bg-raised/50 hover:text-fg"
      >
        <Bell className="size-4.5" />
        {unreadCount > 0 && (
          <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-pine px-1 text-[10px] font-bold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed right-0 top-4 left-1/2 -translate-x-1/2 max-h-[calc(100vh-4rem)] overflow-y-auto rounded-card border border-line bg-bg shadow-dialog z-50 w-80">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-[13px] font-semibold">Notifications</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="grid size-6 place-items-center rounded-control text-muted hover:text-fg"
              aria-label="Close"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {items.length === 0 ? (
            <div className="px-3 py-6 text-center text-[13px] text-muted">
              No notifications yet.
            </div>
          ) : (
            <ul className="divide-y divide-line/50">
              {items.map((n: AdminNotification) => (
                <li key={n.id} className="px-3 py-2.5">
                  <div className="flex items-start gap-2">
                    <span
                      className={cx(
                        'mt-1 size-2 shrink-0 rounded-full',
                        n.readAt ? 'bg-transparent' : 'bg-pine',
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium leading-snug">{n.title}</p>
                      {n.body && (
                        <p className="mt-0.5 text-[12px] text-muted leading-snug">{n.body}</p>
                      )}
                      <p className="mt-1 text-[11px] text-faint">
                        {new Date(n.createdAt).toLocaleString()}
                      </p>
                      {n.link && (
                        <a
                          href={n.link}
                          className="mt-1 inline-block text-[12px] font-medium text-pine hover:underline"
                          onClick={() => handleMarkRead(n.id)}
                        >
                          View →
                        </a>
                      )}
                    </div>
                    {!n.readAt && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(n.id)}
                        className="shrink-0 text-[11px] text-muted hover:text-fg"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}