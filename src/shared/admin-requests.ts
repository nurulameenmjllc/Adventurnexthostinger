/** Shared shapes for the Admin Requests & Notifications Centre. */

export type AdminRequestType = 'hike_credit' | 'join_request' | 'achievement' | 'attendance_verification'
export type AdminRequestStatus = 'pending' | 'approved' | 'rejected' | 'resolved'

export const ADMIN_REQUEST_TYPE_LABEL: Record<AdminRequestType, string> = {
  hike_credit: 'Past hike credit request',
  join_request: 'Hike join request',
  achievement: 'Adventure Story approval',
  attendance_verification: 'Past-Hike Attendance Verification',
}

export const ADMIN_REQUEST_TYPES: AdminRequestType[] = ['hike_credit', 'join_request', 'achievement', 'attendance_verification']

export interface AdminRequestMember {
  sub: string
  name: string
  membershipNumber: string | null
  email: string | null
}

export interface AdminRequestItem {
  key: string
  type: AdminRequestType
  typeLabel: string
  id: string
  status: AdminRequestStatus
  statusLabel: string
  member: AdminRequestMember | null
  record: {
    kind: 'hike' | 'achievement'
    id: string
    title: string
    subtitle: string | null
    date: number | null
    link: string
  }
  submittedAt: number
  reviewedAt: number | null
  reviewedBy: string | null
  details: { label: string; value: string }[]
  canApprove: boolean
  canReject: boolean
  /** Approved attendance verifications can be revoked or corrected by an admin. */
  canRevoke?: boolean
}

export interface AdminNotificationItem {
  id: string
  type: string
  title: string
  body: string | null
  link: string | null
  createdAt: number
  readAt: number | null
  resolvedAt: number | null
  requestType: AdminRequestType | null
  requestId: string | null
  requestStatus: AdminRequestStatus | null
}

export interface AdminRequestCounts {
  all: number
  pending: number
  approved: number
  rejected: number
  resolved: number
  byType: Record<AdminRequestType, number>
  pendingByType: Record<AdminRequestType, number>
}

export interface AdminRequestCentreData {
  items: AdminRequestItem[]
  notifications: AdminNotificationItem[]
  counts: AdminRequestCounts
}

export function adminRequestStatusLabel(status: AdminRequestStatus): string {
  if (status === 'pending') return 'Pending'
  if (status === 'approved') return 'Approved'
  if (status === 'rejected') return 'Rejected'
  return 'Resolved'
}
