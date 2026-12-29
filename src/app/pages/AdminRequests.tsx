import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bell, Check, Clock, ExternalLink, Eye, Inbox, RotateCcw, User, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { Button, Card, Input, PageHeader, Select, Skeleton, useToast } from '../components/ui'
import { formatDateTimeDMY } from '../lib/format'
import {
  approveAchievement,
  decideAdminRequest,
  rejectAchievement,
  resolveAdminNotification,
  setLeaderAttendee,
  useAdminRequestCentre,
} from '../lib/api'
import { cx } from '../lib/cx'
import { ADMIN_REQUEST_TYPE_LABEL, ADMIN_REQUEST_TYPES, type AdminRequestItem, type AdminRequestType } from '../../shared/admin-requests'
import type { AdminNotificationItem } from '../../shared/admin-requests'

type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected' | 'resolved'

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'resolved', label: 'Resolved' },
]

function when(ms: number | null | undefined): string {
  if (!ms) return '—'
  return formatDateTimeDMY(ms)
}

function statusChip(status: string) {
  const cls =
    status === 'pending'
      ? 'bg-warning-soft text-warning'
      : status === 'approved'
        ? 'bg-accent-soft text-accent'
        : status === 'rejected'
          ? 'bg-surface-2 text-muted'
          : 'bg-surface-2 text-muted'
  return (
    <span className={cx('inline-flex rounded-[6px] px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide', cls)}>
      {status}
    </span>
  )
}

export function AdminRequests({ embedded = false }: { embedded?: boolean } = {}) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()

  const statusParam = searchParams.get('status')
  const statusFilter: StatusFilter =
    statusParam === 'pending' || statusParam === 'approved' || statusParam === 'rejected' || statusParam === 'resolved'
      ? statusParam
      : 'all'
  const typeParam = searchParams.get('type')
  const normalizedTypeParam = typeParam === 'hike_credit' ? 'attendance_verification' : typeParam
  const typeFilter: AdminRequestType | 'all' =
    normalizedTypeParam && (ADMIN_REQUEST_TYPES as string[]).includes(normalizedTypeParam) ? (normalizedTypeParam as AdminRequestType) : 'all'
  const selectedKey = searchParams.get('request')
  const { data, isLoading, error } = useAdminRequestCentre(true, { status: statusFilter, type: typeFilter })

  const [showDetails, setShowDetails] = useState<string | null>(selectedKey)
  const [changeKey, setChangeKey] = useState<string | null>(null)
  const [changeOutcome, setChangeOutcome] = useState<'revoke' | 'present' | 'late' | 'not_arrived' | 'withdrawn'>('revoke')
  const [changeReason, setChangeReason] = useState('')
  const [rejectKey, setRejectKey] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  useEffect(() => {
    if (selectedKey) {
      setShowDetails(selectedKey)
      const timer = setTimeout(() => {
        document.getElementById('request-details')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 80)
      return () => clearTimeout(timer)
    }
  }, [selectedKey])

  const updateParam = (key: string, value: string | null, clearRequest = false) => {
    const next = new URLSearchParams(searchParams)
    if (clearRequest) next.delete('request')
    if (!value || value === 'all') next.delete(key)
    else next.set(key, value)
    setSearchParams(next, { replace: true })
  }

  const updateFilter = (key: 'status' | 'type', value: string | null) => {
    setShowDetails(null)
    updateParam(key, value, true)
  }

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin', 'requests'] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'notifications'] }),
      queryClient.invalidateQueries({ queryKey: ['trip'] }),
      queryClient.invalidateQueries({ queryKey: ['trips'] }),
      queryClient.invalidateQueries({ queryKey: ['achievements'] }),
      queryClient.invalidateQueries({ queryKey: ['me'] }),
    ])
  }

  const decide = useMutation({
    mutationFn: async ({
      item,
      action,
      reason,
    }: {
      item: AdminRequestItem
      action: 'approve' | 'reject'
      reason?: string
    }) => {
      if (item.type === 'attendance_verification') {
        return decideAdminRequest(
          'attendance_verification',
          item.id,
          action,
          action === 'reject' && reason ? { reason } : undefined,
        )
      }
      if (item.type === 'join_request') {
        if (!item.member?.sub) throw new Error('This request has no member record.')
        return setLeaderAttendee(item.record.id, item.member.sub, action === 'approve' ? 'accepted' : 'rejected')
      }
      if (action === 'approve') return approveAchievement(item.id, true)
      return rejectAchievement(item.id, 'Rejected by an Admin from Requests & Notifications.')
    },
    onSuccess: async (_, { item, action }) => {
      await invalidate()
      setRejectKey(null)
      setRejectReason('')
      toast(`${item.typeLabel} ${action === 'approve' ? 'approved' : 'rejected'}`)
    },
    onError: async (e: Error) => {
      // The server may have saved part of the decision before it failed. Reload
      // the centre so a stale pending row does not stay on screen.
      await invalidate()
      toast(e.message, 'danger')
    },
  })

  const changeAttendance = useMutation({
    mutationFn: async ({
      item,
      outcome,
      reason,
    }: {
      item: AdminRequestItem
      outcome: 'revoke' | 'present' | 'late' | 'not_arrived' | 'withdrawn'
      reason: string
    }) => {
      if (outcome === 'revoke') return decideAdminRequest('attendance_verification', item.id, 'revoke', { reason })
      return decideAdminRequest('attendance_verification', item.id, 'correct', { reason, status: outcome })
    },
    onSuccess: async () => {
      await invalidate()
      setChangeKey(null)
      setChangeReason('')
      toast('Attendance verification updated')
    },
    onError: async (e: Error) => {
      await invalidate()
      toast(e.message, 'danger')
    },
  })

  const resolveNotification = useMutation({
    mutationFn: (id: string) => resolveAdminNotification(id),
    onSuccess: async () => {
      await invalidate()
      toast('Notification marked as resolved')
    },
    onError: (e: Error) => toast(e.message, 'danger'),
  })

  const items = data?.items ?? []
  const counts = data?.counts
  const notifications = data?.notifications ?? []

  const matchesType = (type: AdminRequestType | null | undefined) =>
    typeFilter === 'all' || (type ? type === typeFilter : false)

  const pendingItems = items.filter(
    (item) =>
      item.status === 'pending' &&
      (statusFilter === 'all' || statusFilter === 'pending') &&
      matchesType(item.type),
  )

  const historyItems = items.filter((item) => {
    if (item.status === 'pending') return false
    if (statusFilter !== 'all' && statusFilter !== item.status) return false
    return matchesType(item.type)
  })

  const filteredNotifications = notifications.filter((n) => {
    if (typeFilter !== 'all') {
      if (n.requestType !== typeFilter) return false
    }
    if (statusFilter === 'all') return true
    // (removed special case)
    if (statusFilter === 'pending') return n.requestStatus === 'pending' || (!n.requestType && !n.resolvedAt)
    if (statusFilter === 'resolved') return n.resolvedAt != null || n.requestStatus === 'resolved'
    return n.requestStatus === statusFilter
  })

  const selectedItem = showDetails ? items.find((item) => item.key === showDetails) ?? null : null
  const selectedNotification = showDetails ? notifications.find((item) => `notification:${item.id}` === showDetails) ?? null : null
  const linkedNotification = selectedItem
    ? notifications.find((n) => n.requestType === selectedItem.type && n.requestId === selectedItem.id) ?? null
    : null

  const viewDetails = (key: string) => {
    setShowDetails(key)
    updateParam('request', key)
  }

  const renderActions = (item: AdminRequestItem, full = false) => (
    <>
      <div className={cx('flex flex-wrap items-center gap-2', full && 'mt-4')}>
        {item.canApprove && (
          <Button
            size="sm"
            variant="primary"
            loading={decide.isPending && decide.variables?.item.key === item.key && decide.variables.action === 'approve'}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ item, action: 'approve' })}
          >
            <Check className="size-3.5" /> Approve
          </Button>
        )}
        {item.canReject && (
          <Button
            size="sm"
            variant="secondary"
            loading={decide.isPending && decide.variables?.item.key === item.key && decide.variables.action === 'reject'}
            disabled={decide.isPending}
            onClick={() => {
              if (item.type === 'attendance_verification') {
                setRejectKey(rejectKey === item.key ? null : item.key)
                setRejectReason('')
                setChangeKey(null)
              } else {
                decide.mutate({ item, action: 'reject' })
              }
            }}
          >
            <X className="size-3.5" /> Reject
          </Button>
        )}
        {item.canRevoke && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setChangeKey(changeKey === item.key ? null : item.key)
              setChangeOutcome('revoke')
              setChangeReason('')
            }}
          >
            <RotateCcw className="size-3.5" /> Revoke or correct
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => viewDetails(item.key)}>
          <Eye className="size-3.5" /> View details
        </Button>
        <Link
          to={item.record.link}
          className="inline-flex h-9 items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-[12.5px] font-medium text-fg hover:bg-raised/40"
        >
          <ExternalLink className="size-3.5" /> Open {item.record.kind === 'hike' ? 'hike' : 'story'}
        </Link>
        {item.member?.sub && (
          <Link
            to={`/hikers/${encodeURIComponent(item.member.sub)}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-control px-2.5 text-[12.5px] font-medium text-muted hover:text-fg"
          >
            <User className="size-3.5" /> Member profile
          </Link>
        )}
      </div>
      {item.canRevoke && changeKey === item.key && (
        <div className="mt-3 grid gap-2 rounded-tile border border-line bg-surface p-3">
          <p className="text-[12px] leading-relaxed text-muted">
            Revoke the approval to remove the admin-verified attendance, or correct the attendance mark. A reason is
            required and is saved in the audit log.
          </p>
          <label className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">
            Action
            <Select
              className="mt-1.5 h-9 w-full"
              value={changeOutcome}
              onChange={(event) =>
                setChangeOutcome(event.target.value as 'revoke' | 'present' | 'late' | 'not_arrived' | 'withdrawn')
              }
              aria-label="Attendance verification action"
            >
              <option value="revoke">Revoke approval (remove admin-verified attendance)</option>
              <option value="present">Correct mark to Present</option>
              <option value="late">Correct mark to Late</option>
              <option value="not_arrived">Correct mark to Not arrived</option>
              <option value="withdrawn">Correct mark to Withdrawn</option>
            </Select>
          </label>
          <label className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">
            Reason
            <Input
              className="mt-1.5 h-9 w-full"
              value={changeReason}
              maxLength={500}
              placeholder="Reason for the audit log and the member"
              onChange={(event) => setChangeReason(event.target.value)}
              aria-label="Reason for revoking or correcting"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={!changeReason.trim() || changeAttendance.isPending}
              loading={changeAttendance.isPending}
              onClick={() => changeAttendance.mutate({ item, outcome: changeOutcome, reason: changeReason })}
            >
              Confirm
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={changeAttendance.isPending}
              onClick={() => {
                setChangeKey(null)
                setChangeReason('')
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      {item.type === 'attendance_verification' && item.canReject && rejectKey === item.key && (
        <div className="mt-3 grid gap-2 rounded-tile border border-line bg-surface p-3">
          <p className="text-[12px] leading-relaxed text-muted">
            Reject this attendance request. The reason is optional and is shown to the member.
          </p>
          <label className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">
            Reason (optional)
            <Input
              className="mt-1.5 h-9 w-full"
              value={rejectReason}
              maxLength={500}
              placeholder="Optional reason shown to the member"
              onChange={(event) => setRejectReason(event.target.value)}
              aria-label="Optional rejection reason"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={decide.isPending}
              loading={decide.isPending}
              onClick={() => decide.mutate({ item, action: 'reject', reason: rejectReason.trim() || undefined })}
            >
              Confirm reject
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={decide.isPending}
              onClick={() => {
                setRejectKey(null)
                setRejectReason('')
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </>
  )

  const renderRequestCard = (item: AdminRequestItem) => (
    <Card
      key={item.key}
      className={cx(
        'p-4 shadow-card transition-colors',
        item.status === 'pending' && 'border-l-4 border-l-warning',
        showDetails === item.key && 'ring-1 ring-pine/40',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold">
            <span>{item.typeLabel}</span>
            {statusChip(item.statusLabel)}
          </p>
          <p className="mt-1 text-[13px] text-fg">
            <span className="font-medium">{item.member?.name ?? 'Unknown member'}</span>
            {item.member?.membershipNumber ? (
              <span className="text-muted"> · Membership {item.member.membershipNumber}</span>
            ) : (
              <span className="text-faint"> · Membership number not set</span>
            )}
          </p>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {item.record.title}
            {item.record.subtitle ? ` · ${item.record.subtitle}` : ''}
          </p>
          <p className="mt-0.5 text-[11.5px] text-faint">
            Submitted {when(item.submittedAt)}
            {item.reviewedAt ? ` · Reviewed ${when(item.reviewedAt)}` : ''}
            {item.reviewedBy ? ` by ${item.reviewedBy}` : ''}
          </p>
        </div>
      </div>
      {renderActions(item)}
    </Card>
  )

  const renderDetails = () => {
    if (selectedItem) {
      return (
        <section id="request-details" className="mt-6 scroll-mt-4">
          <Card className="p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
                  Request details {statusChip(selectedItem.statusLabel)}
                </h2>
                <p className="mt-1 text-[12.5px] text-muted">{selectedItem.typeLabel}</p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setShowDetails(null)
                  updateParam('request', null)
                }}
              >
                Close
              </Button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-tile border border-line bg-surface p-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Member</p>
                <p className="mt-1 text-[13.5px] font-medium">{selectedItem.member?.name ?? 'Unknown member'}</p>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Membership number: {selectedItem.member?.membershipNumber ?? 'Not set'}
                </p>
                {selectedItem.member?.email && (
                  <p className="mt-0.5 break-all text-[12.5px] text-muted">{selectedItem.member.email}</p>
                )}
                {selectedItem.member?.sub && (
                  <Link
                    to={`/hikers/${encodeURIComponent(selectedItem.member.sub)}`}
                    className="mt-2 inline-flex text-[12.5px] font-medium text-pine hover:underline"
                  >
                    Open member profile →
                  </Link>
                )}
              </div>
              <div className="rounded-tile border border-line bg-surface p-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Related record</p>
                <p className="mt-1 text-[13.5px] font-medium">{selectedItem.record.title}</p>
                {selectedItem.record.subtitle && (
                  <p className="mt-0.5 text-[12.5px] text-muted">{selectedItem.record.subtitle}</p>
                )}
                {selectedItem.record.date != null && (
                  <p className="mt-0.5 text-[12.5px] text-muted">Hike date: {when(selectedItem.record.date)}</p>
                )}
                <Link to={selectedItem.record.link} className="mt-2 inline-flex text-[12.5px] font-medium text-pine hover:underline">
                  Open {selectedItem.record.kind === 'hike' ? 'hike' : 'story'} →
                </Link>
              </div>
            </div>
            <dl className="mt-4 grid gap-2 rounded-tile border border-line p-3 sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Submitted</dt>
                <dd className="mt-0.5 text-[12.5px]">{when(selectedItem.submittedAt)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Current status</dt>
                <dd className="mt-0.5 text-[12.5px]">{selectedItem.statusLabel}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Reviewed</dt>
                <dd className="mt-0.5 text-[12.5px]">
                  {selectedItem.reviewedAt ? when(selectedItem.reviewedAt) : 'Not reviewed yet'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Reviewed by</dt>
                <dd className="mt-0.5 break-all text-[12.5px]">{selectedItem.reviewedBy ?? '—'}</dd>
              </div>
              {selectedItem.details.map((d) => (
                <div key={d.label}>
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">{d.label}</dt>
                  <dd className="mt-0.5 break-words text-[12.5px]">{d.value}</dd>
                </div>
              ))}
            </dl>
            {linkedNotification && (
              <p className="mt-3 text-[12px] text-muted">
                Linked notification status: <span className="font-medium">{linkedNotification.requestStatus ?? 'pending'}</span>
              </p>
            )}
            {renderActions(selectedItem, true)}
          </Card>
        </section>
      )
    }
    if (selectedNotification) {
      return (
        <section id="request-details" className="mt-6 scroll-mt-4">
          <Card className="p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="text-[15px] font-semibold">Notification details</h2>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setShowDetails(null)
                  updateParam('request', null)
                }}
              >
                Close
              </Button>
            </div>
            <p className="mt-2 text-[13px] font-medium">{selectedNotification.title}</p>
            {selectedNotification.body && <p className="mt-1 text-[12.5px] text-muted">{selectedNotification.body}</p>}
            <p className="mt-2 text-[12px] text-faint">
              Received {when(selectedNotification.createdAt)}
              {selectedNotification.resolvedAt ? ` · Resolved ${when(selectedNotification.resolvedAt)}` : ''}
            </p>
            {selectedNotification.link && (
              <Link to={selectedNotification.link} className="mt-3 inline-flex text-[12.5px] font-medium text-pine hover:underline">
                Open related record →
              </Link>
            )}
          </Card>
        </section>
      )
    }
    return null
  }

  const renderNotification = (n: AdminNotificationItem) => {
    const resolved = n.resolvedAt != null || n.requestStatus === 'resolved'
    return (
      <Card key={n.id} className="p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
              <span>{n.title}</span>
              {n.requestStatus && statusChip(n.requestStatus)}
              {!n.readAt && !n.requestStatus && (
                <span className="rounded-[5px] bg-pine/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-pine">
                  New
                </span>
              )}
            </p>
            {n.body && <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{n.body}</p>}
            <p className="mt-1 text-[11px] text-faint">
              {when(n.createdAt)}
              {n.resolvedAt ? ` · Resolved ${when(n.resolvedAt)}` : ''}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {n.requestType && n.requestId && (
                <button
                  type="button"
                  onClick={() => viewDetails(`${n.requestType}:${n.requestId}`)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line bg-surface px-2.5 text-[12px] font-medium hover:bg-raised/40"
                >
                  <Eye className="size-3.5" /> View request
                </button>
              )}
              {n.link && (
                <Link to={n.link} className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[12px] font-medium text-pine hover:underline">
                  <ExternalLink className="size-3.5" /> Open
                </Link>
              )}
              {!n.requestType && !resolved && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={resolveNotification.isPending && resolveNotification.variables === n.id}
                  disabled={resolveNotification.isPending}
                  onClick={() => resolveNotification.mutate(n.id)}
                >
                  Mark as resolved
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>
    )
  }

  return (
    <div className={embedded ? '' : 'mx-auto max-w-[1000px] px-5 py-6 sm:px-8 sm:py-8'}>
      {!embedded && (
        <PageHeader
          title="Requests & Notifications"
          subtitle="All member requests that need an Admin decision, plus website and community notifications, in one place."
        />
      )}

      {isLoading ? (
        <div className="mt-5 grid gap-3">
          <Skeleton className="h-24 rounded-card" />
          <Skeleton className="h-32 rounded-card" />
          <Skeleton className="h-32 rounded-card" />
        </div>
      ) : error ? (
        <p className="mt-5 rounded-card border border-danger/30 bg-danger-soft p-4 text-[13px] text-danger">
          {error instanceof Error ? error.message : 'Could not load requests and notifications.'}
        </p>
      ) : (
        <>
          <section className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-5" aria-label="Request summary">
            <div className="rounded-card border border-warning/40 bg-warning-soft p-3.5">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-warning">
                <Clock className="size-3.5" /> Pending
              </p>
              <p className="display mt-1 text-[24px] font-semibold leading-none tabular-nums">{counts?.pending ?? 0}</p>
            </div>
            {(['approved', 'rejected', 'resolved'] as const).map((key) => (
              <div key={key} className="rounded-card border border-line bg-surface p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">{key}</p>
                <p className="display mt-1 text-[24px] font-semibold leading-none tabular-nums">{counts?.[key] ?? 0}</p>
              </div>
            ))}
            <div className="rounded-card border border-line bg-surface p-3.5">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">
                <Bell className="size-3.5" /> Notifications
              </p>
              <p className="display mt-1 text-[24px] font-semibold leading-none tabular-nums">{notifications.length}</p>
            </div>
          </section>

          <section className="mt-4 flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Status</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {STATUS_FILTERS.map((filter) => (
                  <button
                    key={filter.key}
                    type="button"
                    aria-pressed={statusFilter === filter.key}
                    onClick={() => updateFilter('status', filter.key)}
                    className={cx(
                      'inline-flex h-8 items-center rounded-control border px-2.5 text-[12px] font-medium transition-colors',
                      statusFilter === filter.key
                        ? 'border-pine bg-pine text-white'
                        : 'border-line bg-surface text-muted hover:text-fg',
                    )}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="w-full sm:w-56">
              <span className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Request type</span>
              <Select
                className="mt-1.5 h-9 w-full"
                value={typeFilter}
                onChange={(event) => updateFilter('type', event.target.value)}
                aria-label="Filter by request type"
              >
                <option value="all">All request types</option>
                {ADMIN_REQUEST_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {ADMIN_REQUEST_TYPE_LABEL[type]}
                  </option>
                ))}
              </Select>
            </label>
          </section>

          {renderDetails()}

          <section className="mt-6" aria-labelledby="pending-requests-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="pending-requests-heading" className="flex items-center gap-2 text-[15px] font-semibold">
                <Inbox className="size-4 text-warning" /> Pending requests
              </h2>
              <span className="text-[12px] text-muted">{pendingItems.length} waiting for a decision</span>
            </div>
            {pendingItems.length === 0 ? (
              <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[13px] text-muted">
                {statusFilter === 'all' || statusFilter === 'pending'
                  ? typeFilter === 'all'
                    ? 'No pending requests. Everything is up to date.'
                    : 'No pending requests of this type.'
                  : 'Choose All or Pending to see pending requests.'}
              </p>
            ) : (
              <div className="mt-3 grid gap-3">{pendingItems.map(renderRequestCard)}</div>
            )}
          </section>

          {historyItems.length > 0 && (
            <section className="mt-7" aria-labelledby="request-history-heading">
              <h2 id="request-history-heading" className="text-[15px] font-semibold">
                Request history
              </h2>
              <div className="mt-3 grid gap-3">{historyItems.map(renderRequestCard)}</div>
            </section>
          )}

          <section className="mt-7" aria-labelledby="notifications-heading">
            <h2 id="notifications-heading" className="flex items-center gap-2 text-[15px] font-semibold">
              <Bell className="size-4 text-pine" /> Notifications
            </h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
              Request alerts and community notices. Reading a notification never resolves the request behind it; resolved
              notifications stay in this history.
            </p>
            {filteredNotifications.length === 0 ? (
              <p className="mt-3 rounded-card border border-line bg-surface p-4 text-[13px] text-muted">
                No notifications match these filters.
              </p>
            ) : (
              <div className="mt-3 grid gap-2.5">{filteredNotifications.map(renderNotification)}</div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
