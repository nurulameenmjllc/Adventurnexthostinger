import { Bell, X } from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'

import {
  markAdminNotificationRead,
  markAllMemberNotificationsRead,
  markMemberNotificationRead,
  useAdminRequestCentre,
  useAdminRequestSummary,
  useMemberNotifications,
  useMemberUnreadCount,
} from '../lib/api'
import { cx } from '../lib/cx'
import { formatDateTimeDMY } from '../lib/format'

type BellItem = {
  id: string
  source: 'member' | 'admin'
  type: string
  title: string
  body: string | null
  link: string | null
  readAt: number | null
  createdAt: number
  requestStatus?: string | null
}

/**
 * The one notification bell for every signed-in role. It combines the member
 * inbox with the admin pending requests and admin notification history only
 * when the viewer is an admin or master admin.
 */
export function NotificationBell({ admin = false }: { admin?: boolean }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const { data: unread } = useMemberUnreadCount(true)
  const { data: memberList } = useMemberNotifications(open)
  // Admin data loads only for admins and only the summary runs while closed.
  const { data: summary } = useAdminRequestSummary(admin)
  const { data: centre } = useAdminRequestCentre(admin && open)
  const panelRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const memberUnread = unread?.count ?? 0
  const pendingCount = admin ? summary?.pendingCount ?? 0 : 0
  const badgeCount = memberUnread + pendingCount
  const pendingItems = admin ? (centre?.items ?? []).filter((item) => item.status === 'pending') : []

  const adminNotifications = admin ? (centre?.notifications ?? []) : []
  const adminIds = new Set(adminNotifications.map((item) => item.id))
  const memberItems: BellItem[] = (memberList?.items ?? [])
    .filter((item) => !admin ? true : !adminIds.has(item.id))
    .map((item) => ({
      id: item.id,
      source: 'member' as const,
      type: item.type,
      title: item.title,
      body: item.body,
      link: item.link,
      readAt: item.readAt,
      createdAt: item.createdAt,
      requestStatus: item.requestStatus ?? null,
    }))
  // Pending requests have their own pinned section, so only resolved history
  // stays in the notification list.
  const adminHistory: BellItem[] = adminNotifications
    .filter((item) => !(item.requestType && item.requestStatus === 'pending'))
    .map((item) => ({
      id: item.id,
      source: 'admin' as const,
      type: item.type,
      title: item.title,
      body: item.body,
      link: item.link,
      readAt: item.readAt,
      createdAt: item.createdAt,
      requestStatus: item.requestStatus ?? null,
    }))
  const items = [...memberItems, ...adminHistory].sort((a, b) => b.createdAt - a.createdAt)

  const invalidateMember = () => {
    queryClient.invalidateQueries({ queryKey: ['member', 'notifications'] })
    queryClient.invalidateQueries({ queryKey: ['member', 'notifications', 'unread-count'] })
  }
  const invalidateAdmin = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'notifications'] })
    queryClient.invalidateQueries({ queryKey: ['admin', 'requests'] })
    queryClient.invalidateQueries({ queryKey: ['admin', 'requests', 'summary'] })
  }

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

  const handleNotificationClick = async (item: BellItem) => {
    setOpen(false)
    try {
      if (item.source === 'admin') {
        await markAdminNotificationRead(item.id)
        invalidateAdmin()
        invalidateMember()
      } else {
        await markMemberNotificationRead(item.id)
        invalidateMember()
        if (admin) invalidateAdmin()
      }
    } catch {
      // Navigation still works if the read stamp fails.
    }
  }

  const handleMarkAllRead = async () => {
    try {
      await markAllMemberNotificationsRead()
      invalidateMember()
      if (admin) invalidateAdmin()
    } catch {
      // Keep the panel usable if the read stamp fails.
    }
  }

  const ariaLabel = badgeCount > 0
    ? admin
      ? `Requests and notifications, ${badgeCount} needing attention`
      : `Notifications, ${badgeCount} unread`
    : admin
      ? 'Requests and notifications'
      : 'Notifications'

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label={ariaLabel}
        title={admin ? 'Requests & Notifications' : 'Notifications'}
        onClick={() => setOpen((v) => !v)}
        className="relative grid size-9 place-items-center rounded-control text-muted transition-colors hover:bg-raised/50 hover:text-fg"
      >
        <Bell className="size-4.5" />
        {badgeCount > 0 && (
          <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-pine px-1 text-[10px] font-bold text-white">
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </button>

      {open && createPortal(
        <div ref={menuRef} className="fixed right-0 top-4 left-1/2 -translate-x-1/2 max-h-[calc(100vh-4rem)] overflow-y-auto rounded-card border border-line bg-bg shadow-dialog z-50 w-[min(22rem,calc(100vw-1.5rem))]">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-[13px] font-semibold">
              {admin ? 'Requests & Notifications' : 'Notifications'}
            </span>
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
              {admin ? 'Notification history' : 'Notifications'}
            </p>
            {items.length === 0 ? (
              <div className="px-3 py-5 text-center text-[12.5px] text-muted">
                {pendingItems.length > 0 ? 'No other notifications yet.' : 'No notifications yet.'}
              </div>
            ) : (
              <ul className="mt-1 divide-y divide-line/50">
                {items.slice(0, 20).map((item) => (
                  <li key={`${item.source}:${item.id}`}>
                    <Link
                      to={item.link || (item.source === 'admin' ? '/admin?tab=requests' : '/schedule')}
                      onClick={() => void handleNotificationClick(item)}
                      className="block px-3 py-2.5 transition-colors hover:bg-raised/40"
                    >
                      <div className="flex items-start gap-2">
                        <span
                          className={cx(
                            'mt-1 size-2 shrink-0 rounded-full',
                            item.readAt ? 'bg-transparent' : 'bg-pine',
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[12.5px] font-medium leading-snug">{item.title}</p>
                          {item.body && (
                            <p className="mt-0.5 text-[12px] text-muted leading-snug">{item.body}</p>
                          )}
                          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-faint">
                            {item.requestStatus && (
                              <span
                                className={cx(
                                  'rounded-[5px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                                  item.requestStatus === 'approved'
                                    ? 'bg-accent-soft text-accent'
                                    : item.requestStatus === 'rejected'
                                      ? 'bg-surface-2 text-muted'
                                      : item.requestStatus === 'pending'
                                        ? 'bg-warning-soft text-warning'
                                        : 'bg-surface-2 text-muted',
                                )}
                              >
                                {item.requestStatus}
                              </span>
                            )}
                            {formatDateTimeDMY(item.createdAt)}
                          </p>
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
                onClick={() => void handleMarkAllRead()}
                className="block w-full border-t border-line px-3 py-2 text-left text-[12px] font-medium text-pine hover:underline"
              >
                Mark all as read
              </button>
            )}
            {admin && (
              <Link
                to="/admin?tab=requests"
                onClick={() => setOpen(false)}
                className="block border-t border-line px-3 py-2 text-[12px] font-medium text-pine hover:underline"
              >
                Open Requests &amp; Notifications →
              </Link>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
