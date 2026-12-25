import { Bell, X } from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'

import {
  markAllMemberNotificationsRead,
  markMemberNotificationRead,
  useMemberNotifications,
  useMemberUnreadCount,
} from '../lib/api'
import { cx } from '../lib/cx'
import { formatDateTimeDMY } from '../lib/format'

export function MemberNotificationBell() {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const { data: unread } = useMemberUnreadCount(true)
  const { data: list } = useMemberNotifications(open)
  const panelRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const count = unread?.count ?? 0
  const items = list?.items ?? []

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
      await markMemberNotificationRead(id)
      queryClient.invalidateQueries({ queryKey: ['member', 'notifications'] })
      queryClient.invalidateQueries({ queryKey: ['member', 'notifications', 'unread-count'] })
    } catch {
      // Navigation still works if the read stamp fails.
    }
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
        title="Notifications"
        onClick={() => setOpen((v) => !v)}
        className="relative grid size-9 place-items-center rounded-control text-muted transition-colors hover:bg-raised/50 hover:text-fg"
      >
        <Bell className="size-4.5" />
        {count > 0 && (
          <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-pine px-1 text-[10px] font-bold text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {open && createPortal(
        <div ref={menuRef} className="fixed right-0 top-4 left-1/2 -translate-x-1/2 max-h-[calc(100vh-4rem)] overflow-y-auto rounded-card border border-line bg-bg shadow-dialog z-50 w-[min(22rem,calc(100vw-1.5rem))]">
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
            <div className="px-3 py-5 text-center text-[12.5px] text-muted">
              No notifications yet.
            </div>
          ) : (
            <ul className="mt-1 divide-y divide-line/50">
              {items.slice(0, 20).map((n) => (
                <li key={n.id}>
                  <Link
                    to={n.link || '/schedule'}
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
                        <p className="mt-1 text-[11px] text-faint">{formatDateTimeDMY(n.createdAt)}</p>
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => {
                void markAllMemberNotificationsRead().then(() => {
                  queryClient.invalidateQueries({ queryKey: ['member', 'notifications'] })
                  queryClient.invalidateQueries({ queryKey: ['member', 'notifications', 'unread-count'] })
                })
              }}
              className="block w-full border-t border-line px-3 py-2 text-[12px] font-medium text-pine hover:underline"
            >
              Mark all as read
            </button>
          )}
        </div>,
        document.body,
      )}
    </div>
  )
}
