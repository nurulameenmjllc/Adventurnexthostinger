import { Bell, X } from 'lucide-react'
import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'

import { useMemberNotifications, useMemberUnreadCount, markMemberNotificationRead } from '../lib/api'
import { formatDateTimeDMY } from '../lib/format'

const POPUP_STORAGE_KEY = 'trailhead:notification-popup-dismissed'

export function NotificationPopup() {
  const queryClient = useQueryClient()
  const { data: unread } = useMemberUnreadCount(true)
  // Only ask for the list when there is something unread to show. A member
  // with nothing new pays for one small count call, not the whole list.
  const { data: list } = useMemberNotifications((unread?.count ?? 0) > 0)
  const [visible, setVisible] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const hasShownRef = useRef(false)

  const count = unread?.count ?? 0
  const items = list?.items ?? []
  const unreadItems = items.filter((n) => !n.readAt).slice(0, 3)

  useEffect(() => {
    // Only show once per page load when there are unread notifications
    if (hasShownRef.current) return
    if (count > 0 && unreadItems.length > 0 && !dismissed) {
      // Check if already dismissed this session
      try {
        const stored = sessionStorage.getItem(POPUP_STORAGE_KEY)
        if (stored === '1') return
      } catch {
        // ignore
      }
      hasShownRef.current = true
      // Small delay to avoid jarring appearance
      const timer = setTimeout(() => setVisible(true), 500)
      return () => clearTimeout(timer)
    }
  }, [count, unreadItems.length, dismissed])

  const handleDismiss = () => {
    setVisible(false)
    setDismissed(true)
    try {
      sessionStorage.setItem(POPUP_STORAGE_KEY, '1')
    } catch {
      // ignore
    }
  }

  const handleOpen = async (id: string) => {
    setVisible(false)
    try {
      await markMemberNotificationRead(id)
      queryClient.invalidateQueries({ queryKey: ['member', 'notifications'] })
      queryClient.invalidateQueries({ queryKey: ['member', 'notifications', 'unread-count'] })
    } catch {
      // ignore
    }
  }

  if (!visible || count === 0 || unreadItems.length === 0) return null

  return (
    <div
      className="fixed bottom-4 right-4 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-card border border-line bg-bg shadow-dialog animate-in fade-in slide-in-from-bottom-4"
      role="dialog"
      aria-label="Unread notifications"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <div className="flex items-center gap-2">
          <Bell className="size-4 text-pine" />
          <span className="text-[13px] font-semibold">You have {count} unread notification{count !== 1 ? 's' : ''}</span>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          className="grid size-6 place-items-center rounded-control text-muted hover:text-fg"
          aria-label="Dismiss"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="max-h-[20rem] overflow-y-auto">
        <ul className="divide-y divide-line/50">
          {unreadItems.map((n) => (
            <li key={n.id}>
              <Link
                to={n.link || '/schedule'}
                onClick={() => void handleOpen(n.id)}
                className="block px-3 py-2.5 transition-colors hover:bg-raised/40"
              >
                <p className="text-[12.5px] font-medium leading-snug">{n.title}</p>
                {n.body && (
                  <p className="mt-0.5 text-[12px] text-muted leading-snug line-clamp-2">{n.body}</p>
                )}
                <p className="mt-1 text-[11px] text-faint">{formatDateTimeDMY(n.createdAt)}</p>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <div className="border-t border-line px-3 py-2">
        <button
          type="button"
          onClick={handleDismiss}
          className="w-full text-center text-[12px] font-medium text-muted hover:text-fg"
        >
          Dismiss (notifications remain unread)
        </button>
      </div>
    </div>
  )
}
